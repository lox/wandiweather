// Bridges. Where each stands and how long it is comes from the map. The two swing
// bridges at the Diggings and the maroon footbridges follow photos of them.
import { decodeLine } from './decode.js';
import { deckDepth, joints, onFoot, roadMarks, sideways, worldLine } from './ribbons.js';
import { CONCRETE, MATERIAL, STEEL, TIMBER, skin } from './solid.js';

const paint = (colour) => skin(MATERIAL.trim, colour);
const wood = (colour) => skin(MATERIAL.timber, colour);
const RED = paint([0.27, 0.03, 0.025]);
const MAROON = paint([0.10, 0.032, 0.032]);
const TEAL = paint([0.035, 0.15, 0.135]);
const WHITE = paint([0.52, 0.54, 0.47]);
const INK = paint([0.015, 0.015, 0.015]);
const RUST = paint([0.17, 0.05, 0.03]);
const PINE = wood([0.42, 0.37, 0.25]);
const BROWN = wood([0.14, 0.09, 0.062]);
const PLANKS = wood([0.22, 0.19, 0.155]);
const MESH = skin(MATERIAL.concrete, [0.16, 0.165, 0.165]);
const TILES = skin(MATERIAL.concrete, [0.19, 0.195, 0.195]);
const BOARD = paint([0.30, 0.285, 0.25]);
const GRAVEL = skin(MATERIAL.concrete, [0.27, 0.205, 0.135]);
const WALL = skin(MATERIAL.concrete, [0.23, 0.215, 0.19]);
const PAVED = { asphalt: [0.12, 0.114, 0.106], concrete: [0.157, 0.139, 0.118] };

const mix = (a, b, t) => a + (b - a) * t;

export function buildBridges(features, bank, block) {
  const decks = []; // from x, y, z to x, y, z, half width
  const cables = [];
  const { beyond } = joints(features);
  for (const b of features.bridges) {
    const line = worldLine(b.p);
    if (line.length < 4) continue;
    const m = block(line[0], line[1]);
    const zs = decodeLine(b.z, 1); // level at each end with the road that comes to it
    if (b.h) hung(m, line, zs, bank, b.h === 2, cables, decks);
    else railed(m, line, zs, features.kinds[b.k], b, features.surfaces[b.s], beyond.get(b), bank, decks);
  }
  return { decks, cables };
}

