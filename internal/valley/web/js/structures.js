// Houses, sheds, bridges, fences, power lines and water as geometry. Where they
// stand and how big they are is surveyed; roof shapes, cladding, verandas and
// fence styles are typical ones picked to suit. Runs in the worker.
import { buildBridges } from './bridges.js';
import { decodeLine } from './decode.js';
import { earcut } from './earcut.js';
import { random } from './grow.js';
import { APPLE_ROW, creekBars, creekLevel, orchardRows, passageSpeed, sideways, worldLine } from './ribbons.js';
import { MATERIAL, Solid, STEEL, TIMBER, skin } from './solid.js';

const BLOCK = 1024;
const TILE = 256;

const OPENING = { none: 0, windows: 1, door: 2, roller: 3, shop: 4 };

// Linear reflectances.
const WALLS = [[0.68, 0.66, 0.60], [0.62, 0.55, 0.42], [0.66, 0.64, 0.58], [0.38, 0.41, 0.34], [0.36, 0.40, 0.42], [0.50, 0.43, 0.33], [0.55, 0.55, 0.52], [0.22, 0.20, 0.17]];
const BRICKS = [[0.26, 0.115, 0.07], [0.33, 0.19, 0.12], [0.21, 0.12, 0.085], [0.40, 0.30, 0.21]];
const ZINC = [0.40, 0.41, 0.41];
const DARK_ROOFS = [[0.052, 0.055, 0.058], [0.07, 0.062, 0.055], [0.045, 0.065, 0.05], [0.085, 0.09, 0.095]];
const MID_ROOFS = [[0.16, 0.165, 0.165], [0.17, 0.055, 0.032], [0.075, 0.115, 0.08], [0.12, 0.14, 0.16], [0.21, 0.14, 0.09]];
const PALE_ROOFS = [[0.33, 0.33, 0.32], [0.42, 0.40, 0.34], ZINC, [0.30, 0.25, 0.2]];

const POST = skin(MATERIAL.trim, [0.6, 0.58, 0.53]);
const TRIM = skin(MATERIAL.trim, [0.62, 0.6, 0.55]);

const choose = (list, r) => list[Math.min(list.length - 1, Math.floor(r * list.length))];

function roofColour(brightness, r) {
  // brightness is what the satellite saw over the building, in thousandths.
  if (brightness > 165) return choose(PALE_ROOFS, r);
  if (brightness > 85) return choose(MID_ROOFS, r);
  return choose(DARK_ROOFS, r);
}

