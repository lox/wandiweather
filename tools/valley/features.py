"""Roads, creeks, water, buildings and boundaries, fitted to the terrain."""
from collections import Counter

import numpy as np
from scipy.ndimage import gaussian_filter, gaussian_filter1d, map_coordinates, spline_filter
from shapely.geometry import LineString, Point, box, shape
from shapely.ops import unary_union
from shapely.strtree import STRtree

import buildings
import landcover as lc
import pack
import vectors as v

KINDS = ["primary", "secondary", "tertiary", "residential", "unclassified", "service", "track", "cycleway", "path"]
KIND_OF = {"primary_link": "primary", "secondary_link": "secondary", "tertiary_link": "tertiary", "living_street": "residential", "construction": "unclassified",
           "pedestrian": "service", "footway": "path", "bridleway": "path", "steps": "path"}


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

    # Creeks: Vicmap centrelines follow the terrain's low line best.
    creeks, creek_lines = [], []
    big = {"OVENS RIVER": (16, 1.9), "MORSES CREEK": (7, 1.5)}
    mid = {"MORSES CREEK WEST BRANCH", "GROWLERS CREEK", "GERMAN CREEK", "BAKERS GULLY CREEK", "GROWLERS CREEK EAST BRANCH", "GROWLERS CREEK WEST BRANCH", "SNOWY CREEK"}
    watercourses = v.vicmap("hy_watercourse", grid)
    meets = meetings(np.asarray(g.coords) for _, g in watercourses)
    for props, geom in watercourses:
        name = (props.get("name") or "").upper()
        width, cut = big.get(name, (3.2, 1.0) if name in mid else (1.5, 0.7) if name else (0.8, 0.45))
        for pts in clip(np.asarray(geom.coords)[:, :2], area):
            pts = resample(pts, 8)
            if pts is None or len(pts) < 2:
                continue
            ground = surf.at(pts)
            if ground[0] < ground[-1]:
                pts, ground = pts[::-1], ground[::-1]
            even, depth = smooth_along(ground), cut * away(pts, meets)
            if width < 3:  # drawn dry, so its bed may rise and dip with the ground
                z = np.minimum(even, ground) - depth
            else:  # water only falls: the closest line that does, no less than half its depth into the ground
                z = np.minimum.accumulate(np.minimum(monotone(even) - depth, ground - depth / 2))
                creek_lines.append((LineString(pts), width))
            creeks.append(dict(w=round(width * 10), n=name_id(name.title()), p=pack.ints(pts), z=pack.ints(z[:, None])))

    creek_tree = STRtree([g for g, _ in creek_lines])
    spots = [dict(n=n, k=k, x=x, y=y) for n, k, x, y in v.places(elements)]
    gated = next(Point(p["x"], p["y"]) for p in spots if p["n"] == "Chinese Swing Bridge")
    roads, bridges, surfaces = [], [], v.SURFACES
    road_list = v.roads(elements)
    meets = meetings(r["pts"] for r in road_list)
    unbridged = 0
    for r in road_list:
        kind = KIND_OF.get(r["kind"], r["kind"])
        for pts in clip(r["pts"], area):
            pts = resample(pts, 9)
            if pts is None:
                continue
            z = smooth.at(pts)
            if r["bridge"]:
                z = np.linspace(z[0], z[-1], len(z)) + 0.35
                # How it is held up: 0 from below, 1 slung from plain towers, 2 slung from the Chinese gates, whose way has no name.
                h = 2 if LineString(pts).distance(gated) < 10 else int(r["suspension"])
                bridges.append(dict(k=KINDS.index(kind), s=surfaces.index(r["surface"]), w=round(r["width"] * 10), n=name_id(r["name"]), p=pack.ints(pts), z=pack.ints(z[:, None]), h=h))
                continue
            # A way that meets a creek with no bridge tagged still needs a deck.
            line = LineString(pts)
            for i in creek_tree.query(line):
                creek, width = creek_lines[i]
                if creek.crosses(line):
                    unbridged += 1
                    hit = creek.intersection(line)
                    for h in getattr(hit, "geoms", [hit]):
                        if h.geom_type != "Point":
                            continue
                        s = line.project(h)
                        ends = [line.interpolate(max(0, s - width / 2 - 2.5)), line.interpolate(min(line.length, s + width / 2 + 2.5))]
                        q = np.array([[p.x, p.y] for p in ends])
                        if np.hypot(*(q[1] - q[0])) > 2:
                            bridges.append(dict(k=KINDS.index(kind), s=surfaces.index(r["surface"]), w=round(r["width"] * 10), n=-1, p=pack.ints(q), z=pack.ints((smooth.at(q) + 0.25)[:, None]), h=0))
            ground = surf.at(pts)
            z = ground + (z - ground) * away(pts, meets)
            roads.append(dict(k=KINDS.index(kind), s=surfaces.index(r["surface"]), w=round(r["width"] * 10), n=name_id(r["name"]), p=pack.ints(pts), z=pack.ints(z[:, None])))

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

    orchards = []
    for tags_key in ("orchard", "vineyard"):
        for tags, poly in v.areas(elements, "landuse", {tags_key}):
            poly = poly.intersection(area)
            for p in getattr(poly, "geoms", [poly]):
                if p.is_empty or p.geom_type != "Polygon":
                    continue
                b = np.asarray(p.minimum_rotated_rectangle.exterior.coords)
                e = np.diff(b, axis=0)
                e = e[np.argmax(np.hypot(e[:, 0], e[:, 1]))]
                # The state land-use register lists the blocks mapped as vineyard as deciduous fruit: trellised apples.
                kind = "grape" if tags.get("crop") == "grape" else "apple" if tags_key == "vineyard" else "nut"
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
    print(f"  roads {len(roads)} bridges {len(bridges)} (untagged crossings {unbridged}) creeks {len(creeks)} ponds {len(ponds)} orchards {len(orchards)} buildings {len(houses)} fences {len(fence_out)} power {len(power)}")
    places = [dict(p, x=round(p["x"]), y=round(p["y"]), z=round(float(surf.at(np.array([[p["x"], p["y"]]]))[0]))) for p in spots]
    return dict(names=names, kinds=KINDS, surfaces=surfaces, roads=roads, bridges=bridges, creeks=creeks, ponds=ponds, orchards=orchards, buildings=houses, fences=fence_out, power=power, places=places)