// A deck with a rail each side, following its line, and cut at each end as the road is.
function railed(m, line, zs, kind, road, surface, beyond, bank, decks) {
  const n = line.length / 2;
  const cycle = kind === 'cycleway';
  const foot = onFoot(kind);
  const width = road.w / 20;
  const half = width + (foot ? 0.15 : 0.35);
  const [side, cut] = [sideways(line), sideways(line, beyond)];
  const gaps = Array.from({ length: n - 1 }, (_, i) => Math.hypot(line[2 * i + 2] - line[2 * i], line[2 * i + 3] - line[2 * i + 1]));
  const total = gaps.reduce((s, v) => s + v, 0);
  const rise = foot ? Math.min(0.3, 0.02 * total) : 0;
  const count = Math.max(2, Math.round(total / (foot ? 1.6 : 2)));
  const stations = Array.from({ length: count + 1 }, (_, k) => {
    let d = (k / count) * total;
    let i = 0;
    while (i < n - 2 && d > gaps[i]) d -= gaps[i++];
    const t = Math.min(1, d / (gaps[i] || 1));
    const q = k / count;
    const at = (a, stride, c) => mix(a[stride * i + c], a[stride * (i + 1) + c], t);
    const over = k % count ? side : cut;
    return { x: at(line, 2, 0), z: at(line, 2, 1), y: at(zs, 1, 0) + 0.02 + 4 * rise * q * (1 - q), sx: at(over, 2, 0), sz: at(over, 2, 1) };
  });
  const at = (p, u, y) => [p.x + p.sx * u, p.y + y, p.z + p.sz * u];
  const paved = surface === 'concrete' || !foot ? PAVED[surface] : undefined;
  const top = paved ? skin(MATERIAL.seal, paved, { seed: roadMarks(kind, road), span: [width, half] }) : cycle ? MESH : foot ? PLANKS : TIMBER;
  const [deck, frame] = foot ? [MAROON, MAROON] : [CONCRETE, STEEL];
  const thick = deckDepth(kind);
  const rails = cycle ? [0.3, 0.55, 0.8, 1.08] : foot ? [0.52, 1.02] : [0.62];
  const l = total / count;
  for (let k = 0; k < count; k++) {
    const [p, q] = [stations[k], stations[k + 1]];
    decks.push(p.x, p.y, p.z, q.x, q.y, q.z, half);
    m.face([at(p, half, 0), at(p, -half, 0), at(q, -half, 0), at(q, half, 0)], [0, 1, 0], [[0, k * l], [2 * half, k * l], [2 * half, k * l + l], [0, k * l + l]], top);
    m.face([at(p, half, -thick), at(p, -half, -thick), at(q, -half, -thick), at(q, half, -thick)], [0, -1, 0], [[0, 0], [2 * half, 0], [2 * half, l], [0, l]], deck, 0.35);
    for (const s of [1, -1]) {
      m.face([at(p, s * half, -thick), at(q, s * half, -thick), at(q, s * half, 0), at(p, s * half, 0)], [p.sx * s, 0, p.sz * s], [[0, 0], [l, 0], [l, thick], [0, thick]], deck, 0.8);
      rails.forEach((h, i) => {
        const cap = foot && i === rails.length - 1;
        m.beam(at(p, s * half * 0.98, h), at(q, s * half * 0.98, h), cap ? 0.13 : 0.06, cap ? 0.05 : foot ? 0.09 : 0.3, frame);
      });
    }
  }
  for (const [p, q] of [[stations[0], stations[1]], [stations[count], stations[count - 1]]]) {
    m.face([at(p, half, -thick), at(p, -half, -thick), at(p, -half, 0), at(p, half, 0)], [(p.x - q.x) / l, 0, (p.z - q.z) / l], [[0, 0], [2 * half, 0], [2 * half, thick], [0, thick]], deck, 0.8);
    if (!foot) abutment(m, p, q, l, width, half, thick, bank);
  }
  for (const p of stations) for (const s of [1, -1]) m.beam(at(p, s * half, -0.3), at(p, s * half, foot ? rails[rails.length - 1] : 0.72), 0.09, 0.09, frame);
}

// The concrete at the end of a road bridge: a wall under the deck, and a wing to each side
// that holds up the road's bank for as far as the ground drops away in front of it.
function abutment(m, p, q, l, width, half, thick, bank) {
  const on = [(q.x - p.x) / l, 0, (q.z - p.z) / l];
  const [back, front] = [1.65, 2.2]; // metres in from the end of the deck
  const at = (s, u, y) => [p.x + on[0] * s + p.sx * u, p.y + y, p.z + on[2] * s + p.sz * u];
  const ground = (s, u) => {
    const [x, , z] = at(s, u, 0);
    const { y, road } = bank(x, z);
    return { y: y - p.y, road };
  };
  const panel = (a, b, side) => {
    const across = (s, low) => [at(s, a.u, low ? a.low : a.top), at(s, b.u, low ? b.low : b.top)];
    const uv = [[a.u, a.low], [b.u, b.low], [b.u, b.top], [a.u, a.top]];
    m.face([...across(front, true), ...across(front).reverse()], on, uv, WALL);
    m.face([...across(back, true), ...across(back).reverse()], on.map((v) => -v), uv, WALL);
    m.face([...across(back), ...across(front).reverse()], [0, 1, 0], [[a.u, 0], [b.u, 0], [b.u, 0.55], [a.u, 0.55]], WALL);
    m.face([at(back, b.u, b.low), at(front, b.u, b.low), at(front, b.u, b.top), at(back, b.u, b.top)], [p.sx * side, 0, p.sz * side], [[0, b.low], [0.55, b.low], [0.55, b.top], [0, b.top]], WALL);
  };
  const low = Math.min(...[-half, 0, half].map((u) => ground(2.8, u).y)) - 0.5;
  panel({ u: -half, low, top: -thick }, { u: half, low, top: -thick }, 1);
  for (const side of [1, -1]) {
    let before = null;
    for (let u = half; u < half + 4; u += 0.7) {
      const [behind, fore] = [ground(1.3, u * side), ground(2.8, u * side)];
      if (behind.y - fore.y < 0.25 || behind.road < u - width - 0.2) break;
      const here = { u: u * side, low: fore.y - 0.5, top: behind.y + 0.07 };
      if (before) panel(before, here, side);
      before = here;
    }
  }
}