// One rectangular wing: walls from the ground up, a gable or hipped roof with eaves.
function wing(m, { cx, cz, angle, a, b, floor, low, eaves, pitch, hip, over, wall, roof, walls }) {
  const d = [Math.cos(angle), 0, -Math.sin(angle)];
  const e = [-Math.sin(angle), 0, -Math.cos(angle)];
  const P = (s, t, y) => [cx + d[0] * s + e[0] * t, y, cz + d[2] * s + e[2] * t];
  const tan = Math.tan(pitch);
  const rise = b * tan;
  const flip = (v) => v.map((c) => -c);
  const base = skin(MATERIAL.concrete, wall.material === MATERIAL.brick ? wall.colour : [0.24, 0.22, 0.19]);

  // Long walls face +e and -e, end walls +d and -d.
  for (const [k, half, along, n, far] of [[0, a, 'd', e, b], [1, a, 'd', flip(e), -b], [2, b, 'e', d, a], [3, b, 'e', flip(d), -a]]) {
    const at = (s, y) => (along === 'd' ? P(s, far, y) : P(far, s, y));
    const h = eaves - floor;
    const face = { ...wall, opening: walls[k], span: [2 * half, h] };
    m.face([at(-half, floor), at(half, floor), at(half, eaves), at(-half, eaves)], n, [[0, 0], [2 * half, 0], [2 * half, h], [0, h]], face, [0.72, 0.72, 0.82, 0.82]);
    m.face([at(-half, low), at(half, low), at(half, floor), at(-half, floor)], n, [[0, 0], [2 * half, 0], [2 * half, floor - low], [0, floor - low]], base, [0.4, 0.4, 0.65, 0.65]);
    if (along === 'e' && !hip) m.face([at(-half, eaves), at(half, eaves), at(0, eaves + rise)], n, [[0, h], [2 * half, h], [half, h + rise]], { ...wall, span: [2 * half, h] }, 0.85);
  }

  const cos = Math.cos(pitch);
  const sin = Math.sin(pitch);
  const drop = over * tan;
  const slope = (b + over) / cos;
  const top = eaves + rise + 0.03;
  const lift = 0.03;
  const ridge = hip ? Math.max(0, a - b) : a + over * 0.7;
  const edge = hip ? a + over : ridge;
  for (const s of [1, -1]) {
    const n = [e[0] * s * sin, cos, e[2] * s * sin];
    m.face([P(-edge, s * (b + over), eaves - drop + lift), P(edge, s * (b + over), eaves - drop + lift), P(ridge, 0, top), P(-ridge, 0, top)], n, [[-edge, slope], [edge, slope], [ridge, 0], [-ridge, 0]], roof);
    // Gutter along the eave.
    const y = eaves - drop + lift;
    const o = s * (b + over);
    m.face([P(-edge, o, y - 0.16), P(edge, o, y - 0.16), P(edge, o, y), P(-edge, o, y)], [e[0] * s, 0, e[2] * s], [[0, 0], [2 * edge, 0], [2 * edge, 0.16], [0, 0.16]], TRIM, 0.9);
    if (hip) {
      const q = [d[0] * s * sin, cos, d[2] * s * sin];
      const w = b + over;
      m.face([P(s * edge, -w, y), P(s * edge, w, y), P(s * ridge, 0, top)], q, [[-w, slope], [w, slope], [0, 0]], roof);
      m.face([P(s * edge, -w, y - 0.16), P(s * edge, w, y - 0.16), P(s * edge, w, y), P(s * edge, -w, y)], [d[0] * s, 0, d[2] * s], [[0, 0], [2 * w, 0], [2 * w, 0.16], [0, 0.16]], TRIM, 0.9);
    } else {
      for (const t of [1, -1]) { // barge boards up each gable
        m.face([P(s * edge, t * (b + over), y - 0.16), P(s * edge, 0, top - 0.17), P(s * edge, 0, top), P(s * edge, t * (b + over), y)], [d[0] * s, 0, d[2] * s], [[0, 0], [slope, 0], [slope, 0.17], [0, 0.17]], TRIM, 0.9);
      }
    }
  }
  return { P, d, e, top };
}

// A lean-to roof on posts along one long side.
function veranda(m, { P, side, a, b, floor, eaves, ground, roof, deep }) {
  const y1 = eaves - 0.12;
  const y0 = y1 - deep * 0.2;
  const inner = side * b;
  const outer = side * (b + deep);
  const n0 = P(0, side, 0);
  const o0 = P(0, 0, 0);
  const n = [(n0[0] - o0[0]) * 0.196, 0.98, (n0[2] - o0[2]) * 0.196];
  const face = [P(-a, outer, y0), P(a, outer, y0), P(a, inner, y1), P(-a, inner, y1)];
  m.face(face, n, [[-a, deep], [a, deep], [a, 0], [-a, 0]], roof);
  m.face([P(-a, outer, y0 - 0.18), P(a, outer, y0 - 0.18), P(a, outer, y0), P(-a, outer, y0)], [n[0] / 0.196, 0, n[2] / 0.196], [[0, 0], [2 * a, 0], [2 * a, 0.18], [0, 0.18]], TRIM);
  // Deck with a skirt down to the ground.
  m.face([P(-a, inner, floor - 0.03), P(a, inner, floor - 0.03), P(a, outer, floor - 0.03), P(-a, outer, floor - 0.03)], [0, 1, 0], [[0, 0], [2 * a, 0], [2 * a, deep], [0, deep]], TIMBER, [0.4, 0.4, 0.75, 0.75]);
  m.face([P(-a, outer, ground), P(a, outer, ground), P(a, outer, floor - 0.03), P(-a, outer, floor - 0.03)], [n[0] / 0.196, 0, n[2] / 0.196], [[0, 0], [2 * a, 0], [2 * a, 0.4], [0, 0.4]], TIMBER, 0.5);
  const count = Math.max(2, Math.round((2 * a) / 2.7) + 1);
  for (let i = 0; i < count; i++) {
    const s = -a + 0.08 + ((2 * a - 0.16) * i) / (count - 1);
    m.beam(P(s, outer - side * 0.08, floor - 0.03), P(s, outer - side * 0.08, y0 - 0.05), 0.1, 0.1, POST);
  }
  return face;
}

