"""Shared projection, download and raster helpers for the valley data pipeline.

Everything is resampled into one local frame: metres east (x) and north (y) of
ORIGIN in MGA zone 55 (EPSG:7855, GDA2020). Heights are metres AHD.
"""
import hashlib
import json
import math
import pathlib
import time
from concurrent.futures import ThreadPoolExecutor

import numpy as np
import requests
from pyproj import Transformer

CACHE = pathlib.Path.home() / "geo" / "cache"
OUT = pathlib.Path(__file__).resolve().parents[2] / "internal" / "valley" / "web" / "model"

# Middle of the valley floor between Bright and the head of Morses Creek.
ORIGIN_LAT, ORIGIN_LON = -36.7800, 146.9800

_to_mga = Transformer.from_crs("EPSG:4326", "EPSG:7855", always_xy=True)
_from_mga = Transformer.from_crs("EPSG:7855", "EPSG:4326", always_xy=True)
_mga_to_merc = Transformer.from_crs("EPSG:7855", "EPSG:3857", always_xy=True)
E0, N0 = (round(v) for v in _to_mga.transform(ORIGIN_LON, ORIGIN_LAT))

SESSION = requests.Session()
SESSION.headers["User-Agent"] = "wandiweather-valley-pipeline (+https://github.com/lox/wandiweather)"


def to_local(lon, lat):
    """WGS84 lon/lat to local metres east, north."""
    e, n = _to_mga.transform(lon, lat)
    return np.asarray(e) - E0, np.asarray(n) - N0


def to_lonlat(x, y):
    return _from_mga.transform(np.asarray(x) + E0, np.asarray(y) + N0)


def local_to_merc(x, y):
    return _mga_to_merc.transform(np.asarray(x) + E0, np.asarray(y) + N0)


def fetch(url, *, params=None, suffix="", tries=5, ok404=False):
    """GET with an on-disk cache. Returns bytes, or None for an allowed 404."""
    key = hashlib.sha256((url + json.dumps(params or {}, sort_keys=True)).encode()).hexdigest()[:32]
    path = CACHE / "http" / key[:2] / (key + suffix)
    if path.exists():
        data = path.read_bytes()
        return data or None
    for attempt in range(tries):
        try:
            r = SESSION.get(url, params=params, timeout=120)
            if r.status_code == 404 and ok404:
                data = b""
                break
            r.raise_for_status()
            data = r.content
            break
        except requests.RequestException:
            if attempt == tries - 1:
                raise
            time.sleep(2**attempt)
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp = path.with_suffix(".tmp")
    tmp.write_bytes(data)
    tmp.rename(path)
    return data or None


def fetch_all(jobs, workers=12):
    with ThreadPoolExecutor(workers) as pool:
        return list(pool.map(lambda j: fetch(**j), jobs))


class Grid:
    """A north-up raster in the local frame. Row 0 is the northern edge and
    samples sit at cell centres."""

    def __init__(self, x0, y1, cell, width, height):
        self.x0, self.y1, self.cell = float(x0), float(y1), float(cell)
        self.width, self.height = int(width), int(height)

    @classmethod
    def around(cls, x0, y0, x1, y1, cell):
        return cls(x0, y1, cell, round((x1 - x0) / cell), round((y1 - y0) / cell))

    def centres(self):
        x = self.x0 + (np.arange(self.width) + 0.5) * self.cell
        y = self.y1 - (np.arange(self.height) + 0.5) * self.cell
        return np.meshgrid(x, y)

    def rowcol(self, x, y):
        return (self.y1 - np.asarray(y)) / self.cell - 0.5, (np.asarray(x) - self.x0) / self.cell - 0.5

    def bounds(self):
        return (self.x0, self.y1 - self.height * self.cell, self.x0 + self.width * self.cell, self.y1)

    def transform(self):
        """Affine transform for rasterio, in local metres."""
        from rasterio.transform import from_origin

        return from_origin(self.x0, self.y1, self.cell, self.cell)

    def meta(self):
        return {"x0": self.x0, "y1": self.y1, "cell": self.cell, "width": self.width, "height": self.height}


def mercator_px(lon, lat, z, tile=256):
    n = 2.0**z * tile
    x = (np.asarray(lon) + 180) / 360 * n
    s = np.sin(np.radians(np.asarray(lat)))
    return x, (0.5 - np.log((1 + s) / (1 - s)) / (4 * math.pi)) * n