// Metres along a straight bridge from its near end, metres to the right, and height.
function axis(line) {
  const n = line.length;
  const [x, z] = [line[0], line[1]];
  const length = Math.hypot(line[n - 2] - x, line[n - 1] - z);
  const [fx, fz] = [(line[n - 2] - x) / length, (line[n - 1] - z) / length];
  const turn = (s, u, y) => [fx * s - fz * u, y, fz * s + fx * u];
  return { length, turn, at: (s, u, y) => [x + fx * s - fz * u, y, z + fz * s + fx * u] };
}

const GATE = 0.78; // half the distance between a gate's posts, which the rails up to it carry on

// A footbridge slung from a tower at each end: ramp, tower, arched span, tower, ramp.
function hung(m, line, zs, bank, gated, cables, decks) {
  const near = axis(line);
  const { length, at, turn } = near;
  const ends = [near, { at: (s, u, y) => at(length - s, -u, y), turn: (s, u, y) => turn(-s, -u, y) }];
  const ground = (e, s, u = 0) => {
    const p = e.at(s, u, 0);
    return bank(p[0], p[2]).y;
  };
  const half = gated ? 0.62 : 0.55;
  const [foot, head] = gated ? [2.7, 4.5] : [2.6, 3];
  const floors = ends.map((e) => Math.max(ground(e, 0), ground(e, foot), ground(e, head)) + (gated ? 0.32 : 0.25));
  const count = Math.round((length - 2 * head) / (gated ? 1.15 : 0.95));
  const rise = 0.022 * length;
  const tall = Math.max(2.6, 0.09 * length);
  const reach = half + 0.36; // the cables hang outside the rails
  const span = Array.from({ length: count + 1 }, (_, k) => {
    const q = k / count;
    const base = mix(floors[0], floors[1], q);
    return { s: mix(head, length - head, q), y: base + 4 * rise * q * (1 - q), cable: base + tall - 4 * (tall - rise - 1.25) * q * (1 - q) };
  });
  const lay = (a, b, w) => {
    const l = Math.hypot(b.s - a.s, b.y - a.y);
    const up = turn((a.y - b.y) / l, 0, (b.s - a.s) / l);
    const uv = [[a.s, 0], [a.s, 2 * w], [b.s, 2 * w], [b.s, 0]];
    const top = [at(a.s, -w, a.y), at(a.s, w, a.y), at(b.s, w, b.y), at(b.s, -w, b.y)];
    m.face(top, up, uv, PLANKS);
    m.face(top.map(([x, y, z]) => [x, y - 0.07, z]), up.map((v) => -v), uv, PLANKS, 0.35);
    for (const u of [-w, w]) m.beam(at(a.s, u, a.y - 0.04), at(b.s, u, b.y - 0.04), 0.08, 0.17, gated ? BROWN : PINE);
    decks.push(...at(a.s, 0, a.y), ...at(b.s, 0, b.y), w);
  };
  const wire = (a, b, r) => cables.push(...a, ...b, r);

  for (let k = 0; k <= count; k++) {
    const p = span[k];
    const q = span[k + 1];
    m.beam(at(p.s, -reach - 0.05, p.y - 0.19), at(p.s, reach + 0.05, p.y - 0.19), 0.09, 0.13, gated ? BROWN : RUST);
    if (q) lay(p, q, half);
    for (const s of [1, -1]) {
      const u = s * (half + 0.05);
      m.beam(at(p.s, u, p.y - 0.12), at(p.s, u, p.y + 1), gated ? 0.09 : 0.07, gated ? 0.09 : 0.07, gated ? BROWN : PINE);
      wire(at(p.s, s * reach, p.y - 0.15), at(p.s, s * reach, p.cable), 0.007);
      if (!q) continue;
      wire(at(p.s, s * reach, p.cable), at(q.s, s * reach, q.cable), 0.02);
      for (const h of [0.25, 0.5, 0.75]) wire(at(p.s, u, p.y + h), at(q.s, u, q.y + h), 0.002);
      if (!gated) {
        wire(at(p.s, u, p.y + 0.97), at(q.s, u, q.y + 0.97), 0.004);
        continue;
      }
      m.beam(at(p.s, u, p.y + 1.03), at(q.s, u, q.y + 1.03), 0.12, 0.075, RED);
      // Braces lean in to the middle of the span.
      const [a, b] = k < count / 2 ? [0.02, 0.96] : [0.96, 0.02];
      m.beam(at(p.s, u, p.y + a), at(q.s, u, q.y + b), 0.045, 0.13, BROWN);
    }
  }

  ends.forEach((e, i) => {
    const y = floors[i];
    const low = Math.min(ground(e, foot, 1), ground(e, foot, -1), ground(e, head, 1), ground(e, head, -1));
    const path = zs[i ? zs.length - 1 : 0];
    const start = path + 0.02;
    const s = (v) => (i ? length - v : v);
    if (gated) { // the path itself climbs to the gate
      const [a, b] = [-0.6, foot + 0.02];
      const slope = [[0, 0], [b, 0], [b, 0.4], [0, 0.4]];
      const from = path - 0.03; // it rises out of the ground, with no edge to it
      const edge = (u, t) => e.at(t ? b : a, u, t ? y - 0.02 : from);
      const under = (u, t) => e.at(t ? b : a, u * 1.5, ground(e, t ? b : a, u * 1.5) - 0.08);
      m.face([edge(-half, 0), edge(half, 0), edge(half, 1), edge(-half, 1)], [0, 1, 0], [[0, 0], [0, 2 * half], [b, 2 * half], [b, 0]], GRAVEL);
      for (const u of [-half, half]) m.face([edge(u, 0), edge(u, 1), under(u, 1), under(u, 0)], e.turn(0, u, 0.5), slope, GRAVEL, 0.8);
      decks.push(...e.at(a, 0, from), ...e.at(b, 0, y - 0.02), half);
    } else lay(...(i ? [{ s: s(foot), y }, { s: s(0), y: start }] : [{ s: 0, y: start }, { s: foot, y }]), half);
    lay(...(i ? [{ s: s(head), y }, { s: s(foot), y }] : [{ s: foot, y }, { s: head, y }]), gated ? GATE : half);
    const top = y + tall;
    for (const u of [1, -1]) {
      // Backstay from the tower down to its anchor beside the path.
      const anchor = gated ? [-1, u * 0.95] : [-2.6, u * 1.5];
      const peg = [...anchor, ground(e, ...anchor) - 0.05];
      wire(e.at(head, u * reach, top), e.at(foot, u * 0.7, top), 0.02);
      wire(e.at(foot, u * 0.7, top), e.at(...peg), 0.02);
      if (gated) {
        m.beam(e.at(...peg), e.at(mix(peg[0], foot, 0.2), mix(peg[1], u * 0.7, 0.2), mix(peg[2], top, 0.2)), 0.1, 0.1, RED);
        const [far, near] = [1.15, foot + 0.07].map((v) => [v, u * GATE, mix(start, y, Math.min(1, v / foot))]);
        const rail = (h, over) => [e.at(far[0] - over, far[1], far[2] + h), e.at(near[0], near[1], near[2] + h)];
        m.beam(e.at(far[0], far[1], ground(e, far[0], far[1]) - 0.3), e.at(far[0], far[1], far[2] + 1), 0.11, 0.11, RED);
        m.beam(...rail(1.02, 0.12), 0.15, 0.05, RED);
        m.beam(...rail(0.5, 0), 0.05, 0.1, RED);
        continue;
      }
      const posts = [0.1, foot / 2, foot - 0.1].map((v) => ({ s: v, y: mix(start, y, v / foot) }));
      posts.forEach((p, k) => {
        const q = posts[k + 1];
        const w = u * (half + 0.06);
        m.beam(e.at(p.s, w, ground(e, p.s) - 0.3), e.at(p.s, w, p.y + 1), 0.08, 0.08, PINE);
        if (q) for (const h of [0.33, 0.65, 0.95]) wire(e.at(p.s, w, p.y + h), e.at(q.s, w, q.y + h), 0.003);
      });
      m.beam(e.at(head - 0.2, u * 0.98, low - 0.4), e.at(head - 0.2, u * 0.72, top + 0.05), 0.17, 0.17, PINE);
    }
    if (gated) gate(m, e, (foot + head) / 2, y, low);
    else m.beam(e.at(head - 0.2, -1, top + 0.08), e.at(head - 0.2, 1, top + 0.08), 0.18, 0.2, PINE);
  });
}