function tank(m, x, z, y, r, h) {
  const s = skin(MATERIAL.iron, ZINC);
  const n = 16;
  const ring = (i) => [Math.cos((i / n) * 6.28319), Math.sin((i / n) * 6.28319)];
  const lid = [];
  for (let i = 0; i < n; i++) {
    const [c0, s0] = ring(i);
    const [c1, s1] = ring(i + 1);
    const [cm, sm] = ring(i + 0.5);
    m.face([[x + c0 * r, y - 0.4, z + s0 * r], [x + c1 * r, y - 0.4, z + s1 * r], [x + c1 * r, y + h, z + s1 * r], [x + c0 * r, y + h, z + s0 * r]], [cm, 0, sm], [[0, 0], [0, 0.4], [h, 0.4], [h, 0]], s, [0.6, 0.6, 1, 1]);
    lid.push([x + c0 * r, y + h, z + s0 * r]);
  }
  for (let i = 0; i < n; i++) m.face([lid[i], lid[(i + 1) % n], [x, y + h + 0.25, z]], [0, 1, 0], [[0, 0], [0, 0.4], [r, 0.2]], s);
}

function building(m, b, dem, name, footprints, verandas) {
  const rects = b.r.map((r) => {
    let [x, y, w, h, angle] = [r[0] / 10, r[1] / 10, r[2] / 10, r[3] / 10, r[4]];
    if (h > w) [w, h, angle] = [h, w, angle + Math.PI / 2];
    return { cx: x, cz: -y, a: w / 2, b: h / 2, angle };
  });
  const area = rects.reduce((s, r) => s + 4 * r.a * r.b, 0);
  const rnd = random(Math.round(rects[0].cx * 10) * 7919 + Math.round(rects[0].cz * 10));
  const church = b.c === 'church' || /church|our lady/i.test(name);
  const trade = !church && (['retail', 'hotel', 'commercial', 'industrial', 'sports_centre', 'grandstand', 'library'].includes(b.c) || area > 480 || name);
  const shed = !church && !trade && (area < 48 || ['shed', 'barn', 'hut', 'shelter', 'roof', 'service'].includes(b.c) || (b.d > 60 && area > 110 && rnd() < 0.45));
  const pub = /pub|hotel/i.test(name);
  const lit = shed ? 0 : Math.round(60 + 190 * rnd());
  const seed = Math.floor(rnd() * 256);

  const roof = skin(MATERIAL.iron, shed && rnd() < 0.4 ? [0.24, 0.13, 0.085] : roofColour(b.l, rnd()), { seed });
  const wallKind = rnd();
  const wall = shed ? skin(MATERIAL.sheet, rnd() < 0.55 ? choose([ZINC, [0.30, 0.22, 0.16], [0.36, 0.35, 0.32]], rnd()) : choose(MID_ROOFS, rnd()), { seed })
    : church || (trade && !pub ? wallKind < 0.6 : wallKind < 0.3) ? skin(MATERIAL.brick, choose(BRICKS, rnd()), { seed, lit })
      : skin(MATERIAL.boards, pub ? WALLS[1] : choose(WALLS, rnd()), { seed, lit });
  const known = b.h / 10; // overall height, where it was measured
  const pitch = ((church ? 48 : shed ? 9 + 8 * rnd() : trade ? 8 + 8 * rnd() : 19 + 9 * rnd()) * Math.PI) / 180;
  const hipped = !shed && !church && rnd() < 0.45;
  const over = shed ? 0.12 : church ? 0.25 : 0.48;

  const main = rects[0];
  const corners = (r) => [[1, 1], [1, -1], [-1, 1], [-1, -1], [0, 0]].map(([i, j]) => dem.at(r.cx + Math.cos(r.angle) * r.a * i - Math.sin(r.angle) * r.b * j, r.cz - Math.sin(r.angle) * r.a * i - Math.cos(r.angle) * r.b * j));
  const under = rects.flatMap(corners);
  const high = Math.max(...under);
  const low = Math.min(...under) - 0.5;
  const mean = under.reduce((s, v) => s + v, 0) / under.length;
  const floor = Math.max(high - 0.35, mean + (shed ? 0.05 : 0.38));
  let storeys = known > 5.4 && !shed && !trade ? 2 : 1;
  if (area > 230 && !shed && !trade && rnd() < 0.12) storeys = 2;
  const rise = Math.min(main.b * Math.tan(pitch), 5);
  const eaves = floor + (church ? 4.2 : shed ? 2.3 + Math.min(1.8, area / 90) : trade ? Math.max(3.1, Math.min(6, known - rise * 0.6 || 3.4)) : storeys === 2 ? 5.4 : 2.65);

  // The front is the long side of the main wing that best faces the road.
  const front = Math.cos(b.f - (main.angle + Math.PI / 2)) >= 0 ? 0 : 1;
  rects.forEach((r, i) => {
    const w = OPENING.windows;
    const walls = shed ? [0, 0, 0, 0] : [w, w, r.b > 1.6 ? w : 0, r.b > 1.6 ? w : 0];
    if (shed) walls[area > 34 ? (r.b * 2 > 3.4 ? 2 : front) : front] = area > 20 && i === 0 ? OPENING.roller : 0;
    else if (i === 0) walls[front] = trade && !church && area < 1500 && !pub ? OPENING.shop : OPENING.door;
    const drop = i ? Math.min(0.35, 0.12 * i) : 0; // lesser wings tuck in under the main roof
    const p = wing(m, { ...r, floor, low, eaves: eaves - drop, pitch: r.b > 7.5 ? Math.min(pitch, 0.3) : pitch, hip: hipped && r.a / r.b < 2.6 + i, over, wall, roof, walls });
    footprints.push(r.cx, r.cz, r.a, r.b, r.angle, p.top);
    if (i) return;
    const side = front === 0 ? 1 : -1;
    if (!shed && !church && storeys === 1 && area > 65 && (pub || rnd() < (trade ? 0.4 : 0.62))) {
      const face = veranda(m, { P: p.P, side, a: r.a * (pub || rnd() < 0.6 ? 1 : 0.62), b: r.b, floor, eaves: eaves - drop, ground: low, roof, deep: pub ? 2.8 : 1.9 + 0.6 * rnd() });
      for (const point of face) verandas.push(...point);
    }
    if (!shed && !trade && !church && rnd() < 0.42) { // chimney
      const s = (rnd() - 0.5) * r.a * 1.1;
      const t = -side * r.b * 0.35;
      const y = eaves + r.b * 0.4 * Math.tan(pitch);
      m.beam(p.P(s, t, y), p.P(s, t, p.top + 0.9), 0.55, 0.8, skin(MATERIAL.brick, BRICKS[0], { seed }), p.d);
    }
    if (church) {
      const end = Math.cos(b.f - main.angle) >= 0 ? 1 : -1;
      const c = p.P(end * (r.a + 0.1), 0, p.top);
      m.beam(c, [c[0], c[1] + 1.5, c[2]], 0.09, 0.09, TRIM);
      const cy = c[1] + 1.05;
      m.beam([c[0] - p.e[0] * 0.4, cy, c[2] - p.e[2] * 0.4], [c[0] + p.e[0] * 0.4, cy, c[2] + p.e[2] * 0.4], 0.09, 0.09, TRIM);
    }
    if (!trade && !church && area > 60 && b.d > 14 && rnd() < 0.4) {
      const s = (rnd() < 0.5 ? -1 : 1) * (r.a - 1.6);
      const at = p.P(s, -side * (r.b + 1.75), 0);
      if (!rects.slice(1).some((q) => Math.hypot(q.cx - at[0], q.cz - at[2]) < Math.hypot(q.a, q.b) + 1)) tank(m, at[0], at[2], dem.at(at[0], at[2]), 1.25, 2.1);
    }
  });
}

