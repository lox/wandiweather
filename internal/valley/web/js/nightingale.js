// Nightingale Bros: the shop where the apples are sold, the lawn and playground beside it,
// and the shed up the hill where they are packed.
import { FORM } from './forest.js';
import {
  DARK, GALVANISED, balustrade, chute, cloth, gable, glass, gutter, iron, lean, paint, pediment, pickets, sheet, spread, timber, umbrella, wall, walls, wheel,
} from './joinery.js';
import { YARD } from './ribbons.js';
import { CONCRETE, MATERIAL, skin } from './solid.js';

const WALL = iron(0.30, 0.31, 0.335, { lit: 255 });
const ROOF = iron(0.215, 0.225, 0.245, { lit: 255 });
const TRIM = paint(0.10, 0.108, 0.125);
const DOOR = paint(0.27, 0.28, 0.305);
const WHITE = paint(0.66, 0.66, 0.63);
const BLACK = paint(0.018, 0.018, 0.02);
const BLUE_BIN = paint(0.24, 0.50, 0.54);
const ORANGE_BIN = paint(0.52, 0.24, 0.03);
const WOOD_BIN = timber(0.235, 0.135, 0.07);
const OLD_BIN = timber(0.13, 0.085, 0.055);
const MAROON = paint(0.075, 0.018, 0.016);
const SHADE = cloth(0.028, 0.027, 0.029);
const PAVED = skin(MATERIAL.concrete, [0.155, 0.118, 0.095]);
const GLAZED = { hung: false, cols: 2, sill: false, deep: 0.05 }; // doors that slide, all of glass

