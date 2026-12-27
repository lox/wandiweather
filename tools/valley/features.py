"""Roads, creeks, water, buildings and boundaries, fitted to the terrain."""
from collections import Counter, defaultdict

import numpy as np
import shapely
from scipy.ndimage import gaussian_filter, gaussian_filter1d, map_coordinates, spline_filter
from shapely.geometry import LineString, MultiLineString, Point, box, shape
from shapely.ops import substring, unary_union
from shapely.strtree import STRtree

import buildings
import landcover as lc
import pack
import vectors as v

KINDS = ["primary", "secondary", "tertiary", "residential", "unclassified", "service", "track", "cycleway", "path"]
KIND_OF = {"primary_link": "primary", "secondary_link": "secondary", "tertiary_link": "tertiary", "living_street": "residential", "construction": "unclassified",
           "pedestrian": "service", "footway": "path", "bridleway": "path", "steps": "path"}
# Metres of level verge beside a road, then of cut or fill, as roadEdge in ribbons.js has them.
EDGES = {"asphalt": (1.3, 2.6), "gravel": (0.4, 2.2)}
# Creeks that carry water: metres from bank to bank, and how deep they have cut.
FLOWING = {"OVENS RIVER": (16, 1.9), "MORSES CREEK": (7, 1.5), **dict.fromkeys((
    "MORSES CREEK WEST BRANCH", "GROWLERS CREEK", "GERMAN CREEK", "BAKERS GULLY CREEK", "GROWLERS CREEK EAST BRANCH", "GROWLERS CREEK WEST BRANCH", "SNOWY CREEK"), (3.2, 1.0))}
# Vicmap has these a few metres off. Mappers have moved them to where the bridges cross.
REDRAWN = ("MORSES CREEK", "MORSES CREEK WEST BRANCH", "GROWLERS CREEK", "SNOWY CREEK")


class Surface:
    """Heights between cells, by the same cubic spline the viewer draws."""

    def __init__(self, grid, dem):
        self.grid, self.spline = grid, spline_filter(dem)

    def at(self, pts):
        r, q = self.grid.rowcol(pts[:, 0], pts[:, 1])
        return map_coordinates(self.spline, [r, q], mode="nearest", prefilter=False)


def resample(pts, step):
    """Even spacing along a centripetal Catmull-Rom curve, so bends read as bends."""
    keep = np.r_[True, np.hypot(*np.diff(pts, axis=0).T) > 0.05]
    p = pts[keep]
    if len(p) < 2:
        return None
    if len(p) > 2:
        ext = np.vstack([2 * p[0] - p[1], p, 2 * p[-1] - p[-2]])
        out = []
        for i in range(1, len(ext) - 2):
            a, b, d, e = ext[i - 1 : i + 3]
            n = max(2, int(np.hypot(*(d - b)) / 3) + 1)
            t = np.linspace(0, 1, n, endpoint=False)[:, None]
            t0, t1, t2, t3 = 0.0, *np.cumsum([max(np.hypot(*(b - a)), 1e-3) ** 0.5, max(np.hypot(*(d - b)), 1e-3) ** 0.5, max(np.hypot(*(e - d)), 1e-3) ** 0.5])
            u = t1 + t * (t2 - t1)
            a1, a2, a3 = (t1 - u) / (t1 - t0) * a + (u - t0) / (t1 - t0) * b, (t2 - u) / (t2 - t1) * b + (u - t1) / (t2 - t1) * d, (t3 - u) / (t3 - t2) * d + (u - t2) / (t3 - t2) * e
            b1, b2 = (t2 - u) / (t2 - t0) * a1 + (u - t0) / (t2 - t0) * a2, (t3 - u) / (t3 - t1) * a2 + (u - t1) / (t3 - t1) * a3
            out.append((t2 - u) / (t2 - t1) * b1 + (u - t1) / (t2 - t1) * b2)
        p = np.vstack(out + [p[-1:]])
    s = np.r_[0, np.cumsum(np.hypot(*np.diff(p, axis=0).T))]
    if s[-1] < 0.5:
        return None
    n = max(2, int(round(s[-1] / step)) + 1)
    u = np.linspace(0, s[-1], n)
    return np.column_stack([np.interp(u, s, p[:, 0]), np.interp(u, s, p[:, 1])])


