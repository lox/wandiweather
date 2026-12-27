// 5 Acres, where the hedge maze used to be: a bar and kitchen built of split slabs and whole
// logs, tables under umbrellas and arbours in front of it, and a twelve-sided rotunda on the lawn.
import { FORM } from './forest.js';
import {
  DARK, GALVANISED, GUTTER, balustrade, chair, chance, cloth, clump, festoon, gable, glass, gutter, iron, log, paint, picnic, sheet, spread, steps, table, timber, umbrella,
} from './joinery.js';
import { YARD } from './ribbons.js';
import { MATERIAL, skin } from './solid.js';

const ROOF = iron(0.36, 0.37, 0.375, { seed: 96 });
const LOG = log(0.235, 0.132, 0.072, 40);
const SILVER = log(0.23, 0.20, 0.165, 90, 0.8); // old sleepers and posts out in the weather
const BEAM = log(0.13, 0.047, 0.020, 60);
const CEILING = timber(0.29, 0.115, 0.042);
const DECK = timber(0.168, 0.110, 0.064);
const VARNISH = paint(0.26, 0.095, 0.04);
const RAIL = log(0.235, 0.148, 0.086, 12);
const HONEY = timber(0.42, 0.25, 0.11);
const BLACK = paint(0.022, 0.022, 0.024);
const WHITE = paint(0.70, 0.70, 0.67);
const HEDGE = skin(MATERIAL.hedge, [0.062, 0.088, 0.024]);
const [TEAL, TENT, CREAM, PINK] = [cloth(0.010, 0.255, 0.215), cloth(0.022, 0.022, 0.024), cloth(0.62, 0.56, 0.45), cloth(0.52, 0.115, 0.09)];

// Slabs split from the log go grey in the weather, and stay red under a roof.
const GREY = (k) => [0.125 + 0.09 * k, 0.098 + 0.072 * k, 0.074 + 0.058 * k];
const RED = (k) => [0.10 + 0.12 * k, 0.040 + 0.052 * k, 0.018 + 0.026 * k];

// A wall of slabs stood on end, no two alike, on a place whose front is the wall. top(x) is how
// high it goes, and holes are left for the doors and windows.
function slabs(p, x0, x1, top, holes = [], tone = GREY, foot = -0.06) {
  const edges = [...new Set([x0, x1, ...holes.flatMap((h) => [h.x - h.w / 2, h.x + h.w / 2])])].sort((a, b) => a - b);
  const middle = (x0 + x1) / 2;
  p.face([[x0, foot + 0.1, -0.06], [x1, foot + 0.1, -0.06], [x1, top(x1), -0.06], [middle, top(middle), -0.06], [x0, top(x0), -0.06]], BEAM, { ao: 0.25 });
  for (let e = 0; e + 1 < edges.length; e++) {
    const [a, b] = [edges[e], edges[e + 1]];
    const hole = holes.find((h) => Math.abs((a + b) / 2 - h.x) < h.w / 2);
    const n = Math.max(1, Math.round((b - a) / 0.29));
    const cuts = spread(a, b, n + 1).map((x, i) => (i && i < n ? x + 0.1 * (chance(x * 7) - 0.5) : x));
    for (let i = 0; i < n; i++) {
      const [u, v] = [cuts[i], cuts[i + 1]];
      const k = chance(u * 3.7 + e);
      const look = log(...tone(k), Math.floor(k * 250));
      for (const [y0, y1] of hole ? [[foot, hole.y], [hole.y + hole.h, top((u + v) / 2)]] : [[foot - 0.07 * chance(v), top((u + v) / 2)]]) {
        if (y1 - y0 > 0.05) p.box([u + 0.008, y0, -0.05], [v - 0.008, y1, 0.005 + 0.035 * chance(v * 5)], look, 0.95);
      }
    }
  }
}

// A window or a glazed door in a dark-red frame, with a rail across it.
function casement(p, { x, y, w, h, cols = 1 }, look = VARNISH) {
  const q = p.on(0, 0, 0.03);
  for (const u of [x - w / 2, x + w / 2]) q.box([u - 0.05, y, -0.08], [u + 0.05, y + h, 0.02], look);
  for (const v of [y + 0.05, y + h - 0.05]) q.box([x - w / 2, v - 0.05, -0.08], [x + w / 2, v + 0.05, 0.02], look);
  for (let i = 1; i < cols; i++) q.box([x - w / 2 + (w * i) / cols - 0.035, y, -0.07], [x - w / 2 + (w * i) / cols + 0.035, y + h, 0.01], look);
  glass(q, { x, y: y + 0.08, w: w - 0.1, h: h - 0.16 }, -0.05, { floor: 0, wide: 5, high: 3, lit: 210, seed: 180 });
}

