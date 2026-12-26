"""Sentinel-2 surface reflectance (Copernicus, free and open) from the AWS COG archive.

Six two-month composites give the valley floor its colour through the year, and
the multi-date spectra separate pine, eucalypt, deciduous trees and pasture.
"""
import collections
import json
import os
from concurrent.futures import ThreadPoolExecutor

import numpy as np

import common as c

os.environ.update(AWS_NO_SIGN_REQUEST="YES", GDAL_DISABLE_READDIR_ON_OPEN="EMPTY_DIR", CPL_VSIL_CURL_ALLOWED_EXTENSIONS=".tif")
import rasterio  # noqa: E402
from rasterio.transform import from_origin  # noqa: E402
from rasterio.warp import Resampling, reproject  # noqa: E402
from scipy.ndimage import gaussian_filter  # noqa: E402

STAC = "https://earth-search.aws.element84.com/v1/search"
BANDS = ["blue", "green", "red", "rededge1", "rededge2", "nir", "swir16", "swir22"]
# Scene classification: vegetation, bare, water, unclassified. Cloud, shadow and snow are dropped.
CLEAR = [4, 5, 6, 7]
# Red, green and blue bands (665, 560, 490 nm) to linear sRGB under daylight. The
# bands are too narrow to use as display colours: this is exact for spectra of
# green canopy, dry grass and neutral grey, and mixes of the three.
TO_SRGB = np.array([[0.754, 0.408, -0.162], [-0.023, 0.791, 0.232], [-0.108, -0.344, 1.452]], np.float32)


# Linear sRGB of the things that cover this ground, from reflectance spectra.
GRASS_GREEN, GUM_GREEN, PINE_GREEN, STRAW = (np.array(v, np.float32) for v in (
    (0.0606, 0.0831, 0.0295), (0.0389, 0.0445, 0.0190), (0.0200, 0.0272, 0.0115), (0.2546, 0.1720, 0.0944)))
LUMA = np.array([0.2126, 0.7152, 0.0722], np.float32)


def srgb(bands):
    return np.maximum(np.tensordot(TO_SRGB, bands, 1), 0.0015)


def natural(rgb, green, share, trust):
    """Colour with the measured brightness and mostly the hue of its plant cover.

    Haze left in the visible bands reddens dark vegetation. The near infrared is
    barely touched by it, so share, the living fraction it gives, sets the hue."""
    seen = srgb(rgb)
    hue = share[None] * green + (1 - share[None]) * STRAW[:, None, None]
    y = np.tensordot(LUMA, seen, 1)
    hue *= (y / np.tensordot(LUMA, hue, 1))[None]
    return seen + (hue - seen) * trust[None]


def fill(bands, gaps, weight):
    """Replaces the cells in gaps with what lies around them, near cells first, by weight."""
    w = np.where(gaps, 0, weight)
    around = [gaussian_filter(w, s) for s in (2, 7)]
    out = bands.copy()
    for band in out:
        near, far = (gaussian_filter(band * w, s) for s in (2, 7))
        band[gaps] = ((near + 0.05 * far) / (around[0] + 0.05 * around[1]))[gaps]
    return out


def search(tile, start, end, max_cloud):
    path = c.CACHE / f"stac-{tile}-{start}-{end}-{max_cloud}.json"
    if not path.exists():
        lon, lat = c.to_lonlat(0, -1500)
        body = {
            "collections": ["sentinel-2-l2a"],
            "intersects": {"type": "Point", "coordinates": [float(lon), float(lat)]},
            "datetime": f"{start}T00:00:00Z/{end}T23:59:59Z",
            "query": {"eo:cloud_cover": {"lt": max_cloud}, "grid:code": {"eq": f"MGRS-{tile}"}},
            "limit": 250,
        }
        r = c.SESSION.post(STAC, json=body, timeout=60)
        r.raise_for_status()
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(json.dumps(r.json()["features"]))
    # A date can appear twice after reprocessing; keep the newest version.
    by_date = {}
    for item in json.loads(path.read_text()):
        by_date[item["properties"]["datetime"][:10]] = item
    return [by_date[d] for d in sorted(by_date)]


def _read(href, grid, resampling, dtype=np.float32):
    out = np.zeros((grid.height, grid.width), dtype)
    path = "/vsicurl/" + href
    with rasterio.open(path) as src:
        # The overview just finer than the target grid, or the full image.
        levels = [k for k, f in enumerate(src.overviews(1)) if f * src.res[0] <= grid.cell * 0.75]
    with rasterio.open(path, **({"overview_level": levels[-1]} if levels else {})) as src:
        reproject(
            rasterio.band(src, 1), out, dst_crs="EPSG:7855", resampling=resampling,
            dst_transform=from_origin(grid.x0 + c.E0, grid.y1 + c.N0, grid.cell, grid.cell),
        )
    return out


def scene(item, grid, bands=BANDS):
    """Reflectance (bands, h, w) and clear mask for one pass, cached on disk."""
    b = "_".join(str(int(v)) for v in (*grid.bounds(), grid.cell))
    path = c.CACHE / "s2" / f"{item['id']}-{b}-{len(bands)}.npz"
    if path.exists():
        z = np.load(path)
        return z["refl"].astype(np.float32) / 10000, z["clear"]
    assets = item["assets"]
    refl = np.stack([_read(assets[k]["href"], grid, Resampling.cubic if grid.cell <= 10 else Resampling.average) for k in bands])
    scl = _read(assets["scl"]["href"], grid, Resampling.nearest, np.uint8)
    # Every COG here already has the processing-baseline offset removed, including those
    # flagged earthsearch:boa_offset_applied=false (their NIR floor matches the others).
    path.parent.mkdir(parents=True, exist_ok=True)
    np.savez_compressed(path, refl=np.clip(refl, 0, 20000).astype(np.uint16), clear=np.isin(scl, CLEAR))
    return np.clip(refl, 0, 20000) / 10000, np.isin(scl, CLEAR)


