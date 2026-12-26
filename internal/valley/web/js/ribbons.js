// Roads, tracks and creeks as flat ribbons, grouped into 1024 m blocks. They are
// never drawn directly: ground.js paints them into the textures that colour and
// reshape the terrain. Runs in the worker.
import { decodeLine } from './decode.js';
import { earcut } from './earcut.js';
import { smoothstep } from './maths.js';

const BLOCK = 1024;
const SURFACE = { asphalt: 0, gravel: 1, dirt: 2, concrete: 3, wood: 4, creek: 5, dam: 6, shade: 7 }; // shade: bare ground under a bridge

// The bed of a creek against its surveyed line, a channel broken by bars and
// pools, and how far the water stands above that line.
export const BED_GLSL = /* glsl */ `
float creekBed(float d, float half_, vec2 xz) {
  float k = d / half_, size = min(half_ * 0.11, 0.6);
  float bars = valueNoise(xz * 0.22) * 0.6 + valueNoise(xz * 0.9 + 19.0) * 0.4 - 0.5;
  return size * (0.6 * k * k - 0.8) + size * 1.7 * bars * smoothstep(1.15, 0.5, k);
}
float creekLevel(float half_) { return half_ > 5.0 ? 0.3 : half_ > 2.0 ? 0.16 : 0.1; }
float creekBank(float half_) { return min(3.4, 0.8 + half_ * 0.75); } // metres from the water's edge to natural ground
vec2 roadEdge(int surface) { return surface == 0 ? vec2(1.3, 2.6) : vec2(0.4, surface == 1 ? 2.2 : 1.8); } // metres of level verge beside a road, then of cut or fill
`;
export const creekLevel = (half) => (half > 5 ? 0.3 : half > 2 ? 0.16 : 0.1);
const creekBank = (half) => Math.min(3.4, 0.8 + half * 0.75);
const roadEdge = (surface) => (surface ? [0.4, surface === SURFACE.gravel ? 2.2 : 1.8] : [1.3, 2.6]);

// Offsets to the left of each point, mitred so the width holds round bends.
export function sideways(p) {
  const n = p.length / 2;
  const out = new Float32Array(n * 2);
  for (let i = 0; i < n; i++) {
    const a = Math.max(0, i - 1) * 2;
    const b = Math.min(n - 1, i + 1) * 2;
    let dx = p[b] - p[a];
    let dz = p[b + 1] - p[a + 1];
    let l = Math.hypot(dx, dz) || 1;
    let nx = dz / l;
    let nz = -dx / l;
    if (i && i < n - 1) {
      dx = p[2 * i + 2] - p[2 * i];
      dz = p[2 * i + 3] - p[2 * i + 1];
      l = Math.hypot(dx, dz) || 1;
      const k = 1 / Math.max(0.6, (nx * dz - nz * dx) / l);
      nx *= k;
      nz *= k;
    }
    out[2 * i] = nx;
    out[2 * i + 1] = nz;
  }
  return out;
}

// World polylines: x east, z south.
export function worldLine(flat) {
  const p = decodeLine(flat);
  for (let i = 1; i < p.length; i += 2) p[i] = -p[i];
  return p;
}

export const APPLE_ROW = 4.2; // metres from one trellis to the next

// The rows across an orchard, gap metres apart: the stretches of each that lie
// inside it, and where a point some way along one stands.
export function* orchardRows(orchard, gap) {
  const p = worldLine(orchard.p);
  const c = Math.cos(orchard.a);
  const s = -Math.sin(orchard.a); // rows run along the angle, with north towards -z
  const u = Array.from({ length: p.length / 2 }, (_, i) => [p[2 * i] * c + p[2 * i + 1] * s, -p[2 * i] * s + p[2 * i + 1] * c]);
  const lo = Math.min(...u.map((q) => q[1]));
  const hi = Math.max(...u.map((q) => q[1]));
  for (let v = lo + gap; v < hi - gap / 2; v += gap) {
    const cuts = [];
    u.forEach((a, i) => {
      const b = u[(i + 1) % u.length];
      if (a[1] < v !== b[1] < v) cuts.push(a[0] + ((v - a[1]) / (b[1] - a[1])) * (b[0] - a[0]));
    });
    cuts.sort((a, b) => a - b);
    for (let i = 0; i + 1 < cuts.length; i += 2) yield { from: cuts[i], to: cuts[i + 1], at: (t) => [t * c - v * s, t * s + v * c] };
  }
}

