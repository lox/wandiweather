// The valley's animals, sculpted from rounded limbs that blend into one skin.
// Runs in the worker. Metres, facing +z with the feet at the origin; sizes are
// those of adult birds and of a grown eastern grey kangaroo.
import { clamp, lerp, smoothstep } from './maths.js';

const add = (a, b, k = 1) => [a[0] + b[0] * k, a[1] + b[1] * k, a[2] + b[2] * k];
const sub = (a, b) => add(a, b, -1);
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const unit = (a) => { const l = Math.hypot(...a) || 1; return a.map((v) => v / l); };
const mix = (a, b, t) => a.map((v, i) => lerp(v, b[i], t));
const hash = (x, y, z) => { const s = Math.sin(x * 127.1 + y * 311.7 + z * 74.7) * 43758.5453; return s - Math.floor(s); };

// What the shader draws over the paint. Vanes are the spread feathers of a
// bird in flight, thin enough for the sun to shine through.
export const COVER = { feather: 0, fur: 1, horn: 2, eye: 3, vane: 4 };

class Sculpture {
  constructor(paint, blend) {
    this.paint = paint;
    this.blend = blend;
    this.limbs = [];
    this.position = [];
    this.normal = [];
    this.tint = [];
    this.joint = [];
    this.hold = [];
    this.index = [];
  }

  // A tapering limb. flat squashes it sideways and from top to bottom. Limbs
  // that share a chain meet end to end without swelling at the joint.
  limb(a, b, ra, rb, { bone, part, chain = part, up = [0, 1, 0], flat = [1, 1], from = 0, to = 1 }) {
    const along = sub(b, a);
    const length = Math.hypot(...along) || 1e-6;
    const f = unit(along);
    const s = unit(cross(Math.abs(dot(f, up)) > 0.99 ? [0, 0, 1] : up, f));
    this.limbs.push({ a, b, ra, rb, length, f, s, u: cross(f, s), flat, thin: Math.min(1, ...flat), bone, part, chain, from, to });
    this.limbs.sort((p, q) => (p.chain < q.chain ? -1 : p.chain > q.chain ? 1 : 0));
  }

  measure(l, px, py, pz, out) {
    const { a, f, s, u, ra } = l;
    const x = px - a[0], y = py - a[1], z = pz - a[2];
    const along = x * f[0] + y * f[1] + z * f[2];
    const h = clamp(along / l.length);
    const side = (x * s[0] + y * s[1] + z * s[2]) / l.flat[0];
    const over = (x * u[0] + y * u[1] + z * u[2]) / l.flat[1];
    const r = ra + (l.rb - ra) * h;
    if (out) {
      out.t = lerp(l.from, l.to, along / l.length);
      out.side = side / r;
      out.over = over / r;
    }
    const end = along - h * l.length;
    return (Math.sqrt(side * side + over * over + end * end) - r) * l.thin;
  }

  distance(x, y, z, limbs = this.limbs) {
    let all = Infinity;
    let one = Infinity;
    const join = (a, b, k) => {
      const h = Math.max(k - Math.abs(a - b), 0) / k;
      return Math.min(a, b) - (h * h * k) / 4;
    };
    for (let i = 0; i < limbs.length; i++) {
      const l = limbs[i];
      const d = this.measure(l, x, y, z);
      one = one === Infinity ? d : join(one, d, 0.3 * this.blend);
      if (i + 1 < limbs.length && limbs[i + 1].chain === l.chain) continue;
      all = all === Infinity ? one : join(all, one, this.blend);
      one = Infinity;
    }
    return all;
  }

  // Slides a point along a direction onto the skin.
  onSkin(p, way) {
    for (let i = 0; i < 12; i++) p = add(p, way, -this.distance(...p));
    return p;
  }

  slope([x, y, z], e, limbs) {
    return unit([
      this.distance(x + e, y, z, limbs) - this.distance(x - e, y, z, limbs),
      this.distance(x, y + e, z, limbs) - this.distance(x, y - e, z, limbs),
      this.distance(x, y, z + e, limbs) - this.distance(x, y, z - e, limbs),
    ]);
  }

  // bones holds up to four [bone, weight] pairs.
  vertex(p, n, colour, cover, bones) {
    this.position.push(p[0], p[1], p[2]);
    this.normal.push(Math.round(n[0] * 127), Math.round(n[1] * 127), Math.round(n[2] * 127), 0);
    this.tint.push(...colour.map((v) => Math.round(255 * Math.sqrt(clamp(v)))), cover);
    const total = bones.reduce((sum, b) => sum + b[1], 0);
    for (let k = 0; k < 4; k++) {
      this.joint.push(bones[k]?.[0] ?? bones[0][0]);
      this.hold.push(Math.round((255 * (bones[k]?.[1] ?? 0)) / total));
    }
    return this.position.length / 3 - 1;
  }

