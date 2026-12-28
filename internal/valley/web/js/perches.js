import { frame } from './frame.js';
import { random } from './grow.js';
import { smoothstep } from './maths.js';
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
  // A few territories have a pair or small family of rosellas. Reserve
  // both ends of each flight before cockatoos choose from the remainder.
  const rnd = random((i * 65536 + j) ^ 18341);
  const family = [];
  if (other && rnd() < 0.12) {
    const count = rnd() < 0.7 ? 2 : 3;
    const open = p => distance(p, best) > 0.8 && distance(p, other) > 0.8 && family.every(q => distance(p, q) > 0.8);
    for (const home of sites) {
      if (!open(home) || (family.length && distance(home, family[0]) > 10)) continue;
      const away = sites.find(p => open(p) && distance(home, p) > 6 && distance(home, p) < 19
        && (!family.length || distance(p, family[1]) < 10));
      if (away) family.push(home, away);
      if (family.length === 2 * count) break;
    }
    if (family.length < 4) family.length = 0;
  }
  // Keep the resident's two branches free even when it is away.
  if (spare) for (const site of sites) {
    if (distance(site, best) > 0.45 && (!other || distance(site, other) > 0.45)
      && family.every(p => distance(p, site) > 0.45)) spare.push(site);
  }
  return [best, other, family];
}

// A mapped grass or garden cell can still contain a narrow creek.
export function pastureAt(habitat, reaches, x, z) {
  const cover = habitat.cover(x, z);
  return (cover === 1 || cover === 2) && !reaches.some(r =>
    Math.hypot(r.ax + r.dx / 2 - x, r.az + r.dz / 2 - z) < r.length / 2 + r.half + 2);
}

// Short runs of alternating steps between seed heads. A patch stays
// within 45 cm of its centre, leaving room for the next bird's patch.
// Only pick a new course at the end of a feeding pause.
export function forage(b, dt, dem, habitat, reaches) {
  const { site } = b;
  const patch = site.patch ??= { x: site.x, z: site.z, left: 1 + b.phase % 2, pause: 0 };
  const magpie = b.species === 'magpie';
  if (!patch.walk) patch.left -= dt;
  if (!patch.walk && patch.left <= 0) {
    patch.pause++;
    const a = b.heading + 1.9 * Math.sin(b.phase + patch.pause * 2.4);
    const x = patch.x + 0.41 * Math.sin(a), z = patch.z - 0.41 * Math.cos(a);
    const dx = x - site.x, dz = z - site.z, d = Math.hypot(dx, dz);
    if (d > 0.14 && pastureAt(habitat, reaches, x, z)
      && pastureAt(habitat, reaches, site.x + dx / 2, site.z + dz / 2)
      && Math.abs(dem.at(x, z) - site.y) < 0.32 * d) {
      const turn = Math.atan2(dx, -dz) - b.heading;
      patch.walk = { x: site.x, z: site.z, dx, dz, heading: b.heading,
        turn: Math.atan2(Math.sin(turn), Math.cos(turn)), span: d / (magpie ? 0.41 : 0.24),
        steps: Math.round(d / (magpie ? 0.14 : 0.1)), time: 0 };
    }
    patch.left = 1.7 + Math.sin(a) * 0.8;
  }
  const walk = patch.walk;
  if (!walk) {
    b.peck = smoothstep(0.16, 0.9, Math.sin(patch.left * (magpie ? 5.1 : 4.2)));
    return;
  }
  walk.time += dt;
  const pivot = 0.14 + Math.abs(walk.turn) * 0.22;
  b.heading = walk.heading + walk.turn * smoothstep(0, pivot, walk.time);
  b.peck = Math.max(0, b.peck - 9 * dt);
  const t = Math.min(1, Math.max(0, (walk.time - pivot) / walk.span));
  b.step = Math.sin(2 * Math.PI * walk.steps * t);
  const x = walk.x + t * walk.dx, z = walk.z + t * walk.dz;
  if (!pastureAt(habitat, reaches, x, z)) {
    patch.walk = null;
    b.step = 0;
    return;
  }
  b.x = site.x = x;
  b.z = site.z = z;
  b.y = site.y = dem.at(b.x, b.z);
  if (t === 1) {
    patch.walk = null;
    patch.left = 1.25 + 0.7 * Math.sin(b.phase + patch.pause);
    b.step = 0;
  }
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