function lattice(m, x, y, z, dir, h) {
  // A steel transmission tower: four legs, braces, and three crossarms.
  const s = [-dir[1], dir[0]];
  const at = (u, v, t) => [x + dir[0] * v + s[0] * u, y + t, z + dir[1] * v + s[1] * u];
  const wide = (t) => (t < h * 0.62 ? 3.9 - (2.9 * t) / (h * 0.62) : 1.0 - 0.45 * ((t - h * 0.62) / (h * 0.38)));
  const levels = [0, 0.14, 0.28, 0.41, 0.52, 0.62, 0.71, 0.8, 0.89, 1].map((k) => k * h);
  for (let i = 0; i + 1 < levels.length; i++) {
    const [t0, t1] = [levels[i], levels[i + 1]];
    const [w0, w1] = [wide(t0), wide(t1)];
    const c = [[1, 1], [1, -1], [-1, -1], [-1, 1]];
    c.forEach(([u, v], k) => {
      const [p, q] = c[(k + 1) % 4];
      m.beam(at(u * w0, v * w0, i ? t0 : -1), at(u * w1, v * w1, t1), 0.17, 0.17, STEEL);
      m.beam(at(u * w0, v * w0, t0), at(p * w1, q * w1, t1), 0.08, 0.08, STEEL);
      m.beam(at(p * w0, q * w0, t0), at(u * w1, v * w1, t1), 0.08, 0.08, STEEL);
    });
  }
  const ends = [];
  for (const [t, reach] of [[0.66 * h, 5.2], [0.79 * h, 6.4], [0.92 * h, 4.8]]) {
    for (const u of [1, -1]) {
      const w = wide(t);
      for (const v of [w, -w]) {
        m.beam(at(u * w, v, t), at(u * reach, 0, t + 0.2), 0.1, 0.1, STEEL);
        m.beam(at(u * w, v, t + h * 0.045), at(u * reach, 0, t + 0.2), 0.08, 0.08, STEEL);
      }
      const e = at(u * reach, 0, t + 0.2);
      m.beam(e, [e[0], e[1] - 2.2, e[2]], 0.16, 0.16, skin(MATERIAL.steel, [0.10, 0.075, 0.06]));
      ends.push([u * reach, t - 2]);
    }
  }
  ends.push([0, h]);
  return ends;
}