export function shop(at) {
  const p = at.on(0, 0.06);
  const [end, face, back] = [16.6, -2.15, -13.75];
  const [eaves, rise] = [3.68, 1.54];
  const [join, rail] = [2.47, 2.3]; // the veranda's roof, at the wall and at its outer edge
  const post = (k) => -end + (k * end) / 3;
  p.yard([[-27, 0], [-20, -1.5], [22, -1.5], [30, 10], [31, 36], [21, 36], [20, 18.5], [-13, 18.5], [-16, 36], [-27, 36], [-26, 22]], { y: -0.05, surface: YARD.seal, soft: 1.8, clear: true });
  p.yard([[-19.8, -0.7], [7.3, -0.7], [7.3, 8], [-19.8, 8]], { y: -0.03, surface: YARD.concrete, soft: 0.5, clear: true });
  p.yard([[-end - 0.8, -0.5], [end + 0.8, -0.5], [end + 0.8, back], [-end - 0.8, back]], { y: -0.06, surface: YARD.concrete, soft: 1.5, clear: true });

  walls(p.on(0, 0, face), {
    x0: -end, x1: end, deep: face - back, high: eaves, look: WALL, foot: 0.5, trim: DOOR, corner: null, leaf: DOOR, room: { floor: 0, wide: 6, high: 2.7, lit: 40, seed: 130 },
    front: [{ x: 2.39, y: 0.02, w: 2.1, h: 2.12, ...GLAZED }, { x: 13.37, y: 0.02, w: 1.4, h: 2.12, ...GLAZED }, { x: 9.46, w: 1.6, h: 2.1, door: 'plain', leaves: 2 }],
    back: [{ x: -9, w: 0.9, h: 2.05, door: 'plain' }, { x: 6, w: 3, h: 2.7, door: 'plain', leaves: 1 }],
  });
  for (const s of [-1, 1]) pediment(p.on(s * end, 0, (face + back) / 2, (-s * Math.PI) / 2), (face - back) / 2, eaves, rise, WALL);
  const top = gable(p, { x0: -end, x1: end, z0: back, z1: face, eaves, rise, look: ROOF, trim: TRIM, cap: DOOR, gutters: TRIM, over: 0.1, ends: 0.04 });
  p.solid(-end, end, back, face, eaves + rise);
  for (const x of [-13.9, -7.9, -2.5, 2.9, 8.1, 13.5]) { // fans on the ridge
    p.turned(x, (face + back) / 2, [[0.1, top - 0.1], [0.1, top + 0.08], [0.19, top + 0.11], [0.21, top + 0.2], [0.15, top + 0.29], [0.001, top + 0.31]], TRIM, 12);
  }

  // The veranda, as long as the shop, with a porch in the bay by the door.
  p.face([[-end, 0, -0.7], [end, 0, -0.7], [end, 0, face], [-end, 0, face]], PAVED, { ao: [0.85, 0.85, 0.5, 0.5] });
  p.box([-end, -0.05, -0.74], [end, 0.001, -0.7], PAVED);
  for (const [a, b] of [[-end - 0.08, post(3)], [post(4), end + 0.08]]) {
    lean(p, { x0: a, x1: b, z0: face, z1: 0.1, y0: join, y1: rail, look: ROOF, rafter: TRIM, gap: 1.4, under: DOOR });
    gutter(p, [a, rail - 0.04, 0.14], [b, rail - 0.04, 0.14], TRIM);
  }
  for (let k = 0; k <= 6; k++) p.box([post(k) - 0.045, -0.05, -0.1], [post(k) + 0.045, rail - 0.03, -0.01], GALVANISED);
  const half = end / 6;
  const porch = p.on(post(3) + half, 0, 0);
  const deep = 0.12 - face;
  gable(porch.on(-half, 0, face + deep / 2, Math.PI / 2), { x0: -deep / 2, x1: deep / 2, z0: -2 * half, z1: 0, eaves: 2.56, rise: 0.94, look: ROOF, trim: TRIM, over: 0.05, ends: 0.03, board: 0.13, gutters: false });
  const front = porch.on(0, 0, 0.1);
  front.face([[-half, 2.17, 0], [half, 2.17, 0], [half, 2.58, 0], [0, 3.52, 0], [-half, 2.58, 0]], WALL);
  front.sign('shop', 0, 2.6, 0.03, { wide: 2.33 });
  front.shaded(0.4).face([[half, 2.17, -0.02], [-half, 2.17, -0.02], [-half, 2.17, -deep], [half, 2.17, -deep]], paint(0.4, 0.4, 0.4));

  const upper = p.on(0, 0, face);
  for (const [name, x] of [['snow-red', -13.55], ['apple-green', -10.95], ['snow-blue', -8.2], ['apple-red', -5.44], ['snow-yellow', -2.78], ['snow-green', 8.9], ['snow-pink', 13.36]]) upper.sign(name, x, 3.02, 0.05, { back: [0.2, 0.2, 0.2] });
  for (const [x, way] of [[-16.18, 0.36], [5.2, 0], [16, -0.38]]) { // downpipes, letting out over the veranda
    upper.bar([x, join + 0.06, 0.06], [x, eaves - 0.1, 0.06], 0.08, 0.08, WHITE);
    if (way) upper.bar([x, join + 0.09, 0.06], [x + way, join + 0.07, 0.06], 0.08, 0.08, WHITE);
  }
  upper.box([0.89, 1.07, 0], [1.11, 1.37, 0.02], WHITE);
  for (const x of [-13.88, -8.38]) {
    p.box([x - 1, 0.38, -1.75], [x + 1, 0.44, -1.3], MAROON);
    p.box([x - 1, 0.44, -1.85], [x + 1, 0.82, -1.77], MAROON);
    for (const u of [-0.85, 0.85]) p.box([x + u - 0.05, 0, -1.8], [x + u + 0.05, 0.4, -1.3], MAROON);
  }
  ['flag-green', 'flag-blue', 'flag-red', 'flag-black', 'flag-black', 'flag-blue', 'flag-red'].forEach((name, k) => flag(p.on(post(k) - 0.1, 0, 0.26, [0.9, 0.75, 0.6, 0.15, 0.7, 0.2, 0.15][k]), name));
  for (const k of [1, 2, 3, 4, 5]) p.shaded(0.8).lamp([post(k) - half, 2.2, -1.1], 3, 0.05);

  // Bays marked out on the concrete, and crates of what is in season.
  for (const x of spread(-17.35, 5.7, 9)) p.small.box([x - 0.05, -0.03, 0.3], [x + 0.05, -0.018, 4.8], paint(0.62, 0.62, 0.6));
  for (const x of spread(-15.9, 4.26, 8)) p.small.box([x - 0.83, -0.03, 0], [x + 0.83, 0.09, 0.14], paint(0.045, 0.06, 0.09));
  for (const [x, z] of [[17.5, -0.75], [17.55, -2.05]]) crate(p.on(x, -0.03, z, 0.05), WOOD_BIN, true);
  for (const [x, z, h] of [[-2.4, 19.6, 3.5], [-9.3, 21, 3.3], [4.5, 26.5, 4.6], [11.5, 25.2, 4], [-20, 28, 4.4]]) p.plant(x, z, FORM.broadleaf, h, 8);
  welcome(p.on(-31.5, p.ground(-31.5, 32.5), 32.5, 0.12));
  lawn(p);
}

