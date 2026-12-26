"""Scanned ground and bark materials from Poly Haven (CC0), packed for texture arrays."""
import json
from io import BytesIO

import numpy as np
from PIL import Image

import common as c
import pack

API = "https://api.polyhaven.com/files/{}"
GROUND = ["grass_ground", "forest_leaves_04", "forrest_ground_03", "dirt_floor", "gravelly_sand", "asphalt_04", "ganges_river_pebbles", "forest_ground_04"]
BARK = ["bark_bluegum", "eucalyptus_bark", "pine_bark", "bark_brown_02"]
SIZE = 768


def _map(asset, files, *kinds):
    for kind in kinds:
        if kind in files:
            url = files[kind]["1k"]["jpg"]["url"]
            return Image.open(BytesIO(c.fetch(url, suffix=".jpg")))
    raise KeyError(f"{asset}: none of {kinds}")


def build(group, assets):
    means = []
    for i, asset in enumerate(assets):
        files = json.loads(c.fetch(API.format(asset), suffix=".json"))
        diff = _map(asset, files, "Diffuse", "diffuse").convert("RGB").resize((SIZE, SIZE), Image.LANCZOS)
        normal = np.asarray(_map(asset, files, "nor_gl").convert("RGB").resize((SIZE, SIZE), Image.LANCZOS), np.float32) / 255
        height = np.asarray(_map(asset, files, "Displacement", "displacement").convert("F").resize((SIZE, SIZE), Image.LANCZOS), np.float32)
        lo, hi = np.percentile(height, [1, 99])
        height = np.clip((height - lo) / max(hi - lo, 1e-3), 0, 1)
        linear = (np.asarray(diff, np.float32) / 255) ** 2.2
        means.append([round(float(v), 4) for v in linear.mean((0, 1))])
        for suffix, im, q in (("a", diff, 78), ("n", Image.fromarray((np.dstack([normal[..., 0], normal[..., 1], height]) * 255 + 0.5).astype(np.uint8)), 82)):
            buf = BytesIO()
            im.save(buf, "WEBP", quality=q, method=6)
            pack.write(f"tex/{group}-{i}-{suffix}.webp", buf.getvalue())
    return {"count": len(assets), "size": SIZE, "means": means, "source": assets}


def step():
    return {"textures": {"ground": build("ground", GROUND), "bark": build("bark", BARK)}}