  // Paint and bones come from the limbs nearest the skin, so both change
  // gradually where one limb runs into another.
  dress(p, n, cover, limbs) {
    const colour = [0, 0, 0];
    const bones = new Map();
    const at = {};
    let total = 0;
    const near = limbs.map((l) => this.measure(l, ...p));
    const least = Math.min(...near);
    limbs.forEach((l, i) => {
      const w = Math.exp((least - near[i]) / (0.10 * this.blend));
      if (w > 0.003) {
        this.measure(l, ...p, at);
        const c = this.paint(l.part, at.t, at.over, Math.abs(at.side), hash(...p));
        for (let k = 0; k < 3; k++) colour[k] += c[k] * w;
        total += w;
      }
      bones.set(l.bone, (bones.get(l.bone) || 0) + Math.exp((least - near[i]) / (0.7 * this.blend)));
    });
    return this.vertex(p, n, colour.map((v) => v / total), cover, [...bones].sort((a, b) => b[1] - a[1]).slice(0, 4));
  }

  // Surface nets: one vertex in each cell the skin passes through. Each block
  // only weighs up the limbs that can reach it, and most hold no skin at all.
  skin(cell, cover) {
    const lo = [Infinity, Infinity, Infinity];
    const hi = [-Infinity, -Infinity, -Infinity];
    for (const { a, b, ra, rb, flat } of this.limbs) {
      const wide = Math.max(1, ...flat);
      for (const [p, r] of [[a, ra * wide], [b, rb * wide]]) for (let k = 0; k < 3; k++) {
        lo[k] = Math.min(lo[k], p[k] - r - this.blend - cell);
        hi[k] = Math.max(hi[k], p[k] + r + this.blend + cell);
      }
    }
    const BLOCK = 6;
    const [nx, ny, nz] = lo.map((v, k) => Math.ceil((hi[k] - v) / cell / BLOCK) * BLOCK);
    const at = (i, j, k) => i + nx * (j + ny * k);
    const field = new Float32Array(nx * ny * nz);
    const radius = (BLOCK * cell * Math.sqrt(3)) / 2;
    const blocks = new Map();
    const block = (i, j, k) => Math.floor(i / BLOCK) + 1024 * (Math.floor(j / BLOCK) + 1024 * Math.floor(k / BLOCK));
    for (let k = 0; k < nz; k += BLOCK) for (let j = 0; j < ny; j += BLOCK) for (let i = 0; i < nx; i += BLOCK) {
      const centre = [i, j, k].map((v, c) => lo[c] + (v + BLOCK / 2) * cell);
      const away = this.limbs.map((l) => this.measure(l, ...centre));
      const reach = Math.min(...away) + 2 * radius + 2.5 * this.blend;
      const limbs = this.limbs.filter((_, n) => away[n] <= reach);
      const d = this.distance(...centre, limbs);
      const empty = Math.abs(d) > radius + cell;
      if (!empty) blocks.set(block(i, j, k), { limbs, i, j, k });
      for (let c = k; c < k + BLOCK; c++) for (let b = j; b < j + BLOCK; b++) for (let a = i; a < i + BLOCK; a++) {
        field[at(a, b, c)] = empty ? d : this.distance(lo[0] + a * cell, lo[1] + b * cell, lo[2] + c * cell, limbs);
      }
    }
    const made = new Map();
    const step = [1, nx, nx * ny];
    const corner = [0, 0, 0];
    for (const { limbs, i: i0, j: j0, k: k0 } of blocks.values()) {
      for (let k = k0; k < Math.min(nz - 1, k0 + BLOCK); k++) for (let j = j0; j < Math.min(ny - 1, j0 + BLOCK); j++) for (let i = i0; i < Math.min(nx - 1, i0 + BLOCK); i++) {
        const o = at(i, j, k);
        let inside = 0;
        for (let c = 0; c < 8; c++) if (field[o + (c & 1) + (c >> 1 & 1) * nx + (c >> 2) * nx * ny] < 0) inside++;
        if (!inside || inside === 8) continue;
        const sum = [0, 0, 0];
        let n = 0;
        for (let axis = 0; axis < 3; axis++) for (let c = 0; c < 4; c++) {
          corner[axis] = 0;
          corner[(axis + 1) % 3] = c & 1;
          corner[(axis + 2) % 3] = c >> 1;
          const from = o + dot(corner, step);
          const u = field[from];
          const v = field[from + step[axis]];
          if (u < 0 === v < 0) continue;
          corner[axis] = u / (u - v);
          for (let q = 0; q < 3; q++) sum[q] += corner[q];
          n++;
        }
        let p = [i, j, k].map((v, c) => lo[c] + (v + sum[c] / n) * cell);
        p = add(p, this.slope(p, cell * 0.4, limbs), -this.distance(...p, limbs)); // onto the true surface
        made.set(o, this.dress(p, this.slope(p, cell * 0.4, limbs), cover, limbs));
      }
    }
    for (const [o] of made) {
      for (let axis = 0; axis < 3; axis++) {
        const b = step[(axis + 1) % 3];
        const c = step[(axis + 2) % 3];
        const start = field[o] < 0;
        if (start === field[o + step[axis]] < 0) continue;
        const quad = [o, o - b, o - b - c, o - c].map((v) => made.get(v));
        if (quad.some((v) => v === undefined)) continue;
        const [p, q, r, s] = start ? quad : quad.reverse();
        this.index.push(p, q, r, p, r, s);
      }
    }
  }

