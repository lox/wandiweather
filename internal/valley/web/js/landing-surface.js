import { creekBed, creekLevel } from './ribbons.js';

// Project the feet onto the same triangles as buildWater. Their extra margin
// lets waves reach the banks, but is not part of the channel.
function channel({ data, index, bar }, x, z, floor, lift) {
  let bed;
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
    const sample = k => data[a + k] * (1 - u - v) + data[b + k] * u + data[c + k] * v;
    const across = sample(3), half = data[a + 5];
    if (Math.abs(across) > half) continue;
    // Prefer the painted height. Until the patch catches up to the pilot,
    // use the surveyed bend and the same dry gravel bars as the worker.
    const bend = bar ? bar[index[i]] * (1 - u - v) + bar[index[i + 1]] * u + bar[index[i + 2]] * v : 0;
    const depth = lift ? sample(1) - floor : creekLevel(half) - creekBed({ across, half, bend }, x, z);
    if (depth > 0.01) return 'water';
    bed = 'gravel';
  }
  return bed;
}

// GroundPaint releases the road geometry on upload. Only on touchdown read
// one RGBA8 texel from the finest tile, never during flight or launch.
function painted(paint, x, z) {
  const tile = paint.windows?.[0];
  if (!tile) return;
  const size = paint.size / 2;
  const u = Math.floor(((x - tile.x) / tile.extent + 0.5) * size);
  const v = Math.floor(((z - tile.z) / tile.extent + 0.5) * size);
  if (!(u >= 0 && u < size && v >= 0 && v < size)) return;
  const kind = new Uint8Array(4);
  paint.renderer.readRenderTargetPixels(paint.rt, u, v, 1, 1, kind);
  // Sealed roads and concrete both have a strong red channel. Gravel
  // and dirt tracks have patchier cover, with grass between the ruts.
  if (kind[0] >= 128) return 'hard';
  if (kind[1] >= 80 || kind[2] >= 80 || kind[3] >= 128) return 'gravel';
}

export function landingSurface(viewer, pilot) {
  const { x, z } = pilot;
  const { paint } = viewer.ground;
  const lift = paint.lift(x, z), floor = viewer.dem.at(x, z) + lift;
  // Only a deck can raise Explorer.floor above the painted terrain. Use
  // the floor the pilot stood on so a bridge overhead doesn't count.
  if (pilot.y - pilot.height > floor + 0.01) return 'wood';
  const bed = channel(viewer.current.water, x, z, floor, lift);
  if (bed === 'water') return bed;
  if (pilot.result === 'landed') return painted(paint, x, z) ?? bed ?? 'grass';
  return bed ?? 'grass';
}
