// The Wandi Pub: a long low house under old iron, with a veranda down the whole of its front,
// its name on a board along the roof, and a deck and a lawn with tables behind.
import {
  DARK, GALVANISED, GUTTER, balustrade, bed, bracket, bunting, chair, cloth, festoon, gable, gutter, iron, lantern, lean, paint, pediment, picnic,
  settle, spread, steps, table, timber, walls,
} from './joinery.js';
import { YARD } from './ribbons.js';
import { FORM } from './forest.js';
import { CONCRETE, MATERIAL, skin } from './solid.js';

const MAROON = paint(0.135, 0.018, 0.024);
const MAROON_BOARDS = skin(MATERIAL.boards, [0.15, 0.021, 0.028], { seed: 30 });
const CREAM = paint(0.62, 0.49, 0.25);
const PALE_BOARDS = skin(MATERIAL.boards, [0.50, 0.42, 0.24], { seed: 74 });
const LACE = paint(0.72, 0.66, 0.50);
const ROOF = iron(0.255, 0.262, 0.265, { seed: 60 });
const SLATE = paint(0.032, 0.043, 0.05);
const JARRAH = timber(0.085, 0.036, 0.022);
const SLAB = timber(0.20, 0.165, 0.125);
const FLAGS = [cloth(0.60, 0.50, 0.26), cloth(0.30, 0.46, 0.36), cloth(0.50, 0.15, 0.12), cloth(0.62, 0.58, 0.48), cloth(0.24, 0.27, 0.32), cloth(0.58, 0.42, 0.16)];

// Metres from the middle of the main outline: south is left as seen from the road.
const [SOUTH, NORTH] = [-16.9, 17.3];
const [EDGE, WALL, BACK] = [4.3, 1.55, -4.1]; // of the veranda, the front wall and the back
const [EAVES, RISE, BEAM] = [3.05, 1.32, 2.26];
const BAY = (NORTH - SOUTH) / 12;
const post = (k) => SOUTH + BAY * k;

const triple = (x) => [-0.93, 0, 0.93].map((d) => ({ x: x + d, y: 0.68, w: 0.85, h: 1.27 }));
const FRONT = [
  { x: -15.95, y: 1.0, w: 0.72, h: 1.08 }, { x: -14.75, w: 0.86, h: 2.05, door: 'glazed' }, { x: -12.65, w: 0.86, h: 2.05, door: 'panelled' },
  { x: -10.75, y: 0.85, w: 0.88, h: 1.15 }, { x: -9.8, y: 0.85, w: 0.88, h: 1.15 },
  ...triple(-7.5), { x: -4.15, w: 1.5, h: 2.08, door: 'glazed', leaves: 2 }, ...triple(-1.1), ...triple(4.45), ...triple(7.4),
  { x: 10.2, w: 0.9, h: 2.05, door: 'panelled' }, { x: 12.6, y: 0.85, w: 0.88, h: 1.15 }, { x: 13.55, y: 0.85, w: 0.88, h: 1.15 }, { x: 15.8, y: 0.85, w: 0.88, h: 1.15 },
];

export function pub(at) {
  const p = at.on(0, 0.12);
  const climb = (p.ground(0, 26) - 0.02) / (26 - EDGE);
  // Gravel out to the road, then what is under the house and the deck, and the path behind.
  p.yard([[-21, EDGE], [-20, 20], [-13, 23], [1, 27], [21, 31.5], [20.5, EDGE]], { y: -0.06 - EDGE * climb, climb: [0, climb], surface: YARD.gravel, soft: 2.5 });
  p.yard([[SOUTH - 0.1, EDGE + 0.2], [NORTH + 0.1, EDGE + 0.2], [NORTH + 0.1, BACK], [SOUTH - 0.1, BACK]], { y: -0.1, surface: YARD.concrete, soft: 0.6, clear: true });
  const behind = p.ground(-8, -8);
  p.yard([[-13.2, BACK], [2.9, BACK], [2.9, -15.3], [-3.5, -15.3], [-3.6, -10.3], [-13.2, -10.3]], { y: behind - 0.05, surface: YARD.dirt, soft: 1.2, clear: true });
  p.yard([[-21, 4], [-17.2, 4], [-17.2, -5], [-13.8, -7], [-13.8, -12], [-4, -11], [-4, -13.2], [-21, -13.5]], { y: behind, surface: YARD.gravel, soft: 1.5 });

  house(p);
  front(p);
  board(p);
  wing(p, behind);
  deck(p, behind);
  lawn(p);
}

