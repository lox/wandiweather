"""Roads, creeks, water, fences, orchards, power lines and named places.

OpenStreetMap (ODbL) supplies ways and places, Vicmap (CC BY 4.0) supplies
property boundaries, plantations and vegetation classes.
"""
import json

import numpy as np
from shapely import transform
from shapely.geometry import LineString, MultiPolygon, Point, Polygon, box, shape
from shapely.ops import linemerge, unary_union

import common as c

WFS = "https://opendata.maps.vic.gov.au/geoserver/ows"
OVERPASS = "https://overpass-api.de/api/interpreter"

# Formed width in metres by OSM highway class.
ROAD_WIDTH = {
    "primary": 7.4, "primary_link": 6.0, "secondary": 7.0, "secondary_link": 5.5, "tertiary": 6.4, "tertiary_link": 5.0,
    "unclassified": 5.4, "residential": 6.2, "living_street": 5.0, "service": 3.8, "track": 3.2, "construction": 5.0,
    "pedestrian": 3.0, "cycleway": 1.8, "footway": 1.5, "path": 1.1, "bridleway": 1.5, "steps": 1.5,
}
SEALED = {"asphalt", "paved", "concrete", "paving_stones", "sett", "chipseal"}
SURFACES = ["asphalt", "gravel", "dirt", "concrete", "wood"]


def lonlat_bounds(grid):
    x0, y0, x1, y1 = grid.bounds()
    lon0, lat0 = c.to_lonlat(x0, y0)
    lon1, lat1 = c.to_lonlat(x1, y1)
    return float(lon0), float(lat0), float(lon1), float(lat1)


def osm(grid):
    path = c.CACHE / "osm.json"
    if not path.exists():
        lon0, lat0, lon1, lat1 = lonlat_bounds(grid)
        query = f"[out:json][timeout:120];(nwr({lat0},{lon0},{lat1},{lon1}););out body geom qt;"
        r = c.SESSION.post(OVERPASS, data={"data": query}, timeout=180)
        r.raise_for_status()
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_bytes(r.content)
    return [e for e in json.loads(path.read_bytes())["elements"] if e.get("tags")]


def vicmap(layer, grid):
    lon0, lat0, lon1, lat1 = lonlat_bounds(grid)
    data = c.fetch(WFS, suffix=".json", params=dict(
        service="WFS", version="2.0.0", request="GetFeature", outputFormat="application/json", srsName="EPSG:4326",
        typeNames=f"open-data-platform:{layer}", bbox=f"{lat0},{lon0},{lat1},{lon1},urn:ogc:def:crs:EPSG::4326", count=20000))
    return [(f["properties"], to_local_geom(shape(f["geometry"]))) for f in json.loads(data)["features"] if f["geometry"]]


def to_local_geom(geom):
    return transform(geom, lambda p: np.column_stack(c.to_local(p[:, 0], p[:, 1])))


def way_points(e):
    return np.column_stack(c.to_local(np.array([p["lon"] for p in e["geometry"]]), np.array([p["lat"] for p in e["geometry"]])))


def polygons(e):
    """Closed ways and multipolygon relations as shapely polygons."""
    if e["type"] == "way" and len(e.get("geometry", [])) > 3 and e["geometry"][0] == e["geometry"][-1]:
        return [Polygon(way_points(e)).buffer(0)]
    if e["type"] == "relation":
        rings = {"outer": [], "inner": []}
        for m in e["members"]:
            if m["type"] == "way" and m.get("geometry") and m.get("role") in rings:
                rings[m["role"]].append(LineString(way_points(m)))
        outer = [Polygon(r) for r in _closed(rings["outer"])]
        inner = unary_union([Polygon(r) for r in _closed(rings["inner"])]) if rings["inner"] else None
        return [(p.buffer(0) - inner if inner is not None else p.buffer(0)) for p in outer]
    return []


def _closed(lines):
    merged = linemerge(lines) if len(lines) > 1 else lines[0] if lines else None
    if merged is None:
        return []
    parts = [merged] if merged.geom_type == "LineString" else list(merged.geoms)
    return [np.asarray(p.coords) for p in parts if len(p.coords) > 3 and p.is_ring]


