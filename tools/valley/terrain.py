"""Vicmap Elevation 10 m DEM (CC BY 4.0), read from its LERC tile cache."""
from io import BytesIO

import lerc
import numpy as np
from PIL import Image
from scipy.ndimage import map_coordinates

import common as c

DEM = "https://tiles-ap1.arcgis.com/P744lA0wf4LlBZ84/arcgis/rest/services/Vicmap_10m_DEM/ImageServer/tile/{z}/{y}/{x}"


def decode(data):
    if not data:
        return None
    result = lerc.decode(data)
    arr = np.asarray(result[1], dtype=np.float32)
    mask = result[2]
    if mask is not None:
        arr = np.where(np.asarray(mask, dtype=bool), arr, np.nan)
    return arr


def sample(grid, z):
    """Resample DEM tiles at zoom z onto a local grid (cubic, NaN where absent)."""
    x, y = grid.centres()
    lon, lat = c.to_lonlat(x.ravel(), y.ravel())
    px, py = c.mercator_px(lon, lat, z)
    tx0, tx1 = int(px.min() // 256) - 1, int(px.max() // 256) + 1
    ty0, ty1 = int(py.min() // 256) - 1, int(py.max() // 256) + 1
    keys = [(tx, ty) for ty in range(ty0, ty1 + 1) for tx in range(tx0, tx1 + 1)]
    tiles = c.fetch_all([dict(url=DEM.format(z=z, y=ty, x=tx), ok404=True, suffix=".lerc") for tx, ty in keys])
    mosaic = np.full(((ty1 - ty0 + 1) * 256, (tx1 - tx0 + 1) * 256), np.nan, np.float32)
    for (tx, ty), data in zip(keys, tiles):
        arr = decode(data)
        if arr is None:
            continue
        # LERC elevation tiles are 257 samples wide, sharing their last edge.
        r, q = (ty - ty0) * 256, (tx - tx0) * 256
        mosaic[r : r + 256, q : q + 256] = arr[:256, :256]
    offset = 0.0 if decode(next(t for t in tiles if t)).shape[0] == 257 else 0.5
    rows, cols = py - ty0 * 256 - offset, px - tx0 * 256 - offset
    holes = ~np.isfinite(mosaic)
    out = map_coordinates(np.where(holes, 0, mosaic), [rows, cols], order=3, mode="nearest", output=np.float32)
    if holes.any():
        missing = map_coordinates(holes.astype(np.float32), [rows, cols], order=1, mode="nearest") > 0.01
        out[missing] = np.nan
    return out.reshape(grid.height, grid.width)


SRTM = "https://elevation-tiles-prod.s3.amazonaws.com/terrarium/{z}/{x}/{y}.png"


def sample_srtm(grid, z=9):
    """SRTM and Geoscience Australia heights from the AWS terrain tiles, for ranges beyond Victoria."""
    x, y = grid.centres()
    lon, lat = c.to_lonlat(x.ravel(), y.ravel())
    px, py = c.mercator_px(lon, lat, z)
    tx0, tx1, ty0, ty1 = int(px.min() // 256), int(px.max() // 256), int(py.min() // 256), int(py.max() // 256)
    mosaic = np.zeros(((ty1 - ty0 + 1) * 256, (tx1 - tx0 + 1) * 256), np.float32)
    for ty in range(ty0, ty1 + 1):
        for tx in range(tx0, tx1 + 1):
            rgb = np.asarray(Image.open(BytesIO(c.fetch(SRTM.format(z=z, x=tx, y=ty), suffix=".png"))).convert("RGB"), np.float32)
            mosaic[(ty - ty0) * 256 : (ty - ty0 + 1) * 256, (tx - tx0) * 256 : (tx - tx0 + 1) * 256] = rgb @ np.array([256, 1, 1 / 256], np.float32) - 32768
    out = map_coordinates(mosaic, [py - ty0 * 256 - 0.5, px - tx0 * 256 - 0.5], order=1, mode="nearest")
    return out.reshape(grid.height, grid.width)