  // Bills, legs, toes, claws and crests: too fine for the skin's grid.
  tube(points, radii, { bone, colour, cover = COVER.horn, sides = 8, flat = [1, 1], up = [0, 1, 0] }) {
    const rings = points.map((p, i) => {
      const f = unit(sub(points[Math.min(i + 1, points.length - 1)], points[Math.max(i - 1, 0)]));
      const s = unit(cross(Math.abs(dot(f, up)) > 0.99 ? [0, 0, 1] : up, f));
      const u = cross(f, s);
      return Array.from({ length: sides }, (_, k) => {
        const a = (2 * Math.PI * k) / sides;
        const [c, d] = [Math.cos(a), Math.sin(a)];
        const n = unit(add(s.map((v) => (v * c) / flat[0]), u, d / flat[1]));
        const q = add(add(p, s, c * radii[i] * flat[0]), u, d * radii[i] * flat[1]);
        return this.vertex(q, n, typeof colour === 'function' ? colour(i / (points.length - 1), d) : colour, cover, [[bone, 1]]);
      });
    });
    for (let i = 1; i < rings.length; i++) for (let k = 0; k < sides; k++) {
      const m = (k + 1) % sides;
      this.index.push(rings[i - 1][k], rings[i - 1][m], rings[i][m], rings[i - 1][k], rings[i][m], rings[i][k]);
    }
  }

  ball(p, r, { bone, colour, cover }) {
    const rings = 7;
    const turns = Array.from({ length: rings }, (_, i) => Math.PI * (i / (rings - 1) - 0.5));
    this.tube(turns.map((a) => add(p, [r * Math.sin(a), 0, 0])), turns.map((a) => Math.max(1e-5, r * Math.cos(a))), { bone, colour, cover, sides: 10 });
  }

  // One flight or tail feather: a cambered vane with a rounded tip.
  feather(root, tip, width, up, { bone, colour, cover = COVER.feather, rows: count = 5 }) {
    const curl = cover === COVER.vane ? 0.10 : 0.35;
    const f = unit(sub(tip, root));
    const s = unit(cross(up, f));
    const n = cross(f, s);
    const rows = Array.from({ length: count }, (_, i) => (i / (count - 1)) ** 0.8).map((t) => [-1, 0, 1].map((e) => {
      const w = Math.min(0.5 + 1.6 * t, 1) * Math.sqrt(Math.max(0.02, 1 - Math.max(0, (t - 0.72) / 0.28) ** 2));
      const p = add(add(mix(root, tip, t), s, (e * w * width) / 2), n, width * 0.10 * (1 - e * e));
      return this.vertex(p, unit(add(n, s, curl * e)), colour(t, e), cover, [[bone, 1]]);
    }));
    for (let i = 1; i < rows.length; i++) for (let k = 0; k < 2; k++) {
      this.index.push(rows[i - 1][k], rows[i][k], rows[i][k + 1], rows[i - 1][k], rows[i][k + 1], rows[i - 1][k + 1]);
    }
  }

  arrays() {
    return {
      position: new Float32Array(this.position), normal: new Int8Array(this.normal), tint: new Uint8Array(this.tint),
      joint: new Uint8Array(this.joint), hold: new Uint8Array(this.hold), index: new Uint32Array(this.index),
    };
  }
}

export const BIRD = { body: 0, head: 1, tail: 2, left: 3, leftTip: 4, right: 5, rightTip: 6, crest: 7, leftLeg: 8, rightLeg: 9 };

const step = smoothstep;
const BLACK = [0.012, 0.012, 0.014];
const WHITE = [0.72, 0.70, 0.65];
const grey = (v) => [v, v, v];

// Each paints a part from t along it, over from the belly (-1) to the back (1),
// side from the middle (0) out, and a random number that breaks up the edges.
const KOOKABURRA = { cream: [0.60, 0.54, 0.44], brown: [0.075, 0.046, 0.030], rufous: [0.30, 0.125, 0.045], blue: [0.16, 0.36, 0.50] };
function kookaburra(part, t, over, side, r) {
  const { cream, brown, rufous, blue } = KOOKABURRA;
  const o = over + 0.16 * (r - 0.5);
  if (part === 'head') {
    const cap = step(0.62, 0.86, o) * step(0.65, 0.35, side) * (0.55 + 0.45 * r);
    const mask = step(-0.06, 0.06, o) * step(0.50, 0.38, o) * step(0.5, 0.72, side) * step(1.25, 1.0, t);
    return mix(cream, brown, Math.max(cap, mask));
  }
  if (part === 'neck') return mix(cream, brown, 0.8 * step(0.35, 0.75, o));
  if (part === 'wing') return mix(mix(brown, [0.12, 0.08, 0.055], r), blue, step(0.05, 0.12, t) * step(0.40, 0.30, t) * step(0.75, 0.3, side) * (r > 0.58 ? 0.85 : 0.04));
  if (part === 'covert') return mix(brown, blue, 0.6 * step(0.35, 0.8, t) * step(0.6, 0.2, side));
  if (part === 'primary') return mix(brown, WHITE, step(0.08, 0.2, t) * step(0.48, 0.36, t));
  if (part === 'secondary') return brown;
  if (part === 'under') return cream;
  if (part === 'tail') return t > 0.9 ? WHITE : mix(rufous, BLACK, step(0.1, 0.5, Math.sin(t * 38)));
  return mix(mix(cream, [0.42, 0.34, 0.25], 0.35 * step(0.45, 0.7, Math.sin(t * 60 + 4 * side)) * step(-0.8, 0, o)), brown, step(0.0, 0.32, o));
}

