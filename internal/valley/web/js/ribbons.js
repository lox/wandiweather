// Roads, tracks and creeks as flat ribbons. They are never drawn directly: ground.js
// paints them into the textures that colour and reshape the terrain. Runs in the worker.
import { decodeLine } from './decode.js';
import { earcut } from './earcut.js';
import { clamp, smoothstep } from './maths.js';

const SURFACE = { asphalt: 0, gravel: 1, dirt: 2, concrete: 3, wood: 4, creek: 5, dam: 6, shade: 7 }; // shade: bare ground under a bridge

// The bed of a creek against its surveyed line, a channel broken by bars and
// pools, and how far the water stands above that line.
export const BED_GLSL = /* glsl */ `
float creekLevel(float half_) { return half_ > 5.0 ? 0.3 : half_ > 2.0 ? 0.16 : 0.1; }
float creekDrift(vec2 p) {
  return 0.46 * sin(dot(p, vec2(0.12, 0.162))) + 0.34 * sin(dot(p, vec2(0.185, -0.092))) + 0.16 * sin(dot(p, vec2(0.315, 0.248)));
}
float shoal(vec2 p) {
  return smoothstep(-0.28, 0.72, 0.56 * sin(dot(p, vec2(0.245, -0.147))) + 0.33 * sin(dot(p, vec2(0.103, 0.284))) + 0.2 * sin(dot(p, vec2(0.452, 0.33))));
}
float creekBed(float across, float half_, float bend, vec2 xz) {
  // Match the worker's cross section, breaking up the waterline at pebble scale.
  float k = abs(across) / half_, size = min(half_ * 0.14, 0.72);
  float gravel = valueNoise(xz * 0.75) * 0.7 + valueNoise(xz * 3.8) * 0.3 - 0.5;
  float run = shoal(xz), bar = smoothstep(0.0, 0.89, sign(across) * (bend + creekDrift(xz)));
  float scallop = 0.15 * sin(dot(xz, vec2(0.57, -0.83))) + 0.11 * sin(dot(xz, vec2(1.24, 0.47))) - 0.04;
  scallop += 0.10 * smoothstep(0.35, 1.5, -sign(across) * bend);
  float edge = max(0.14, 1.05 - 0.84 * bar - 0.07 * run + (1.0 - bar) * scallop + 0.23 * gravel);
  float depth = (creekLevel(half_) + 1.07 * size) * (1.0 - 0.71 * run);
  float shelf = size * (0.20 + 0.22 * bar) * smoothstep(edge - 0.14, edge + 0.36, k);
  return creekLevel(half_) + shelf - depth * (1.0 - smoothstep(0.20 * edge, edge, k)) + 0.14 * size * gravel;
}
float creekBank(float half_) { return min(3.4, 0.8 + half_ * 0.75); } // metres from the water's edge to natural ground
vec2 roadEdge(int surface) { return surface == 0 ? vec2(1.3, 2.6) : vec2(0.4, surface == 1 ? 2.2 : 1.8); } // metres of level verge beside a road, then of cut or fill
float landing(float past, bool walled) { return 1.0 - smoothstep(1.5, walled ? 2.0 : 3.3, past); } // how much of a road is left this far past its end, under a deck
float undercut(float d, float half_) { return 1.0 - smoothstep(half_ + 0.5, half_ + 6.0, d); } // how far the ground is held down beside a bridge
float approach(float back) { return 1.0 - smoothstep(0.0, 5.0, back); } // and this far back from its end
`;
export const LINES_GLSL = /* glsl */ `
float band(float x, float a, float b, float soft) { return smoothstep(a - soft, a + soft, x) - smoothstep(b - soft, b + soft, x); }
// Paint d metres from the middle of a sealed road: a broken centre line, and edge lines too where marks is 2.
float roadLines(int marks, float d, float half_, float along, float texel) {
  float thin = min(1.0, 0.12 / texel); // lines narrower than a texel fade instead of widening
  float centre = (1.0 - smoothstep(0.05, 0.05 + texel, d)) * band(mod(along, 12.0), 0.0, marks == 1 ? 3.0 : 8.0, texel);
  return thin * (marks == 2 ? max(centre, band(d, half_ - 0.42, half_ - 0.30, texel)) : centre);
}
`;
export const creekLevel = (half) => (half > 5 ? 0.3 : half > 2 ? 0.16 : 0.1);
const creekBank = (half) => Math.min(3.4, 0.8 + half * 0.75);
const roadEdge = (surface) => (surface ? [0.4, surface === SURFACE.gravel ? 2.2 : 1.8] : [1.3, 2.6]);
const LANDING = 3.3;
const landing = (past, walled) => 1 - smoothstep(1.5, walled ? 2 : LANDING, past);
const undercut = (d, half) => 1 - smoothstep(half + 0.5, half + 6, d);
const APPROACH = 5;
const approach = (back) => 1 - smoothstep(0, APPROACH, back);
export const creekSpeed = (fall) => Math.min(2.4, 0.5 + 6 * Math.sqrt(fall)); // metres a second, from the fall over a metre
export const onFoot = (kind) => kind === 'path' || kind === 'cycleway';
export const deckDepth = (kind) => (onFoot(kind) ? 0.16 : 0.42);
export const roadMarks = (kind, { s, w }) => (s !== SURFACE.asphalt ? 0 : kind === 'primary' || kind === 'secondary' ? 2 : kind === 'tertiary' && w >= 55 ? 1 : 0);
const roadOrder = (r) => 20 - r.k + (r.s === SURFACE.asphalt ? 20 : 0);

