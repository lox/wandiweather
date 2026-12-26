"""Building footprints: Overture Maps (ODbL; merges OSM, Microsoft and Esri outlines)."""
import json

import cv2
import duckdb
import numpy as np
from shapely import affinity
from shapely.geometry import Point

import common as c

RELEASE = "2026-12-16.0"


def overture(bounds):
    """Footprints intersecting (lon0, lat0, lon1, lat1), as GeoJSON-like dicts."""
    path = c.CACHE / f"overture-{RELEASE}.json"
    if not path.exists():
        con = duckdb.connect()
        con.execute("INSTALL httpfs; LOAD httpfs; INSTALL spatial; LOAD spatial; SET s3_region='us-west-2';")
        lon0, lat0, lon1, lat1 = bounds
        rows = con.execute(
            f"""SELECT ST_AsGeoJSON(geometry), height, class, names.primary
                FROM read_parquet('s3://overturemaps-us-west-2/release/{RELEASE}/theme=buildings/type=building/*')
                WHERE bbox.xmin < {lon1} AND bbox.xmax > {lon0} AND bbox.ymin < {lat1} AND bbox.ymax > {lat0}"""
        ).fetchall()
        keys = ["geometry", "height", "class", "name"]
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(json.dumps([dict(zip(keys, r)) for r in rows]))
    items = json.loads(path.read_text())
    for item in items:
        item["geometry"] = json.loads(item["geometry"])
    return items


def wings(poly, cell=0.5, min_side=2.4, max_wings=4):
    """Split a footprint into rectangles aligned to its long axis, largest first,
    so L and T shaped houses get a ridge per wing."""
    box = np.asarray(poly.minimum_rotated_rectangle.exterior.coords)
    edges = np.diff(box, axis=0)
    e = edges[np.argmax(np.hypot(edges[:, 0], edges[:, 1]))]
    angle = float(np.arctan2(e[1], e[0]))
    centre = poly.centroid
    flat = affinity.rotate(poly, -angle, origin=centre, use_radians=True)
    x0, y0, x1, y1 = flat.bounds
    w, h = int(np.ceil((x1 - x0) / cell)), int(np.ceil((y1 - y0) / cell))
    mask = np.zeros((h, w), np.uint8)
    pts = ((np.asarray(flat.exterior.coords)[:, :2] - [x0, y0]) / cell - 0.5).round().astype(np.int32)
    cv2.fillPoly(mask, [pts], 1)
    total, out = mask.sum(), []
    for _ in range(max_wings):
        r = _largest_rectangle(mask)
        if r is None:
            break
        q0, r0, q1, r1 = r
        rw, rh = (q1 - q0) * cell, (r1 - r0) * cell
        if min(rw, rh) < min_side or (out and rw * rh < 0.07 * total * cell * cell):
            break
        mask[r0:r1, q0:q1] = 0
        c0 = affinity.rotate(Point(x0 + (q0 + q1) / 2 * cell, y0 + (r0 + r1) / 2 * cell), angle, origin=centre, use_radians=True)
        out.append((c0.x, c0.y, rw, rh, angle))
        if mask.sum() < 0.06 * total:
            break
    if not out:
        side = max(poly.area**0.5, 1.5)
        out = [(centre.x, centre.y, side, side, angle)]
    return out


def _largest_rectangle(mask):
    """Largest all-ones rectangle (histogram stack), as x0, y0, x1, y1."""
    h, w = mask.shape
    heights, best, area = np.zeros(w + 1, int), None, 0
    for r in range(h):
        heights[:w] = np.where(mask[r], heights[:w] + 1, 0)
        stack = []
        for q in range(w + 1):
            start = q
            while stack and stack[-1][1] >= heights[q]:
                start, tall = stack.pop()
                if tall * (q - start) > area:
                    area, best = tall * (q - start), (start, r - tall + 1, q, r + 1)
            stack.append((start, heights[q]))
    return best
