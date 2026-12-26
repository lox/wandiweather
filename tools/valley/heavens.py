"""Star catalogue, Milky Way and Moon, and how much sky the ridges hide."""
import gzip
from io import BytesIO

import cv2
import numpy as np
from numba import njit, prange
from PIL import Image

import common as c
import pack

BSC = "http://tdc-www.harvard.edu/catalogs/bsc5.dat.gz"  # Yale Bright Star Catalogue, 5th ed.
MILKY_WAY = "https://svs.gsfc.nasa.gov/vis/a000000/a004800/a004851/milkyway_2020_4k_print.jpg"  # NASA/Goddard SVS
MOON = "https://svs.gsfc.nasa.gov/vis/a000000/a004700/a004720/lroc_color_poles_1k.jpg"  # NASA/LRO

# Effective earth radius with standard refraction (k = 0.13).
R_EFF = 6371000 / (1 - 0.13)


def stars():
    rows = []
    for line in gzip.decompress(c.fetch(BSC, suffix=".gz")).decode("latin1").splitlines():
        ra, dec, mag, bv = line[75:83], line[83:90], line[102:107].strip(), line[109:114].strip()
        if not ra.strip() or not mag:
            continue
        hours = int(ra[:2]) + int(ra[2:4]) / 60 + float(ra[4:]) / 3600
        degrees = (int(dec[1:3]) + int(dec[3:5]) / 60 + int(dec[5:7]) / 3600) * (-1 if dec[0] == "-" else 1)
        if float(mag) <= 6.3:
            rows.append((float(mag), hours * 15, degrees, float(bv) if bv else 0.6))
    rows.sort()
    a = np.array(rows)
    out = np.zeros((len(a), 4), np.uint16)
    out[:, 0] = np.round(a[:, 1] / 360 * 65535)
    out[:, 1] = np.round((a[:, 2] + 90) / 180 * 65535)
    out[:, 2] = np.round((a[:, 0] + 2) * 1000)
    out[:, 3] = np.round((np.clip(a[:, 3], -0.4, 2.0) + 1) * 1000)
    pack.write("stars.bin.gz", out.astype("<u2").tobytes())
    return len(a)


def images():
    # The whole sky on Lambert's equal-area map, around the south celestial pole. That is
    # always up here, and an ordinary map would stretch into spokes about it.
    size = 1024
    y, x = (np.mgrid[:size, :size] + 0.5) * 4 / size - 2
    dec = np.arcsin(np.minimum((x * x + y * y) / 2 - 1, 1))
    wide = np.asarray(Image.open(BytesIO(c.fetch(MILKY_WAY, suffix=".jpg"))).convert("RGB").resize((2048, 1024), Image.LANCZOS))
    col, row = (0.5 - np.arctan2(y, x) / (2 * np.pi)) * 2048 - 0.5, (0.5 - dec / np.pi) * 1024 - 0.5
    sky = Image.fromarray(cv2.remap(wide, col.astype(np.float32), row.astype(np.float32), cv2.INTER_LINEAR, borderMode=cv2.BORDER_WRAP))
    moon = Image.open(BytesIO(c.fetch(MOON, suffix=".jpg"))).convert("RGB").resize((512, 256), Image.LANCZOS)
    for name, im, q in (("milkyway.webp", sky, 85), ("moon.webp", moon, 75)):
        buf = BytesIO()
        im.save(buf, "WEBP", quality=q, method=6)
        pack.write(name, buf.getvalue())


@njit(cache=True)
def _bilinear(h, x0, y1, cell, x, y):
    q, r = (x - x0) / cell - 0.5, (y1 - y) / cell - 0.5
    i, j = int(np.floor(r)), int(np.floor(q))
    if i < 0 or j < 0 or i + 1 >= h.shape[0] or j + 1 >= h.shape[1]:
        return -1e9
    fr, fq = r - i, q - j
    return (h[i, j] * (1 - fq) + h[i, j + 1] * fq) * (1 - fr) + (h[i + 1, j] * (1 - fq) + h[i + 1, j + 1] * fq) * fr


@njit(cache=True)
def _skyline(core, cg, mid, mg, far, fg, x, y, eye, bearings):
    """Elevation angle (radians) of the skyline along each bearing."""
    out = np.empty(len(bearings), np.float32)
    for k in range(len(bearings)):
        s, co = np.sin(bearings[k]), np.cos(bearings[k])
        best, d = -0.2, 15.0
        while d < 110000:
            px, py = x + s * d, y + co * d
            h = _bilinear(core, cg[0], cg[1], cg[2], px, py)
            if h < -1e8:
                h = _bilinear(mid, mg[0], mg[1], mg[2], px, py)
            if h < -1e8:
                h = _bilinear(far, fg[0], fg[1], fg[2], px, py)
            if h < -1e8:
                break
            t = (h - eye) / d - d / (2 * R_EFF)
            if t > best:
                best = t
            d += max(6.0, d * 0.006)
        out[k] = np.arctan(best)
    return out


@njit(cache=True, parallel=True)
def _sky_view(core, cg, mid, mg, far, fg, step, n):
    """Share of the sky hemisphere (cosine weighted, on the level) not hidden by terrain."""
    rows, cols = core.shape[0] // step, core.shape[1] // step
    out = np.empty((rows, cols), np.float32)
    bearings = np.arange(n) * 2 * np.pi / n
    for i in prange(rows):
        for j in range(cols):
            x = cg[0] + (j + 0.5) * step * cg[2]
            y = cg[1] - (i + 0.5) * step * cg[2]
            eye = _bilinear(core, cg[0], cg[1], cg[2], x, y) + 1.5
            total = 0.0
            for b in _skyline(core, cg, mid, mg, far, fg, x, y, eye, bearings):
                total += np.cos(max(b, 0.0)) ** 2
            out[i, j] = total / n
    return out


def _spec(grid):
    return np.array([grid.x0, grid.y1, grid.cell])


def sky_view(core, mid, far, grids):
    return _sky_view(core, _spec(grids[0]), mid, _spec(grids[1]), far, _spec(grids[2]), 2, 24)