def clip(pts, area):
    line = LineString(pts).intersection(area)
    parts = getattr(line, "geoms", [line])
    return [np.asarray(g.coords)[:, :2] for g in parts if g.geom_type == "LineString" and g.length > 1]


def monotone(z):
    """Closest non-increasing profile (pool adjacent violators): water runs downhill."""
    blocks = []
    for value in z:
        blocks.append([value, 1])
        while len(blocks) > 1 and blocks[-2][0] < blocks[-1][0]:
            b = blocks.pop()
            a = blocks[-1]
            a[0] = (a[0] * a[1] + b[0] * b[1]) / (a[1] + b[1])
            a[1] += b[1]
    return np.concatenate([np.full(n, value) for value, n in blocks])


def smooth_along(z):
    """Evens out a line's heights without pulling its ends towards the middle."""
    return gaussian_filter1d(np.pad(z, 8, mode="reflect", reflect_type="odd"), 2)[8:-8]


def node(p):
    return round(float(p[0])), round(float(p[1]))


def meetings(lines):
    """How many of the lines pass through each point."""
    return Counter(n for pts in lines for n in {node(p) for p in pts})


def away(pts, meets):
    """How far a line may leave the natural ground: not at all at an end that no other line meets, fully three points on."""
    i = np.arange(len(pts)) / min(3, len(pts) - 1)
    share = np.ones(len(pts))
    if meets[node(pts[0])] < 2:
        share = np.minimum(share, i)
    if meets[node(pts[-1])] < 2:
        share = np.minimum(share, i[::-1])
    return share


def courses(elements, grid):
    """Watercourses as (name, points), each drawn the way it flows, and how many lines pass through each point.

    Both sources draw downstream. The heights cannot tell: on the flats they rise and fall by more than a short reach drops."""
    lines = defaultdict(list)
    for props, geom in v.vicmap("hy_watercourse", grid):
        lines[(props.get("name") or "").upper()].append(np.asarray(geom.coords)[:, :2])
    old = {node(p) for name in REDRAWN for pts in lines[name] for p in pts}
    lines.update(v.streams(elements, REDRAWN))
    for name in FLOWING:  # in one piece from head to mouth, so that the water falls all the way
        lines[name] = [np.asarray(g.coords) for g in shapely.get_parts(shapely.line_merge(MultiLineString(lines[name]), directed=True))]
    meets = meetings(pts for group in lines.values() for pts in group)
    redrawn = unary_union([LineString(pts) for name in REDRAWN for pts in lines[name]])
    out = []
    for name in [*FLOWING, *(n for n in lines if n not in FLOWING)]:  # a creek after the one it runs into
        for pts in lines[name]:
            if name not in REDRAWN and node(pts[-1]) in old:  # carry on to where the creek is now
                pts = np.vstack([pts, shapely.get_coordinates(shapely.shortest_line(Point(pts[-1]), redrawn))[1]])
                meets[node(pts[-1])] += 2
            out.append((name, pts))
    return out, meets