// A whole log stood on end, a little crooked.
function post(p, x, z, high, r = 0.15, look = LOG) {
  const k = chance(x * 3.1 + z);
  p.tube([[x, -0.1, z, r * 1.08], [x + 0.02 * (k - 0.5), high * 0.45, z + 0.02 * (chance(k * 9) - 0.5), r], [x, high, z, r * 0.94]], r, look, 10);
}

// A stool with a rounded back, upholstered.
function stool(p, high = 0.68) {
  const blue = cloth(0.065, 0.095, 0.15);
  p.turned(0, 0, [[0.05, high - 0.1], [0.19, high - 0.06], [0.215, high], [0.001, high + 0.02]], blue, 12);
  const at = (a, y, r) => [Math.sin(a) * r, y, -Math.cos(a) * r];
  for (let i = 0; i < 9; i++) {
    const [a, b] = [-1.75 + i * 0.389, -1.36 + i * 0.389];
    const rise = (t) => high + 0.30 * Math.min(1, 1.35 * Math.cos(t * 0.8));
    p.face([at(a, high - 0.03, 0.205), at(b, high - 0.03, 0.205), at(b, rise(b), 0.235), at(a, rise(a), 0.235)], blue);
  }
  for (const [x, z] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) p.bar([x * 0.21, 0, z * 0.2], [x * 0.11, high - 0.08, z * 0.11], 0.022, 0.022, BLACK);
}

function fan(p, x, y, z, look, r = 0.65) {
  const q = p.on(x, y, z).small;
  q.bar([0, 0, 0], [0, 0.35, 0], 0.02, 0.02, look);
  q.turned(0, 0, [[0.001, -0.1], [0.09, -0.07], [0.1, 0], [0.001, 0.03]], look, 10);
  for (let k = 0; k < 4; k++) q.on(0, 0, 0, 0.4 + (k * Math.PI) / 2).box([0.08, -0.035, -0.06], [r, -0.025, 0.06], look);
}

// Flowers over a rounded bush.
function blooms(p, x, z, r, high, count, look) {
  const q = p.on(x, p.ground(x, z), z).small;
  for (let i = 0; i < count; i++) {
    const [a, k] = [i * 2.39996, chance(i * 1.7 + x)];
    const up = Math.acos(1 - 1.15 * ((i + 0.5) / count));
    const n = [Math.sin(up) * Math.sin(a), Math.cos(up), Math.sin(up) * Math.cos(a)];
    const c = [n[0] * r * (0.82 + 0.2 * k), high * (0.5 + 0.47 * n[1]), n[2] * r * (0.82 + 0.2 * k)];
    const [s, t] = [0.022 + 0.024 * chance(i * 5.3), 6.28 * chance(i * 9.1)];
    const flat = Math.hypot(n[0], n[2]) + 1e-3;
    const on = (turn) => [c[0] + (n[2] / flat) * s * Math.cos(t + turn), c[1] + s * Math.sin(t + turn), c[2] - (n[0] / flat) * s * Math.cos(t + turn)];
    q.face([on(0), on(1.3), on(2.5), on(3.8), on(5.1)], look);
  }
}

const [SOUTH, NORTH, END] = [-11.9, 7.1, 12.2]; // of the main room, and of the lower one beyond it
const [FRONT, EDGE, BACK] = [4.1, 6.7, -6.6]; // of the walls and the veranda
const [EAVES, RISE] = [3.25, 2.35];
const PORCH = [-5.1, 6.5];

