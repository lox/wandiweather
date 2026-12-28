import { THREE } from './gpu.js';
import { clamp, lerp, smoothstep } from './maths.js';
import { creekBed, creekLevel } from './ribbons.js';

// Project onto the full water mesh. Its margin lets shallows extend past
// the nominal bank where the painted creek cut meets the valley floor.
function channel({ data, index, bar }, x, z, paint, pixel) {
  let bed, paintedDepth;
  for (let i = 0; i < index.length; i += 3) {
    const a = index[i] * 7, b = index[i + 1] * 7, c = index[i + 2] * 7;
    if (x < Math.min(data[a], data[b], data[c]) || x > Math.max(data[a], data[b], data[c])) continue;
    const bx = data[b] - data[a], bz = data[b + 2] - data[a + 2];
    const cx = data[c] - data[a], cz = data[c + 2] - data[a + 2];
    const dx = x - data[a], dz = z - data[a + 2];
    const area = bx * cz - bz * cx;
    if (!area) continue;
    const u = (dx * cz - dz * cx) / area, v = (bx * dz - bz * dx) / area;
    if (u < 0 || v < 0 || u + v > 1) continue;
    if (data[a + 6] < 0) return 'water'; // pond or pool
    // Only sample once, even where several creek triangles meet.
    if (paintedDepth === undefined) {
      paintedDepth = paint.waterDepth(x, z) ?? (pixel ? readDepth(paint, pixel) : null);
    }
    const across = data[a + 3] * (1 - u - v) + data[b + 3] * u + data[c + 3] * v;
    const half = data[a + 5], d = Math.abs(across);
    let depth = paintedDepth;
    if (depth == null) {
      // Use the distant water shader's section and shoreline fade.
      const bend = bar ? bar[index[i]] * (1 - u - v) + bar[index[i + 1]] * u + bar[index[i + 2]] * v : 0;
      depth = (creekLevel(half) - creekBed({ across, half, bend }, x, z)) * (1 - smoothstep(0.76 * half, half + 0.48, d));
    }
    // Use the midpoint of the shader's 4–19 mm dithered cutoff for a stable cue.
    if (depth >= 0.0115) return 'water';
    if (d <= half) bed = 'gravel';
  }
  return bed;
}

// Only a touchdown can read from the current fine tile. Keep fractional
// coordinates for water, and use the containing texel for road material.
function finePixel(paint, x, z) {
  const tile = paint.windows?.[0];
  if (!tile) return;
  const size = paint.size / 2;
  const u = ((x - tile.x) / tile.extent + 0.5) * size;
  const v = ((z - tile.z) / tile.extent + 0.5) * size;
  if (u >= 0 && u < size && v >= 0 && v < size) return { u, v, size };
}

// The cached patch may still be at the chase camera. Match the shader's
// linear filtering of the blue channel without crossing into another tile.
function readDepth(paint, { u, v, size }) {
  const i = clamp(Math.floor(u - 0.5), 0, size - 2);
  const j = clamp(Math.floor(v - 0.5), 0, size - 2);
  const values = new Uint16Array(2 * 2 * 4);
  paint.renderer.readRenderTargetPixels(paint.rt, i, j, 2, 2, values, undefined, 1);
  const depth = k => THREE.DataUtils.fromHalfFloat(values[k * 4 + 2]);
  const dx = clamp(u - 0.5 - i), dz = clamp(v - 0.5 - j);
  return lerp(lerp(depth(0), depth(1), dx), lerp(depth(2), depth(3), dx), dz);
}

function painted(paint, { u, v }) {
  const kind = new Uint8Array(4);
  paint.renderer.readRenderTargetPixels(paint.rt, Math.floor(u), Math.floor(v), 1, 1, kind);
  // Sealed roads and concrete both have a strong red channel. Gravel
  // and dirt tracks have patchier cover, with grass between the ruts.
  if (kind[0] >= 128) return 'hard';
  if (kind[1] >= 80 || kind[2] >= 80 || kind[3] >= 128) return 'gravel';
}

export function landingSurface(viewer, pilot) {
  const { x, z } = pilot;
  const { paint } = viewer.ground;
  const floor = viewer.dem.at(x, z) + paint.lift(x, z);
  // Only a deck can raise Explorer.floor above the painted terrain. Use
  // the floor the pilot stood on so a bridge overhead doesn't count.
  if (pilot.y - pilot.height > floor + 0.01) return 'wood';
  const pixel = pilot.result === 'landed' && finePixel(paint, x, z);
  const bed = channel(viewer.current.water, x, z, paint, pixel);
  if (bed === 'water') return bed;
  if (pixel) return painted(paint, pixel) ?? bed ?? 'grass';
  return bed ?? 'grass';
}