// A tall flag on a springy pole that leans to the right and bends over along the top of it.
function flag(p, name) {
  const [w, h, foot, lean_] = [0.64, 2.15, 1, 0.13];
  const at = (x, y) => [x * Math.cos(lean_) + y * Math.sin(lean_), y * Math.cos(lean_) - x * Math.sin(lean_)];
  const bend = spread(0, Math.PI / 2, 8).map((a) => at(w * (1 - Math.cos(a)), foot + h * (0.71 + 0.29 * Math.sin(a))));
  p.small.tube([at(0, 0), ...bend].map(([x, y]) => [x, y, 0]), 0.014, DARK, 5);
  p.sign(name, ...at(w / 2, foot + h / 2), 0, { roll: -lean_ });
}

// A fruit bin, 1.2 m square: timber with the name burnt in, or moulded plastic.
function crate(p, look, named = false) {
  const [w, h] = [0.59, 0.74];
  const wood = look.material === MATERIAL.timber;
  for (const x of [-0.45, 0, 0.45]) p.small.box([x - 0.07, 0, -w], [x + 0.07, 0.1, w], look, 0.5);
  p.box([-w, 0.1, -w], [w, h - 0.03, w], look, 0.92);
  p.small.face([[-w + 0.05, h - 0.028, w - 0.05], [w - 0.05, h - 0.028, w - 0.05], [w - 0.05, h - 0.028, -w + 0.05], [-w + 0.05, h - 0.028, -w + 0.05]], named ? paint(0.42, 0.035, 0.03) : DARK, { ao: 0.7 });
  for (const s of [-1, 1]) {
    p.small.box([-w - 0.015, h - 0.07, s * w - 0.03], [w + 0.015, h, s * w + 0.03], look);
    p.small.box([s * w - 0.03, h - 0.07, -w], [s * w + 0.03, h, w], look);
    if (!wood) for (const y of [0.24, 0.46]) p.small.box([-w * 0.8, y, s * w - 0.02], [w * 0.8, y + 0.07, s * w + 0.02], look, 0.55);
    if (wood) for (const t of [-1, 1]) p.small.box([s * w - 0.05, 0.1, t * w - 0.02], [s * w + 0.05, h - 0.02, t * w + 0.02], look);
  }
  if (named) for (const turn of [0, Math.PI / 2, -Math.PI / 2]) p.on(0, 0, 0, turn).small.sign('stencil', 0, 0.42, w + 0.024, { wide: 1.02 });
}

// The board by the road, and the snowman in his boulder.
function welcome(p) {
  p.yard([[-2.9, -0.9], [2.9, -0.9], [2.9, 0.9], [-2.9, 0.9]], { y: 0, surface: YARD.concrete, soft: 0.8 });
  p.sign('welcome', 0, 2.75, 0.04, { back: [0.02, 0.02, 0.02] });
  for (const s of [-1, 1]) {
    p.box([s * 1.76 - 0.06, -0.3, -0.06], [s * 1.76 + 0.06, 3.68, 0.06], BLACK);
    p.box([-1.7, 2.75 + s * 0.89 - 0.04, -0.05], [1.7, 2.75 + s * 0.89 + 0.04, 0.05], BLACK);
    p.box([-0.94, 1.38 + s * 0.26 - 0.03, -0.04], [0.94, 1.38 + s * 0.26 + 0.03, 0.04], BLACK);
    p.box([s * 0.91 - 0.03, 1.12, -0.04], [s * 0.91 + 0.03, 1.64, 0.04], BLACK);
    p.small.bar([s * 0.6, 1.64, 0], [s * 0.6, 1.84, 0], 0.015, 0.015, DARK);
  }
  p.sign('entry', 0, 1.38, 0.035, { back: [0.02, 0.02, 0.02] });
  p.stone(-2.7, 0.3, 0.72, 0.31);
  const snow = paint(0.72, 0.72, 0.70);
  const m = p.on(-2.62, 0.02, 1.02);
  for (const [r, y] of [[0.24, 0.2], [0.18, 0.5], [0.13, 0.75]]) m.turned(0, 0, spread(-1.5, 1.5, 7).map((a) => [r * Math.cos(a), y + r * Math.sin(a)]), snow, 12);
  m.turned(0, 0, [[0.17, 0.84], [0.17, 0.86], [0.1, 0.87], [0.1, 1.0], [0.001, 1.0]], BLACK, 12);
  m.turned(0, 0, [[0.14, 0.6], [0.16, 0.64], [0.14, 0.68]], paint(0.45, 0.02, 0.02), 12);
}