function house(p) {
  const bar = { floor: 0, wide: 5.2, high: 2.7, lit: 235, seed: 41 };
  walls(p.on(0, 0, WALL), {
    x0: SOUTH, x1: NORTH, deep: WALL - BACK, high: EAVES, look: CREAM, dado: { high: 1.1, look: MAROON_BOARDS }, foot: 0.9, trim: MAROON, leaf: MAROON, room: bar, shade: { front: 0.85, back: 0.8 },
    front: FRONT, left: [{ x: 0.3, y: 0.95, w: 0.85, h: 1.15 }],
    back: [{ x: 5.4, w: 1.5, h: 2.08, door: 'glazed', leaves: 2 }, { x: 8.2, y: 0.8, w: 1.1, h: 1.2 }, { x: 9.6, y: 0.8, w: 1.1, h: 1.2 }, { x: 11.9, y: 0.8, w: 1.1, h: 1.2 }, { x: -6, y: 0.9, w: 0.9, h: 1.1 }, { x: -10, y: 0.9, w: 0.9, h: 1.1 }, { x: -14, y: 0.9, w: 0.9, h: 1.1 }],
  });
  const [mid, half] = [(WALL + BACK) / 2, (WALL - BACK) / 2];
  for (const [x, turn] of [[SOUTH, Math.PI / 2], [NORTH, -Math.PI / 2]]) pediment(p.on(x, 0, mid, turn), half, EAVES, RISE, PALE_BOARDS);
  gable(p, { x0: SOUTH, x1: NORTH, z0: BACK, z1: WALL, eaves: EAVES, rise: RISE, look: ROOF, trim: MAROON });
  p.solid(SOUTH, NORTH, BACK, WALL, EAVES + RISE);

  // What stands on the roof: the cooler behind the board, flues and the old chimney.
  p.box([-10.6, 4.1, -1.9], [-9.4, 5.35, -0.7], skin(MATERIAL.boards, [0.44, 0.40, 0.30]));
  p.box([-10.66, 5.35, -1.96], [-9.34, 5.42, -0.64], paint(0.5, 0.46, 0.36));
  for (const [x, z, y] of [[-5.4, 0.35, 5.0], [6.7, -0.2, 5.1], [-16.1, 0.9, 4.2]]) {
    p.turned(x, z, [[0.1, 3.2], [0.1, y], [0.15, y], [0.15, y + 0.13], [0.02, y + 0.22]], GALVANISED, 10);
    p.small.turned(x, z, [[0.2, y - 1.45], [0.11, y - 1.3]], GUTTER, 10);
  }
  const bricks = skin(MATERIAL.brick, [0.46, 0.41, 0.35], { seed: 80 });
  p.box([-3.95, 0, -5.15], [-2.95, 5.7, -4.45], bricks);
  p.box([-4.02, 5.55, -5.22], [-2.88, 5.75, -4.38], bricks);
  for (const x of [-3.7, -3.2]) p.turned(x, -4.8, [[0.12, 5.75], [0.1, 6.15], [0.13, 6.2]], paint(0.3, 0.13, 0.08), 10);
}