export function cafe(at) {
  const p = at.on(0, 0.3);
  p.yard([[SOUTH - 0.2, EDGE - 0.1], [SOUTH - 0.2, BACK], [END + 0.1, BACK], [END + 0.1, EDGE - 0.1]], { y: -0.33, soft: 1.2, clear: true });
  p.solid(SOUTH, NORTH, BACK, FRONT, EAVES + RISE);
  p.solid(NORTH, END, -4.3, FRONT, 4.3);

  // The front: big panes and doors behind the veranda, slabs either side of it.
  const front = p.on(0, 0, FRONT);
  const within = front.shaded(0.8);
  const panes = [{ x: -3.9, y: 0.02, w: 1.7, h: 2.2, cols: 2 }, { x: -1.35, y: 0.75, w: 2.2, h: 1.5, cols: 3 }, { x: 1.55, y: 0.75, w: 2.2, h: 1.5, cols: 3 }, { x: 3.75, y: 0.02, w: 0.95, h: 2.2 }, { x: 5.4, y: 0.75, w: 1.4, h: 1.5, cols: 2 }];
  slabs(within, ...PORCH, () => EAVES, panes, RED);
  for (const w of panes) casement(within, w);
  for (const x of [-5.1, -2.65, 0.1, 3.0, 4.45, 6.5]) post(within, x, 0.02, EAVES - 0.1, 0.12);
  const south = [{ x: -9.8, y: 0.85, w: 1.5, h: 1.2, cols: 2 }, { x: -6.9, y: 0.85, w: 1.5, h: 1.2, cols: 2 }];
  slabs(front, SOUTH, PORCH[0], () => EAVES, south);
  for (const w of south) casement(front, w);
  const lower = [{ x: 9.8, y: 0.9, w: 1.6, h: 1.1, cols: 2 }];
  slabs(front, PORCH[1], END, (x) => (x < NORTH ? EAVES : 2.8), lower);
  for (const w of lower) casement(front, w);

  // The other walls, each seen from outside, with whole logs at the corners.
  const mid = (FRONT + BACK) / 2;
  const half = (FRONT - BACK) / 2;
  const pitch = (x) => EAVES + RISE * (1 - Math.abs(x) / half) - 0.02;
  const gableEnd = p.on(SOUTH, 0, mid, Math.PI / 2);
  const ends = [{ x: 2.6, y: 0.02, w: 1.0, h: 2.1 }, { x: -1.8, y: 0.9, w: 1.8, h: 1.2, cols: 2 }];
  slabs(gableEnd, -half, half, pitch, ends);
  for (const w of ends) casement(gableEnd, w);
  slabs(p.on(NORTH, 0, mid, -Math.PI / 2), -half, half, pitch);
  const [low, rise, deep] = [2.8, 1.65, (FRONT + 4.3) / 2];
  const small = p.on(END, 0, FRONT - deep, -Math.PI / 2);
  slabs(small, -deep, deep, (x) => low + rise * (1 - Math.abs(x) / deep) - 0.02);
  const rear = p.on(0, 0, BACK, Math.PI);
  const behind = [{ x: -4.6, y: 0.9, w: 1.4, h: 1.1, cols: 2 }, { x: 0.2, y: 0.02, w: 1.0, h: 2.1 }, { x: 4.2, y: 0.9, w: 1.4, h: 1.1, cols: 2 }, { x: 8.6, y: 0.9, w: 1.4, h: 1.1, cols: 2 }];
  slabs(rear, -NORTH, -SOUTH, () => EAVES, behind);
  for (const w of behind) casement(rear, w);
  slabs(p.on(0, 0, -4.3, Math.PI), -END, -NORTH, () => low);
  for (const [x, z, y] of [[SOUTH, FRONT, EAVES], [SOUTH, BACK, EAVES], [NORTH, BACK, EAVES], [END, FRONT, low], [END, -4.3, low]]) post(p, x, z, y, 0.17, SILVER);
  p.shaded(0.2).face([[SOUTH, -0.6, FRONT - 0.1], [END, -0.6, FRONT - 0.1], [END, 0, FRONT - 0.1], [SOUTH, 0, FRONT - 0.1]], DARK);
  small.shaded(0.2).face([[-deep, -0.6, -0.08], [deep, -0.6, -0.08], [deep, 0, -0.08], [-deep, 0, -0.08]], DARK);

  gable(p, { x0: SOUTH, x1: NORTH, z0: BACK, z1: FRONT, eaves: EAVES, rise: RISE, look: ROOF, trim: BEAM, over: 0.45, ends: 0.5 });
  gable(p, { x0: NORTH + 0.5, x1: END, z0: -4.3, z1: FRONT, eaves: low, rise, look: ROOF, trim: BEAM, over: 0.45, ends: 0.5 });
  p.turned(1.2, -3.4, [[0.16, 4], [0.16, 6.3], [0.23, 6.32], [0.23, 6.5], [0.02, 6.6]], GALVANISED, 12);

  veranda(p);
  grounds(p);
}