def keep_off(pts, half, ways, mapped):
    """Moves a creek off the roads and paths it runs along, so that it meets each only where it changes sides."""
    pts = resample(pts, 4)
    for way, width in ways:
        clear = width / 2 + half + 1
        s = shapely.line_locate_point(way, shapely.points(pts))
        foot, ahead, behind = (shapely.get_coordinates(shapely.line_interpolate_point(way, np.clip(s + d, 0, way.length))) for d in (0, 0.5, -0.5))
        left = (ahead - behind)[:, ::-1] * (-1, 1) / np.hypot(*(ahead - behind).T)[:, None]
        off = np.copysign(np.hypot(*(pts - foot).T), ((pts - foot) * left).sum(1))
        near = np.flatnonzero((np.abs(off) < clear) & (s > 0) & (s < way.length))
        for run in np.split(near, np.flatnonzero(np.diff(near) > 1) + 1) if len(near) else []:
            i = np.arange(len(run))
            flips = np.flatnonzero(np.diff(off[run] > 0))
            if len(flips) == 1 and len(run) * 4 < 3.5 * clear:  # it goes straight across
                continue
            crossing = len(run)
            if off[run[0]] * off[run[-1]] < 0:  # one crossing has to stay: on a mapped bridge, or else the middle one
                crossing = min(flips, key=lambda k: (mapped.distance(Point(pts[run[k]])) > 10, abs(k - len(run) / 2)))
            pts[run] = foot[run] + left[run] * clear * np.sign(np.where(i <= crossing, off[run[0]], off[run[-1]]))[:, None]
    return pts


def stand_apart(road_list, ways, tree, mapped):
    """Moves a footbridge drawn on the edge of the road bridge beside it clear of it, and the ends of the paths that lead there."""
    moved = {}
    for r in road_list:
        line = LineString(r["pts"])
        for i in tree.query(line, predicate="dwithin", distance=8) if r["bridge"] else ():
            way, width = ways[i]
            if width > r["width"] and line.within(way.buffer((width + r["width"]) / 2 + 0.7)):
                old, r["pts"] = r["pts"], keep_off(r["pts"], r["width"] / 2, [ways[i]], mapped)
                moved |= {node(old[k]): r["pts"][k] for k in (0, -1)}
    move_ends(road_list, moved)


def paint_order(r):
    """Where two ways overlap the viewer draws the one with the higher order on top, as roadOrder in ribbons.js has it."""
    return 20 * (r["surface"] == "asphalt") - KINDS.index(KIND_OF.get(r["kind"], r["kind"]))


def level_with(pts, z, wider):
    """Heights for a way that runs along the banks of others: level with them out to the middle of the bank."""
    at = shapely.points(pts)
    for r, line, heights in wider:
        s = shapely.line_locate_point(line, at)
        verge, bank = EDGES.get(r["surface"], (0.4, 1.8))
        t = np.clip((shapely.distance(shapely.line_interpolate_point(line, s), at) - r["width"] / 2 - verge) / bank, 0, 1)
        share = np.clip(2 - 2 * t * t * (3 - 2 * t), 0, 1) * ((s > 0) & (s < line.length))
        z = z + (np.interp(s / line.length, np.linspace(0, 1, len(heights)), heights) - z) * share
    return z


def mouth(pts, creeks):
    """Ends a creek at the edge of the one it runs into, if any: its points, and the height of the bed it meets."""
    end = Point(pts[-1])
    into, wide, bed = min(creeks, key=lambda c: c[0].distance(end), default=(end, 0, None))
    if into.distance(end) > wide / 2 + 2 or not wide:
        return pts, np.inf
    line = LineString([*pts, into.interpolate(into.project(end))]).difference(into.buffer(0.35 * wide))
    k = into.project(end, normalized=True) * (len(bed) - 1)
    return np.asarray(max(shapely.get_parts(line), key=lambda g: g.length).coords), np.interp(k, np.arange(len(bed)), bed)


def heading(line, s):
    a, b = (line.interpolate(max(0, min(line.length, s + d))) for d in (-4, 4))
    return np.array([b.x - a.x, b.y - a.y]) / a.distance(b)


def crossings(line, width, clear, creeks, tree):
    """Where a way crosses water: from and to, in metres along it, this far clear of either bank."""
    spans = []
    for i in tree.query(line, predicate="crosses"):
        creek, wide, _ = creeks[i]
        for hit in shapely.get_parts(creek.intersection(line)):
            s, (a, b) = line.project(hit), (heading(line, line.project(hit)), heading(creek, creek.project(hit)))
            sine = max(0.5, abs(a[0] * b[1] - a[1] * b[0]))
            reach = (wide / 2 + clear + width / 2 * (1 - sine**2) ** 0.5) / sine
            spans.append((s - reach, s + reach))
    return sorted(spans)