function magpie(part, t, over, side, r) {
  const o = over + 0.1 * (r - 0.5);
  if (part === 'head') return BLACK;
  if (part === 'under') return WHITE;
  if (part === 'neck') return mix(BLACK, WHITE, step(0.15, 0.4, o));
  if (part === 'wing') return mix(BLACK, WHITE, step(0.06, 0.12, t) * step(0.46, 0.38, t) * step(-0.35, 0.05, o));
  if (part === 'covert') return mix(BLACK, WHITE, step(0.7, 0.55, side));
  if (part === 'tail') return mix(WHITE, BLACK, step(0.62, 0.68, t));
  if (part === 'body') return mix(BLACK, WHITE, step(0.3, 0.15, t) * step(-0.5, -0.2, o));
  return BLACK;
}

const LEMON = [0.80, 0.62, 0.10];
function cockatoo(part, t, over, side, r) {
  const white = mix([0.74, 0.73, 0.70], [0.82, 0.81, 0.78], r);
  if (part === 'crest') return LEMON;
  if (part === 'under') return mix(white, LEMON, 0.38);
  if (part === 'head') return mix(white, LEMON, 0.22 * step(0.3, 0.1, Math.abs(over + 0.1)) * step(0.7, 0.95, side) * step(0.6, 0.3, t));
  return white;
}

const CRIMSON = [0.46, 0.012, 0.016];
const COBALT = [0.035, 0.095, 0.40];
function rosella(part, t, over, side, r) {
  const scallop = mix(CRIMSON, BLACK, r > 0.42 ? 0.92 : 0.05);
  if (part === 'head') return mix(CRIMSON, COBALT, step(-0.05, -0.25, over) * step(0.35, 0.6, t + 0.2 * side));
  if (part === 'neck') return CRIMSON;
  if (part === 'body') return mix(CRIMSON, scallop, step(0.1, 0.4, over) * step(0.2, 0.4, t));
  if (part === 'wing') return side < 0.4 && t < 0.55 ? scallop : mix([0.09, 0.19, 0.52], BLACK, step(0.75, 0.95, t) * 0.7);
  if (part === 'covert') return [0.09, 0.19, 0.52];
  if (part === 'primary' || part === 'secondary') return mix(COBALT, BLACK, 0.75 * step(0.3, 0.7, t));
  if (part === 'tail') return mix(COBALT, [0.24, 0.40, 0.66], step(0.5, 1, t));
  return CRIMSON;
}

const ROSE = [0.60, 0.135, 0.185];
function galah(part, t, over, side, r) {
  const back = mix(grey(0.27), grey(0.36), r);
  if (part === 'crest' || (part === 'head' && over > 0.35)) return [0.66, 0.42, 0.42];
  if (part === 'head' || part === 'neck' || part === 'under') return ROSE;
  if (part === 'body') return mix(ROSE, back, step(0.1, 0.35, over));
  if (part === 'tail') return mix(grey(0.34), grey(0.10), t);
  if (part === 'primary') return grey(0.13);
  return back;
}

// Sizes in metres: body length and girth, head, bill, tail, leg, wingspan and chord.
const DARK_EYE = [0.012, 0.008, 0.006];
export const BIRDS = {
  kookaburra: { paint: kookaburra, body: 0.155, girth: 0.058, head: 0.043, slope: 38, tail: [0.15, 0.062], leg: 0.024, span: 0.66, chord: 0.125, bill: { long: 0.078, r: 0.0165, top: [0.02, 0.018, 0.016], under: [0.42, 0.30, 0.18] }, eye: DARK_EYE, shin: [0.22, 0.19, 0.13] },
  magpie: { paint: magpie, body: 0.16, girth: 0.052, head: 0.029, slope: 24, tail: [0.135, 0.060], leg: 0.068, span: 0.78, chord: 0.14, bill: { long: 0.052, r: 0.0095, top: [0.34, 0.38, 0.43], under: [0.34, 0.38, 0.43], tip: [0.03, 0.03, 0.035] }, eye: [0.13, 0.035, 0.012], shin: BLACK },
  cockatoo: { paint: cockatoo, body: 0.21, girth: 0.074, head: 0.043, slope: 52, tail: [0.15, 0.085], leg: 0.030, span: 1.0, chord: 0.19, bill: { long: 0.036, r: 0.0185, hook: 0.030, top: [0.022, 0.022, 0.024], under: [0.022, 0.022, 0.024] }, crest: 0.125, eye: DARK_EYE, shin: [0.05, 0.05, 0.055] },
  rosella: { paint: rosella, body: 0.115, girth: 0.038, head: 0.026, slope: 48, tail: [0.185, 0.046], leg: 0.018, span: 0.49, chord: 0.085, bill: { long: 0.017, r: 0.0105, hook: 0.014, top: [0.50, 0.49, 0.42], under: [0.30, 0.29, 0.26] }, eye: DARK_EYE, shin: [0.12, 0.11, 0.11] },
  galah: { paint: galah, body: 0.15, girth: 0.055, head: 0.034, slope: 44, tail: [0.125, 0.062], leg: 0.022, span: 0.75, chord: 0.14, bill: { long: 0.021, r: 0.0135, hook: 0.018, top: [0.58, 0.53, 0.44], under: [0.50, 0.45, 0.38] }, crest: 0.045, eye: DARK_EYE, shin: [0.20, 0.17, 0.16] },
};

