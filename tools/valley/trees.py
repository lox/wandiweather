"""One record per tree, found as crowns in the 1 m canopy height model.

Isolated trees come out one for one. In closed forest the canopy model blurs
neighbouring crowns together, so gaps left by the peak search are filled at a
spacing that suits the stand; there the count is an estimate and the height is
still measured.
"""
import numpy as np
from numba import njit
from scipy.ndimage import gaussian_filter

import landcover as lc

DRY_GUM, TALL_GUM, OPEN_GUM, PINE, BROADLEAF, POPLAR, CYPRESS, SHRUB, APPLE, NUT, YOUNG_PINE, SNOW_GUM = range(12)
NAMES = ["dry gum", "tall gum", "open gum", "pine", "broadleaf", "poplar", "cypress", "shrub", "apple", "nut", "young pine", "snow gum"]


@njit(cache=True)
def _peaks(h, min_h, margin):
    """Local maxima in a window that widens with height."""
    rows, cols = h.shape
    out = np.empty(((rows * cols) // 4, 2), np.int32)
    n_out = 0
    for r in range(margin, rows - margin):
        for q in range(margin, cols - margin):
            v = h[r, q]
            if v < min_h:
                continue
            w = min(int(1.6 + 0.07 * v), 4)
            ok = True
            for dr in range(-w, w + 1):
                for dq in range(-w, w + 1):
                    if dr * dr + dq * dq > w * w + 1 or (dr == 0 and dq == 0):
                        continue
                    n = h[r + dr, q + dq]
                    if n > v or (n == v and (dr < 0 or (dr == 0 and dq < 0))):
                        ok = False
                        break
                if not ok:
                    break
            if ok:
                out[n_out, 0], out[n_out, 1] = r, q
                n_out += 1
    return out[:n_out]


@njit(cache=True)
def _crown(h, r, q):
    """Mean distance from the apex to the crown edge over 12 bearings."""
    apex, total, open_sides = h[r, q], 0.0, 0
    for k in range(12):
        a = k * 0.5235987755982988
        dr, dq = np.sin(a), np.cos(a)
        prev, d = apex, 1.0
        while d < 14:
            rr, qq = int(r + dr * d + 0.5), int(q + dq * d + 0.5)
            if rr < 0 or qq < 0 or rr >= h.shape[0] or qq >= h.shape[1]:
                break
            v = h[rr, qq]
            if v < 0.4 * apex:
                open_sides += 1
                break
            if v > prev + 0.25:
                break
            prev = min(prev, v)
            d += 0.7
        total += d
    return total / 12, open_sides / 12


@njit(cache=True)
def _place(h, cells, spacing, taken, r0, q0):
    """Accept cells in order, blocking a disc around each accepted tree."""
    keep = np.zeros(len(cells), np.bool_)
    for i in range(len(cells)):
        r, q = cells[i, 0] + r0, cells[i, 1] + q0
        if taken[r, q]:
            continue
        s = spacing[r // 10, q // 10]
        if s <= 0:
            continue
        s *= 0.72 + 0.02 * h[cells[i, 0], cells[i, 1]]
        keep[i] = True
        w = int(s)
        for dr in range(-w, w + 1):
            for dq in range(-w, w + 1):
                if dr * dr + dq * dq <= s * s:
                    rr, qq = r + dr, q + dq
                    if 0 <= rr < taken.shape[0] and 0 <= qq < taken.shape[1]:
                        taken[rr, qq] = 1
    return keep


@njit(cache=True)
def _crowns(h, cells):
    out = np.empty((len(cells), 2), np.float32)
    for i in range(len(cells)):
        out[i, 0], out[i, 1] = _crown(h, cells[i, 0], cells[i, 1])
    return out


# Exclusion radius in metres for a 14 m tree, which sets about 380 pines, 190 dry
# gums or 160 tall gums to the hectare: crowns touching, as they are in the survey.
SPACING = {lc.PINE: 4.4, lc.DRY_FOREST: 6.1, lc.DAMP_FOREST: 6.7, lc.RIPARIAN: 5.4}
NO_TREES = (lc.CLEARFELL, lc.WATER, lc.ORCHARD, lc.VINEYARD, lc.SOIL)


def detect(chm, classes, rng, skip, tile=1024, margin=16):
    """Apex cell, height, crown radius, openness and whether it was seen as a crown of its own, for each tree, tile by tile.

    Distinct crowns are taken tallest first, then closed canopy is infilled."""
    spacing = np.full(classes.shape, 4.0, np.float32)
    for k, v in SPACING.items():
        spacing[classes == k] = v
    for k in NO_TREES:
        spacing[classes == k] = 0
    taken = skip.astype(np.uint8)
    parts = []
    for r0 in range(0, chm.shape[0], tile):
        for q0 in range(0, chm.shape[1], tile):
            raw = np.pad(chm[max(0, r0 - margin) : r0 + tile + margin, max(0, q0 - margin) : q0 + tile + margin],
                         ((margin if r0 == 0 else 0, margin if r0 + tile >= chm.shape[0] else 0), (margin if q0 == 0 else 0, margin if q0 + tile >= chm.shape[1] else 0)))
            smooth = gaussian_filter(raw, 0.7)
            peaks = _peaks(smooth, 2.2, margin)
            peaks = peaks[np.argsort(-smooth[peaks[:, 0], peaks[:, 1]], kind="stable")]
            a = peaks[_place(smooth, peaks, spacing, taken, r0 - margin, q0 - margin)]
            core = smooth[margin:-margin, margin:-margin]
            free = np.argwhere((core > 3.0) & (taken[r0 : r0 + tile, q0 : q0 + tile] == 0)).astype(np.int32) + margin
            free = free[rng.permutation(len(free))]
            b = free[_place(smooth, free, spacing, taken, r0 - margin, q0 - margin)]
            cells = np.vstack([a, b])
            parts.append((cells + [r0 - margin, q0 - margin], raw[cells[:, 0], cells[:, 1]], _crowns(smooth, cells), np.arange(len(cells)) < len(a)))
    cells = np.vstack([p[0] for p in parts]).astype(np.int32)
    crowns = np.vstack([p[2] for p in parts])
    return cells, np.concatenate([p[1] for p in parts]), crowns[:, 0], crowns[:, 1], np.concatenate([p[3] for p in parts])


def grow_pines(h, years):
    """Bring the survey forward: young radiata grows fast, mature stands barely."""
    return h + years * np.interp(h, [3, 12, 20, 28, 36], [1.0, 0.95, 0.6, 0.25, 0.05])


def species(cells, height, crown, openness, classes, aux, dem, road_distance, age, rng):
    """Growth form per tree, and a crown radius that is plausible for it."""
    r10, q10 = cells[:, 0] // 10, cells[:, 1] // 10
    k = classes[r10, q10]
    u = rng.random(len(cells))
    deciduous = aux["deciduous"][r10, q10]
    elevation = dem[r10, q10]
    kind = np.full(len(cells), OPEN_GUM, np.uint8)
    kind[k == lc.DRY_FOREST] = DRY_GUM
    kind[k == lc.DAMP_FOREST] = TALL_GUM
    kind[(k == lc.DRY_FOREST) & (u < 0.12)] = TALL_GUM
    kind[(k == lc.DAMP_FOREST) & (u < 0.18)] = DRY_GUM
    kind[np.isin(k, (lc.DRY_FOREST, lc.DAMP_FOREST)) & (elevation > 1230)] = SNOW_GUM
    kind[k == lc.PINE] = PINE
    # Town and garden trees are mostly exotics; creek flats are mostly gums unless
    # the spectra say the canopy drops its leaves in winter.
    town = k == lc.GARDEN
    kind[town] = np.select([u[town] < 0.60, u[town] < 0.86], [BROADLEAF, OPEN_GUM], CYPRESS)
    kind[k == lc.EXOTIC] = BROADLEAF
    leafless = (deciduous > 0.10) & np.isin(k, (lc.RIPARIAN, lc.GRASS, lc.GARDEN))
    kind[leafless] = BROADLEAF
    avenue = (road_distance[r10, q10] < 14) & np.isin(k, (lc.GRASS, lc.GARDEN, lc.EXOTIC)) & (elevation < 440) & (u < 0.75)
    kind[avenue] = BROADLEAF
    slender = (openness > 0.3) & (height > 13) & (crown < 0.17 * height) & (kind == BROADLEAF)
    kind[slender] = POPLAR
    kind[(height < 3.6) & np.isin(k, (lc.GRASS, lc.SHRUB, lc.DRY_FOREST, lc.DAMP_FOREST, lc.RIPARIAN))] = SHRUB

    grown = height.copy()
    pines = kind == PINE
    grown[pines] = grow_pines(height[pines], age[r10, q10][pines])
    kind[pines & (grown < 9)] = YOUNG_PINE

    lo = np.full(len(cells), 0.13)
    hi = np.full(len(cells), 0.23)
    for t, (a, b) in {PINE: (0.10, 0.17), YOUNG_PINE: (0.2, 0.3), POPLAR: (0.07, 0.13), OPEN_GUM: (0.2, 0.42), BROADLEAF: (0.24, 0.55), CYPRESS: (0.14, 0.3),
                      SHRUB: (0.4, 0.8), DRY_GUM: (0.15, 0.27), TALL_GUM: (0.12, 0.21), SNOW_GUM: (0.2, 0.36)}.items():
        lo[kind == t], hi[kind == t] = a, b
    radius = np.clip(crown + 0.4, lo * grown + 0.3, hi * grown + 0.8)
    return kind, grown, radius
