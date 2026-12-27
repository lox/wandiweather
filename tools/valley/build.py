"""Build the valley model's data files from open sources.

    uv run --python 3.13 --with-requirements tools/valley/requirements.txt \\
        python -I tools/valley/build.py [step ...]

Steps: terrain colour wide cover features trees textures signs heavens. Downloads are
cached in ~/geo/cache, so a rebuild only repeats the processing.
"""
import datetime
import functools
import json
import pathlib
import sys
import warnings

sys.path.insert(0, str(pathlib.Path(__file__).resolve().parent))

import numpy as np  # noqa: E402

import common as c  # noqa: E402
import pack  # noqa: E402

warnings.filterwarnings("ignore", category=RuntimeWarning)

CORE = c.Grid.around(-5120, -10240, 5120, 7680, 10)
FINE = c.Grid.around(-5120, -10240, 5120, 7680, 1)
MID = c.Grid.around(-30720, -31720, 30720, 29720, 40)
FAR = c.Grid.around(-122880, -124000, 122880, 121760, 240)


def cached(name, fn):
    path = c.CACHE / "steps" / f"{name}.npy"
    if not path.exists():
        path.parent.mkdir(parents=True, exist_ok=True)
        np.save(path, fn())
    return np.load(path)


def dem_core():
    import terrain

    return cached("dem-core", lambda: terrain.sample(CORE, 15))


def step_terrain():
    import terrain

    meta = {}
    core = dem_core()
    meta["core"] = {**CORE.meta(), **pack.heights("terrain-core.bin.gz", core, 200.0, 0.02)}
    mid = cached("dem-mid", lambda: terrain.sample(MID, 12))
    meta["mid"] = {**MID.meta(), **pack.heights("terrain-mid.bin.gz", mid, 0.0, 0.1)}
    far = cached("dem-far", lambda: terrain.sample(FAR, 10))
    holes = ~np.isfinite(far)
    if holes.any():
        far = np.where(holes, cached("dem-far-srtm", lambda: terrain.sample_srtm(FAR)), far)
    meta["far"] = {**FAR.meta(), **pack.heights("terrain-far.bin.gz", np.maximum(far, 0), 0.0, 0.5)}
    print("  far cells filled from SRTM:", round(float(holes.mean()), 3))
    return {"terrain": meta}


def canopy_stats():
    import canopy

    chm = canopy.sample(FINE)
    b = chm.reshape(CORE.height, 10, CORE.width, 10)
    mean = b.mean((1, 3))
    cover = (b > 3).mean((1, 3))
    top = np.stack([np.percentile(b[r], 90, axis=(0, 2)) for r in range(CORE.height)])
    return np.stack([mean, cover, top]).astype(np.float32)


@functools.cache
def core_layers():
    import sentinel

    stats = cached("canopy-stats", canopy_stats)
    bins, latest, latest_id = sentinel.composites(CORE, dem_core(), stats[1] > 0.8)
    return stats, bins, latest, latest_id


def classes(today=True):
    """What grows where, as it is kept today or as the canopy survey found it."""
    import landcover
    import vectors

    stats, bins, latest, _ = core_layers()
    kinds, aux = landcover.classify(CORE, bins, latest, dem_core(), stats[0], stats[1], vectors.osm(CORE))
    if today:
        mown = (kinds == landcover.GRASS) & vectors.raster_mask(vectors.mown(vectors.osm(CORE)), CORE)
        kinds[mown | lawns(CORE) | vectors.raster_mask(vectors.GROUNDS, CORE)] = landcover.GARDEN
    return kinds, aux


def lawns(grid):
    import vectors

    return vectors.raster_mask(vectors.lawns(vectors.osm(CORE)), grid)


@functools.cache
def roofs():
    import landcover
    import vectors

    _, bins, latest, _ = core_layers()
    return landcover.roofs(CORE, [(bins[0] + bins[5]) / 2, latest], vectors.osm(CORE))