// Looks up the line whose edge lies nearest a point, if any is within pad of it.
// Lines are given as [points, half width, heights, surface], and end round, or
// square as a ribbon does.
export function nearLine(lines, pad, square = false) {
  const cells = new Map();
  for (const [p, half, y, surface] of lines) {
    const reach = half + pad;
    for (let i = 2; i < p.length; i += 2) {
      const s = [p[i - 2], p[i - 1], p[i], p[i + 1], half, y ? y[i / 2 - 1] : 0, y ? y[i / 2] : 0, surface, square && i === 2, square && i === p.length - 2];
      for (let x = Math.floor((Math.min(s[0], s[2]) - reach) / 32); x <= Math.floor((Math.max(s[0], s[2]) + reach) / 32); x++) {
        for (let z = Math.floor((Math.min(s[1], s[3]) - reach) / 32); z <= Math.floor((Math.max(s[1], s[3]) + reach) / 32); z++) {
          const key = x * 4096 + z;
          if (!cells.has(key)) cells.set(key, []);
          cells.get(key).push(s);
        }
      }
    }
  }
  return (x, z) => {
    let best = null;
    let edge = pad;
    for (const [x0, z0, x1, z1, half, y0, y1, surface, first, last] of cells.get(Math.floor(x / 32) * 4096 + Math.floor(z / 32)) || []) {
      const dx = x1 - x0;
      const dz = z1 - z0;
      const along = ((x - x0) * dx + (z - z0) * dz) / (dx * dx + dz * dz || 1);
      if ((first && along < 0) || (last && along > 1)) continue;
      const t = Math.min(1, Math.max(0, along));
      const d = Math.hypot(x - x0 - dx * t, z - z0 - dz * t);
      if (d - half >= edge) continue;
      edge = d - half;
      best = { d, half, y: y0 + (y1 - y0) * t, surface };
    }
    return best;
  };
}

// The ground as creeks and roads leave it, cut as RIBBON_FRAGMENT cuts it: its height,
// and how far the point is from the nearest water's edge.
export function banks(features, dem) {
  const creeks = nearLine(features.creeks.map((c) => [worldLine(c.p), c.w / 20, decodeLine(c.z, 1)]), 3.4, true);
  const roads = nearLine(features.roads.map((r) => [worldLine(r.p), r.w / 20, decodeLine(r.z, 1), r.s]), 3.9, true);
  return (x, z) => {
    let y = dem.at(x, z);
    const c = creeks(x, z);
    if (c) {
      const bed = c.half > 1.4 ? Math.min(c.half * 0.11, 0.6) * (0.6 * (c.d / c.half) ** 2 - 0.8) : 0;
      y += (c.y + bed - y) * (1 - smoothstep(c.half * 0.7, c.half + creekBank(c.half), c.d));
    }
    const r = roads(x, z);
    if (r) {
      const [verge, batter] = roadEdge(r.surface);
      y += (r.y - y) * (1 - smoothstep(r.half + verge, r.half + verge + batter, r.d));
    }
    return { y, off: c ? c.d - c.half : Infinity, half: c?.half };
  };
}