def roads(elements):
    out = []
    for e in elements:
        t = e["tags"]
        kind = t.get("highway")
        if e["type"] != "way" or kind not in ROAD_WIDTH or len(e.get("geometry", [])) < 2 or t.get("area") == "yes":
            continue
        surface = t.get("surface")
        if surface in SEALED or (surface is None and kind in ("primary", "secondary", "tertiary", "residential", "living_street", "primary_link", "tertiary_link", "secondary_link", "pedestrian")):
            s = "concrete" if surface == "concrete" else "asphalt"
        elif surface == "wood":
            s = "wood"
        elif surface in ("gravel", "compacted", "fine_gravel") or kind in ("unclassified", "service", "cycleway", "footway"):
            s = "gravel"
        else:
            s = "dirt"
        width = ROAD_WIDTH[kind]
        try:
            width = float(t.get("width", width))
        except ValueError:
            pass
        out.append(dict(pts=way_points(e), kind=kind, surface=s, width=min(width, 12), name=t.get("name"), bridge=bool(t.get("bridge")),
                        suspension=t.get("bridge:structure") == "suspension" or "Swing Bridge" in t.get("name", ""), known=surface is not None))
    # A bridge mapped without a surface has that of the road it carries.
    for b in out:
        if b["bridge"] and not b["known"]:
            joined = [r for r in out if r["known"] and not r["bridge"] and min(np.hypot(*(p - q)) for p in r["pts"][[0, -1]] for q in b["pts"][[0, -1]]) < 1]
            if joined:
                b["surface"] = joined[0]["surface"]
    return out


def streams(elements, names):
    """Named creeks as mapped, each way drawn downstream."""
    out = {name: [] for name in names}
    for e in elements:
        name = e["tags"].get("name", "").upper()
        if e["type"] == "way" and e["tags"].get("waterway") in ("river", "stream") and name in out:
            out[name].append(way_points(e))
    assert all(out.values()), f"OSM has no creek named {', '.join(name for name in names if not out[name])}"
    return out


def water(elements):
    out = []
    for e in elements:
        t = e["tags"]
        if t.get("natural") == "water" or t.get("landuse") == "reservoir" or t.get("leisure") == "swimming_pool":
            pool = t.get("leisure") == "swimming_pool"
            if t.get("water") == "river":
                continue
            out += [dict(poly=p, pool=pool) for p in polygons(e) if p.area > 20]
    return out


def areas(elements, key, values):
    return [(e["tags"], p) for e in elements if e["tags"].get(key) in values for p in polygons(e) if not p.is_empty]


# Beside the Nightingale Bros shop. Photographs and the newest satellite passes show mown grass
# where OSM still has the end of an orchard.
SHOP_LAWN = Polygon([(-326, -791), (-262, -791), (-262, -733), (-326, -733)])


# Mown ground that no map shows as such: round 5 Acres, the Nightingale Bros shop, the pub, the
# school, the hall and the old library, and about the bandstand, the gate and the playground in
# Alpine Park.
GROUNDS = [
    box(-181, 1331, -131, 1400), box(-326, -870, -252, -733), box(212, 158, 262, 212), box(246, 1166, 302, 1236), box(94, 1307, 133, 1342), box(142, 1161, 168, 1187),
    box(-246, 1484, -196, 1532), box(-174, 1460, -118, 1488), box(-66, 1538, -36, 1594),
]


def mown(elements):
    """Where people keep any grass short: parks, sports grounds and the like."""
    kinds = {"leisure": {"park", "pitch", "golf_course", "garden", "playground"}, "landuse": {"recreation_ground", "cemetery", "grass"}, "tourism": {"camp_site", "caravan_site"}}
    return [p for key, values in kinds.items() for _, p in areas(elements, key, values)]


def lawns(elements):
    """Mown grass that the maps and the canopy survey have as something else: that lawn, and
    the ground where a hedge maze grew until it closed in 2019."""
    return [SHOP_LAWN, *(p for _, p in areas(elements, "attraction", {"maze"}))]