def pick(items, per_bin):
    """The clearest passes in each two-month bin (Jan-Feb first)."""
    bins = collections.defaultdict(list)
    for item in items:
        bins[(int(item["properties"]["datetime"][5:7]) - 1) // 2].append(item)
    return {k: sorted(v, key=lambda i: i["properties"]["eo:cloud_cover"])[:per_bin] for k, v in sorted(bins.items())}


def topographic_correction(refl, item, height, cell, forest):
    """C-correction (Teillet 1982): remove slope shading so albedo is what is left.

    The renderer lights the terrain itself, so shading baked into the colour
    would be applied twice."""
    elev = np.radians(item["properties"]["view:sun_elevation"])
    azim = np.radians(item["properties"]["view:sun_azimuth"])
    gn, ge = np.gradient(height, cell)
    gn = -gn  # rows run south
    norm = np.sqrt(1 + ge**2 + gn**2)
    sun = np.array([np.sin(azim) * np.cos(elev), np.cos(azim) * np.cos(elev), np.sin(elev)])
    cos_i = (-ge * sun[0] - gn * sun[1] + sun[2]) / norm
    out = np.empty_like(refl)
    fit = forest & (cos_i > 0.1)
    for b in range(len(refl)):
        slope, intercept = np.polyfit(cos_i[fit][::7], refl[b][fit][::7], 1)
        k = max(intercept / slope, 0.05) if slope > 1e-6 else 1e6
        out[b] = refl[b] * np.clip((sun[2] + k) / (np.maximum(cos_i, 0.02) + k), 0.4, 2.5)
    return out, cos_i


def composites(grid, height, forest, tile="55HDV", start="2022-02-01", end="2026-12-26", per_bin=8):
    """Median reflectance per two-month bin, shape (6, bands, h, w), plus the newest clear pass."""
    path = c.CACHE / f"composites-{tile}-{start}-{end}-{per_bin}-{int(grid.cell)}.npz"
    if path.exists():
        z = np.load(path)
        return z["bins"], z["latest"], str(z["latest_id"])
    chosen = pick(search(tile, start, end, 8), per_bin)
    bins, newest = [], None
    for _, items in chosen.items():
        stack = []
        for item in items:
            refl, clear = scene(item, grid)
            refl, cos_i = topographic_correction(refl, item, height, grid.cell, forest)
            refl[:, ~(clear & (cos_i > 0.12))] = np.nan
            stack.append(refl)
            if clear.mean() > 0.995 and (newest is None or item["properties"]["datetime"] > newest[1]):
                newest = (refl, item["properties"]["datetime"], item["id"])
        bins.append(np.nanmedian(np.stack(stack), axis=0))
    bins = np.stack(bins)
    # Deep winter shade has no clear samples; borrow the year's median there.
    annual = np.nanmedian(bins, axis=0)
    bins = np.where(np.isfinite(bins), bins, annual).astype(np.float32)
    latest = np.where(np.isfinite(newest[0]), newest[0], annual).astype(np.float32)
    np.savez(path, bins=bins, latest=latest, latest_id=newest[2])
    return bins, latest, newest[2]


def wide_colour(grid, tiles, start="2023-11-01", end="2026-12-26", per_tile=5):
    """Summer true colour for the ranges beyond the core, median of the clearest passes."""
    acc = np.full((len(tiles), 3, grid.height, grid.width), np.nan, np.float32)
    for n, tile in enumerate(tiles):
        path = c.CACHE / f"stac-wide-{tile}-{start}-{end}.json"
        if not path.exists():
            body = {"collections": ["sentinel-2-l2a"], "datetime": f"{start}T00:00:00Z/{end}T23:59:59Z", "limit": 200,
                    "query": {"eo:cloud_cover": {"lt": 6}, "grid:code": {"eq": f"MGRS-{tile}"}}}
            r = c.SESSION.post(STAC, json=body, timeout=60)
            r.raise_for_status()
            path.write_text(json.dumps(r.json()["features"]))
        items = [i for i in json.loads(path.read_text()) if i["properties"]["datetime"][5:7] in ("11", "12", "01", "02")]
        # Rank on coverage too: the clearest passes are often slivers at the swath edge.
        items = sorted(items, key=lambda i: 3 * i["properties"]["eo:cloud_cover"] + i["properties"].get("s2:nodata_pixel_percentage", 0))[:per_tile]

        def one(item):
            refl = np.stack([_read(item["assets"][k]["href"], grid, Resampling.average) for k in ("red", "green", "blue")])
            scl = _read(item["assets"]["scl"]["href"], grid, Resampling.nearest, np.uint8)
            return np.where(np.isin(scl, CLEAR) & (refl.sum(0) > 0), refl / 10000, np.nan)

        with ThreadPoolExecutor(4) as pool:
            acc[n] = np.nanmedian(np.stack(list(pool.map(one, items))), axis=0)
        print("   ", tile, len(items), round(float(np.isfinite(acc[n, 0]).mean()), 3), flush=True)
    rgb = np.nanmedian(acc, axis=0)
    fill = np.array([0.045, 0.05, 0.03], np.float32)[:, None, None]
    return np.where(np.isfinite(rgb), rgb, fill).astype(np.float32)
