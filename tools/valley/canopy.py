"""Canopy height at ~1 m: Meta / WRI High Resolution Canopy Height Maps v2 (CC BY 4.0).

The heights are read by a model from satellite photos, which are years old and
not all from the same year.
"""
import datetime
import json
import os

import numpy as np

import common as c
import vectors

os.environ.update(
    AWS_NO_SIGN_REQUEST="YES",
    CPL_VSIL_CURL_ALLOWED_EXTENSIONS=".tif",
    GDAL_DISABLE_READDIR_ON_OPEN="EMPTY_DIR",
    GDAL_HTTP_MERGE_CONSECUTIVE_RANGES="YES",
    GDAL_HTTP_MULTIPLEX="YES",
    GDAL_NUM_THREADS="ALL_CPUS",
)
import rasterio  # noqa: E402
import rasterio.windows  # noqa: E402
from rasterio.enums import Resampling  # noqa: E402
from rasterio.transform import from_origin  # noqa: E402
from rasterio.warp import reproject  # noqa: E402
from shapely.geometry import shape  # noqa: E402

CHM = "https://dataforgood-fb-data.s3.amazonaws.com/forests/v2/global/dinov3_global_chm_v2_ml3"


def quadkeys(grid, z=10):
    x0, y0, x1, y1 = grid.bounds()
    lon, lat = c.to_lonlat(np.array([x0, x1, x0, x1]), np.array([y0, y0, y1, y1]))
    px, py = c.mercator_px(lon, lat, z)
    for ty in range(int(py.min() // 256), int(py.max() // 256) + 1):
        for tx in range(int(px.min() // 256), int(px.max() // 256) + 1):
            yield "".join(str((tx >> i & 1) + 2 * (ty >> i & 1)) for i in range(z - 1, -1, -1))


def sample(grid, resampling=Resampling.bilinear):
    """Canopy height in metres on a local grid, cached because the source is large."""
    b = "_".join(str(int(v)) for v in (*grid.bounds(), round(grid.cell * 100)))
    path = c.CACHE / f"chm-{b}-{resampling.name}.npy"
    if path.exists():
        return np.load(path)

    # Copy the window out of every source tile first: resampling tiles one at a
    # time leaves a seam of zeros where they meet.
    x0, y0, x1, y1 = grid.bounds()
    mx, my = c.local_to_merc(np.array([x0, x1, x0, x1]), np.array([y0, y0, y1, y1]))
    mosaic = None
    for key in quadkeys(grid):
        with rasterio.open(f"/vsicurl/{CHM}/chm/{key}.tif") as src:
            t = src.transform
            if mosaic is None:
                col0, row0 = int((mx.min() - t.c) / t.a) - 8, int((my.max() - t.f) / t.e) - 8
                cols, rows = int((mx.max() - mx.min()) / t.a) + 16, int((my.min() - my.max()) / t.e) + 16
                origin = (t.c + col0 * t.a, t.f + row0 * t.e, t.a)
                mosaic = np.zeros((rows, cols), np.uint8)
            oc, orow = round((t.c - origin[0]) / t.a), round((t.f - origin[1]) / t.e)
            c0, r0 = max(0, oc), max(0, orow)
            c1, r1 = min(cols, oc + src.width), min(rows, orow + src.height)
            if c1 > c0 and r1 > r0:
                window = rasterio.windows.Window(c0 - oc, r0 - orow, c1 - c0, r1 - r0)
                mosaic[r0:r1, c0:c1] = src.read(1, window=window)
    out = np.zeros((grid.height, grid.width), np.float32)
    reproject(
        mosaic, out, src_crs="EPSG:3857", dst_crs="EPSG:7855", resampling=resampling, num_threads=4,
        src_transform=from_origin(origin[0], origin[1], origin[2], origin[2]),
        dst_transform=from_origin(grid.x0 + c.E0, grid.y1 + c.N0, grid.cell, grid.cell),
    )
    path.parent.mkdir(parents=True, exist_ok=True)
    np.save(path, out)
    return out


def age(grid, day):
    """Years from the photo behind each cell to a given day."""
    years = np.zeros((grid.height, grid.width), np.float32)
    for key in quadkeys(grid):
        for photo in json.loads(c.fetch(f"{CHM}/metadata/{key}.geojson"))["features"]:
            taken = datetime.date.fromisoformat(photo["properties"]["acq_date"])
            years[vectors.raster_mask([vectors.to_local_geom(shape(photo["geometry"]))], grid)] = (day - taken).days / 365.25
    return years