function veranda(p) {
  const [a, b] = PORCH;
  const [y0, y1, out] = [3.02, 2.58, EDGE + 0.35];
  const fall = (z) => y0 + ((y1 - y0) * (z - FRONT)) / (out - FRONT);
  sheet(p, [[a - 0.3, y1, out], [b + 0.3, y1, out], [b + 0.3, y0, FRONT], [a - 0.3, y0, FRONT]], ROOF, BEAM);
  gutter(p, [a - 0.3, y1 - 0.04, out + 0.05], [b + 0.3, y1 - 0.04, out + 0.05]);
  const under = p.shaded(0.62);
  under.face([[b + 0.25, y1 - 0.06, out - 0.03], [a - 0.25, y1 - 0.06, out - 0.03], [a - 0.25, y0 - 0.06, FRONT], [b + 0.25, y0 - 0.06, FRONT]], CEILING, { ao: [1, 1, 0.6, 0.6] });
  for (const x of spread(a - 0.2, b + 0.2, 10)) under.bar([x, y0 - 0.13, FRONT], [x, y1 - 0.13, out - 0.05], 0.065, 0.15, BEAM);
  p.bar([a - 0.3, fall(EDGE) - 0.32, EDGE], [b + 0.3, fall(EDGE) - 0.32, EDGE], 0.13, 0.23, BEAM);
  for (const x of [a, b]) under.bar([x, fall(EDGE) - 0.3, EDGE], [x, fall(EDGE) - 0.3, FRONT], 0.09, 0.2, BEAM);
  const posts = spread(a, b, 6);
  for (const x of posts) post(p, x, EDGE, fall(EDGE) - 0.42, 0.145);
  p.small.bar([b + 0.2, 2.45, EDGE + 0.28], [b + 0.17, -0.3, EDGE + 0.14], 0.09, 0.09, GUTTER);

  p.face([[a - 0.1, 0, EDGE + 0.12], [b + 0.1, 0, EDGE + 0.12], [b + 0.1, 0, FRONT], [a - 0.1, 0, FRONT]], DECK, { ao: [0.9, 0.9, 0.55, 0.55] });
  p.box([a - 0.1, -0.2, EDGE + 0.08], [b + 0.1, -0.005, EDGE + 0.13], DECK);
  p.shaded(0.25).face([[a, -0.8, EDGE], [b, -0.8, EDGE], [b, -0.2, EDGE], [a, -0.2, EDGE]], DARK);
  for (const x of [a - 0.1, b + 0.1]) p.box([x - 0.03, -0.2, FRONT], [x + 0.03, -0.005, EDGE + 0.1], DECK);
  p.floor([a, 0, (FRONT + EDGE) / 2], [b, 0, (FRONT + EDGE) / 2], (EDGE - FRONT) / 2);
  const rails = { post: RAIL, fill: 'pickets', high: 0.98, gap: 9, posts: false };
  for (let i = 0; i + 1 < posts.length; i++) balustrade(p, [posts[i] + 0.12, 0, EDGE], [posts[i + 1] - 0.12, 0, EDGE], rails);

  // High tables along the rail, a round sign at the corner, and a way out at either end.
  const dim = under.small;
  posts.slice(0, 5).forEach((x, i) => {
    const t = dim.on(x + 1.15, 0, EDGE - 0.95, Math.PI / 2 + 0.03 * (i - 2));
    t.box([-0.72, 0.99, -0.36], [0.72, 1.03, 0.36], HONEY);
    for (const u of [-0.5, 0.5]) {
      for (const w of [-0.24, 0.24]) t.box([u - 0.04, 0, w - 0.04], [u + 0.04, 0.99, w + 0.04], BLACK);
      t.box([u - 0.04, 0, -0.24], [u + 0.04, 0.05, 0.24], BLACK);
    }
    for (const [u, w] of [[-0.35, 0.66], [0.3, 0.68], [-0.32, -0.66], [0.34, -0.64]]) stool(t.on(u, 0, w, w > 0 ? Math.PI : 0));
    t.turned(0.1, 0.05, [[0.04, 1.03], [0.05, 1.03], [0.05, 1.17], [0.001, 1.17]], WHITE, 10);
  });
  for (const x of [-3.2, 0.7, 4.6]) fan(under, x, 2.32, 5.4, BLACK);
  for (const x of [-4, -0.6, 2.6, 5.4]) under.lamp([x, 2.35, 5.0], 2.2, 0.045);
  dim.on(-4.6, 0, FRONT + 0.75, -Math.PI / 2).sign('entrance', 0, 2.28, 0.01, { back: [0.7, 0.7, 0.66] });
  const sign = p.on(b, 1.96, EDGE + 0.62, -Math.PI / 2);
  sign.plate(spread(0, 2 * Math.PI, 33).slice(1).map((t) => [0.41 * Math.cos(t), 0.41 * Math.sin(t)]), -0.09, 0.18, BLACK);
  sign.sign('acres', 0, 0, 0.095);
  sign.on(0, 0, 0, Math.PI).sign('acres', 0, 0, 0.095);
  p.small.bar([b, 1.96, EDGE + 0.1], [b, 1.96, EDGE + 0.25], 0.06, 0.12, BLACK);
  const step = p.on(b + 0.1, 0, (FRONT + EDGE) / 2 - 0.2, -Math.PI / 2);
  const drop = -p.ground(b + 1, 5.2);
  steps(step.on(0, -drop, 0), -0.7, 0.7, drop, 0, 1, DECK, 0.34);
  step.floor([0, -drop, 0.8], [0, 0, -0.1], 0.7);
  for (const x of [-0.85, 0.85]) {
    step.box([x - 0.08, -drop - 0.1, 0.62], [x + 0.08, 0.95, 0.78], SILVER);
    step.turned(x, 0.7, [[0.05, 0.95], [0.085, 1.0], [0.085, 1.06], [0.001, 1.12]], SILVER, 8);
    balustrade(step, [x, 0, 0.02], [x, 0, 0.62], rails);
  }
  const ramp = p.on(a - 0.1, 0, (FRONT + EDGE) / 2 - 0.1, Math.PI / 2);
  const away = p.ground(a - 3.2, 5.2);
  ramp.face([[-0.8, away + 0.02, 3], [0.8, away + 0.02, 3], [0.8, 0, 0], [-0.8, 0, 0]], DECK);
  ramp.floor([0, away, 3.1], [0, 0, -0.1], 0.8);
  for (const x of [-0.85, 0.85]) balustrade(ramp, [x, 0, 0.05], [x, away, 2.9], { ...rails, post: SILVER, posts: true, gap: 2.8 });
}