def step_colour():
    import landcover as lc
    import sentinel
    from scipy.ndimage import gaussian_filter

    stats, bins, latest, latest_id = core_layers()
    kinds, aux = classes()
    # The viewer draws its own buildings and shadows. What the satellite saw of the real
    # ones would lie beside them on the ground, blurred and a little out of place.
    roof = roofs()

    def bare(bands):
        return sentinel.fill(bands, roof | lc.shaded(bands, kinds, stats[1], roof), 1.03 - stats[1])

    bins, latest = [bare(b) for b in bins], bare(latest)
    summer = (bins[0] + bins[5]) / 2
    # Evergreens keep their high-sun colour all year: low winter sun fills the canopy and
    # steep slopes with shadow, and the leaves themselves barely change.
    gn, ge = np.gradient(dem_core(), 10)
    steep = np.clip((np.hypot(gn, ge) - 0.12) / 0.12, 0, 1)
    evergreen = np.isin(kinds, (lc.PINE, lc.DRY_FOREST, lc.DAMP_FOREST)) | ((kinds == lc.RIPARIAN) & (aux["deciduous"] < 0.1))
    hold = np.clip(gaussian_filter(evergreen.astype(np.float32), 0.8) * 1.3, 0, 1)
    hold = np.maximum(hold, steep * 0.75)
    gums = np.isin(kinds, (lc.DRY_FOREST, lc.DAMP_FOREST, lc.RIPARIAN))
    green = np.where(gums, sentinel.GUM_GREEN[:, None, None], np.where(kinds == lc.PINE, sentinel.PINE_GREEN[:, None, None], sentinel.GRASS_GREEN[:, None, None]))
    trees = gums | np.isin(kinds, (lc.PINE, lc.EXOTIC))

    def colour(bands):
        index = lc.ndvi(bands)
        share = np.where(trees, np.clip((index - 0.3) / 0.35, 0, 1), np.clip((index - 0.15) / 0.6, 0, 1))
        # Bare ground and roofs keep the colour they were measured with.
        return sentinel.natural(bands[[2, 1, 0]], green, share, 0.75 * np.clip((index - 0.2) / 0.25, 0, 1))

    for k in range(6):
        pack.albedo_webp(f"albedo-{k}.webp", colour(bins[k] * (1 - hold) + summer * hold), quality=82)
    # Clearing since the composites were taken shows up in the newest pass.
    pack.albedo_webp("albedo-latest.webp", colour(latest), quality=84)
    return {"albedo": {**CORE.meta(), "peak": 0.5, "seasons": [f"albedo-{k}.webp" for k in range(6)], "latest": "albedo-latest.webp",
                       "latestDate": latest_id.split("_")[2]}}


def step_far_colour():
    import sentinel

    out = {}
    for name, grid, tiles in (("mid", MID, ["55HDV", "55HEV"]), ("far", FAR, ["55HCA", "55HDA", "55HEA", "55HFA", "55HCV", "55HDV", "55HEV", "55HFV", "55HCU", "55HDU", "55HEU", "55HFU"])):
        rgb = cached(f"colour-{name}", lambda: sentinel.wide_colour(grid, tiles))
        # These ranges are nearly all gum forest, told from pasture by how dark it is.
        forest = np.clip((0.062 - rgb[1]) / 0.02, 0, 1)
        pack.albedo_webp(f"albedo-{name}.webp", sentinel.natural(rgb, sentinel.GUM_GREEN[:, None, None], np.ones_like(forest), 0.75 * forest), quality=80)
        out[name] = {**grid.meta(), "file": f"albedo-{name}.webp", "peak": 0.5}
    return {"wideAlbedo": out}


def step_cover():
    import landcover as lc

    stats, *_ = core_layers()
    kinds, _ = classes()
    kinds[(kinds == lc.SOIL) & roofs()] = lc.GRASS  # a roof, bright and bare, passes for soil
    grown = ~lawns(CORE)
    # Half-metre canopy tops and sixteenths of cover: finer steps only store survey noise.
    top = np.clip(np.round(stats[2] * 2), 0, 255) * grown
    cover = np.round(stats[1] * 15) * grown
    pack.bytes_delta("cover.bin.gz", [kinds, top, cover])
    return {"cover": {**CORE.meta(), "file": "cover.bin.gz", "classes": lc.NAMES}}


