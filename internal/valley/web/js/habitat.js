// Place wildlife and sound on the same geometry as the viewer.
import { clamp, lerp, smoothstep } from './maths.js';

// Centres of clear grazing patches, east and south in metres. Each has
// 37 m of open grass to bound across, with a tree line within 60 m.
export const PADDOCKS = [
  [75, -295], [-235, -1225], [105, -2255], [105, -3435], [-505, -3885],
  [45, 345], [-85, 1115], [-205, 2235], [-875, 3145], [-565, 4355], [195, 5895],
  [-3045, -6165], [-3955, -6845], [905, -6325], [3195, -4655], [4065, -5615],
];

const WATER = 112, ROOF = 24;
const cell = v => Math.floor(v / 128);
const key = (i, j) => i * 4096 + j;

// Put a reach or roof in every cell you can hear it from. The mix at a cell
// boundary is continuous because only silent sources enter or leave the list.
function index(map, x, z, radius, part) {
  for (let j = cell(z - radius); j <= cell(z + radius); j++) {
    for (let i = cell(x - radius); i <= cell(x + radius); i++) {
      const k = key(i, j);
      if (!map.has(k)) map.set(k, []);
      map.get(k).push(part);
    }
  }
}

// Mix energy, not amplitudes. Each layer pans towards its weighted centre
// rather than jumping between two equally close parts of a bend.
const source = () => ({ x: 0, y: 0, z: 0, gain: 0, distance: Infinity });
function add(s, x, y, z, distance, energy) {
  if (!energy) return;
  s.x += x * energy;
  s.y += y * energy;
  s.z += z * energy;
  s.gain += energy;
  s.distance = Math.min(s.distance, distance);
}

function waterAt(reach, x, y, z, pool, riffle) {
  const { ax, ay, az, dx, dy, dz, speed, end, length, half } = reach;
  // Integrate along the line in short steps. Twice as many survey points
  // mustn't make a creek twice as loud. Wider channels carry further.
  const count = Math.ceil(length / 2), step = length / count;
  const radius = 2 + 1.15 * half;
  for (let i = 0; i < count; i++) {
    const t = (i + 0.5) / count;
    const u = ax + dx * t, v = ay + dy * t, w = az + dz * t;
    const d = Math.hypot(u - x, v - y, w - z);
    if (d >= WATER) continue;
    const energy = step / (2 * radius) * smoothstep(WATER, 60, d) ** 2 / (1 + (d / radius) ** 2) ** 1.5;
    // The survey mesh already speeds up through the shallow, narrow runs.
    const fast = smoothstep(0.65, 1.65, lerp(speed, end, t));
    add(pool, u, v, w, d, energy * (1 - 0.65 * fast) ** 2);
    add(riffle, u, v, w, d, energy * fast ** 2);
  }
}

// The canopy texture drops its CPU copy after upload. Visit the same
// packed trees as the root system, weighting each crown by its area.
function forestAt({ trees, clearance }, x, y, z, canopy) {
  if (clearance > 135) return;
  trees.around(x, z, 28, tree => {
    const d = Math.hypot(tree.x - x, tree.z - z);
    if (d >= 28 || tree.height < 1.5) return;
    const radius = tree.wide * trees.shapes[tree.shape].radius;
    const top = tree.y + 0.75 * tree.height;
    const area = Math.PI * Math.min(7, radius) ** 2;
    const amount = smoothstep(1, 9, tree.height) * smoothstep(28, 4, d) * smoothstep(60, 10, Math.abs(top - y));
    add(canopy, tree.x, top, tree.z, Math.hypot(d, top - y), amount * area / 900);
  });
}

// Look straight up through a convex roof face. Outside its outline the
// nearest edge still sounds, but doesn't shelter the listener from rain.
function roofAt(face, x, y, z, roof) {
  let left = false, right = false, nearest = Infinity;
  let u, v, w;
  for (let i = 0; i < 12; i += 3) {
    const j = (i + 3) % 12;
    const dx = face[j] - face[i], dz = face[j + 2] - face[i + 2];
    const size = dx * dx + dz * dz;
    if (!size) continue; // a triangular piece repeats its final vertex
    const a = x - face[i], b = z - face[i + 2];
    const cross = dx * b - dz * a;
    if (cross < 0) left = true;
    if (cross > 0) right = true;
    const t = clamp((a * dx + b * dz) / size);
    const distance = (a - t * dx) ** 2 + (b - t * dz) ** 2;
    if (distance < nearest) {
      nearest = distance;
      u = face[i] + dx * t;
      v = lerp(face[i + 1], face[j + 1], t);
      w = face[i + 2] + dz * t;
    }
  }
  const inside = !left || !right;
  if (inside) {
    const [ax, ay, az, bx, by, bz, cx, cy, cz] = face;
    const det = (bx - ax) * (cz - az) - (cx - ax) * (bz - az);
    if (!det) return false;
    const b = ((x - ax) * (cz - az) - (z - az) * (cx - ax)) / det;
    const c = ((z - az) * (bx - ax) - (x - ax) * (bz - az)) / det;
    u = x;
    v = ay + b * (by - ay) + c * (cy - ay);
    w = z;
  }
  const d = Math.hypot(u - x, v - y, w - z);
  add(roof, u, v, w, d, smoothstep(ROOF, 0, d) ** 2 / (1 + (d / 5) ** 2));
  return inside && y < v;
}

