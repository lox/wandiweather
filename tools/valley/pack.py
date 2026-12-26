"""Compact encodings the browser decodes with DecompressionStream."""
import gzip

import numpy as np

import common as c


def write(name, data):
    path = c.OUT / name
    path.parent.mkdir(parents=True, exist_ok=True)
    # mtime=0 keeps rebuilds byte-identical when the data has not changed.
    raw = gzip.compress(data, 9, mtime=0) if name.endswith(".gz") else data
    path.write_bytes(raw)
    print(f"  {name}: {len(raw) / 1024:.0f} KB")


def heights(name, h, base, step):
    """16-bit heights as residuals from a planar predictor, high and low bytes split."""
    q = np.clip(np.round((h - base) / step), 0, 65535).astype(np.int64)
    p = np.zeros_like(q)
    p[0, 1:] = q[0, :-1]
    p[1:, 0] = q[:-1, 0]
    p[1:, 1:] = q[1:, :-1] + q[:-1, 1:] - q[:-1, :-1]
    d = q - p
    z = np.where(d >= 0, 2 * d, -2 * d - 1).astype(np.uint32)
    assert z.max() < 65536
    z = z.astype(np.uint16)
    write(name, (z & 255).astype(np.uint8).tobytes() + (z >> 8).astype(np.uint8).tobytes())
    return {"file": name, "base": base, "step": step}


def bytes_delta(name, planes):
    """8-bit planes stored as left differences."""
    out = b""
    for p in planes:
        p = p.astype(np.int16)
        d = p.copy()
        d[:, 1:] -= p[:, :-1]
        out += (d & 255).astype(np.uint8).tobytes()
    write(name, out)


def albedo_webp(name, rgb, peak=0.5, quality=84):
    """Linear reflectance as a square-root encoded WebP, so dark forest keeps its steps."""
    from io import BytesIO

    from PIL import Image

    x = np.sqrt(np.clip(rgb / peak, 0, 1))
    buf = BytesIO()
    Image.fromarray((np.moveaxis(x, 0, -1) * 255 + 0.5).astype(np.uint8)).save(buf, "WEBP", quality=quality, method=6)
    write(name, buf.getvalue())


def ints(pts, scale=10):
    """Polyline as a flat list: first point, then deltas, in 1/scale metres."""
    q = np.round(np.asarray(pts) * scale).astype(int)
    d = np.vstack([q[:1], np.diff(q, axis=0)])
    return d.ravel().tolist()
