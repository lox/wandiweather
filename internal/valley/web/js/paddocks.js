// Open grass where animals can graze, by 10 m squares: 1 for paddock and 2 for
// mown grass, short enough for birds to feed on. Fence lines count as closed,
// so a mob keeps to its own paddock. Runs in the worker.
import { worldLine } from './ribbons.js';

const [GRASS, GARDEN] = [1, 2]; // classes in the land cover
export const LAWN = 2;

export function openGrass({ kind, width }, { x0, y1, cell }, features) {
  const height = kind.length / width;
  const z0 = -y1;
  const data = Uint8Array.from(kind, (k) => (k === GRASS ? 1 : k === GARDEN ? LAWN : 0));
  const shut = (x, z, room, least = 0) => {
    const [u, v, r] = [(x - x0) / cell - 0.5, (z - z0) / cell - 0.5, room / cell + 0.5];
    for (let j = Math.max(0, Math.ceil(v - r)); j <= Math.min(height - 1, v + r); j++) {
      for (let i = Math.max(0, Math.ceil(u - r)); i <= Math.min(width - 1, u + r); i++) if (data[j * width + i] !== least) data[j * width + i] = 0;
    }
  };
  const along = (line, room) => {
    for (let i = 2; i < line.length; i += 2) {
      const [ax, az, bx, bz] = [line[i - 2], line[i - 1], line[i], line[i + 1]];
      const n = Math.max(1, Math.ceil(Math.hypot(bx - ax, bz - az) / 5));
      for (let k = 0; k <= n; k++) shut(ax + ((bx - ax) * k) / n, az + ((bz - az) * k) / n, room);
    }
  };
  for (const r of features.roads) along(worldLine(r.p), r.w / 20 + 2);
  for (const c of features.creeks) along(worldLine(c.p), c.w / 20 + 2);
  for (const f of features.fences) along(worldLine(f.p), 0.5);
  for (const p of features.ponds) {
    const line = worldLine(p.p);
    along([...line, line[0], line[1]], 4);
  }
  for (const b of features.buildings) for (const [x, y, w, h] of b.r) {
    const half = Math.hypot(w, h) / 10;
    shut(x / 10, -y / 10, half + 8, LAWN); // kangaroos keep further from a house than magpies do
    shut(x / 10, -y / 10, half);
  }
  return { data, width, height, cell, x0, z0 };
}