// The garden between the veranda and the road. The photos show what is in it; where each thing
// stands is worked out from what is seen behind it, and is only near.
function grounds(p) {
  const on = (x, z, turn = 0) => p.on(x, p.ground(x, z), z, turn);
  p.yard([[-42, 3], [-33, -4], [-20, -1.5], [-16.5, 6], [-17.5, 17], [-26, 24], [-37, 21]], { y: null, surface: YARD.gravel, soft: 3 });
  p.yard([[-13.5, 4.6], [-8.2, 4.4], [-8.2, 6.2], [-13.5, 8.5], [-17, 9], [-17, 6]], { y: null, surface: YARD.concrete, soft: 0.8, clear: true });
  p.yard([[-10, 12.5], [-1, 13.6], [2.5, 16], [4.5, 22], [-1, 24.5], [-10, 21]], { y: null, surface: YARD.dirt, soft: 2.5 });
  p.yard([[-10.5, 7], [7, 7], [6.5, 12.5], [-10.5, 12.5]], { y: null, soft: 1, clear: true });
  const plank = timber(0.33, 0.17, 0.08);
  for (const [x, z, look, r, turn] of [[-7.6, 10.2, TEAL, 2.05, 0.2], [-3.2, 10.9, TEAL, 2.05, -0.15], [1.0, 10.1, TEAL, 2.05, 0.1], [5.6, 9.7, TENT, 2.35, 0.15], [15.4, 9.4, TENT, 2.35, -0.3]]) {
    const t = on(x, z, turn);
    picnic(t, plank, 2.3);
    umbrella(t, look, { r, high: 2.75, drop: 0.55, valance: 0.2, sides: r > 2.2 ? 4 : 8, pole: 0.03 });
  }
  // Arbours of old sleepers, each with a table and a cream umbrella in it.
  for (const [x, z, turn] of [[-3.6, 17.8, 0.1], [1.4, 20.2, -0.12], [-7.2, 14.2, 0.25]]) {
    const t = on(x, z, turn);
    for (const u of [-1.55, 1.55]) {
      for (const w of [-1.3, 1.3]) t.box([u - 0.11, -0.3, w - 0.1], [u + 0.11, 2.3 + 0.05 * Math.sin(u + w), w + 0.1], SILVER);
    }
    for (const w of [-1.3, 1.3]) t.box([-1.95, 2.3, w - 0.07], [1.95, 2.52, w + 0.07], SILVER);
    picnic(t, timber(0.37, 0.215, 0.10), 2.1);
    umbrella(t, CREAM, { r: 1.45, high: 2.2, drop: 0.42, valance: 0.1 });
    p.plant(x + 2.0, z + 1.5, FORM.shrub, 2.3, 5);
  }
  for (const [x, z, r] of [[-1.0, 15.8, 0.8], [-6.2, 16.5, 0.75], [4.0, 18.2, 0.7], [-1.2, 22, 0.65], [13.6, 6.1, 0.7]]) clump(on(x, z), r, 0.95, cloth(0.075, 0.13, 0.03));

  // Clipped hedges in a ring about the old plum, with a gap either side to walk in by.
  const heart = on(8, 15.2);
  for (let k = 0; k < 14; k++) {
    if (k === 3 || k === 10) continue;
    const [r, wide] = [3.7, 1.1];
    const q = heart.on(0, 0, 0, (k / 14) * 2 * Math.PI);
    const [inner, outer] = [(r - wide / 2) * Math.tan(Math.PI / 14), (r + wide / 2) * Math.tan(Math.PI / 14)];
    const [y0, y1, f, b] = [-0.15, 0.95, r + wide / 2, r - wide / 2];
    q.face([[-outer, y0, f], [outer, y0, f], [outer, y1, f], [-outer, y1, f]], HEDGE, { ao: [0.4, 0.4, 1, 1] });
    q.face([[inner, y0, b], [-inner, y0, b], [-inner, y1, b], [inner, y1, b]], HEDGE, { ao: [0.4, 0.4, 1, 1] });
    q.face([[-outer, y1, f], [outer, y1, f], [inner, y1, b], [-inner, y1, b]], HEDGE);
    if (k === 4 || k === 11) q.face([[-inner, y0, b], [-outer, y0, f], [-outer, y1, f], [-inner, y1, b]], HEDGE, { ao: [0.4, 0.4, 1, 1] });
    if (k === 2 || k === 9) q.face([[outer, y0, f], [inner, y0, b], [inner, y1, b], [outer, y1, f]], HEDGE, { ao: [0.4, 0.4, 1, 1] });
  }
  for (const [x, z, turn] of [[14.0, 12.7, 0.3], [2.3, 13.0, 1.2], [12.2, 23.6, 2.2]]) bistro(on(x, z, turn));
  const striped = on(16.6, 17.6, 0.4);
  table(striped, 0.8, 0.8, 0.74, HONEY, BLACK);
  umbrella(striped, [PINK, CREAM, PINK, CREAM, PINK, CREAM, PINK, CREAM], { r: 1.4, high: 2.5, drop: 0.45, valance: 0.1 });
  for (const turn of [0.8, 2.6]) chair(striped.on(0.75 * Math.sin(turn), 0, 0.75 * Math.cos(turn), Math.PI - turn).small, BLACK);

  // By the road: the sign hung from an old post, and the gate.
  const gate = on(-18.4, 41, 0.06);
  post(gate, 0, 0, 2.55, 0.21, SILVER);
  gate.bar([0, 2.6, 0.02], [1.55, 2.78, 0.02], 0.04, 0.04, BLACK);
  gate.sign('acres', 0.92, 2.02, 0.03, { wide: 1.0, back: [0.6, 0.6, 0.58] });
  gate.sign('parking', 0.92, 1.36, 0.03, { back: [0.6, 0.6, 0.58] });
  for (const x of [0.55, 1.3]) gate.box([x - 0.02, 0, -0.03], [x + 0.02, 1.4, 0.0], BLACK);
  const board = gate.on(1.0, 0, 0.75);
  board.sign('acres', 0, 0.72, 0.02, { wide: 0.5 });
  for (const s of [-1, 1]) board.box([s * 0.33 - 0.02, 0, -0.02], [s * 0.33 + 0.02, 1.08, 0.01], BLACK);
  board.box([-0.33, 0.1, -0.02], [0.33, 1.08, 0.008], WHITE);
  for (const s of [-1.6, -3.4]) gate.box([s - 0.045, 0, -0.045], [s + 0.045, 1.75, 0.045], BLACK);
  for (const y of [0.25, 1.35]) gate.bar([-1.6, y, 0], [-3.4, y, 0], 0.035, 0.035, BLACK);
  for (const x of spread(-1.72, -3.28, 11)) gate.small.bar([x, 0.25, 0], [x, 1.5 + 0.18 * Math.sin(((x + 1.6) / -1.8) * Math.PI), 0], 0.018, 0.018, BLACK);

  // A cart for the children, against the north wall.
  const cart = on(END + 0.75, 1.3, -Math.PI / 2);
  cart.box([-0.62, 0.42, -0.28], [0.62, 0.92, 0.28], WHITE);
  cart.box([-0.85, 0.88, -0.32], [0.62, 0.92, 0.32], WHITE);
  for (const x of [-0.55, 0.55]) cart.box([x - 0.03, 0.92, -0.2], [x + 0.03, 1.72, 0.2], WHITE);
  for (const s of [1, -1]) cart.face([[-0.72 * s, 1.68, 0.36 * s], [0.72 * s, 1.68, 0.36 * s], [0.68 * s, 1.95, 0], [-0.68 * s, 1.95, 0]], WHITE);
  for (const z of [-0.3, 0.3]) {
    cart.on(-0.34, 0.31, z).plate(spread(0, 2 * Math.PI, 25).slice(1).map((t) => [0.31 * Math.cos(t), 0.31 * Math.sin(t)]), -0.015, 0.03, WHITE);
    for (let k = 0; k < 6; k++) cart.on(-0.34, 0.31, z + 0.017).small.bar([0.06 * Math.cos(k * 1.047), 0.06 * Math.sin(k * 1.047), 0], [0.25 * Math.cos(k * 1.047), 0.25 * Math.sin(k * 1.047), 0], 0.045, 0.004, paint(0.3, 0.29, 0.27), [0, 0, 1]);
  }
  cart.box([0.5, 0, -0.25], [0.6, 0.42, 0.25], WHITE);
}