// The same bird stands with its wings folded or stretches out to fly.
function bird(spec, flying, cell) {
  const { body, girth, head, tail: [tail, fan], leg, span, chord, bill, paint, shin } = spec;
  const m = new Sculpture(paint, girth * 0.36);
  const a = ((flying ? 4 : spec.slope) * Math.PI) / 180;
  const F = [0, Math.sin(a), Math.cos(a)];
  const U = [0, Math.cos(a), -Math.sin(a)];
  const middle = flying ? [0, 0, 0] : [0, leg + girth * 1.05, 0];
  const at = (f, u = 0, x = 0) => add(add(add(middle, F, f), U, u), [1, 0, 0], x);
  const B = BIRD;
  const trunk = { bone: B.body, part: 'body', chain: 'trunk', up: U };
  const breast = at(body * 0.36);
  const rump = at(-body * 0.5, girth * 0.12);
  m.limb(rump, at(0), girth * 0.52, girth, { ...trunk, from: 0, to: 0.5 });
  m.limb(at(0), breast, girth, girth * 0.86, { ...trunk, from: 0.5, to: 1 });
  // The head stays level however upright the bird sits.
  const crown = flying ? at(body * 0.72, girth * 0.12) : add(at(body * 0.62, girth * 0.35), [0, head * 0.7, head * 0.15]);
  const nape = add(crown, [0, 0, -head * 0.22]);
  const face = add(crown, [0, -head * 0.05, head * 0.34]);
  m.limb(breast, crown, girth * 0.74, head * 0.80, { bone: B.body, part: 'neck', chain: 'trunk', up: U });
  m.limb(nape, face, head, head * 0.84, { bone: B.head, part: 'head', flat: [0.92, 1] });
  const root = at(-body * 0.62, girth * 0.16);
  const drop = flying ? 0 : 0.28;
  const T = unit(add(F.map((v) => -v), [0, -1, 0], drop));
  m.limb(rump, add(root, T, tail * 0.12), girth * 0.42, girth * 0.24, { ...trunk, from: 0, to: -0.2, flat: [1, 0.7] });

  const wing = (part, bone, n, of) => ({ bone, cover: flying ? COVER.vane : COVER.feather, colour: (t, e) => paint(part, t, n / of, Math.abs(e), hash(n, t * 7, e)) });
  for (let i = -3; i <= 3; i++) {
    const out = (i / 3) * (flying ? 0.34 : 0.10);
    const tip = add(add(root, unit(add(T, [1, 0, 0], out)), tail * (1 - 0.018 * i * i)), U, -0.0016 * Math.abs(i));
    m.feather(add(root, [1, 0, 0], i * fan * 0.09), tip, fan * 0.46, U, { ...wing('tail', B.tail, i, 3), rows: 16 });
  }

  for (const s of [-1, 1]) {
    const inner = s < 0 ? B.left : B.right;
    const outer = inner + 1;
    if (flying) {
      const arm = span * 0.21;
      const shoulder = at(body * 0.28, girth * 0.45, s * girth * 0.55);
      const wrist = add(shoulder, [s * arm, 0.012, span * 0.035]);
      const end = add(wrist, [s * span * 0.13, 0, -span * 0.028]);
      const thick = chord * 0.105;
      m.limb(shoulder, wrist, thick * 1.25, thick, { bone: inner, part: 'covert', chain: `wing${s}`, up: U, flat: [1.9, 0.55] });
      m.limb(wrist, end, thick, thick * 0.35, { bone: outer, part: 'covert', chain: `wing${s}`, up: U, flat: [1.7, 0.5] });
      for (let i = 0; i < 10; i++) {
        const p = mix(shoulder, wrist, (i + 0.3) / 9.6);
        m.feather(p, add(p, [s * 0.004 * i, 0, -chord * (0.98 - 0.012 * i)]), span * 0.052, U, wing('secondary', inner, i, 9));
      }
      // The hand's feathers fan from trailing edge to wingtip.
      const hand = span * 0.5 - girth * 0.55 - arm;
      for (let i = 0; i < 10; i++) {
        const u = i / 9;
        const turn = lerp(0.08, 1.38, u ** 0.85);
        const long = lerp(chord * 0.98, hand * 0.80, step(0, 0.75, u)) * (1 - 0.10 * step(0.8, 1, u));
        const p = mix(wrist, end, u * 0.95);
        m.feather(p, add(p, [s * long * Math.sin(turn), 0.003 * i, -long * Math.cos(turn)]), lerp(span * 0.052, span * 0.036, u), U, wing('primary', outer, i, 9));
      }
      // Coverts lap over the quills above and below.
      for (const [part, lift] of [['covert', 0.013], ['under', -0.012]]) for (let i = 0; i < 13; i++) {
        const far = i > 8;
        const p = add(far ? mix(wrist, end, (i - 9) / 4) : mix(shoulder, wrist, i / 8.5), U, lift);
        const lean = far ? 0.35 + 0.2 * (i - 9) : 0.03;
        m.feather(p, add(p, [s * chord * 0.52 * Math.sin(lean), 0, -chord * 0.52 * Math.cos(lean)]), span * 0.058, U, wing(part, far ? outer : inner, i, 12));
      }
    } else {
      const shoulder = at(body * 0.34, girth * 0.22, s * girth * 0.70);
      const elbow = at(-body * 0.08, girth * 0.14, s * girth * 0.80);
      const point = at(-body * 0.58, girth * 0.24, s * girth * 0.36);
      const side = unit([s, 0, 0]);
      m.limb(shoulder, elbow, girth * 0.52, girth * 0.58, { bone: inner, part: 'wing', chain: `wing${s}`, up: U, flat: [0.42, 1], from: 0, to: 0.45 });
      m.limb(elbow, point, girth * 0.58, girth * 0.24, { bone: inner, part: 'wing', chain: `wing${s}`, up: U, flat: [0.40, 1], from: 0.45, to: 1 });
      // Rows of coverts lie over one another like tiles, from the shoulder back.
      for (let row = 6; row >= 0; row--) for (let i = 0; i < 6; i++) {
        const f = body * (0.36 - 0.095 * row) - girth * 0.10 * (i % 2);
        const u = girth * (0.62 - 0.21 * i);
        const from = m.onSkin(at(f, u, s * girth * 1.05), [s, 0, 0]);
        const to = m.onSkin(at(f - girth * 0.58, u * 0.90, s * girth * 1.0), [s, 0, 0]);
        const t = 0.07 * row;
        const tone = hash(row * 3.1, i * 1.7, 2);
        m.feather(from, add(to, [s, 0, 0], girth * 0.035), girth * 0.36, side, { bone: inner, colour: (along, e) => mix(paint('wing', t + 0.09 * along, 0.55 - 0.2 * i, Math.abs(e) * 0.8, tone), [0, 0, 0], 0.28 * (1 - along)) });
      }
      // Folded quills run back over the rump, each just showing below the last.
      for (let i = 0; i < 7; i++) {
        const from = at(-body * 0.02, girth * (0.34 - 0.13 * i), s * girth * (1.03 - 0.012 * i));
        const to = at(-body * (0.70 + 0.045 * (6 - i)), girth * (0.36 - 0.06 * i), s * girth * 0.36);
        m.feather(from, to, girth * 0.30, side, wing(i < 3 ? 'secondary' : 'primary', inner, i, 6));
      }
    }
  }

  // Bill: a straight dagger, or the hook of a parrot.
  const base = add(face, [0, -head * 0.10, head * 0.62]);
  const { long, r, hook = 0, tip } = bill;
  const upper = hook
    ? [[0, 0.25 * r, 0], [0, 0.22 * r, long * 0.45], [0, -hook * 0.25, long * 0.80], [0, -hook * 0.7, long * 0.86], [0, -hook * 1.05, long * 0.70]]
    : [[0, 0.12 * r, 0], [0, 0.10 * r, long * 0.35], [0, 0.03 * r, long * 0.72], [0, -0.22 * r, long]];
  const taper = hook ? [1, 0.86, 0.56, 0.30, 0.03] : [1, 0.74, 0.42, 0.04];
  m.tube(upper.map((p) => add(base, p)), taper.map((v) => v * r), { bone: B.head, up: hook ? [1, 0, 0] : [0, 1, 0], flat: hook ? [0.80, 0.62] : [0.85, 0.80], sides: 10, colour: (t) => (tip && t > 0.7 ? tip : bill.top) });
  m.tube([[0, -0.42 * r, 0], [0, -0.44 * r, long * 0.42], [0, -0.30 * r, long * (hook ? 0.60 : 0.94)]].map((p) => add(base, p)), [0.78 * r, 0.56 * r, 0.05 * r], { bone: B.head, flat: [hook ? 0.6 : 0.88, 0.6], colour: (t) => (tip && t > 0.7 ? tip : bill.under) });
  for (const s of [-1, 1]) m.ball(m.onSkin(add(face, [s * head * 0.9, head * 0.20, head * 0.02]), [s, 0, 0]), head * 0.15, { bone: B.head, cover: COVER.eye, colour: spec.eye });

  if (spec.crest) for (let i = 0; i < 6; i++) {
    const p = add(crown, [0, head * (0.80 - 0.05 * i), head * (0.36 - 0.17 * i)]);
    const long2 = spec.crest * (0.62 + 0.38 * Math.sin(((i + 1) / 6) * Math.PI * 0.8));
    m.feather(p, add(p, [0, long2 * 0.42, -long2 * 0.90]), head * 0.40, [0, 0.9, 0.42], { bone: B.crest, colour: () => paint('crest', 0, 0, 0, 0.5) });
  }

  if (!flying) for (const s of [-1, 1]) {
    const hip = at(-body * 0.06, -girth * 0.62, s * girth * 0.42);
    const foot = [s * girth * 0.40, 0.004, 0.002];
    const r2 = 0.0024 + girth * 0.028;
    m.limb(add(hip, U, girth * 0.3), mix(hip, foot, 0.25), girth * 0.34, r2 * 1.6, { bone: B.body, part: 'body', chain: `leg${s}`, up: U, from: 0.5, to: 0.5 });
    const bone = s < 0 ? B.leftLeg : B.rightLeg;
    m.tube([hip, mix(hip, foot, 0.5), foot], [r2 * 1.3, r2, r2], { bone, colour: shin });
    const toe = girth * 0.48;
    for (const turn of [-0.42, 0, 0.42, Math.PI]) {
      const d = [Math.sin(turn), 0, Math.cos(turn)];
      m.tube([foot, add(foot, d, toe * 0.55), add(add(foot, d, toe), [0, -0.003, 0])], [r2, r2 * 0.85, r2 * 0.3], { bone, colour: shin, sides: 6 });
    }
  }
  m.skin(cell, COVER.feather);
  const hinge = (s) => at(body * 0.28, girth * 0.45, s * girth * 0.55);
  const joints = [middle, mix(breast, crown, 0.5), root, hinge(-1), add(hinge(-1), [-span * 0.21, 0.012, span * 0.035]), hinge(1), add(hinge(1), [span * 0.21, 0.012, span * 0.035]), add(crown, [0, head * 0.7, 0]), ...[-1, 1].map((s) => at(-body * 0.06, -girth * 0.62, s * girth * 0.42))];
  return { ...m.arrays(), joints };
}