function pole(m, x, y, z, dir, h) {
  const s = [-dir[1], dir[0]];
  m.beam([x, y - 0.5, z], [x, y + h, z], 0.3, 0.3, skin(MATERIAL.timber, [0.17, 0.135, 0.105]));
  const t = h - 0.9;
  m.beam([x - s[0] * 1.5, y + t, z - s[1] * 1.5], [x + s[0] * 1.5, y + t, z + s[1] * 1.5], 0.12, 0.14, TIMBER);
  return [[-1.4, t + 0.25], [1.4, t + 0.25], [0, h + 0.25]];
}

// Posts every few metres with wires between, following the ground.
function run(line, step, dem, each) {
  let left = 0;
  let last = null;
  for (let i = 2; i < line.length; i += 2) {
    const [x0, z0, x1, z1] = [line[i - 2], line[i - 1], line[i], line[i + 1]];
    const l = Math.hypot(x1 - x0, z1 - z0);
    const n = Math.max(1, Math.round(l / step));
    for (let k = i === 2 ? 0 : 1; k <= n; k++) {
      const x = x0 + ((x1 - x0) * k) / n;
      const z = z0 + ((z1 - z0) * k) / n;
      const p = [x, dem.at(x, z), z];
      each(p, last, left++, k === 0 || k === n);
      last = p;
    }
  }
}