function front(p) {
  // The slab, lit less the further in it goes.
  p.face([[SOUTH - 0.15, 0, EDGE + 0.2], [NORTH + 0.15, 0, EDGE + 0.2], [NORTH + 0.15, 0, WALL], [SOUTH - 0.15, 0, WALL]], CONCRETE, { ao: [0.95, 0.95, 0.6, 0.6] });
  p.face([[SOUTH - 0.15, -0.5, EDGE + 0.2], [NORTH + 0.15, -0.5, EDGE + 0.2], [NORTH + 0.15, 0, EDGE + 0.2], [SOUTH - 0.15, 0, EDGE + 0.2]], CONCRETE);
  p.floor([SOUTH, 0, (WALL + EDGE) / 2], [NORTH, 0, (WALL + EDGE) / 2], (EDGE - WALL) / 2 + 0.1);

  lean(p, { x0: SOUTH - 0.3, x1: NORTH + 0.3, z0: WALL, z1: EDGE + 0.2, y0: 2.82, y1: 2.5, look: ROOF });
  gutter(p, [SOUTH - 0.3, 2.47, EDGE + 0.25], [NORTH + 0.3, 2.47, EDGE + 0.25]);
  p.bar([SOUTH - 0.02, BEAM + 0.08, EDGE - 0.1], [NORTH + 0.02, BEAM + 0.08, EDGE - 0.1], 0.075, 0.17, MAROON);
  const under = p.shaded(0.75);
  for (let k = 0; k <= 12; k++) {
    under.box([post(k) - 0.055, 0, EDGE - 0.155], [post(k) + 0.055, BEAM, EDGE - 0.045], MAROON);
    under.box([post(k) - 0.09, 0, EDGE - 0.19], [post(k) + 0.09, 0.09, EDGE - 0.01], CONCRETE);
    for (const way of [-1, 1]) if (k + way >= 0 && k + way <= 12) bracket(p, post(k) + way * 0.055, BEAM, EDGE - 0.1, way, 0.46, LACE);
    if (k % 2) under.small.bar([post(k), 2.45, WALL], [post(k), BEAM + 0.05, EDGE - 0.1], 0.05, 0.1, MAROON);
  }
  // Bunting from post to post, lanterns behind it, and bulbs along the wall.
  for (let k = 1; k < 12; k++) bunting(p, [post(k), 2.2, EDGE - 0.02], [post(k + 1), 2.2, EDGE - 0.02], 0.1, FLAGS.map((_, i) => FLAGS[(i + 2 * k) % FLAGS.length]));
  const dim = p.shaded(0.8);
  for (const x of [-12.6, -11.6, -10.4, -9.3, -1.9, 0.6, 3.4, 6.3, 12.4]) lantern(dim, x, 2.42, 2.35, 0.55);
  for (let k = 0; k < 12; k += 2) dim.lamp([post(k) + BAY, 2.4, 2.9], 1.5, 0.05);

  // Slabs to sit on, tables behind them, and what is pinned to the wall.
  for (const [from, to] of [[2, 3], [3, 4], [5, 6], [6, 7], [8, 9], [10, 11]]) settle(p.shaded(0.85), post(from) + 0.16, post(to) - 0.16, EDGE - 0.62, SLAB);
  for (const x of [-12.6, -9.8, -7.2, -1.1, 1.8, 7.3, 13.1]) {
    table(dim.on(x, 0, 2.75), 1.9, 0.72, 0.74, SLAB, JARRAH);
    for (const [u, turn] of [[-0.55, 0.2], [0.5, -0.15]]) chair(dim.small.on(x + u, 0, 2.05, turn), paint(0.02, 0.06, 0.045));
  }
  const pinned = p.on(0, 0, WALL).shaded(0.85);
  for (const [name, x, y, wide] of [['wandi', -5.5, 1.52], ['place', -2.95, 1.34], ['chalk1', -13.7, 1.5], ['chalk2', 2.35, 1.6], ['poster1', -11.95, 1.55], ['poster2', -11.52, 1.62], ['poster3', -5.42, 1.98, 0.28], ['poster1', 9.35, 1.6], ['poster3', 11.2, 1.55]]) pinned.small.sign(name, x, y, 0.035, { wide });
  p.on(0, 0, EDGE - 0.02).sign('slab', post(0) + 1.5, 1.92, 0.03, { back: [0.2, 0.17, 0.13] });
  for (const x of [post(0) + 0.5, post(0) + 2.45]) p.small.bar([x, 2.15, EDGE], [x, 2.3, EDGE], 0.012, 0.012, DARK);
  p.small.box([-4.75, 0.002, WALL + 0.15], [-3.55, 0.02, WALL + 1.0], DARK, 0.5);
  // The brewer's round lamp on the post by the door.
  const lamp = p.on(post(4), 2.05, EDGE + 0.32, Math.PI / 2);
  for (const [r, look] of [[0.3, paint(0.02, 0.10, 0.055)], [0.24, paint(0.55, 0.55, 0.45)], [0.21, paint(0.02, 0.13, 0.07)]]) lamp.plate(spread(0, 2 * Math.PI, 25).slice(0, 24).map((a) => [r * Math.cos(a), 1.25 * r * Math.sin(a)]), -0.05 - (0.3 - r) * 0.1, 0.1 + (0.3 - r) * 0.2, look);
  p.small.bar([post(4), 2.05, EDGE - 0.05], [post(4), 2.05, EDGE + 0.3], 0.03, 0.03, DARK);

  // Beds edged with sleepers, a drain across the gravel, and a stone seat.
  for (const [a, b] of [[SOUTH + 0.2, post(2) - 0.6], [post(6) + 0.4, post(8) - 0.3], [post(10) + 0.3, NORTH - 0.3]]) {
    bed(p, a, b, EDGE + 0.32, EDGE + 1.6, 0.24);
    for (let x = a + 0.5; x < b - 0.3; x += 0.85) p.plant(x, EDGE + 0.95 + 0.25 * Math.sin(x * 5), FORM.shrub, 0.65 + 0.45 * Math.abs(Math.sin(x * 3.1)), 13);
  }
  p.plant(post(7) + 0.2, EDGE + 1.0, FORM.broadleaf, 3.3, 9);
  p.small.box([SOUTH, -0.02, 6.6], [NORTH, 0.035, 6.75], DARK);
  const seat = p.on(-2.1, 0, 5.4, 0.35);
  seat.box([-0.62, 0.38, -0.2], [0.62, 0.46, 0.2], CONCRETE);
  for (const x of [-0.42, 0.42]) seat.box([x - 0.09, -0.1, -0.15], [x + 0.09, 0.38, 0.15], CONCRETE);
}