export const ROO = { hips: 0, chest: 1, neck: 2, head: 3, leftEar: 4, rightEar: 5, leftArm: 6, rightArm: 7, leftHand: 8, rightHand: 9, leftThigh: 10, rightThigh: 11, leftShin: 12, rightShin: 13, leftFoot: 14, rightFoot: 15, tail: 16, tailMiddle: 17, tailTip: 18 };
// The bone each hangs from.
export const ROO_PARENT = [-1, 0, 1, 2, 3, 3, 1, 1, 6, 7, -1, -1, 10, 11, 12, 13, 0, 16, 17];

const PELT = { back: [0.082, 0.064, 0.049], belly: [0.29, 0.25, 0.20], dark: [0.018, 0.015, 0.013], face: [0.062, 0.048, 0.037] };
function pelt(part, t, over, side, r) {
  const { back, belly, dark, face } = PELT;
  const coat = mix(back, [0.122, 0.099, 0.077], r);
  if (part === 'body') return mix(belly, coat, step(-0.55, 0.05, over));
  if (part === 'neck' || part === 'nape') return mix(mix(belly, coat, 0.35), coat, step(-0.7, -0.15, over));
  if (part === 'head') return mix(mix(mix(belly, face, step(-0.65, -0.1, over)), dark, 0.75 * step(0.86, 1.06, t)), belly, 0.35 * step(0.55, 0.8, side) * step(0.35, 0.6, t) * step(0.9, 0.7, t));
  if (part === 'ear') return mix(coat, dark, 0.45 * step(0.6, 1, t));
  if (part === 'arm') return mix(coat, dark, step(0.62, 0.95, t));
  if (part === 'foot') return mix(coat, dark, step(0.45, 0.85, t));
  if (part === 'tail') return mix(coat, dark, step(0.55, 0.95, t));
  if (part === 'thigh') return mix(coat, belly, 0.25 * step(0.1, -0.7, over));
  return coat;
}