// Mown grass between the shop and the trees: tables under black umbrellas, games, and
// somewhere for children to climb. The photos do not show exactly where each thing stands.
function lawn(p) {
  const on = (x, z, turn = 0) => p.on(x, p.ground(x, z), z, turn);
  for (const [x, z, turn] of [[33, -20, 0.2], [39, -13, -0.3], [45, -21, 0.5], [38, -4, 0.1], [47, -9, 0.8], [54, -18, -0.2], [44, 4, 0.3]]) {
    const t = on(x, z, turn);
    steelTable(t);
    umbrella(t, SHADE, { r: 1.75, high: 2.95, drop: 0.62, valance: 0.05 });
  }
  for (const [x, z, turn] of [[61, -12, 0.4], [68, -19, -0.5], [57, 3, 0.2]]) steelTable(on(x, z, turn));
  for (const [x, z] of [[59, -30], [73, -28]]) dome(on(x, z));
  for (const [x, z, size, seed] of [[66, 24, 0.95, 0.12], [52, -26, 0.85, 0.57], [36, 9, 0.8, 0.83], [78, -10, 0.7, 0.44]]) p.stone(x, z, size, seed);
  const four = on(50, -1.5, 0.7).small;
  four.box([-0.33, 0.12, -0.03], [0.33, 0.72, 0.03], timber(0.28, 0.17, 0.05));
  for (const x of [-0.35, 0.35]) four.box([x - 0.03, 0, -0.12], [x + 0.03, 0.75, 0.12], timber(0.2, 0.07, 0.03));
  four.sign('noughts', 0, 0.42, 0.034, { wide: 0.62 });

  const play = on(66, 13, -0.55); // it looks out south of the road
  cubby(play);
  sail(play, [[-5.6, 2.9, 5.4], [1.2, 4.7, 7.6], [5.6, 3.5, -1.2], [-4.4, 4.4, -4.6]]);
  p.yard([[74.5, 3], [77.5, -2], [84, -2.5], [87.5, 2], [86, 8.5], [79, 10], [75, 7.5]], { y: p.ground(81, 3.5) + 0.03, surface: YARD.dirt, soft: 0.7, clear: true });
  tractor(on(81, 3.5, 3.35));
  ring(on(79, 13.5, -0.4));
}

function steelTable(p) {
  const plank = paint(0.30, 0.30, 0.29);
  for (const z of [-0.26, 0, 0.26]) p.box([-0.95, 0.72, z - 0.12], [0.95, 0.76, z + 0.12], plank);
  for (const s of [-1, 1]) p.box([-0.95, 0.42, s * 0.72 - 0.13], [0.95, 0.46, s * 0.72 + 0.13], plank);
  for (const x of [-0.7, 0.7]) p.small.tube([[x, 0.42, -0.84], [x, 0.03, -0.76], [x, 0.03, -0.42], [x, 0.7, -0.3], [x, 0.7, 0.3], [x, 0.03, 0.42], [x, 0.03, 0.76], [x, 0.42, 0.84]], 0.028, BLACK, 6);
}

// A garden igloo: the edges of a ball of triangles, cut off at the ground.
function dome(p, r = 1.75) {
  const g = (1 + Math.sqrt(5)) / 2;
  const unit = (v) => v.map((k) => k / Math.hypot(...v));
  const ico = [[0, 1, g], [0, -1, g], [0, 1, -g], [0, -1, -g], [1, g, 0], [-1, g, 0], [1, -g, 0], [-1, -g, 0], [g, 0, 1], [-g, 0, 1], [g, 0, -1], [-g, 0, -1]].map(unit);
  const apart = (a, b) => Math.hypot(...a.map((v, i) => v - b[i]));
  const nodes = [...ico];
  ico.forEach((a, i) => ico.slice(i + 1).forEach((b) => { if (apart(a, b) < 1.1) nodes.push(unit(a.map((v, k) => v + b[k]))); }));
  const up = nodes.filter((n) => n[1] > -0.15).map((n) => [n[0] * r, Math.max(0, n[1] + 0.12) * r, n[2] * r]);
  const pipe = paint(0.70, 0.71, 0.70);
  up.forEach((a, i) => up.slice(i + 1).forEach((b) => { if (apart(a, b) < 0.66 * r) p.small.bar(a, b, 0.035, 0.035, pipe); }));
  p.small.turned(0, 0, [[0.45, 0.36], [0.45, 0.4], [0.001, 0.4]], timber(0.25, 0.16, 0.1), 12);
  p.small.bar([0, 0, 0], [0, 0.38, 0], 0.07, 0.07, BLACK);
}