def move_ends(road_list, moved):
    """Takes the ends of ways that met at a point to where it has moved."""
    for r in road_list:
        for k in (0, -1):
            r["pts"][k] = moved.get(node(r["pts"][k]), r["pts"][k])


def reach_banks(road_list, creeks, tree):
    """Lengthens mapped bridges that stop short of the water's edge."""
    moved = {}
    for r in road_list:
        line = LineString(r["pts"])
        spans = crossings(line, r["width"], 2.2, creeks, tree) if r["bridge"] else ()
        for k, j, short in ((0, 1, max([-a for a, _ in spans], default=0)), (-1, -2, max([b - line.length for _, b in spans], default=0))):
            if short > 0.1:
                end, before = r["pts"][k], r["pts"][j]
                moved[node(end)] = end + (end - before) * short / np.hypot(*(end - before))
    move_ends(road_list, moved)


def decks(pts, width, creeks, tree):
    """Cuts a way with no bridge mapped where it meets a creek that carries water: (does it need a deck, points) for each piece."""
    line = LineString(pts)
    spans = [(a if a > 1 else 0, b if b < line.length - 1 else line.length) for a, b in crossings(line, width, 2.8, creeks, tree)]
    if not spans:
        return [(False, pts)]
    cuts = []
    for a, b in spans:
        if cuts and a - cuts[-1] < 6:
            cuts[-1] = max(cuts[-1], b)
        else:
            cuts += [a, b]
    cuts = [0, *cuts, line.length]
    pieces = [(bool(k % 2), resample(np.asarray(substring(line, a, b).coords), 9)) for k, (a, b) in enumerate(zip(cuts, cuts[1:])) if b > a]
    return [(deck, piece) for deck, piece in pieces if piece is not None]