function kangaroo(cell) {
  const m = new Sculpture(pelt, 0.055);
  const B = ROO;
  const spine = [0, 0.55, -0.83];
  const hips = [0, 0.50, -0.12], waist = [0, 0.68, -0.02], chest = [0, 0.87, 0.09], throat = [0, 1.06, 0.155], skull = [0, 1.138, 0.165], muzzle = [0, 1.072, 0.336];
  m.limb(hips, waist, 0.182, 0.158, { bone: B.hips, part: 'body', up: spine, flat: [0.88, 1], from: 0, to: 0.5 });
  m.limb(waist, chest, 0.158, 0.112, { bone: B.chest, part: 'body', up: spine, flat: [0.88, 1], from: 0.5, to: 1 });
  m.limb(chest, throat, 0.090, 0.054, { bone: B.neck, part: 'neck', up: spine });
  m.limb(throat, skull, 0.052, 0.050, { bone: B.head, part: 'nape', chain: 'neck', up: spine });
  m.limb(skull, muzzle, 0.061, 0.030, { bone: B.head, part: 'head', flat: [0.86, 1] });
  // The tail sweeps down to the ground in one curve.
  const sweep = [[0, 0.44, -0.25, 0.098], [0, 0.285, -0.385, 0.076], [0, 0.165, -0.525, 0.060], [0, 0.092, -0.675, 0.049], [0, 0.055, -0.83, 0.040], [0, 0.036, -0.99, 0.029], [0, 0.026, -1.15, 0.015]];
  const tail = [sweep[0], sweep[2], sweep[4]].map((p) => p.slice(0, 3));
  for (let i = 0; i < 6; i++) m.limb(sweep[i].slice(0, 3), sweep[i + 1].slice(0, 3), sweep[i][3], sweep[i + 1][3], { bone: B.tail + (i >> 1), part: 'tail', from: i / 6, to: (i + 1) / 6 });
  const joints = [hips, waist, chest, throat];
  joints[B.tail] = tail[0];
  joints[B.tailMiddle] = tail[1];
  joints[B.tailTip] = tail[2];
  for (const s of [-1, 1]) {
    const k = s < 0 ? 0 : 1;
    const shoulder = [s * 0.088, 0.875, 0.12], elbow = [s * 0.115, 0.705, 0.115], wrist = [s * 0.075, 0.600, 0.235], paw = [s * 0.066, 0.555, 0.268];
    m.limb(shoulder, elbow, 0.046, 0.030, { bone: B.leftArm + k, part: 'arm', chain: `arm${s}`, from: 0, to: 0.4 });
    m.limb(elbow, wrist, 0.030, 0.019, { bone: B.leftHand + k, part: 'arm', chain: `arm${s}`, from: 0.4, to: 0.85 });
    m.limb(wrist, paw, 0.019, 0.017, { bone: B.leftHand + k, part: 'arm', chain: `arm${s}`, from: 0.85, to: 1 });
    for (let i = -2; i <= 2; i++) m.tube([add(paw, [i * 0.007, -0.004, 0.006]), add(paw, [i * 0.010, -0.030, 0.022]), add(paw, [i * 0.011, -0.046, 0.024])], [0.0055, 0.0045, 0.0012], { bone: B.leftHand + k, colour: PELT.dark, sides: 5 });
    const hip = [s * 0.105, 0.485, -0.09], knee = [s * 0.150, 0.385, 0.185], heel = [s * 0.118, 0.085, -0.115], ball = [s * 0.112, 0.030, 0.155], toe = [s * 0.112, 0.022, 0.262];
    m.limb(hip, knee, 0.138, 0.070, { bone: B.leftThigh + k, part: 'thigh', chain: `leg${s}`, flat: [0.66, 1.06] });
    m.limb(knee, heel, 0.060, 0.027, { bone: B.leftShin + k, part: 'shin', chain: `leg${s}` });
    m.limb(heel, ball, 0.030, 0.024, { bone: B.leftFoot + k, part: 'foot', chain: `leg${s}`, flat: [0.95, 0.85], from: 0, to: 0.6 });
    m.limb(ball, toe, 0.024, 0.015, { bone: B.leftFoot + k, part: 'foot', chain: `leg${s}`, from: 0.6, to: 1 });
    m.tube([toe, add(toe, [0, 0, 0.030]), add(toe, [0, -0.012, 0.058])], [0.013, 0.010, 0.0015], { bone: B.leftFoot + k, colour: PELT.dark });
    // Leaf-shaped ears, furred outside and pale within.
    const ear = [s * 0.030, 1.172, 0.148];
    const out = unit([s * 0.34, 1, -0.10]);
    const open = unit([s * 0.45, 0.05, 1]);
    const stations = [0, 0.2, 0.45, 0.7, 0.9, 1];
    m.tube(stations.map((t) => add(ear, out, 0.142 * t)), [0.016, 0.026, 0.031, 0.024, 0.011, 0.001], {
      bone: B.leftEar + k, up: open, flat: [1, 0.24], sides: 12, cover: COVER.fur,
      colour: (t, d) => (d > 0.25 ? mix([0.42, 0.34, 0.28], PELT.back, 0.25) : pelt('ear', t, 0, 0, 0.4)),
    });
    m.ball(m.onSkin([s * 0.06, 1.142, 0.218], [s, 0, 0]), 0.0115, { bone: B.head, cover: COVER.eye, colour: [0.014, 0.009, 0.006] });
    m.ball([s * 0.011, 1.077, 0.364], 0.0055, { bone: B.head, cover: COVER.horn, colour: PELT.dark });
    Object.assign(joints, { [B.leftEar + k]: ear, [B.leftArm + k]: shoulder, [B.leftHand + k]: elbow, [B.leftThigh + k]: hip, [B.leftShin + k]: knee, [B.leftFoot + k]: heel });
  }
  m.skin(cell, COVER.fur);
  return { ...m.arrays(), joints };
}

// Three levels of detail each. The coarsest still holds its outline at 60 m.
export function growFauna() {
  const levels = [1, 1.9, 3.4];
  const fauna = { kangaroo: levels.map((k) => kangaroo(0.0125 * k)) };
  for (const [name, spec] of Object.entries(BIRDS)) {
    const cell = spec.girth / 13;
    fauna[name] = levels.map((k) => bird(spec, false, cell * k));
    fauna[`${name}-flying`] = levels.map((k) => bird(spec, true, cell * k));
  }
  return fauna;
}