def step_features():
    import features

    _, _, latest, _ = core_layers()
    kinds, _ = classes(today=False)  # mowing a park changes no fence
    data = features.build(CORE, dem_core(), kinds, latest)
    pack.write("features.json.gz", json.dumps(data, separators=(",", ":"), ensure_ascii=False).encode())
    return {"features": "features.json.gz"}


def step_trees():
    """2-3 million trees in 1024 m blocks: 16 counts, then x, y, height and form as byte planes."""
    import buildings
    import canopy
    import landcover as lc
    import trees
    import vectors
    from scipy.ndimage import distance_transform_edt, label
    from shapely.geometry import LineString, shape

    kinds, aux = classes(today=False)
    stats, _, latest, latest_id = core_layers()
    age = canopy.age(CORE, datetime.date.fromisoformat(latest_id.split("_")[2]))
    elements = vectors.osm(CORE)
    roads = vectors.roads(elements)
    driven = [LineString(r["pts"]) for r in roads if r["kind"] in ("primary", "secondary", "tertiary", "residential", "unclassified")]
    road_distance = distance_transform_edt(~vectors.raster_mask([g.buffer(3) for g in driven], CORE)) * 10

    # No trunks in carriageways, houses or water. The survey's crowns can still overhang.
    footprints = [vectors.to_local_geom(shape(b["geometry"])).buffer(0.6) for b in buildings.overture(vectors.lonlat_bounds(CORE))]
    solid = [LineString(r["pts"]).buffer(r["width"] / 2 + (0.9 if r["kind"] not in ("path", "footway", "cycleway") else 0.2)) for r in roads]
    creeks = [g.buffer(3.2 if (p.get("name") or "") in ("MORSES CREEK",) else 8 if (p.get("name") or "") == "OVENS RIVER" else 0.7) for p, g in vectors.vicmap("hy_watercourse", CORE)]
    skip = vectors.raster_mask(footprints + solid + creeks + [w["poly"] for w in vectors.water(elements)], FINE)

    chm = canopy.sample(FINE)
    rng = np.random.default_rng(3744)  # Wandiligong's postcode
    cells, height, crown, openness, distinct = trees.detect(chm, kinds, rng, skip)
    del chm
    form, grown, radius = trees.species(cells, height, crown, openness, kinds, aux, dem_core(), road_distance, age, rng)
    standing = ~lawns(FINE)[cells[:, 0], cells[:, 1]]  # felled last, so that no other tree moves
    cells, form, grown, radius, distinct = (a[standing] for a in (cells, form, grown, radius, distinct))

    # Plantation that was bare or knee-high in the survey and is closed canopy now.
    young = (kinds == lc.PINE) & (stats[0] < 3)
    step = 3.9
    pts = []
    blocks, n_blocks = label(young, structure=np.ones((3, 3)))
    gn, ge = np.gradient(dem_core(), 10)
    swir = latest[6]
    for k in range(1, n_blocks + 1):
        rr, qq = np.nonzero(blocks == k)
        if len(rr) < 4:
            continue
        # Rows run along the contour, as planted on these slopes.
        a = np.arctan2(gn[rr, qq].mean(), ge[rr, qq].mean()) + np.pi / 2
        cx, cy = qq.mean() * 10 + 5, rr.mean() * 10 + 5
        half = max(np.ptp(rr), np.ptp(qq)) * 7.5 + 20
        s = np.arange(-half, half, step)
        u, w = np.meshgrid(s, s)
        x = cx + u * np.cos(a) - w * np.sin(a) + rng.normal(0, 0.25, u.shape)
        y = cy + u * np.sin(a) + w * np.cos(a) + rng.normal(0, 0.25, u.shape)
        ok = (x >= 0) & (y >= 0) & (x < FINE.width) & (y < FINE.height)
        x, y = x[ok].astype(np.int32), y[ok].astype(np.int32)
        ok = (blocks[y // 10, x // 10] == k) & ~skip[y, x]
        x, y = x[ok], y[ok]
        # Less shortwave infrared means a deeper, older canopy.
        h = np.interp(swir[y // 10, x // 10], [0.12, 0.2], [10.5, 4.0]) * rng.normal(1, 0.08, len(x))
        pts.append((np.column_stack([y, x]), h))
    yc = np.vstack([p[0] for p in pts]).astype(np.int32)
    yh = np.concatenate([p[1] for p in pts])
    cells = np.vstack([cells, yc])
    grown = np.concatenate([grown, yh])
    form = np.concatenate([form, np.full(len(yc), trees.YOUNG_PINE, np.uint8)])
    radius = np.concatenate([radius, 0.24 * yh + 0.3])
    distinct = int(distinct.sum())
    print(f"  {len(cells)} trees: {distinct} distinct crowns, {len(cells) - distinct - len(yc)} infill, {len(yc)} regrowth pines")
    counts = {trees.NAMES[k]: int(n) for k, n in enumerate(np.bincount(form, minlength=12))}
    print("  ", counts)

    ratio = np.clip(np.round((radius / np.maximum(grown, 1) - 0.05) / 0.05), 0, 15).astype(np.uint8)
    h8 = np.clip(np.round(grown * 4), 4, 255).astype(np.uint8)
    block = cells // 1024
    tile = (cells % 1024) // 256
    for by in range(-(-FINE.height // 1024)):
        for bx in range(-(-FINE.width // 1024)):
            sel = np.nonzero((block[:, 0] == by) & (block[:, 1] == bx))[0]
            t = tile[sel, 0] * 4 + tile[sel, 1]
            order = np.lexsort((cells[sel, 1], cells[sel, 0], t))
            sel, t = sel[order], t[order]
            n = np.bincount(t, minlength=16).astype("<u4").tobytes()
            body = b"".join(p.astype(np.uint8).tobytes() for p in (cells[sel, 1] % 256, cells[sel, 0] % 256, h8[sel], form[sel] | ratio[sel] << 4))
            pack.write(f"trees/{by}-{bx}.bin.gz", n + body)
    return {"trees": {"block": 1024, "tile": 256, "x0": FINE.x0, "y1": FINE.y1, "cols": FINE.width // 1024, "rows": -(-FINE.height // 1024),
                      "forms": trees.NAMES, "count": int(len(cells)), "distinct": distinct}}


def step_heavens():
    """Stars, Moon and Milky Way, and how much sky the ridges leave each spot."""
    import heavens

    core, mid, far = dem_core(), np.load(c.CACHE / "steps" / "dem-mid.npy"), np.load(c.CACHE / "steps" / "dem-far.npy")
    far = np.where(np.isfinite(far), far, 0)
    grids = (CORE, MID, FAR)
    count = heavens.stars()
    heavens.images()
    svf = cached("sky-view", lambda: heavens.sky_view(core.astype(np.float64), mid.astype(np.float64), far.astype(np.float64), grids))
    pack.bytes_delta("skyview.bin.gz", [np.round(np.clip(svf, 0, 1) * 255)])
    print("  sky view factor", np.percentile(svf, [1, 50, 99]).round(2))
    return {"stars": count, "skyview": {"width": CORE.width // 2, "height": CORE.height // 2, "file": "skyview.bin.gz"}}


def step_textures():
    import textures

    return textures.step()


def step_signs():
    import signs

    return signs.step()


STEPS = {"terrain": step_terrain, "colour": step_colour, "wide": step_far_colour, "cover": step_cover, "features": step_features, "trees": step_trees, "textures": step_textures, "signs": step_signs, "heavens": step_heavens}


def main(names):
    path = c.OUT / "manifest.json"
    manifest = json.loads(path.read_text()) if path.exists() else {}
    lat, lon = c.ORIGIN_LAT, c.ORIGIN_LON
    manifest["origin"] = {"lat": lat, "lon": lon, "easting": c.E0, "northing": c.N0, "epsg": 7855}
    for name in names or STEPS:
        print(name)
        manifest.update(STEPS[name]() or {})
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(json.dumps(manifest, indent=1, sort_keys=True) + "\n")


if __name__ == "__main__":
    main(sys.argv[1:])