def build(grid, dem, classes, latest):
    surf = Surface(grid, dem)
    smooth = Surface(grid, gaussian_filter(dem, 1.2))
    elements = v.osm(grid)
    area = box(*grid.bounds()).buffer(-15)
    names, name_index = [], {}

    def name_id(n):
        if not n:
            return -1
        if n not in name_index:
            name_index[n] = len(names)
            names.append(n)
        return name_index[n]

    road_list = v.roads(elements)
    creeks, creek_lines = [], []
    ways = [(way, width) for width in sorted({r["width"] for r in road_list})
            for way in shapely.get_parts(shapely.line_merge(MultiLineString([r["pts"] for r in road_list if r["width"] == width])))]
    way_tree = STRtree([way for way, _ in ways])
    mapped = MultiLineString([r["pts"] for r in road_list if r["bridge"]])
    stand_apart(road_list, ways, way_tree, mapped)
    lines, meets = courses(elements, grid)
    for name, line in lines:
        width, cut = FLOWING.get(name, (1.5, 0.7) if name else (0.8, 0.45))
        if name in FLOWING:
            beside = way_tree.query(LineString(line), predicate="dwithin", distance=width / 2 + 7)
            line = keep_off(line, width / 2, [ways[i] for i in sorted(beside)], mapped)
        for pts in clip(line, area):
            into = np.inf
            if name in FLOWING:
                pts, into = mouth(pts, creek_lines)
            pts = resample(pts, 8)
            if pts is None or len(pts) < 2:
                continue
            ground = surf.at(pts)
            even, depth = smooth_along(ground), cut * away(pts, meets)
            if name not in FLOWING:  # drawn dry, so its bed may rise and dip with the ground
                z = np.minimum(even, ground) - depth
            else:  # water only falls: the closest line that does, no less than half its depth into the ground
                z = np.minimum.accumulate(np.minimum(monotone(even) - depth, ground - depth / 2))
                back = np.arange(len(pts))[::-1]
                z = np.minimum(z, into + 0.1 + 0.16 * back + 0.04 * back**2)  # and arrives level with what it runs into
                creek_lines.append((LineString(pts), width, z))
            creeks.append(dict(w=round(width * 10), n=name_id(name.title()), p=pack.ints(pts), z=pack.ints(z[:, None])))

    creek_tree = STRtree([line for line, *_ in creek_lines])
    spots = [dict(n=n, k=k, x=x, y=y) for n, k, x, y in v.places(elements)]
    gated = next(Point(p["x"], p["y"]) for p in spots if p["n"] == "Chinese Swing Bridge")
    roads, bridges, surfaces = [], [], v.SURFACES
    reach_banks(road_list, creek_lines, creek_tree)
    meets = meetings(r["pts"] for r in road_list)
    pieces = []
    beside_turf = area.difference(unary_union([p for _, p in v.areas(elements, "surface", {"artificial_turf"})]))  # maps run a track over the launch on Mystic
    for r in road_list:
        for whole in clip(r["pts"], beside_turf):
            whole = resample(whole, 9)
            if whole is None:
                continue
            parts = [(True, whole)] if r["bridge"] else decks(whole, r["width"], creek_lines, creek_tree)
            for _, pts in parts[1:]:
                meets[node(pts[0])] += 2
            pieces += [(deck, r, pts) for deck, pts in parts]
    # Those drawn on top first, since the rest lie on their banks, and decks last, level with what comes to each end.
    pieces.sort(key=lambda p: (p[0], -paint_order(p[1])))
    done = [(r, LineString(pts)) for deck, r, pts in pieces if not deck]
    done_tree, done_z, ends = STRtree([line for _, line in done]), [], {}
    for deck, r, pts in pieces:
        ground = surf.at(pts)
        z = ground + (smooth.at(pts) - ground) * away(pts, meets)
        way = dict(k=KINDS.index(KIND_OF.get(r["kind"], r["kind"])), s=surfaces.index(r["surface"]), w=round(r["width"] * 10), n=name_id(r["name"]), p=pack.ints(pts))
        if deck:
            a, b = (ends.get(node(pts[i]), z[i]) for i in (0, -1))
            # How it is held up: 0 from below, 1 slung from plain towers, 2 slung from the Chinese gates, whose way has no name.
            h = 2 if LineString(pts).distance(gated) < 10 else int(r["suspension"])
            bridges.append(dict(way, z=pack.ints(np.linspace(a, b, len(pts))[:, None]), h=h))
            continue
        near = done_tree.query(LineString(pts), predicate="dwithin", distance=11)
        z = level_with(pts, z, [(*done[i], done_z[i]) for i in sorted(near, reverse=True) if i < len(done_z) and paint_order(done[i][0]) > paint_order(r)])
        done_z.append(z)
        for i in (0, -1):
            ends.setdefault(node(pts[i]), z[i])
        roads.append(dict(way, z=pack.ints(z[:, None])))

    ponds = []
    for w in v.water(elements):
        poly = w["poly"].intersection(area)
        for p in getattr(poly, "geoms", [poly]):
            if p.is_empty or p.geom_type != "Polygon" or p.area < 15:
                continue
            ring = np.asarray(p.simplify(0.4).exterior.coords)[:-1]
            inside = v.raster_mask([p], grid)
            level = float(np.median(dem[inside])) if inside.sum() > 4 else float(surf.at(ring).min())
            level = min(level, float(np.percentile(surf.at(ring), 20))) - 0.25
            ponds.append(dict(p=pack.ints(ring), z=round(level * 10), pool=int(w["pool"])))

    orchards, lawns = [], unary_union(v.lawns(elements))
    for tags_key in ("orchard", "vineyard"):
        for _, poly in v.areas(elements, "landuse", {tags_key}):
            poly = poly.intersection(area)
            if poly.intersects(lawns):
                poly = poly.difference(lawns)
            for p in getattr(poly, "geoms", [poly]):
                if p.is_empty or p.geom_type != "Polygon":
                    continue
                b = np.asarray(p.minimum_rotated_rectangle.exterior.coords)
                e = np.diff(b, axis=0)
                e = e[np.argmax(np.hypot(e[:, 0], e[:, 1]))]
                # The state land-use register lists the blocks mapped as vineyard as deciduous fruit, and
                # photographs show trellised apples even on the one that OSM says grows grapes.
                kind = "apple" if tags_key == "vineyard" else "nut"
                orchards.append(dict(k=kind, a=round(float(np.arctan2(e[1], e[0])), 4), p=pack.ints(np.asarray(p.simplify(0.5).exterior.coords)[:-1])))

    # Buildings
    houses, footprints = [], []
    centreline = [LineString(r["pts"]) for r in road_list if r["kind"] not in ("track", "path", "cycleway", "footway")]
    road_tree = STRtree(centreline)
    brightness = latest[[0, 1, 2]].mean(0)
    for b in buildings.overture(v.lonlat_bounds(grid)):
        geom = v.to_local_geom(shape(b["geometry"]))
        for poly in getattr(geom, "geoms", [geom]):
            if not poly.within(area) or poly.area < 9:
                continue
            footprints.append(poly)
            x, y = poly.centroid.x, poly.centroid.y
            r10, q10 = (int(k) for k in np.floor(np.array(grid.rowcol(x, y)) + 0.5))
            near = centreline[road_tree.nearest(Point(x, y))]
            label = b["name"] if b["name"] and not b["name"].isdigit() else next((p["n"] for p in spots if poly.contains(Point(p["x"], p["y"]))), None)
            foot = near.interpolate(near.project(Point(x, y)))
            houses.append(dict(
                r=[[round(a * 10) for a in (w[0], w[1], w[2], w[3])] + [round(w[4], 3)] for w in buildings.wings(poly)],
                h=round(b["height"] * 10) if b["height"] else 0, c=b["class"] or "", n=name_id(label),
                f=round(float(np.arctan2(foot.y - y, foot.x - x)), 2), d=round(foot.distance(Point(x, y))),
                l=round(float(brightness[r10, q10]) * 1000)))

    built = unary_union([p.buffer(1.0) for p in footprints])
    fence_out = []
    # The creek flats are public land, open to walkers, so boundaries through their trees are left unfenced.
    open_ground = np.isin(classes, (lc.GRASS, lc.GARDEN, lc.ORCHARD, lc.VINEYARD, lc.SOIL, lc.EXOTIC))
    for pts in v.fences(grid, road_list, built):
        line = LineString(pts)
        mids = np.array([line.interpolate(s).coords[0] for s in np.arange(6, line.length, 12)]) if line.length > 12 else np.array([line.interpolate(0.5, True).coords[0]])
        r, q = grid.rowcol(mids[:, 0], mids[:, 1])
        r, q = np.clip(np.round(r).astype(int), 0, grid.height - 1), np.clip(np.round(q).astype(int), 0, grid.width - 1)
        share = open_ground[r, q].mean()
        if share < 0.6:
            continue
        town = (classes[r, q] == lc.GARDEN).mean() > 0.5
        for part in clip(pts, area):
            fence_out.append(dict(t=int(town), p=pack.ints(part)))

    power = []
    for l in v.power(elements):
        for pts in clip(l["pts"], area):
            power.append(dict(kv=int((l["voltage"] or "0").split(";")[0]) // 1000, p=pack.ints(pts)))
    print(f"  roads {len(roads)} bridges {len(bridges)} creeks {len(creeks)} ponds {len(ponds)} orchards {len(orchards)} buildings {len(houses)} fences {len(fence_out)} power {len(power)}")
    places = [dict(p, x=round(p["x"]), y=round(p["y"]), z=round(float(surf.at(np.array([[p["x"], p["y"]]]))[0]))) for p in spots]
    return dict(names=names, kinds=KINDS, surfaces=surfaces, roads=roads, bridges=bridges, creeks=creeks, ponds=ponds, orchards=orchards, buildings=houses, fences=fence_out, power=power, places=places)
