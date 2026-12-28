import { frame } from './frame.js';
import { gustAt } from './soundscape.js';

export const CELL = 32;
export const distance = (a, b) => Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z);

// The tree iterator reuses a single object. Transform the branch to its
// surveyed tree before the next visit, just as grown() does for the mesh.
export function branches(trees, i, j, spare) {
  const x = (i + 0.5) * CELL, z = (j + 0.5) * CELL;
  const sites = [];
  trees.around(x, z, CELL * 0.72, t => {
    if (Math.floor(t.x / CELL) !== i || Math.floor(t.z / CELL) !== j || t.height < 4) return;
    const shape = trees.shapes[t.shape];
    const tall = t.height / shape.height, c = Math.cos(t.turn), s = Math.sin(t.turn);
    for (const [u, v, w, radius, dx = 1, dy = 0, dz = 0] of shape.perches) {
      const r = radius * tall ** 1.1 * (t.wide / tall) ** 0.35;
      const h = v * tall;
      const cost = Math.abs(h - 3.4) + Math.hypot(t.x - x, t.z - z) * 0.15;
      if (r < 0.016 || h < 1.7) continue;
      // Project the vertical rise onto the rotated, scaled horizontal limb.
      const rise = dy * tall / (t.wide * Math.max(0.0001, dx * dx + dz * dz));
      const slope = [(dx * c - dz * s) * rise, (dx * s + dz * c) * rise];
      sites.push({ slope, x: t.x + (u * c - w * s) * t.wide, z: t.z + (u * s + w * c) * t.wide, y: t.y + h + r, cost,
        tree: { x: t.x, z: t.z, height: t.height, hash: t.hash, bend: 0.7 * (v / shape.height) ** 2 } });
    }
  });
  const [best] = sites.sort((a, b) => a.cost - b.cost);
  const other = sites.find(p => distance(p, best) > 6 && distance(p, best) < 24);
  // Keep the resident's two branches free even when it is away.
  if (spare) for (const site of sites) {
    if (distance(site, best) > 0.45 && (!other || distance(site, other) > 0.45)) spare.push(site);
  }
  return [best, other];
}

// Follow sway() at the bark. The bird and the sound move together.
export function settle(b, weather) {
  const { site } = b;
  b.x = site.x;
  b.z = site.z;
  b.y = site.y;
  const t = site.tree;
  if (!t || !weather.speed) return;
  const drift = frame.uGusts.value;
  const speed = gustAt(t.x - drift.x, t.z - drift.y, weather);
  const phase = frame.uTime.value * 5.4 / Math.sqrt(t.height);
  const beat = Math.sin(phase + t.hash * 40) + 0.5 * Math.sin(phase * 1.73 + t.hash * 90);
  const lean = 0.00022 * speed * speed * t.height * t.bend / weather.speed;
  const along = lean * (1 + 0.45 * beat), across = lean * 0.3 * Math.sin(phase * 1.3 + t.hash * 70);
  const [x, z] = weather.wind;
  b.x += x * along - z * across;
  b.z += z * along + x * across;
}