// Cloth stretched between four corners, its edges drawn in.
function sail(p, corners) {
  const n = 9;
  const at = (i, j) => {
    const [u, v] = [i / n, j / n];
    const [a, b] = [u + 0.24 * (0.5 - u) * 4 * v * (1 - v), v + 0.24 * (0.5 - v) * 4 * u * (1 - u)];
    return [0, 1, 2].map((k) => corners[0][k] * (1 - a) * (1 - b) + corners[1][k] * a * (1 - b) + corners[2][k] * a * b + corners[3][k] * (1 - a) * b);
  };
  for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) p.face([at(i, j), at(i + 1, j), at(i + 1, j + 1), at(i, j + 1)], SHADE);
  for (const [x, y, z] of corners) {
    const l = Math.hypot(x, z);
    const [u, v] = [x + (0.45 * x) / l, z + (0.45 * z) / l];
    p.tube([[u, p.ground(u, v) - 0.3, v], [u, y + 0.12, v]], 0.075, GALVANISED, 12);
    p.small.bar([u, y, v], [x, y, z], 0.02, 0.02, DARK);
  }
}

// A cubby on legs with a red slide, in a yard of white pickets.
function cubby(p) {
  const y = 1.4;
  const grey = skin(MATERIAL.boards, [0.17, 0.175, 0.18]);
  p.box([-4.4, -0.06, -3.6], [3.6, 0.035, 4.2], cloth(0.055, 0.115, 0.03));
  for (const [a, b] of [[[-4.4, 4.2], [-1.9, 4.2]], [[0.2, 4.2], [3.6, 4.2]], [[3.6, 4.2], [3.6, -3.6]], [[3.6, -3.6], [-4.4, -3.6]], [[-4.4, -3.6], [-4.4, 4.2]]]) pickets(p, [a[0], 0, a[1]], [b[0], 0, b[1]], WHITE);
  p.box([-1.6, y - 0.12, -2.9], [1.7, y, 0], timber(0.17, 0.12, 0.08));
  for (const x of [-1.52, 0.05, 1.62]) for (const z of [-2.82, -1.2, -0.08]) p.box([x - 0.045, -0.1, z - 0.045], [x + 0.045, y - 0.1, z + 0.045], WHITE);
  for (const s of spread(0, 3.2, 26)) for (const z of [-2.9, -0.04]) p.small.box([-1.58 + s, 0.05, z - 0.01], [-1.53 + s, y - 0.12, z + 0.012], BLACK);
  for (const s of spread(0, 2.7, 22)) p.small.box([1.68, 0.05, -2.85 + s], [1.7, y - 0.12, -2.8 + s], BLACK);
  const house = p.on(0, y, -1.15);
  walls(house, { x0: -1.6, x1: 0.95, deep: 1.72, high: 1.3, look: grey, trim: WHITE, leaf: WHITE, room: { lit: 0, wide: 2.5, high: 1.3 }, front: [{ x: 0.55, y: 0.35, w: 0.5, h: 0.55, hung: false, cols: 2, rows: 2 }, { x: -0.55, w: 0.62, h: 1.15, door: 'panelled' }], left: [{ x: 0, y: 0.35, w: 0.6, h: 0.55, hung: false, cols: 2, rows: 2 }] });
  const mid = -0.325;
  gable(p.on(-1.6, 0, -1.45, Math.PI / 2), { x0: -1.42, x1: 1.45, z0: -2.55, z1: 0, eaves: y + 1.3, rise: 0.55, look: iron(0.34, 0.35, 0.36, { lit: 255 }), trim: WHITE, over: 0.14, ends: 0.08, gutters: false, board: 0.1 });
  pediment(p.on(mid, 0, -2.87, Math.PI), 1.27, y + 1.3, 0.55, grey);
  p.box([mid - 0.03, y + 1.3, -0.02], [mid + 0.03, y + 1.82, 0.02], WHITE);
  p.box([-1.6, y + 1.26, -0.03], [0.95, y + 1.34, 0.03], WHITE);
  for (const x of [-1.55, 0.92]) p.box([x - 0.035, y, -0.07], [x + 0.035, y + 1.3, 0], WHITE);
  const rail = { post: WHITE, fill: 'pickets', high: 0.62, gap: 3 };
  balustrade(p, [-0.72, y, -0.04], [0.15, y, -0.04], rail);
  balustrade(p, [1.66, y, -2.86], [1.66, y, -0.04], rail);
  balustrade(p, [-1.56, y, -1.1], [-1.56, y, -0.04], rail);
  for (const t of spread(-2.8, -0.2, 14)) for (const s of [-1, 1]) p.small.bar([1.66, y + 0.66, t], [1.66, y + 1.2, Math.max(-2.86, Math.min(-0.04, t + s * 0.54))], 0.02, 0.012, WHITE);
  sheet(p, [[0.95, y + 1.3, 0], [1.75, y + 1.22, 0], [1.75, y + 1.22, -2.9], [0.95, y + 1.3, -2.9]], iron(0.34, 0.35, 0.36, { lit: 255 }));
  chute(p, -1.15, 0.46, [[0, y], [0.35, y - 0.05], [0.9, y - 0.5], [1.5, y - 0.98], [2.0, 0.28], [2.6, 0.2]], paint(0.50, 0.012, 0.014));
  // A wall to climb, set back at a slope, with coloured holds.
  p.face([[0.25, 0, 1.05], [1.35, 0, 1.05], [1.35, y, 0], [0.25, y, 0]], paint(0.36, 0.37, 0.37));
  for (const x of [0.25, 1.35]) p.bar([x, 0, 1.06], [x, y + 0.25, -0.13], 0.06, 0.09, WHITE);
  [[0.45, 0.2], [0.95, 0.32], [0.6, 0.55], [1.15, 0.66], [0.45, 0.88], [0.9, 1.02]].forEach(([x, k], i) => p.small.turned(x, 1.06 * (1 - k / 1.4) + 0.02, [[0.06, k - 0.03], [0.05, k + 0.04], [0.001, k + 0.05]], paint(...[[0.45, 0.05, 0.03], [0.05, 0.2, 0.42], [0.5, 0.36, 0.03]][i % 3]), 6));
  p.solid(-1.6, 1.7, -2.9, 0, 3.4);
}