// Its name, on a board standing along the front of the roof with stays behind it.
function board(p) {
  const q = p.on(-10.2, 3.1, WALL + 0.5);
  q.sign('pub', 0, 1.05, 0.05, { back: [0.16, 0.13, 0.10] });
  for (const x of [-3.3, -1.1, 1.1, 3.3]) {
    q.bar([x, -0.1, 0.0], [x, 1.3, 0.0], 0.06, 0.06, GUTTER, [0, 0, 1]);
    q.small.bar([x, 1.2, 0], [x, 0.85, -1.6], 0.035, 0.035, GUTTER);
  }
}

// The kitchen wing running back from the middle.
function wing(p, behind) {
  const q = p.on(-0.35, 0, BACK, Math.PI);
  const long = 11.1;
  walls(q.on(3.15, 0, long / 2, -Math.PI / 2), { x0: -long / 2, x1: long / 2, deep: 6.3, high: 2.85, look: PALE_BOARDS, foot: 0.3 - behind, trim: MAROON, leaf: MAROON, room: { floor: 0, lit: 120, seed: 9 },
    front: [{ x: 3.0, y: 0.95, w: 1.0, h: 1.05 }, { x: 0.4, w: 0.85, h: 2.05, door: 'panelled' }, { x: -2.6, y: 0.95, w: 1.0, h: 1.05 }],
    back: [{ x: -3.0, y: 0.95, w: 1.0, h: 1.05 }, { x: 0.6, y: 0.95, w: 1.4, h: 1.05 }], left: [{ x: -1.2, y: 0.95, w: 0.95, h: 1.1 }], right: [{ x: 1.4, y: 0.95, w: 0.95, h: 1.1 }] });
  const r = q.on(3.15, 0, long / 2, -Math.PI / 2);
  gable(r, { x0: -long / 2, x1: long / 2 + 2, z0: -6.3, z1: 0, eaves: 2.85, rise: 1.3, look: ROOF, trim: MAROON });
  pediment(q.on(0, 0, long), 3.15, 2.85, 1.3, PALE_BOARDS);
  p.solid(-3.5, 2.8, BACK - long, BACK, 4.1);
}