export function buildRibbons(features, dem) {
  const blocks = new Map();
  const add = (line, zs, half, surface, marks, order) => {
    const side = sideways(line);
    const [verge, batter] = surface === SURFACE.creek ? [0, creekBank(half)] : surface === SURFACE.shade ? [0.4, 0] : roadEdge(surface);
    const reach = half + verge + batter;
    const n = line.length / 2;
    const v = new Float32Array(n * 14);
    let along = 0;
    for (let i = 0; i < n; i++) {
      const x = line[2 * i];
      const z = line[2 * i + 1];
      if (i) along += Math.hypot(x - line[2 * i - 2], z - line[2 * i - 1]);
      for (const s of [1, -1]) {
        const px = x + side[2 * i] * reach * s;
        const pz = z + side[2 * i + 1] * reach * s;
        v.set([px, pz, zs[i] - dem.at(px, pz), reach * s, half, along, surface + 8 * marks], (i * 2 + (s < 0 ? 1 : 0)) * 7);
      }
    }
    // A segment goes to the block holding its middle; blocks overlap a little when drawn.
    for (let i = 0; i + 1 < n; i++) {
      const key = `${Math.floor((line[2 * i] + line[2 * i + 2]) / 2 / BLOCK)},${Math.floor((line[2 * i + 1] + line[2 * i + 3]) / 2 / BLOCK)}`;
      let b = blocks.get(key);
      if (!b) blocks.set(key, (b = { quads: [] }));
      b.quads.push({ order, v, i });
    }
  };

  for (const c of features.creeks) {
    const half = c.w / 20;
    add(worldLine(c.p), decodeLine(c.z, 1), half, SURFACE.creek, 0, half < 1 ? 0 : 1);
  }
  // Dams: a floor below the water, and a bank blending out to the natural ground.
  for (const pond of features.ponds) {
    const ring = worldLine(pond.p);
    const n = ring.length / 2;
    const centre = [0, 1].map((k) => ring.filter((_, i) => i % 2 === k).reduce((s, v) => s + v, 0) / n);
    const at = (x, z, edge) => [x, z, pond.z / 10 - (pond.pool ? 1.5 : 1.1) - dem.at(x, z), edge, 1, 0, SURFACE.dam];
    const put = (corners) => {
      const key = `${Math.floor(centre[0] / BLOCK)},${Math.floor(centre[1] / BLOCK)}`;
      if (!blocks.has(key)) blocks.set(key, { quads: [] });
      blocks.get(key).quads.push({ order: 2, v: new Float32Array(corners.flat()), i: 0 });
    };
    const out = Array.from({ length: n }, (_, i) => {
      const [x, z] = [ring[2 * i] - centre[0], ring[2 * i + 1] - centre[1]];
      const k = 1 + (pond.pool ? 0.6 : 3.2) / Math.max(1, Math.hypot(x, z));
      return [centre[0] + x * k, centre[1] + z * k];
    });
    for (let i = 0; i < n; i++) {
      const j = (i + 1) % n;
      put([at(ring[2 * i], ring[2 * i + 1], 0), at(ring[2 * j], ring[2 * j + 1], 0), at(...out[i], 1), at(...out[j], 1)]);
    }
    const fill = earcut(ring);
    for (let i = 0; i < fill.length; i += 3) {
      const [a, b, c] = [0, 1, 2].map((k) => at(ring[2 * fill[i + k]], ring[2 * fill[i + k] + 1], 0));
      put([a, b, c, c]);
    }
  }
  for (const b of features.bridges) add(worldLine(b.p), decodeLine(b.z, 1), b.w / 20, SURFACE.shade, 0, -1);
  const rank = features.kinds;
  for (const r of features.roads) {
    const kind = rank[r.k];
    const marks = r.s !== SURFACE.asphalt ? 0 : kind === 'primary' || kind === 'secondary' ? 2 : kind === 'tertiary' && r.w >= 55 ? 1 : 0;
    add(worldLine(r.p), decodeLine(r.z, 1), r.w / 20, r.s, marks, 20 - r.k + (r.s === SURFACE.asphalt ? 20 : 0));
  }

  const out = [];
  for (const [key, { quads }] of blocks) {
    quads.sort((a, b) => a.order - b.order);
    const data = new Float32Array(quads.length * 4 * 7);
    const index = new Uint32Array(quads.length * 6);
    quads.forEach(({ v, i }, k) => {
      data.set(v.subarray(i * 14, i * 14 + 28), k * 28);
      index.set([0, 1, 2, 1, 3, 2].map((e) => e + k * 4), k * 6);
    });
    const [bx, bz] = key.split(',').map(Number);
    out.push({ x: (bx + 0.5) * BLOCK, z: (bz + 0.5) * BLOCK, data, index });
  }
  return out;
}