// A tractor to climb on, built of timber on old tyres. It faces the way of its place.
function tractor(p) {
  const [body, rust] = [paint(0.052, 0.055, 0.06), timber(0.21, 0.075, 0.03)];
  const rubber = paint(0.022, 0.022, 0.023);
  for (const s of [-1, 1]) {
    wheel(p, s * 0.86, 0.84, -0.85, 0.84, 0.42, rubber, paint(0.52, 0.48, 0.40), { hub: 0.45, lugs: 18 });
    wheel(p, s * 0.72, 0.42, 1.5, 0.42, 0.2, rubber, paint(0.55, 0.54, 0.5), { hub: 0.24 });
  }
  p.box([-0.45, 0.34, -1.35], [0.45, 0.6, 2.05], rust);
  p.box([-0.7, 0.36, 1.42], [0.7, 0.48, 1.58], DARK);
  p.box([-0.44, 0.74, 0.3], [0.44, 1.5, 1.98], body);
  p.box([-0.5, 1.5, 0.28], [0.5, 1.58, 2.06], rust);
  for (const x of [-0.47, 0.47]) p.box([x - 0.04, 0.6, 1.96], [x + 0.04, 1.52, 2.06], rust);
  p.on(0, 0, 2.03).sign('noughts', 0, 1.08, 0.01, { wide: 0.86 });
  // The cab: panels to the waist, slats behind, and open windows.
  p.box([-0.62, 0.95, -1.25], [0.62, 1.03, 0.32], rust);
  for (const s of [-1, 1]) {
    for (const z of [-1.22, -0.45, 0.28]) p.box([s * 0.6 - 0.04, 1.0, z - 0.04], [s * 0.6 + 0.04, 2.82, z + 0.04], body);
    p.box([s * 0.6 - 0.02, 1.0, -1.22], [s * 0.6 + 0.02, 1.7, -0.45], body);
    p.box([s * 0.6 - 0.02, 2.5, -1.22], [s * 0.6 + 0.02, 2.82, 0.28], body);
    p.small.tube([[s * 0.65, 1.55, 0.05], [s * 0.74, 1.58, 0.05], [s * 0.74, 1.95, 0.05], [s * 0.65, 1.98, 0.05]], 0.022, paint(0.6, 0.42, 0.03), 6);
    for (const y of [0.42, 0.68]) p.box([s * 0.62, y, -0.1], [s * 0.95, y + 0.05, 0.26], rust);
  }
  for (const y of spread(1.75, 2.45, 6)) p.box([-0.6, y, -1.24], [0.6, y + 0.06, -1.2], body);
  p.box([-0.72, 2.82, -1.36], [0.72, 2.9, 0.42], body);
  p.tube([[-0.36, 1.55, 0.62], [-0.36, 2.72, 0.62], [-0.36, 2.9, 0.55], [-0.36, 2.98, 0.4]], 0.06, BLACK, 10);
  const back = p.on(0, 0, -1.3, Math.PI);
  chute(back, 0, 0.5, [[0, 1.05], [0.3, 1.02], [0.9, 0.62], [1.5, 0.28], [2.0, 0.2]], paint(0.62, 0.58, 0.48));
  p.solid(-0.9, 0.9, -1.3, 2.0, 2.9);
}