function bistro(p) {
  p.turned(0, 0, [[0.34, 0.7], [0.34, 0.73], [0.001, 0.73]], HONEY, 16);
  p.small.turned(0, 0, [[0.2, 0], [0.05, 0.08], [0.035, 0.2], [0.035, 0.7]], BLACK, 10);
  for (const s of [-1, 1]) chair(p.on(s * 0.62, 0, 0, (s * -Math.PI) / 2).small, BLACK);
}

// The rotunda: twelve sides under a cone of iron, on posts with a curved brace either side.
export function rotunda(at) {
  const p = at.on(0, 0.55);
  const [n, R, eave] = [12, 5.3, 6.15];
  const [ys, high] = [2.62, 2.18]; // the edge of the roof, and how far it rises
  const iron_ = iron(0.135, 0.19, 0.245, { lit: 255 });
  const inside = iron(0.24, 0.24, 0.235, { lit: 255 });
  const orange = log(0.29, 0.135, 0.048, 20);
  const [turn, cos, sin] = [(2 * Math.PI) / n, Math.cos(Math.PI / n), Math.sin(Math.PI / n)];
  const crown = 0.5; // where the sheets stop, under the cap
  const peak = ys + high * (1 - crown / eave);
  const roof = (r) => ys + high * (1 - r / eave); // at a corner
  const [half, z] = [R * sin, R * cos];
  const rails = { post: RAIL, fill: 'pickets', high: 0.95, gap: 9, posts: false };
  p.yard(ring(5.6), { y: null, clear: true });

  for (let k = 0; k < n; k++) {
    const s = p.on(0, 0, 0, k * turn);
    const lit = s.shaded(0.7);
    sheet(s, [[-eave * sin, ys, eave * cos], [eave * sin, ys, eave * cos], [crown * sin, peak, crown * cos], [-crown * sin, peak, crown * cos]], iron_, inside);
    s.bar([eave * sin, ys + 0.03, eave * cos], [crown * sin, peak + 0.03, crown * cos], 0.2, 0.025, GUTTER, [sin, 1, cos]);
    s.face([[-half, 0, z], [half, 0, z], [0, 0, 0]], DECK, { ao: [0.8, 0.8, 0.5] });
    s.box([-half - 0.02, -0.18, z - 0.03], [half + 0.02, -0.01, z + 0.05], DECK);
    s.shaded(0.35).face([[-half, -1, z - 0.1], [half, -1, z - 0.1], [half, -0.1, z - 0.1], [-half, -0.1, z - 0.1]], timber(0.1, 0.075, 0.055), { ao: [0.5, 0.5, 1, 1] });
    lit.bar([-half, 2.36, z], [half, 2.36, z], 0.11, 0.21, orange);

    // The post at the right of this side, its rafter running out past it, and the braces.
    const corner = s.on(half, 0, z, turn / 2);
    corner.shaded(0.85).tube([[0, -0.75, 0, 0.14], [0.015, 1.1, 0.01, 0.125], [0, 2.4, 0, 0.12]], 0.125, LOG, 9);
    lit.tube([[(R + 0.42) * sin, roof(R + 0.42) - 0.16, (R + 0.42) * cos], [0.35 * sin, roof(0.35) - 0.16, 0.35 * cos]], 0.105, orange, 8);
    for (const way of [-1, 1]) {
      const reach = [[0.1, 0.92], [0.17, 1.35], [0.27, 1.7], [0.4, 2.02], [0.58, 2.34]];
      const outline = [...reach, ...reach.map(([d, y], i) => [d + 0.17 + 0.02 * i, y - 0.03 * i]).reverse()];
      s.shaded(0.85).plate(outline.map(([d, y]) => [way * (half - d), y]), z - 0.07, 0.14, orange, { upright: true });
    }
    for (const t of [0.68, 0.38]) lit.tube([[-R * t * sin, roof(R * t) - 0.08, R * t * cos], [R * t * sin, roof(R * t) - 0.08, R * t * cos]], 0.05, orange, 6);
    if (k) balustrade(s, [-half + 0.1, 0, z], [half - 0.1, 0, z], rails);
    festoon(s, [-half, 2.24, z - 0.12], [half, 2.24, z - 0.12], 0.05, 0.56, 0.5);
    if (k < n / 2) s.floor([0, 0, -z], [0, 0, z], half); // strips from side to side cover it all
  }
  p.turned(0, 0, [[crown + 0.08, peak - 0.02], [0.1, peak + 0.26]], iron(0.3, 0.3, 0.29, { seed: 200 }), n);
  p.turned(0, 0, [[0.115, peak + 0.2], [0.115, peak + 0.33], [0.095, peak + 0.34], [0.09, peak + 0.44], [0.07, peak + 0.45], [0.065, peak + 0.54], [0.04, peak + 0.55], [0.03, peak + 0.62], [0.001, peak + 0.63]], paint(0.20, 0.045, 0.022), 10);
  fan(p, 0, 2.75, 0, WHITE, 0.95);

  // The ramp up to it.
  const foot = p.ground(0, z + 3.9) + 0.03;
  p.face([[-1.2, foot, z + 3.9], [1.2, foot, z + 3.9], [1.2, 0, z], [-1.2, 0, z]], timber(0.23, 0.18, 0.155));
  p.floor([0, foot, z + 4], [0, 0, z - 0.3], 1.1);
  for (const x of [-1.25, 1.25]) {
    balustrade(p, [x, 0, z + 0.05], [x, foot, z + 3.75], rails);
    for (const [d, y] of [[0.05, 0], [3.8, foot]]) {
      p.box([x - 0.085, y - 0.3, z + d - 0.085], [x + 0.085, y + 1.08, z + d + 0.085], RAIL);
      p.turned(x, z + d, [[0.05, y + 1.08], [0.09, y + 1.13], [0.09, y + 1.2], [0.05, y + 1.25], [0.001, y + 1.27]], RAIL, 8);
    }
    p.face([[x, foot - 0.4, z + 3.9], [x, foot - 0.4, z], [x, -0.02, z], [x, foot, z + 3.9]], timber(0.1, 0.075, 0.055), { ao: 0.6 });
  }
  const disc = (r) => spread(0, 2 * Math.PI, 25).slice(1).map((t) => [1.25 + r * Math.cos(t), foot + 0.98 + r * Math.sin(t)]);
  p.plate(disc(0.19), z + 3.9, 0.02, paint(0.03, 0.05, 0.12));
  p.sign('dining', 1.25, foot + 0.98, z + 3.922);

  // Laid for dinner.
  const dim = p.shaded(0.6);
  const slate = paint(0.155, 0.165, 0.14);
  for (const [x, z_, turned, seats] of [[-2.6, 2.1, 0.5, 2], [2.5, 2.3, -0.45, 2], [-3.0, -1.6, -0.7, 2], [0.2, -3.1, 0, 3], [3.1, -1.3, 0.8, 2]]) {
    const t = dim.on(x, 0, z_, turned);
    table(t, 1.9, 0.85, 0.75, slate, WHITE);
    for (const s of [-1, 1]) for (const u of spread(-0.62, 0.62, seats)) chair(t.on(u, 0, s * 0.68, s > 0 ? Math.PI : 0).small, WHITE, paint(0.12, 0.105, 0.09));
  }
  dim.turned(0, 0, [[0.17, 0], [0.23, 0.42], [0.21, 0.42], [0.001, 0.38]], WHITE, 14);
  clump(p.on(0, 0.4), 0.6, 1.1, cloth(0.03, 0.06, 0.014));

  // Beds of roses, lavender and whatever else has seeded, edged with stone.
  const gap = 0.3;
  p.yard([...ring(8.3, gap), ...ring(5.2, gap).reverse()], { y: null, surface: YARD.dirt, soft: 0.8, clear: true });
  for (const a of spread(gap + 0.02, 2 * Math.PI - gap - 0.02, 64)) {
    const e = p.on(8.3 * Math.sin(a), p.ground(8.3 * Math.sin(a), 8.3 * Math.cos(a)), 8.3 * Math.cos(a), -a).small;
    e.box([-0.36, -0.1, -0.11 - 0.05 * chance(a)], [0.33, 0.05 + 0.03 * chance(a * 3), 0.11], skin(MATERIAL.concrete, [0.24, 0.17, 0.12]));
  }
  for (const [i, a] of spread(gap + 0.12, 2 * Math.PI - gap - 0.12, 60).entries()) {
    const [r, k] = [5.9 + 1.9 * chance(i * 2.3), chance(i * 4.1)];
    const [x, z_] = [r * Math.sin(a), r * Math.cos(a)];
    const rose = i % 8 === 2 || i === 57;
    const tall = rose ? 1.75 + 0.6 * k : 0.55 + 0.75 * k;
    p.plant(x, z_, FORM.shrub, tall, rose ? 10 : 14);
    if (rose) blooms(p, x, z_, tall * 0.52, tall, 170, paint(0.72, 0.68, 0.64));
    else if (i % 5 === 2) blooms(p, x, z_, tall * 0.6, tall, 70, paint(0.16, 0.13, 0.36));
  }
}

// Points round a circle, from one side of a gap at the front to the other.
function ring(r, gap = 0) {
  return spread(gap, 2 * Math.PI - gap, 25).slice(gap ? 0 : 1).map((a) => [r * Math.sin(a), r * Math.cos(a)]);
}