// The strokes of 龍踪遺跡, the name over each gate, on a square 100 across with y down.
const FOOT = '10 12 12 36|10 13 36 11 34 33|12 34 34 32|23 35 23 82|23 56 38 54|11 50 12 86|6 91 42 78';
const NAME = [
  '24 5 28 13|10 18 42 15|18 22 22 32|36 20 30 32|5 37 47 33|14 44 14 75 8 94|14 45 40 43 40 90 33 85|15 57 39 56|15 70 39 69|62 5 62 22|62 13 88 10|56 24 86 21 85 37|57 39 85 37|57 39 57 84 63 92 90 92 92 78|66 50 84 48|66 62 84 60|66 74 84 72',
  `${FOOT}|68 4 72 12|50 16 47 30|50 19 94 16 88 28|58 38 84 36|48 54 96 51|72 53 72 92 64 86|60 64 50 82|82 64 92 80`,
  '44 8 46 22|44 9 84 7 82 20|46 21 82 19|64 2 64 29|34 31 94 28|46 37 46 70|46 38 82 36 82 70|47 48 81 47|47 58 81 57|47 69 81 68|56 71 42 82|70 71 86 81|14 10 22 20|8 36 26 33 16 52 26 60 14 80|8 84 30 82 60 92 96 92',
  `${FOOT}|70 6 75 15|50 28 96 25|64 28 62 60 48 90|78 27 78 90 70 84|54 44 47 62|88 42 97 60`,
].map((strokes) => strokes.split('|').map((s) => s.split(' ').map(Number)));