// A drum of slats lying on its side, with a table and seats in it.
function ring(p) {
  const [r, half, y] = [1.28, 0.62, 1.22];
  const slat = timber(0.27, 0.105, 0.04);
  const n = 44;
  for (let k = 0; k < n; k++) {
    const q = p.on(0, y, 0);
    const a = (k / n) * 2 * Math.PI;
    const at = (d, z) => [Math.cos(a) * d, Math.sin(a) * d, z];
    q.small.bar(at(r - 0.09, -half), at(r - 0.09, half), 0.028, 0.115, slat, [Math.cos(a), Math.sin(a), 0]);
    const b = ((k + 1) / n) * 2 * Math.PI;
    for (const z of [-half, half]) q.bar(at(r, z), [Math.cos(b) * r, Math.sin(b) * r, z], 0.1, 0.09, GALVANISED, [0, 0, 1]);
  }
  p.box([-0.42, 0.66, -half], [0.42, 0.7, half], slat);
  p.box([-0.05, 0.1, -0.05], [0.05, 0.66, 0.05], GALVANISED);
  for (const s of [-1, 1]) p.box([s * 0.98 - 0.22, 0.4, -half], [s * 0.98 + 0.22, 0.44, half], slat);
}

// The packing shed: a wide low gable of old sheet steel, open at one side, with bins stacked about it.
export function packing(at) {
  const p = at.on(0, 0.05);
  const [half, long, eaves, rise] = [15.3, 116.5, 6.9, 1.15];
  const zinc = skin(MATERIAL.sheet, [0.27, 0.275, 0.27], { seed: 150 });
  const roof = iron(0.40, 0.41, 0.41, { seed: 100 });
  const plate = paint(0.25, 0.25, 0.25);
  const door = { x: -7.1, y: 0, w: 16, h: 4.1 };
  p.yard([[-19, 0.5], [31, 0.5], [31, -long], [-31, -long], [-31, -30], [-16, -30]], { y: -0.12, surface: YARD.concrete, soft: 3, clear: true });
  p.yard([[-24, 0.4], [32, 0.4], [30, 16], [-20, 18]], { y: -0.06, climb: [0, (p.ground(4, 17) + 0.05) / 17], surface: YARD.dirt, soft: 6 });

  wall(p, { x0: -half, x1: half, low: 0, high: eaves, holes: [door], look: zinc, ao: () => 0.95 });
  pediment(p, half, eaves, rise, zinc);
  gable(p.on(-half, 0, -long / 2, Math.PI / 2), { x0: -long / 2, x1: long / 2, z0: -2 * half, z1: 0, eaves, rise, look: roof, trim: plate, over: 0.1, ends: 0.08, board: 0.24 });
  // The same shed again beside it, a little lower, and a lean-to down the other side.
  const [w, low] = [16.2, 5.9];
  const other = p.on(half + w / 2, 0, -0.6);
  wall(other, { x0: -w / 2, x1: w / 2, high: low, look: zinc });
  pediment(other, w / 2, low, 0.65, zinc);
  gable(other.on(-w / 2, 0, -long / 2, Math.PI / 2), { x0: -long / 2, x1: long / 2, z0: -w, z1: 0, eaves: low, rise: 0.65, look: roof, trim: plate, over: 0.05, ends: 0.05 });
  const side = p.on(half + w, 0, -long / 2 - 0.6, -Math.PI / 2);
  wall(side, { x0: -long / 2, x1: long / 2, low: -1.5, high: low, look: zinc });
  const rear = p.on(0, 0, -long, Math.PI);
  wall(rear, { x0: -half - w, x1: half, low: -4, high: low, look: zinc });
  pediment(rear, half, low, eaves + rise - low, zinc);
  const east = p.on(-half, 0, -long / 2, Math.PI / 2);
  wall(east, { x0: -long / 2, x1: long / 2, low: -1, high: eaves, look: zinc });
  const [from, to, out] = [-long / 2, long / 2 - 30.4, 15.6];
  const annexe = east.on(0, 0, out);
  wall(annexe, { x0: from, x1: to, low: -1.5, high: 3.9, holes: [-44, -30, -16, -2, 12].map((x) => ({ x, y: 0, w: 4, h: 3.4 })), look: zinc });
  for (const x of [-44, -30, -16, -2, 12]) annexe.face([[x - 2, 0, -0.12], [x + 2, 0, -0.12], [x + 2, 3.4, -0.12], [x - 2, 3.4, -0.12]], skin(MATERIAL.sheet, [0.2, 0.21, 0.215], { lit: 255 }), { ao: 0.75, uv: [[0, 0], [0, 4], [3.4, 4], [3.4, 0]] });
  sheet(east, [[from, 3.95, out + 0.3], [to, 3.95, out + 0.3], [to, 5.3, 0], [from, 5.3, 0]], roof);
  for (const [x, turn] of [[to, -Math.PI / 2], [from, Math.PI / 2]]) {
    const s = turn < 0 ? 1 : -1;
    const e = east.on(x, 0, out / 2, turn);
    e.face([[-out / 2, -1.5, 0], [out / 2, -1.5, 0], [out / 2, s > 0 ? 5.3 : 3.95, 0], [-out / 2, s > 0 ? 3.95 : 5.3, 0]], zinc);
  }
  p.solid(-half, half + w, -long, 0, eaves);
  p.solid(-half - out, -half, -long, -30.4, 4.5);

  // Inside the opening: posts, a floor, and light from the far end.
  const deep = 14;
  const [a, b] = [door.x - door.w / 2, door.x + door.w / 2];
  const gloom = paint(0.10, 0.095, 0.085);
  p.face([[a, 0, 0], [b, 0, 0], [b, 0, -deep], [a, 0, -deep]], CONCRETE, { ao: [0.6, 0.6, 0.05, 0.05] });
  for (const [u, v] of [[[a, 0], [a, -deep]], [[a, -deep], [b, -deep]], [[b, -deep], [b, 0]]]) p.face([[u[0], 0, u[1]], [v[0], 0, v[1]], [v[0], 5, v[1]], [u[0], 5, u[1]]], gloom, { ao: 0.12 });
  p.face([[a, door.h, 0], [a, door.h, -deep], [b, door.h, -deep], [b, door.h, 0]], gloom, { ao: 0.05 });
  for (const z of [0, -7]) for (const x of [a + 0.1, door.x, b - 0.1]) if (z || x !== door.x) p.shaded(z ? 0.2 : 1).box([x - 0.12, 0, z - 0.14], [x + 0.12, door.h, z + 0.1], paint(0.17, 0.045, 0.03));
  glass(p, { x: door.x - 3, y: 2, w: 3, h: 1 }, -deep + 0.05, { lit: 90, wide: 6 });
  for (const x of [-10, -4]) p.shaded(0.3).lamp([x, 3.9, -4], 6, 0.12);
  const name = p.on(1.05, 0, 0);
  name.sign('tiled', 0, 5.75, 0.05, { wide: 16.6 });
  name.sign('snow-sky', -0.1, 5.65, 0.1, { wide: 1.55 });
  p.box([-14.2, 4.45, 0], [-13.2, 5.0, 0.03], paint(0.5, 0.5, 0.46));

  // Bins, stacked as high as a forklift reaches: metres along the wall, out from it, how many, of what.
  for (const [x, z, n, look] of [
    [-14.0, -0.9, 6, OLD_BIN], [-12.7, -0.7, 6, BLUE_BIN], [-11.4, -0.6, 6, BLUE_BIN], [-11.4, -2.0, 4, BLUE_BIN], [-3.1, -0.6, 6, BLUE_BIN], [-1.8, -0.6, 6, BLUE_BIN], [-0.5, -0.8, 6, WOOD_BIN], [-3.1, -2.0, 5, WOOD_BIN],
    [1.6, 0.8, 6, WOOD_BIN], [2.9, 0.8, 6, BLUE_BIN], [4.15, 0.8, 6, BLUE_BIN], [7.6, 0.8, 6, BLUE_BIN], [10.2, 0.9, 6, OLD_BIN], [11.6, 0.9, 6, OLD_BIN], [13.4, 1.1, 4, OLD_BIN], [18.4, 0.6, 5, WOOD_BIN], [19.7, 0.6, 5, WOOD_BIN], [21.0, 0.6, 3, OLD_BIN],
    [-16.8, 14, 1, BLUE_BIN], [-15.4, 14.6, 1, BLUE_BIN], [-16.4, 15.4, 2, BLUE_BIN], [22, 13, 3, WOOD_BIN], [23.3, 13.2, 2, WOOD_BIN], [22.6, 14.6, 2, OLD_BIN],
  ]) {
    const y = z > 2 ? p.ground(x, z) : -0.02;
    const q = p.shaded(z < 0 ? 0.7 : 1);
    for (let k = 0; k < n; k++) crate(q.on(x + 0.03 * Math.sin(k * 7 + x), y + 0.74 * k, z, 0.03 * Math.sin(k * 3 + x)), look === BLUE_BIN && k === (x === -12.7 ? 5 : x === -11.4 ? 0 : -1) ? ORANGE_BIN : look);
  }
  p.solid(-14.6, -10.8, -2.6, 0, 4.5);
  p.solid(1, 4.8, 0, 1.4, 4.5);
}