export class Habitat {
  constructor(viewer, map, tiles = [], extra = []) {
    this.viewer = viewer;
    // Keep the established families and their preview poses first.
    this.paddocks = PADDOCKS.concat(extra);
    // The full ground texture and fence buffers are released on upload.
    // Keep one byte per 10 m square and only the timber post tops.
    if (map) {
      this.land = new Uint8Array(map.length / 4);
      for (let i = 0; i < this.land.length; i++) this.land[i] = map[i * 4];
    }
    this.fences = new Map();
    for (const { posts: p } of tiles) {
      for (let i = 0; i < p.length; i += 4) {
        if (p[i + 3] >= 1) continue;
        const k = key(cell(p[i]), cell(p[i + 2]));
        if (!this.fences.has(k)) this.fences.set(k, []);
        this.fences.get(k).push(p[i], p[i + 1] + p[i + 3] * 10, p[i + 2]);
      }
    }
    this.streams = new Map();
    this.roofs = new Map();
    const { current: { water }, roofs, verandas, footprints } = viewer;
    const { data } = water;
    for (let i = 0; i < water.index.length; i += 6) {
      const a = water.index[i] * 7, b = water.index[i + 2] * 7;
      if (data[a + 6] < 0) break; // the remaining triangles are ponds
      const ax = (data[a] + data[a + 7]) / 2, ay = data[a + 1], az = (data[a + 2] + data[a + 9]) / 2;
      const dx = (data[b] + data[b + 7]) / 2 - ax, dy = data[b + 1] - ay, dz = (data[b + 2] + data[b + 9]) / 2 - az;
      const length = Math.hypot(dx, dz);
      if (!length) continue;
      index(this.streams, ax + dx / 2, az + dz / 2, WATER + length / 2,
        { ax, ay, az, dx, dy, dz, length, half: data[a + 5], speed: data[a + 6], end: data[b + 6],
          bend: water.bar?.[a / 7] ?? 0, endBend: water.bar?.[b / 7] ?? 0 });
    }
    // Landmarks and lean-to verandas supply pitched faces. Main roofs of
    // ordinary buildings use the rotated footprint at ridge height.
    for (const faces of [roofs, verandas]) {
      for (let i = 0; i < faces.length; i += 12) {
        const f = faces.slice(i, i + 12);
        const radius = Math.max(...[3, 6, 9].map(j => Math.hypot(f[j] - f[0], f[j + 2] - f[2])));
        index(this.roofs, f[0], f[2], radius + ROOF, f);
      }
    }
    for (let i = 0; i < footprints.length; i += 6) {
      const [x, z, a, b, angle, top] = footprints.slice(i, i + 6);
      const c = Math.cos(angle), s = Math.sin(angle);
      const corner = (u, v) => [x + u * c - v * s, top, z - u * s - v * c];
      index(this.roofs, x, z, Math.hypot(a, b) + ROOF, [
        ...corner(-a, -b), ...corner(-a, b), ...corner(a, b), ...corner(a, -b),
      ]);
    }
  }

  cover(x, z) {
    const { x0, y1, width, height, cell } = this.viewer.manifest.cover;
    const i = Math.floor((x - x0) / cell), j = Math.floor((z + y1) / cell);
    return i < 0 || j < 0 || i >= width || j >= height ? 0 : this.land[j * width + i];
  }

  posts(x, z, radius) {
    const found = [];
    for (let j = cell(z - radius); j <= cell(z + radius); j++) {
      for (let i = cell(x - radius); i <= cell(x + radius); i++) {
        const p = this.fences.get(key(i, j));
        if (!p) continue;
        for (let k = 0; k < p.length; k += 3) {
          if ((p[k] - x) ** 2 + (p[k + 2] - z) ** 2 <= radius * radius) found.push({ x: p[k], y: p[k + 1], z: p[k + 2] });
        }
      }
    }
    return found;
  }

  reaches(x, z) {
    return this.streams.get(key(cell(x), cell(z))) ?? [];
  }

  nearbyRoofs(x, z) {
    return this.roofs.get(key(cell(x), cell(z))) ?? [];
  }

  sample(x, y, z) {
    const pool = source(), riffle = source(), canopy = source(), roof = source();
    for (const r of this.reaches(x, z)) waterAt(r, x, y, z, pool, riffle);
    forestAt(this.viewer, x, y, z, canopy);
    let sheltered = false;
    for (const face of this.nearbyRoofs(x, z)) if (roofAt(face, x, y, z, roof)) sheltered = true;
    for (const s of [pool, riffle, canopy, roof]) {
      s.x = s.gain ? s.x / s.gain : x;
      s.y = s.gain ? s.y / s.gain : y;
      s.z = s.gain ? s.z / s.gain : z;
      s.gain = Math.min(1, Math.sqrt(s.gain));
    }
    return { pool, riffle, canopy, roof, sheltered };
  }
}