// A red gate tower: four posts, inscriptions down each side, the name board
// facing whoever arrives, and a tiled hip-and-gable roof with its ridge along the path.
function gate(m, { at, turn }, middle, floor, low) {
  const P = (s, u, y) => at(middle + s, u, floor + y);
  const [d, w] = [0.83, GATE];
  const beam = (a, b, wide, deep, s) => m.beam(P(...a), P(...b), wide, deep, s);
  for (const u of [-w, w]) {
    for (const s of [-d, d]) m.beam(at(middle + s, u, low - 0.4), P(s, u, 2.7), 0.14, 0.14, RED);
    beam([-d, u, 2.68], [d, u, 2.68], 0.1, 0.13, RED);
    for (const y of [0.1, 0.86, 2.22]) beam([-d, u, y], [d, u, y], 0.05, 0.06, RED);
    for (const s of [-0.38, 0.38]) {
      beam([s - 0.27, u, 1.55], [s + 0.27, u, 1.55], 0.035, 1.18, BOARD);
      for (const y of [0.95, 2.15]) beam([s - 0.3, u, y], [s + 0.3, u, y], 0.05, 0.05, RED);
      for (const e of [-0.29, 0.29]) beam([s + e, u, 0.95], [s + e, u, 2.15], 0.05, 0.05, RED);
    }
    // Lattice under the boards.
    for (const [a, b] of [[[-0.5, 0.1], [-0.5, 0.6]], [[-0.5, 0.6], [-0.1, 0.6]], [[-0.25, 0.35], [-0.25, 0.86]], [[-0.25, 0.35], [0.25, 0.35]], [[0.25, 0.1], [0.25, 0.6]], [[0.1, 0.6], [0.5, 0.6]], [[0.5, 0.35], [0.5, 0.86]], [[0.5, 0.35], [d, 0.35]], [[-d, 0.35], [-0.5, 0.35]]]) beam([a[0], u, a[1]], [b[0], u, b[1]], 0.035, 0.035, RED);
  }
  for (const s of [-d, d]) {
    beam([s, -w, 2.68], [s, w, 2.68], 0.1, 0.13, RED);
    beam([s, -w, 2.22], [s, w, 2.22], 0.07, 0.08, RED);
  }

  const out = turn(-1, 0, 0);
  beam([-d - 0.02, -0.54, 2.44], [-d - 0.02, 0.54, 2.44], 0.03, 0.34, WHITE);
  const size = 0.19;
  NAME.forEach((strokes, i) => {
    const left = -0.47 + i * 0.25;
    for (const s of strokes) {
      for (let k = 2; k < s.length; k += 2) {
        const p = [left + (s[k - 2] * size) / 100, 2.54 - (s[k - 1] * size) / 100];
        const q = [left + (s[k] * size) / 100, 2.54 - (s[k + 1] * size) / 100];
        const l = Math.hypot(q[0] - p[0], q[1] - p[1]);
        const [ex, ey] = [((q[0] - p[0]) / l) * 0.006, ((q[1] - p[1]) / l) * 0.006];
        const corner = ([a, b], f, g) => P(-d - 0.043, a + ex * f - ey * g, b + ey * f + ex * g);
        m.face([corner(p, -1, -1), corner(q, 1, -1), corner(q, 1, 1), corner(p, -1, 1)], out, [[0, 0], [l, 0], [l, 0.01], [0, 0.01]], INK);
      }
    }
  });

  // Roof: a skirt out to the eaves, and a steeper gable standing on it.
  const [W, D, eave] = [1.13, 1.2, 2.72];
  const [gw, gd, gh, ridge] = [0.55, 0.72, 0.3, 0.8];
  const skirt = (t, along, across, out_, in_) => { // where the slope up from the eave at t stops: the gable's foot, or a hip
    const r = Math.max(0, (Math.abs(t) - in_) / (along - in_));
    return [mix(out_, across, r), eave + gh * (1 - r)];
  };
  for (const k of [1, -1]) {
    tiles(m, D, (s) => P(s, k * W, eave), (s) => {
      const [u, y] = skirt(s, D, W, gw, gd);
      return P(s, k * u, y);
    }, turn(0, k * gh, W - gw), turn(1, 0, 0));
    tiles(m, W, (u) => P(k * D, u, eave), (u) => {
      const [s, y] = skirt(u, W, D, gd, gw);
      return P(k * s, u, y);
    }, turn(k * gh, 0, D - gd), turn(0, 1, 0));
    tiles(m, gd + 0.07, (s) => P(s, k * gw, eave + gh), (s) => P(s, 0, eave + ridge), turn(0, k * (ridge - gh), gw), turn(1, 0, 0));
    // Gable, its teal trim, and the ridge's upturned horn.
    m.face([P(k * gd, -gw, eave + gh), P(k * gd, gw, eave + gh), P(k * gd, 0, eave + ridge)], turn(k, 0, 0), [[0, 0], [2 * gw, 0], [gw, ridge - gh]], RED);
    beam([k * (gd + 0.03), -gw - 0.05, eave + gh + 0.05], [k * (gd + 0.03), gw + 0.05, eave + gh + 0.05], 0.05, 0.09, TEAL);
    for (const u of [1, -1]) {
      beam([k * (gd + 0.05), u * (gw + 0.06), eave + gh + 0.02], [k * (gd + 0.05), 0, eave + ridge + 0.05], 0.05, 0.08, TEAL);
      beam([k * gd, u * gw, eave + gh + 0.03], [k * D, u * W, eave + 0.03], 0.09, 0.05, TILES);
      beam([k * gd * 0.4, u * gw * 0.4, eave + gh], [k * D * 0.97, u * W * 0.97, eave - 0.06], 0.05, 0.08, TEAL);
    }
    beam([0, 0, eave + ridge + 0.05], [k * (gd + 0.12), 0, eave + ridge + 0.05], 0.1, 0.1, TILES);
    beam([k * (gd + 0.1), 0, eave + ridge + 0.04], [k * (gd + 0.27), 0, eave + ridge + 0.2], 0.08, 0.1, TILES);
  }
}

// Barrel tiles from an eave to the line above it. eaveAt and topAt give the two
// edges for a distance along the eave, which runs from -reach to reach.
export function tiles(m, reach, eaveAt, topAt, up, along) {
  const period = 0.155;
  const height = 0.033;
  const k = (2 * Math.PI) / period;
  const size = Math.hypot(...up);
  const n = up.map((v) => v / size);
  const steps = Math.round((2 * reach * 6) / period);
  for (let i = 0; i <= steps; i++) {
    const t = -reach + (2 * reach * i) / steps;
    const h = height * Math.cos(k * t);
    const tilt = height * k * Math.sin(k * t);
    const l = Math.hypot(1, tilt);
    const normal = n.map((v, c) => (v + along[c] * tilt) / l);
    const ao = 0.75 + 0.25 * Math.cos(k * t);
    const [a, b] = [eaveAt(t), topAt(t)].map((p) => p.map((v, c) => v + n[c] * h));
    const v = m.vertex(a, normal, ao, [t, 0], TILES);
    m.vertex(b, normal, ao, [t, 1], TILES);
    if (i) m.index.push(v - 2, v - 1, v, v - 1, v + 1, v);
  }
}