export function buildStructures(features, dem) {
  const blocks = new Map();
  const block = (x, z) => {
    const key = `${Math.floor(x / BLOCK)},${Math.floor(z / BLOCK)}`;
    if (!blocks.has(key)) blocks.set(key, new Solid());
    return blocks.get(key);
  };
  const tiles = new Map();
  const tile = (x, z) => {
    const key = `${Math.floor(x / TILE)},${Math.floor(z / TILE)}`;
    if (!tiles.has(key)) tiles.set(key, { posts: [], wires: [], stones: [] });
    return tiles.get(key);
  };
  const cables = [];
  const cable = (a, b, sag, width) => {
    const n = Math.max(2, Math.min(14, Math.round(Math.hypot(b[0] - a[0], b[2] - a[2]) / 22)));
    const at = (t) => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t - 4 * sag * t * (1 - t), a[2] + (b[2] - a[2]) * t];
    for (let i = 0; i < n; i++) cables.push(...at(i / n), ...at((i + 1) / n), width);
  };

  const { made, solids, footprints, roofs, decks, stones, lamps, ground: bank } = features.landmarks;
  // Keep rain shelter beyond the walls separate from the landmark label occluders.
  const verandas = [];
  for (const s of stones) tile(s[0], s[2]).stones.push(...s);
  for (const b of features.buildings) if (!made.has(b)) building(block(b.r[0][0] / 10, -b.r[0][1] / 10), b, dem, b.n >= 0 ? features.names[b.n] : '', footprints, verandas);

  // Property boundaries. Out of town they are post and wire; in it, a mix.
  const post = (p, kind, h) => tile(p[0], p[2]).posts.push(p[0], p[1], p[2], kind + Math.min(0.99, h / 10));
  const wire = (a, b, kind) => tile(a[0], a[2]).wires.push(...a, ...b, kind);
  features.fences.forEach((f, id) => {
    const line = worldLine(f.p);
    const style = random(id * 31 + 7)();
    if (f.t && style < 0.42) { // timber palings
      const colour = [0.21 + 0.1 * style, 0.18 + 0.08 * style, 0.145 + 0.05 * style];
      let along = 0;
      run(line, 2.4, dem, (p, last) => {
        if (!last || bank((p[0] + last[0]) / 2, (p[2] + last[2]) / 2).yard) return;
        const l = Math.hypot(p[0] - last[0], p[2] - last[2]);
        const n = [(p[2] - last[2]) / l, 0, -(p[0] - last[0]) / l];
        const s = skin(MATERIAL.palings, colour, { span: [l, 1.55] });
        block(p[0], p[2]).face([[last[0], last[1] - 0.1, last[2]], [p[0], p[1] - 0.1, p[2]], [p[0], p[1] + 1.55, p[2]], [last[0], last[1] + 1.55, last[2]]], n, [[along, 0], [along + l, 0], [along + l, 1.65], [along, 1.65]], s, [0.55, 0.55, 1, 1]);
        along += l;
      });
      return;
    }
    let from = null;
    run(line, 4, dem, (p, last, i, corner) => {
      const { y, off, half, yard } = bank(p[0], p[2]);
      if (yard || (off < 0.8 && half >= 1.5)) {
        from = null;
        return;
      }
      p[1] = y;
      const wood = corner || i % 4 === 0;
      post(p, wood ? 0 : 1, wood ? 1.25 : 1.15);
      if (from && (i % 2 === 0 || corner)) wire(from, p, 0);
      if (!from || i % 2 === 0 || corner) from = p;
    });
  });

  // Broken runs of gravel, with occasional riffles angling out into the
  // current. Space them in metres, independently of the survey vertices.
  features.creeks.forEach((c, id) => {
    const half = c.w / 20;
    if (half < 1.5) return;
    const rnd = random(id * 97 + 5);
    const line = worldLine(c.p);
    const zs = decodeLine(c.z, 1);
    const across = sideways(line);
    const along = new Float64Array(zs.length);
    for (let i = 1; i < zs.length; i++) {
      along[i] = along[i - 1] + Math.hypot(line[2 * i] - line[2 * i - 2], line[2 * i + 1] - line[2 * i - 1]);
    }
    const length = along[along.length - 1];
    let i = 1;
    for (let start = 1 + 5 * rnd(); start < length;) {
      const riffle = rnd() < 0.64, side = rnd() < 0.5 ? -1 : 1;
      const span = 4 + 6 * rnd(), groups = 6 + Math.floor(7 * rnd());
      const slope = (rnd() < 0.5 ? -1 : 1) * (0.48 + 0.48 * rnd());
      const placed = [], bars = [];
      const occupied = (x, z, size) => placed.some(([u, v, r]) => (u - x) ** 2 + (v - z) ** 2 < (0.78 * (r + size)) ** 2);
      for (let k = 0; k < groups; k++) {
        const f = (k + rnd()) / groups, at = start + f * span;
        if (at >= length) break;
        while (along[i] <= at) i++;
        const t = (at - along[i - 1]) / (along[i] - along[i - 1]);
        const mix = (a, b) => a + (b - a) * t;
        const level = mix(zs[i - 1], zs[i]) + creekLevel(half);
        const sample = (d) => {
          const point = (j) => mix(line[j - 2], line[j]) + d * mix(across[j - 2], across[j]);
          const x = point(2 * i), z = point(2 * i + 1);
          const bed = bank(x, z);
          return { x, z, bed, depth: level - bed.y };
        };
        // When a bar pushes the water away from the bank, probe for the
        // actual shallows. Leave some groups where they first landed.
        const d = side * half * ((riffle ? 0.46 + slope * (f - 0.5) : 0.78) + 0.38 * (rnd() - 0.5));
        const first = sample(d);
        if (first.depth < -0.04 && first.depth > -0.34) bars.push(first);
        let centre = first;
        if (k % 3 && (first.depth < 0.02 || first.depth > 0.32)) {
          const other = sample(d + side * half * (first.depth < 0.02 ? -0.44 : 0.20));
          if (Math.abs(other.depth - 0.15) < Math.abs(first.depth - 0.15)) centre = other;
        }
        const settle = (x, z, size, seed, bed) => {
          if (occupied(x, z, size)) return;
          // In a steep riffle even neighbouring cobbles have different waterlines.
          const { y, road, yard, level: water = level } = bed || bank(x, z);
          if (road < 1 + size || yard || water - y > 1 || y - water > 0.36) return;
          // Fine gravel in deep pools is already drawn into the bed.
          if (water - y > 0.13 + 2 * size) return;
          placed.push([x, z, size]);
          tile(x, z).stones.push(x, y - size * 0.14, z, size, water, seed);
        };

        // Big stones break the surface in the shallows. Let some disappear
        // under deeper water, and leave room past them in the narrow creeks.
        const { x, z, depth } = centre;
        const large = riffle ? k === 2 || rnd() < 0.19 : depth > 0.02 && k % 3 === 2;
        const radius = large ? Math.min(half * 0.39, 1.3, 0.34 + 0.85 * Math.max(0, depth) + 0.38 * rnd()) : 0.11 + (depth < 0 ? 0.22 : 0.38) * rnd() ** 2;
        for (let j = 0, count = 4 + Math.floor(6 * rnd()); j < count; j++) {
          const size = j ? 0.055 + 0.52 * radius * rnd() ** 1.5 : radius;
          const a = rnd() * 2 * Math.PI, offset = j ? radius + size + 0.62 * rnd() ** 2 : 0;
          settle(x + Math.cos(a) * offset, z + Math.sin(a) * offset, size, rnd(), j ? null : centre.bed);
        }
        // A trail of smaller cobbles left high and dry on the bar.
        if (centre !== first && first.depth < -0.03 && first.depth > -0.25) {
          const fine = random(Math.round(first.x * 10) * 7919 + Math.round(first.z * 10));
          for (let j = 0; j < 6; j++) {
            const t = 0.65 * fine();
            settle(first.x + (x - first.x) * t + fine() - 0.5, first.z + (z - first.z) * t + fine() - 0.5, 0.05 + 0.09 * fine() ** 2, fine());
          }
        }
      }
      // Fill dry pockets last. Neither the random sequence nor the space
      // available to the larger rocks disturbing the current should change.
      for (const { x, z } of bars) {
        const fine = random(Math.round(x * 10) * 7919 + Math.round(z * 10) + 17);
        for (let j = 0; j < 10; j++) {
          const u = x + 0.76 * (fine() - 0.5), v = z + 0.76 * (fine() - 0.5);
          const r = 0.025 + 0.024 * fine(), seed = fine();
          if (occupied(u, v, r)) continue;
          const { y, level, off, road, yard } = bank(u, v);
          if (level == null || off >= 0 || road < 1 + r || yard || y < level + 0.04 || y > level + 0.34) continue;
          placed.push([u, v, r]);
          tile(u, v).stones.push(u, y - 0.14 * r, v, r, level, seed);
        }
      }
      start += span + 3 + 14 * rnd();
    }
  });

  // Trellis down the apple rows.
  for (const o of features.orchards) {
    if (o.k !== 'apple') continue;
    for (const { from, to, at } of orchardRows(o, APPLE_ROW)) {
      if (to - from < 12) continue;
      run([...at(from + 2), ...at(to - 2)], 9, dem, (q, last) => {
        post(q, 2, 3.3);
        if (last) wire(last, q, 1);
      });
    }
  }

  // White posts with reflectors beside the sealed road up the valley.
  for (const r of features.roads) {
    if (features.kinds[r.k] !== 'tertiary' && features.kinds[r.k] !== 'primary') continue;
    const line = worldLine(r.p);
    const side = sideways(line);
    let next = 40;
    let along = 0;
    for (let i = 1; i < line.length / 2; i++) {
      along += Math.hypot(line[2 * i] - line[2 * i - 2], line[2 * i + 1] - line[2 * i - 1]);
      if (along < next) continue;
      next += 90;
      for (const s of [1, -1]) {
        const x = line[2 * i] + side[2 * i] * (r.w / 20 + 1.7) * s;
        const z = line[2 * i + 1] + side[2 * i + 1] * (r.w / 20 + 1.7) * s;
        post([x, bank(x, z).y, z], 3, 1.0);
      }
    }
  }

  // Transmission lines: each surveyed point is a tower.
  for (const l of features.power) {
    const line = worldLine(l.p);
    const n = line.length / 2;
    const big = l.kv >= 132;
    let before = null;
    for (let i = 0; i < n; i++) {
      const a = Math.max(0, i - 1);
      const b = Math.min(n - 1, i + 1);
      const dx = line[2 * b] - line[2 * a];
      const dz = line[2 * b + 1] - line[2 * a + 1];
      const k = Math.hypot(dx, dz) || 1;
      const dir = [dx / k, dz / k];
      const [x, z] = [line[2 * i], line[2 * i + 1]];
      const y = dem.at(x, z);
      const ends = (big ? lattice(block(x, z), x, y, z, dir, 38) : pole(block(x, z), x, y, z, dir, 15)).map(([u, t]) => [x - dir[1] * u, y + t, z + dir[0] * u]);
      if (before) ends.forEach((e, j) => cable(before[j], e, Math.hypot(e[0] - before[j][0], e[2] - before[j][2]) ** 2 * (big ? 0.000075 : 0.00011), big ? 0.03 : 0.018));
      before = ends;
    }
  }

  const spans = buildBridges(features, bank, block);
  cables.push(...spans.cables);

  return {
    solids: [...[...blocks.values()].map((m) => ({ reach: 9000, ...m.arrays() })), ...solids],
    tiles: [...tiles].map(([key, t]) => ({ key: key.split(',').map((v) => (Number(v) + 0.5) * TILE), posts: new Float32Array(t.posts), wires: new Float32Array(t.wires), stones: new Float32Array(t.stones) })),
    cables: new Float32Array(cables),
    water: buildWater(features),
    footprints: new Float32Array(footprints),
    roofs: new Float32Array(roofs),
    verandas: new Float32Array(verandas),
    decks: new Float32Array([...decks, ...spans.decks]),
    lamps,
  };
}

