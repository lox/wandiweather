"""Ground and vegetation classes at 10 m, from spectra, canopy height and mapped areas."""
import numpy as np
from scipy.ndimage import gaussian_filter

import vectors as v

GRASS, GARDEN, ORCHARD, VINEYARD, SOIL, CLEARFELL, PINE, DRY_FOREST, DAMP_FOREST, RIPARIAN, EXOTIC, SHRUB, WATER, BUILT = range(1, 15)
NAMES = ["none", "grass", "garden", "orchard", "vineyard", "soil", "clearfell", "pine", "dry forest", "damp forest", "riparian", "exotic", "shrub", "water", "built"]

# EVC groups whose tall, moist forest grows blue gum, mountain gum and ash.
DAMP_WORDS = ("Damp", "Wet", "Herb-rich", "Montane", "Riparian", "Swampy", "Sub-alpine")


def ndvi(r):
    return (r[5] - r[2]) / np.maximum(r[5] + r[2], 1e-3)


def classify(grid, bins, latest, height, chm_mean, chm_cover, elements):
    summer, winter, spring = ndvi((bins[0] + bins[5]) / 2), ndvi(bins[3]), ndvi(bins[4])
    now = ndvi(latest)
    swir = latest[6]

    plantation = v.raster_mask([g for _, g in v.vicmap("plantation", grid)], grid)
    orchard = v.raster_mask([p for _, p in v.areas(elements, "landuse", {"orchard"})], grid)
    vineyard = v.raster_mask([p for _, p in v.areas(elements, "landuse", {"vineyard"})], grid)
    residential = v.raster_mask([p for _, p in v.areas(elements, "landuse", {"residential", "retail", "commercial", "industrial"})], grid)
    water = v.raster_mask([w["poly"] for w in v.water(elements) if not w["pool"]], grid)
    evc = v.vicmap("nv2005_evcbcs", grid)
    damp_evc = v.raster_mask([g for p, g in evc if any(w in p["x_evcname"] for w in DAMP_WORDS)], grid)
    riparian_evc = v.raster_mask([g for p, g in evc if any(w in p["x_evcname"] for w in ("Riparian", "Swampy", "Floodplain", "Valley Grassy"))], grid)

    # Aspect and hollows: shaded southern slopes and gullies hold taller, damper forest.
    gn, ge = np.gradient(height, grid.cell)
    southness = np.clip(gn / np.maximum(np.hypot(gn, ge), 1e-3), -1, 1) * np.clip(np.hypot(gn, ge) / 0.3, 0, 1)
    hollow = gaussian_filter(height, 12) - height
    moist = 0.5 * damp_evc + 0.35 * southness + np.clip(hollow / 40, -0.5, 0.6) + (summer - 0.62) * 2.5

    # The canopy survey is years old, so harvested blocks are found from this month's spectra.
    felled = plantation & (now < 0.52) & (swir > 0.14)
    canopy = (chm_cover > 0.45) & ~felled
    regrowth = plantation & ~felled & (chm_mean < 3)

    out = np.full(height.shape, GRASS, np.uint8)
    out[(now < 0.32) & (swir > 0.2)] = SOIL
    out[residential] = GARDEN
    out[vineyard] = VINEYARD
    out[orchard] = ORCHARD
    forest = canopy & ~plantation
    out[forest] = np.where(moist > 0.38, DAMP_FOREST, DRY_FOREST)[forest]
    deciduous = canopy & ~plantation & (summer - winter > 0.13) & (summer > 0.62)
    lowland = height < np.minimum(height.min() + 160, 480)
    slope = np.hypot(gn, ge)
    floor = lowland & (slope < 0.16)
    out[forest & floor & riparian_evc] = RIPARIAN
    out[forest & floor] = RIPARIAN
    out[deciduous & floor] = EXOTIC
    out[forest & residential & floor & ~deciduous] = GARDEN
    pine = (plantation & ~felled & (canopy | (now > 0.6)))
    out[pine] = PINE
    out[regrowth & (now <= 0.6)] = SHRUB
    out[felled] = CLEARFELL
    scrub = (out == GRASS) & (slope > 0.22) & (chm_cover < 0.45) & (now > 0.45)
    out[scrub] = SHRUB
    out[water] = WATER
    return out, dict(summer=summer, winter=winter, spring=spring, now=now, plantation=plantation, felled=felled, moist=moist, deciduous=summer - winter)