def fences(grid, road_list, built):
    """Boundary fences: property edges, merged so a shared edge is fenced once.

    These follow surveyed boundaries but the fence itself is inferred."""
    parcels = [g for _, g in vicmap("property_view", grid)]
    seen, segments = set(), []
    for geom in parcels:
        for poly in geom.geoms if isinstance(geom, MultiPolygon) else [geom]:
            pts = np.round(np.asarray(poly.exterior.coords)[:, :2], 1)
            for a, b in zip(pts[:-1], pts[1:]):
                key = tuple(sorted([tuple(a), tuple(b)]))
                if key not in seen and not np.allclose(a, b):
                    seen.add(key)
                    segments.append(LineString([a, b]))
    merged = linemerge(segments)
    lines = list(merged.geoms) if merged.geom_type != "LineString" else [merged]
    ways = unary_union([LineString(r["pts"]).buffer(r["width"] / 2 + 1.2, cap_style="flat") for r in road_list])
    out = []
    for line in lines:
        rest = line.difference(ways).difference(built)
        for part in rest.geoms if hasattr(rest, "geoms") else [rest]:
            if part.geom_type == "LineString" and part.length > 12:
                out.append(np.asarray(part.simplify(0.3).coords))
    return out


def power(elements):
    return [dict(pts=way_points(e), voltage=e["tags"].get("voltage")) for e in elements
            if e["tags"].get("power") in ("line", "minor_line") and e["type"] == "way"]


PLACES = {
    # name in OSM: (label, kind)
    "Wandiligong": ("Wandiligong", "village"), "Bright": ("Bright", "village"), "Freeburgh": ("Freeburgh", "village"), "Germantown": ("Germantown", "village"),
    "Wandi Pub": ("Wandi Pub", "place"), "Chinese bridge": ("Chinese Swing Bridge", "place"), "Chinese Pavilion": ("Chinese Pavilion", "place"),
    "Alpine Park": ("Alpine Park", "place"), "Wandiligong Maze and Cafe": ("5 Acres", "place"),
    "The Adit": ("The Adit", "place"), "Mystic Hill": ("Mystic launch", "peak"), "Clear Spot Lookout": ("Clear Spot", "peak"),
    "Lyrebird Peak": ("Lyrebird Peak", "peak"), "Eagle Peak": ("Eagle Peak", "peak"), "Mount Ebenezer": ("Mt Ebenezer", "peak"),
    "Demon Ridge": ("Demon Ridge", "peak"), "Huggins Lookout": ("Huggins Lookout", "peak"), "Mystic Flight Park": ("Flight Park landing", "place"),
    "Nightingales Alpine Product": ("Nightingale Bros", "place"),
    "Bright Battery": ("State Battery", "place"), "Mystic MTB Park": ("Mystic Bike Park", "place"),
}
# Landmarks that OSM does not name, or names in the middle of their grounds: label, east and north.
UNNAMED = [("Primary School", 280, 1195), ("Manchester Unity Hall", 103, 1322), ("Old library", 159, 1173), ("Water wheel", -324, 1342)]


def places(elements):
    out, seen = [], set()
    for e in elements:
        name = e["tags"].get("name")
        if name not in PLACES or name in seen:
            continue
        if name == "Mystic Flight Park" and e["tags"].get("leisure") != "park":
            continue
        if e["type"] == "node":
            p = Point(*[float(v) for v in c.to_local(e["lon"], e["lat"])])
        elif e.get("geometry"):
            p = LineString(way_points(e)).centroid
        else:
            b = e["bounds"]
            p = Point(*[float(v) for v in c.to_local((b["minlon"] + b["maxlon"]) / 2, (b["minlat"] + b["maxlat"]) / 2)])
        seen.add(name)
        out.append((*PLACES[name], p.x, p.y))
    return out + [(name, "place", x, y) for name, x, y in UNNAMED]


def raster_mask(polys, grid):
    from rasterio.features import rasterize

    polys = [p for p in polys if not p.is_empty]
    if not polys:
        return np.zeros((grid.height, grid.width), bool)
    return rasterize(polys, out_shape=(grid.height, grid.width), transform=grid.transform(), fill=0, default_value=1, dtype=np.uint8).astype(bool)