function buildWater(features) {
  // x, y, z, metres across, seconds from the head of the creek, half width, speed, or for speed -1 pond, -2 pool
  const v = [], bends = [];
  const index = [];
  for (const c of features.creeks) {
    const half = c.w / 20;
    if (half < 1.5) continue;
    const line = worldLine(c.p);
    const zs = decodeLine(c.z, 1);
    const side = sideways(line);
    const bars = creekBars(line);
    const n = line.length / 2;
    // Ripples are drawn by how long the water took to arrive, not how far it came. Moved
    // on by speed times the clock instead, they shear where the speed changes, and before
    // long run backwards.
    let time = 0;
    let before = 0;
    for (let i = 0; i < n; i++) {
      const a = Math.max(0, i - 2);
      const b = Math.min(n - 1, i + 2);
      const fall = Math.max(0, zs[a] - zs[b]) / Math.max(1, (b - a) * 8);
      const speed = passageSpeed(line[2 * i], line[2 * i + 1], side[2 * i], side[2 * i + 1], half, bars[i], fall);
      if (i) time += (2 * Math.hypot(line[2 * i] - line[2 * i - 2], line[2 * i + 1] - line[2 * i - 1])) / (before + speed);
      before = speed;
      const reach = half + 0.8;
      bends.push(bars[i], bars[i]);
      const first = v.length / 7;
      for (const s of [1, -1]) v.push(line[2 * i] + side[2 * i] * reach * s, zs[i] + creekLevel(half), line[2 * i + 1] + side[2 * i + 1] * reach * s, reach * s, time, half, speed);
      if (i) index.push(first - 2, first - 1, first, first - 1, first + 1, first);
    }
  }
  for (const p of features.ponds) {
    const ring = worldLine(p.p);
    const first = v.length / 7;
    for (let i = 0; i < ring.length; i += 2) v.push(ring[i], p.z / 10, ring[i + 1], 0, 0, 1, p.pool ? -2 : -1);
    index.push(...earcut(ring).map((k) => k + first));
  }
  const bar = new Float32Array(v.length / 7);
  bar.set(bends); // zero on ponds and pools
  return { data: new Float32Array(v), index: new Uint32Array(index), bar };
}