// Offsets to the left of each point, mitred so the width holds round bends. The line may
// carry on beyond its first and last points, to the points given.
export function sideways(p, beyond = []) {
  const n = p.length / 2;
  const out = new Float32Array(n * 2);
  const at = (i) => (i < 0 ? beyond[0] : i < n ? [p[2 * i], p[2 * i + 1]] : beyond[1]);
  const heading = (a, b) => {
    if (!a || !b) return null;
    const l = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
    return [(b[0] - a[0]) / l, (b[1] - a[1]) / l];
  };
  for (let i = 0; i < n; i++) {
    const [come, go] = [heading(at(i - 1), at(i)), heading(at(i), at(i + 1))];
    const [a, b] = [come || go, go || come];
    const l = Math.hypot(a[0] + b[0], a[1] + b[1]) || 1;
    const k = 1 / (l * Math.max(0.6, l / 2)); // half their sum is the cosine of half the turn
    out[2 * i] = (a[1] + b[1]) * k;
    out[2 * i + 1] = -(a[0] + b[0]) * k;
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

// Where roads run onto bridges. The two are cut along one line, which halves the turn
// between them, so that no gap opens on the outside of a bend: beyond holds the points
// that each road or bridge carries on to past its ends. The road goes on close under the
// deck, for more than a cell of the ground's mesh, and then falls away (landings), behind a
// wall if the bridge is a road's.
// The ground beside it is held down for a few metres back from the deck (approaches).
export function joints({ roads, bridges, kinds }) {
  const beyond = new Map([...roads, ...bridges].map((way) => [way, []]));
  const landings = [];
  const approaches = [];
  const key = ([x, z]) => `${Math.round(x * 10)},${Math.round(z * 10)}`;
  const ends = (way) => {
    const p = worldLine(way.p);
    const zs = decodeLine(way.z, 1);
    const n = zs.length - 1;
    return [[0, 1], [n, n - 1]].map(([i, j], end) => {
      const [dx, dz] = [p[2 * j] - p[2 * i], p[2 * j + 1] - p[2 * i + 1]];
      const l = Math.hypot(dx, dz);
      return { way, end, at: [p[2 * i], p[2 * i + 1]], next: [p[2 * j], p[2 * j + 1]], into: [dx / l, dz / l], y: zs[i], climb: (zs[j] - zs[i]) / l };
    });
  };
  const arrivals = new Map();
  for (const e of roads.flatMap(ends)) {
    if (!arrivals.has(key(e.at))) arrivals.set(key(e.at), []);
    arrivals.get(key(e.at)).push(e);
  }
  for (const deck of bridges.flatMap(ends)) {
    const { at: [x, z], into: [dx, dz], y } = deck;
    const met = arrivals.get(key(deck.at)) || [];
    const turn = (e) => e.into[0] * dx + e.into[1] * dz; // -1 where it runs straight on
    const road = met.reduce((a, b) => (a && turn(a) <= turn(b) ? a : b), undefined);
    for (const e of met) beyond.get(e.way)[e.end] = deck.next;
    const back = road ? road.into : [-dx, -dz];
    if (road) {
      beyond.get(deck.way)[deck.end] = road.next;
      const [u, v] = [x + dx * LANDING, z + dz * LANDING];
      landings.push({
        road: road.way, walled: !deck.way.h && !onFoot(kinds[deck.way.k]), line: [x, z, u, v], zs: [y, y + deck.climb * LANDING - 0.14],
        beyond: [road.next, [u - road.into[0], v - road.into[1]]], // cut on the same slant at both ends
      });
    }
    if (!deck.way.h) {
      const top = headroom(y, kinds[deck.way.k]);
      approaches.push({ half: deck.way.w / 20, line: [x, z, x + back[0] * APPROACH, z + back[1] * APPROACH], zs: [top, top], beyond: [deck.next] });
    }
  }
  return { beyond, landings, approaches };
}

// Level or evenly sloping ground of any outline: { ring, plane, soft, surface, clear }. The ring is
// flat x and z, the plane gives a height as a + b x + c z, and soft is how many metres it takes
// to blend out to what lies around it. Without a plane the ground keeps its own shape. surface
// names what covers it, if anything does, and clear keeps all trees off it, not only the undergrowth.
export const YARD = { gravel: 1, concrete: 2, dirt: 3, bare: 4, seal: 5 };
const yardHeight = ({ plane }, x, z) => (plane ? plane[0] + plane[1] * x + plane[2] * z : 0);

// How far a point lies outside a ring, 0 for one within it.
function outside(ring, x, z) {
  let within = false;
  let best = Infinity;
  for (let i = 0, j = ring.length - 2; i < ring.length; j = i, i += 2) {
    const [x0, z0, x1, z1] = [ring[j], ring[j + 1], ring[i], ring[i + 1]];
    if (z0 > z !== z1 > z && x < x0 + ((z - z0) / (z1 - z0)) * (x1 - x0)) within = !within;
    const [dx, dz] = [x1 - x0, z1 - z0];
    const t = Math.min(1, Math.max(0, ((x - x0) * dx + (z - z0) * dz) / (dx * dx + dz * dz || 1)));
    best = Math.min(best, Math.hypot(x - x0 - dx * t, z - z0 - dz * t));
  }
  return within ? 0 : best;
}

// Looks up the yards near a point, with any that have been added to the list since the last time.
function nearYards(yards) {
  const cells = new Map();
  let known = 0;
  return (u, v) => {
    for (; known < yards.length; known++) {
      const { ring, soft } = yards[known];
      const [xs, zs] = [0, 1].map((k) => ring.filter((_, i) => i % 2 === k));
      for (let x = Math.floor((Math.min(...xs) - soft) / 32); x <= Math.floor((Math.max(...xs) + soft) / 32); x++) {
        for (let z = Math.floor((Math.min(...zs) - soft) / 32); z <= Math.floor((Math.max(...zs) + soft) / 32); z++) {
          const key = x * 4096 + z;
          if (!cells.has(key)) cells.set(key, []);
          cells.get(key).push(yards[known]);
        }
      }
    }
    return cells.get(Math.floor(u / 32) * 4096 + Math.floor(v / 32)) || [];
  };
}

// The highest the ground may stand under a deck that is held up from below.
const headroom = (y, kind) => y - deckDepth(kind) - 0.15;

// Gravel accumulates on the inside of a bend. Use the signed turn at
// each survey point, with a slower side-to-side drift on straighter runs.
// The ground, water and rocks all interpolate the same offsets.
export function creekBars(line) {
  const bars = new Float32Array(line.length / 2);
  for (let i = 2; i + 2 < line.length; i += 2) {
    const x = line[i], z = line[i + 1];
    const ax = x - line[i - 2], az = z - line[i - 1];
    const bx = line[i + 2] - x, bz = line[i + 3] - z;
    const turn = (az * bx - ax * bz) / (Math.hypot(ax, az) * Math.hypot(bx, bz) || 1);
    bars[i / 2] = 1.65 * turn;
  }
  return bars;
}

// Looks up the line whose edge lies nearest a point, if any is within pad of it.
// Lines are given as [points, half width, heights, surface, optional bar offsets], and end round, or
// square as a ribbon does.
export function nearLine(lines, pad, square = false) {
  const cells = new Map();
  for (const [p, half, y, surface, bars] of lines) {
    const reach = half + pad;
    for (let i = 2; i < p.length; i += 2) {
      const s = [p[i - 2], p[i - 1], p[i], p[i + 1], half, y ? y[i / 2 - 1] : 0, y ? y[i / 2] : 0, surface, square && i === 2, square && i === p.length - 2, bars, i / 2];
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
    for (const [x0, z0, x1, z1, half, y0, y1, surface, first, last, bars, i] of cells.get(Math.floor(x / 32) * 4096 + Math.floor(z / 32)) || []) {
      const dx = x1 - x0;
      const dz = z1 - z0;
      const along = ((x - x0) * dx + (z - z0) * dz) / (dx * dx + dz * dz || 1);
      if ((first && along < 0) || (last && along > 1)) continue;
      const t = Math.min(1, Math.max(0, along));
      const d = Math.hypot(x - x0 - dx * t, z - z0 - dz * t);
      if (d - half >= edge) continue;
      edge = d - half;
      best = { d, half, y: y0 + (y1 - y0) * t, surface, along: t * Math.hypot(dx, dz) };
      if (bars) {
        best.across = (x - x0) * dz < (z - z0) * dx ? -d : d;
        best.bend = bars[i - 1] + (bars[i] - bars[i - 1]) * t;
      }
    }
    return best;
  };
}

// Bends set the side on which sediment collects. The thread of water
// also wanders between survey points, crossing shallow runs between pools.
export function creekDrift(x, z) {
  return 0.46 * Math.sin(0.12 * x + 0.162 * z) + 0.34 * Math.sin(0.185 * x - 0.092 * z) + 0.16 * Math.sin(0.315 * x + 0.248 * z);
}

export function creekBed({ across, half, bend }, x, z) {
  const k = Math.abs(across) / half, size = Math.min(half * 0.14, 0.72);
  const run = smoothstep(-0.28, 0.72, 0.56 * Math.sin(0.245 * x - 0.147 * z) + 0.33 * Math.sin(0.103 * x + 0.284 * z) + 0.2 * Math.sin(0.452 * x + 0.33 * z));
  const bar = smoothstep(0, 0.89, Math.sign(across) * (bend + creekDrift(x, z)));
  const scallop = 0.15 * Math.sin(0.57 * x - 0.83 * z) + 0.11 * Math.sin(1.24 * x + 0.47 * z) - 0.04;
  const scour = 0.10 * smoothstep(0.35, 1.5, -Math.sign(across) * bend);
  const edge = 1.05 - 0.84 * bar - 0.07 * run + (1 - bar) * (scallop + scour);
  const depth = (creekLevel(half) + 1.07 * size) * (1 - 0.71 * run);
  const shelf = size * (0.20 + 0.22 * bar) * smoothstep(edge - 0.14, edge + 0.36, k);
  return creekLevel(half) + shelf - depth * (1 - smoothstep(0.20 * edge, edge, k));
}

// Sample the wetted cross section. For the same discharge, a wide pool
// flows more slowly than a shallow neck. Limit the fastest riffles.
export function passageSpeed(x, z, nx, nz, half, bend, fall) {
  const level = creekLevel(half);
  let sum = 0;
  for (let j = 0; j < 12; j++) {
    const across = half * ((j + 0.5) / 6 - 1);
    const bed = creekBed({ across, half, bend }, x + nx * across, z + nz * across);
    sum += Math.max(0, level - bed);
  }
  const typical = 0.39 * (level + Math.min(half * 0.14, 0.72));
  return Math.min(2.6, creekSpeed(fall) * clamp(12 * typical / Math.max(sum, 0.01), 0.5, 2.3) ** 0.75);
}

// Shared by the worker seating a tree and the viewer growing its roots.
export function creekHeight(c, x, z, y) {
  const bed = c.half > 1.4 ? creekBed(c, x, z) : 0;
  return y + (c.y + bed - y) * (1 - smoothstep(c.half * 0.7, c.half + creekBank(c.half), c.d));
}

// The ground as bridges, creeks, yards and roads leave it, cut as RIBBON_FRAGMENT cuts it: its
// height, how far the point is from the nearest edge of water and of a road, and the yard it is in.
export function banks(features, yards, dem) {
  const { landings, approaches } = joints(features);
  const spans = nearLine([
    ...features.bridges.filter((b) => !b.h).map((b) => [worldLine(b.p), b.w / 20, decodeLine(b.z, 1).map((y) => headroom(y, features.kinds[b.k])), false]),
    ...approaches.map(({ line, half, zs }) => [line, half, zs, true]),
  ], 6, true);
  const landed = nearLine(landings.map((l) => [l.line, l.road.w / 20, l.zs, l]), 3.9, true);
  const creeks = nearLine(features.creeks.map((c) => {
    const line = worldLine(c.p);
    return [line, c.w / 20, decodeLine(c.z, 1), null, creekBars(line)];
  }), 3.4, true);
  const roads = nearLine(features.roads.map((r) => [worldLine(r.p), r.w / 20, decodeLine(r.z, 1), r.s]), 3.9, true);
  const near = nearYards(yards);
  return (x, z) => {
    let y = dem.at(x, z);
    let road = Infinity;
    const lay = (r, share) => {
      const [verge, batter] = roadEdge(r.surface);
      y += (r.y - y) * share * (1 - smoothstep(r.half + verge, r.half + verge + batter, r.d));
      road = Math.min(road, r.d - r.half);
    };
    const span = spans(x, z);
    if (span && span.y < y) y += (span.y - y) * undercut(span.d, span.half) * (span.surface ? approach(span.along) : 1);
    const c = creeks(x, z);
    if (c) y = creekHeight(c, x, z, y);
    let yard = null;
    for (const q of near(x, z)) {
      const d = outside(q.ring, x, z);
      if (d === 0) yard = q;
      if (q.plane && d < q.soft) y += (yardHeight(q, x, z) - y) * (1 - smoothstep(0, q.soft, d));
    }
    const l = landed(x, z);
    if (l) lay({ ...l, surface: l.surface.road.s }, landing(l.along, l.surface.walled));
    const r = roads(x, z);
    if (r) lay(r, 1);
    return { y, off: c ? c.d - c.half : Infinity, half: c?.half, level: c && c.half >= 1.5 ? c.y + creekLevel(c.half) : undefined, road, yard };
  };
}

export function buildRibbons(features) {
  const quads = [];
  const add = (line, zs, half, surface, marks, order, beyond) => {
    const side = sideways(line, beyond);
    const bars = surface === SURFACE.creek ? creekBars(line) : null;
    const [verge, batter] = surface === SURFACE.creek ? [0, creekBank(half)] : surface === SURFACE.shade ? [0.5, 5.5] : roadEdge(surface);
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
        v.set([px, pz, zs[i], reach * s, half, bars ? bars[i] : along, surface + 8 * marks], (i * 2 + (s < 0 ? 1 : 0)) * 7);
      }
    }
    for (let i = 0; i + 1 < n; i++) quads.push({ order, v, i });
  };

  for (const c of features.creeks) {
    const half = c.w / 20;
    add(worldLine(c.p), decodeLine(c.z, 1), half, SURFACE.creek, 0, half < 1 ? 0 : 1);
  }
  // A ring filled in, and a bank from it to the points further out.
  const area = (ring, out, order, at) => {
    const n = ring.length / 2;
    const put = (corners) => quads.push({ order, v: new Float32Array(corners.flat()), i: 0 });
    for (let i = 0; i < n; i++) {
      const j = (i + 1) % n;
      put([at(ring[2 * i], ring[2 * i + 1], 0), at(ring[2 * j], ring[2 * j + 1], 0), at(...out[i], 1), at(...out[j], 1)]);
    }
    const fill = earcut(ring);
    for (let i = 0; i < fill.length; i += 3) {
      const [a, b, c] = [0, 1, 2].map((k) => at(ring[2 * fill[i + k]], ring[2 * fill[i + k] + 1], 0));
      put([a, b, c, c]);
    }
  };
  // Dams: a floor below the water, and a bank blending out to the natural ground.
  for (const pond of features.ponds) {
    const ring = worldLine(pond.p);
    const n = ring.length / 2;
    const centre = [0, 1].map((k) => ring.filter((_, i) => i % 2 === k).reduce((s, v) => s + v, 0) / n);
    const out = Array.from({ length: n }, (_, i) => {
      const [x, z] = [ring[2 * i] - centre[0], ring[2 * i + 1] - centre[1]];
      const k = 1 + (pond.pool ? 0.6 : 3.2) / Math.max(1, Math.hypot(x, z));
      return [centre[0] + x * k, centre[1] + z * k];
    });
    area(ring, out, 2, (x, z, edge) => [x, z, pond.z / 10 - (pond.pool ? 1.5 : 1.1), edge, 1, 0, SURFACE.dam]);
  }
  for (const yard of features.landmarks.yards) {
    const { ring, soft, surface = YARD.bare } = yard;
    const n = ring.length / 2;
    const closed = [ring[2 * n - 2], ring[2 * n - 1], ...ring, ring[0], ring[1]];
    const side = sideways(closed);
    const way = outside(ring, ring[0] + side[2] * 0.01, ring[1] + side[3] * 0.01) ? 1 : -1; // which side is out
    const out = Array.from({ length: n }, (_, i) => [0, 1].map((k) => ring[2 * i + k] + side[2 * i + 2 + k] * soft * way));
    area(ring, out, 3, (x, z, edge) => [x, z, yardHeight(yard, x, z), edge, soft, yard.plane ? 0 : 1, SURFACE.dam + 8 * surface]);
  }
  const { beyond, landings, approaches } = joints(features);
  for (const b of features.bridges) add(worldLine(b.p), decodeLine(b.z, 1).map((y) => headroom(y, features.kinds[b.k])), b.w / 20, SURFACE.shade, b.h ? 1 : 0, -1, beyond.get(b));
  for (const a of approaches) add(a.line, a.zs, a.half, SURFACE.shade, 2, -1, a.beyond);
  for (const l of landings) add(l.line, l.zs, l.road.w / 20, l.road.s, l.walled ? 5 : 4, roadOrder(l.road) - 0.5, l.beyond);
  for (const r of features.roads) add(worldLine(r.p), decodeLine(r.z, 1), r.w / 20, r.s, roadMarks(features.kinds[r.k], r), roadOrder(r), beyond.get(r));

  quads.sort((a, b) => a.order - b.order);
  const data = new Float32Array(quads.length * 28);
  quads.forEach(({ v, i }, k) => data.set(v.subarray(i * 14, i * 14 + 28), k * 28));
  return indexRibbons(data);
}

// The two finest paint windows move almost every frame on a fast flight.
// Give each kilometre of the survey a static draw range with enough overlap
// for either window, so moving the eye never overwrites a busy GPU buffer.
const TILE = 1024, MARGIN = 256;
const tile = (x, z) => Math.round(x / TILE) + ',' + Math.round(z / TILE);

export function indexRibbons(data) {
  const lists = new Map();
  let total = data.length / 28;
  for (let i = 0; i < data.length; i += 28) {
    const x0 = Math.min(data[i], data[i + 7], data[i + 14], data[i + 21]);
    const x1 = Math.max(data[i], data[i + 7], data[i + 14], data[i + 21]);
    const z0 = Math.min(data[i + 1], data[i + 8], data[i + 15], data[i + 22]);
    const z1 = Math.max(data[i + 1], data[i + 8], data[i + 15], data[i + 22]);
    for (let x = Math.round((x0 - MARGIN) / TILE); x <= Math.round((x1 + MARGIN) / TILE); x++) {
      for (let z = Math.round((z0 - MARGIN) / TILE); z <= Math.round((z1 + MARGIN) / TILE); z++) {
        const key = x + ',' + z;
        if (!lists.has(key)) lists.set(key, []);
        lists.get(key).push(i / 7);
        total++;
      }
    }
  }
  // Keep one copy of the vertices. Each list follows the original blend
  // order, including quads that cross a tile without a corner inside it.
  const index = new Uint32Array(total * 6), ranges = new Map();
  let k = 0;
  const quad = v => {
    index[k++] = v; index[k++] = v + 1; index[k++] = v + 2;
    index[k++] = v + 1; index[k++] = v + 3; index[k++] = v + 2;
  };
  for (let v = 0; v < data.length / 7; v += 4) quad(v);
  ranges.set('all', [0, k]);
  for (const [key, list] of lists) {
    ranges.set(key, [k, list.length * 6]);
    for (const v of list) quad(v);
  }
  return { data, index, ranges };
}

export function ribbonRange(ranges, x, z, half) {
  return ranges.get(half > MARGIN ? 'all' : tile(x, z)) ?? [0, 0];
}