// The deck in the corner behind, under a roof of its own that falls away from the house.
function deck(p, behind) {
  const [a, b, far] = [-13, -3.5, -10.1];
  const y = -0.03;
  p.face([[a, y, BACK], [a, y, far], [b, y, far], [b, y, BACK]].reverse(), timber(0.12, 0.085, 0.06), { ao: [0.4, 0.4, 0.7, 0.7], uv: [[0, 0], [b - a, 0], [b - a, BACK - far], [0, BACK - far]] });
  p.floor([a, y, (BACK + far) / 2], [b, y, (BACK + far) / 2], (BACK - far) / 2);
  const q = p.on(0, 0, BACK, Math.PI); // out from the back wall, with the south to the right
  const roof = iron(0.10, 0.115, 0.12, { seed: 20 });
  lean(q, { x0: -b - 0.05, x1: -a + 0.35, z0: 0, z1: BACK - far + 0.4, y0: 2.86, y1: 2.36, look: roof, rafter: SLATE, under: paint(0.30, 0.31, 0.30) });
  gutter(q, [-b, 2.33, BACK - far + 0.45], [-a + 0.35, 2.33, BACK - far + 0.45], SLATE);
  q.bar([-a + 0.36, 2.78, 0], [-a + 0.36, 2.28, BACK - far + 0.4], 0.04, 0.2, SLATE);
  // Skirts: a painted edge, then rough boards down to the ground.
  const skirt = (u, v) => {
    const l = Math.hypot(v[0] - u[0], v[1] - u[1]);
    const s = p.on(u[0], 0, u[1], Math.atan2(v[1] - u[1], v[0] - u[0]));
    s.box([0, y - 0.24, -0.05], [l, y - 0.005, 0], SLATE);
    s.face([[0, behind - 0.4, -0.08], [l, behind - 0.4, -0.08], [l, y - 0.24, -0.08], [0, y - 0.24, -0.08]], timber(0.13, 0.095, 0.065), { ao: [0.4, 0.4, 0.6, 0.6] });
    return s;
  };
  const west = skirt([b, far], [a, far]);
  const south = skirt([a, far], [a, BACK]);
  const l = b - a;
  for (const x of spread(0.06, l - 0.06, 4)) west.shaded(0.85).box([x - 0.055, 0, -0.17], [x + 0.055, 2.35, -0.06], JARRAH);
  for (const x of [1.75, 3.4]) south.shaded(0.85).box([x - 0.055, 0, -0.17], [x + 0.055, 2.45, -0.06], JARRAH);
  const rails = { post: JARRAH, rail: SLATE, fill: 'rods', high: 1.0, gap: 3.2 };
  balustrade(west, [0, y, -0.11], [l, y, -0.11], rails);
  balustrade(south, [1.75, y, -0.11], [BACK - far, y, -0.11], rails);

  // Steps down at the corner, to a round of concrete.
  const drop = -behind - 0.03;
  const s = south.on(0.92, behind, 0);
  steps(s, -0.75, 0.75, drop, 0, 4, JARRAH, 0.3);
  for (const x of [-0.8, 0.8]) {
    s.bar([x, drop + 0.98, 0.05], [x, 0.98, 1.25], 0.09, 0.05, SLATE);
    s.box([x - 0.05, -0.1, 1.15], [x + 0.05, 1.0, 1.25], JARRAH);
    for (const v of [0.22, 0.4, 0.58, 0.76]) s.small.bar([x, drop + v, 0.05], [x, v, 1.2], 0.014, 0.014, SLATE);
  }
  s.floor([0, 0.05, 1.6], [0, drop, -0.1], 0.75);
  s.turned(0, 2.0, [[1.25, -0.2], [1.25, 0.03], [0.001, 0.035]], CONCRETE, 18);

  const in_ = p.shaded(0.7);
  for (const [x, z, turn] of [[-11.4, -8.4, 0], [-8.6, -8.7, 0], [-5.6, -8.5, 0], [-10.6, -5.9, 0], [-7.4, -6.1, 0]]) {
    const t = in_.on(x, y, z, turn);
    table(t, 1.5, 0.75, 0.75, JARRAH, SLATE);
    for (const [u, w, r] of [[-0.35, 0.7, 0.1], [0.4, 0.72, -0.2], [-0.4, -0.7, Math.PI], [0.35, -0.74, Math.PI + 0.25]]) chair(t.small.on(u, 0, w, r + Math.PI), DARK);
  }
  for (const z of [-5.6, -8.6]) festoon(p, [a + 0.2, 2.45 - (BACK - z) * 0.03, z], [b, 2.5 - (BACK - z) * 0.03, z], 0.12, 0.8, 0.5);
}

// Tables under the trees, and a basket of fire for the winter.
function lawn(p) {
  const old = timber(0.17, 0.125, 0.085);
  for (const [x, z, turn] of [[-17.5, -17, 0.5], [-13.2, -19.5, 0.35], [-9.0, -16.6, 0.45], [-19.5, -22.5, 0.7], [-14.6, -25.4, 0.3], [-8.4, -22.6, 0.55], [-23.6, -18.2, 0.9]]) picnic(p.on(x, p.ground(x, z), z, turn), old);
  const fire = p.on(-16.0, p.ground(-16, -21.5), -21.5, 0.4);
  const rust = iron(0.055, 0.035, 0.026, { seed: 240 });
  for (const s of [-0.34, 0.34]) for (const t of [-0.34, 0.34]) fire.box([s - 0.02, 0, t - 0.02], [s + 0.02, 0.62, t + 0.02], rust);
  for (const y of [0.2, 0.4, 0.58]) for (const [u, v] of [[[-0.36, -0.36], [0.36, -0.36]], [[0.36, -0.36], [0.36, 0.36]], [[0.36, 0.36], [-0.36, 0.36]], [[-0.36, 0.36], [-0.36, -0.36]]]) fire.bar([u[0], y, u[1]], [v[0], y, v[1]], 0.025, 0.05, rust);
  for (const [k, t] of [[-0.12, 0.3], [0.06, -0.4], [0.16, 0.9]]) fire.tube([[-0.3 * Math.cos(t), 0.27 + k * 0.3, k - 0.3 * Math.sin(t)], [0.3 * Math.cos(t), 0.33 + k * 0.3, k + 0.3 * Math.sin(t)]], 0.055, timber(0.05, 0.036, 0.026), 7);
  const log = p.on(-19.4, p.ground(-19.4, -20), -20, 1.0);
  log.tube([[-1.5, 0.2, 0], [0.1, 0.22, 0.05], [1.5, 0.19, 0]], 0.21, SLAB, 10);
}
