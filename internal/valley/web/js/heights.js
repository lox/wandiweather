// The heights over the valley, and the paddock below them: the paragliders' launch on Mystic and
// where they land, the rail at Huggins Lookout, and the cairn on Clear Spot. The launch follows
// photographs from the air and the club's account of how it was laid, and the rail, the cairn and
// its dial follow photographs as well. Of the mast on Clear Spot and what stands beside the
// landing paddock none was found, so those are guesses.
import { DARK, GALVANISED, chance, cloth, log, paint, picnic, rock, settle, spread, stonework, timber } from './joinery.js';
import { smoothstep } from './maths.js';
import { YARD, sideways } from './ribbons.js';
import { CONCRETE, MATERIAL, STEEL, skin } from './solid.js';

const BLACK = skin(MATERIAL.steel, [0.016, 0.017, 0.019]);
const GREY = log(0.17, 0.15, 0.12, 40, 0.85);
const lerp3 = (a, b, t) => a.map((v, i) => v + (b[i] - v) * t);
const arc = (x, z, a, b, from, to, count) => spread(from, to, count).map((t) => [x + a * Math.cos(t), z + b * Math.sin(t)]);
const RAD = Math.PI / 180;

// Something laid on the ground as it rises and falls, with a corner wherever xs and zs cross.
// look(x, z) is what it looks like there.
function mat(p, xs, zs, lift, look) {
  const first = p.m.n;
  const wide = xs.length;
  for (const z of zs) {
    for (const x of xs) {
      const n = [p.ground(x - 1, z) - p.ground(x + 1, z), 2, p.ground(x, z - 1) - p.ground(x, z + 1)];
      const l = Math.hypot(...n);
      p.m.vertex(p.at([x, p.ground(x, z) + lift, z]), p.to(n.map((v) => v / l)), 1, [x, z], look(x, z));
    }
  }
  for (let j = 0; j + 1 < zs.length; j++) {
    for (let i = 0; i + 1 < wide; i++) {
      const a = first + j * wide + i;
      p.m.index.push(a, a + wide, a + 1, a + 1, a + wide, a + wide + 1);
    }
  }
}

// A line painted along points [[x, z], ...] on something laid like that.
function stripe(p, line, wide, lift, look) {
  const run = line.flatMap((b, i) => {
    if (!i) return [b];
    const a = line[i - 1];
    const n = Math.max(1, Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1])));
    return Array.from({ length: n }, (_, j) => [0, 1].map((k) => a[k] + ((b[k] - a[k]) * (j + 1)) / n));
  });
  const side = sideways(run.flat());
  const first = p.m.n;
  run.forEach(([x, z], i) => {
    for (const s of [wide / 2, -wide / 2]) {
      const [u, v] = [x + side[2 * i] * s, z + side[2 * i + 1] * s];
      p.m.vertex(p.at([u, p.ground(u, v) + lift, v]), [0, 1, 0], 1, [u, v], look);
    }
    if (i) p.m.index.push(first + 2 * i - 2, first + 2 * i - 1, first + 2 * i, first + 2 * i, first + 2 * i - 1, first + 2 * i + 1);
  });
}

// A windsock on a pole. The wind at the valley's station fills it and turns it: see fly in built.js.
function windsock(p, x, z, high, long, colours) {
  const y = p.ground(x, z);
  p.tube([[x, y - 0.4, z, 0.008 * high + 0.012], [x, y + high + 0.06, z, 0.004 * high + 0.01]], 0.04, GALVANISED, 8);
  const bands = 5;
  for (let i = 0; i < 2 * bands; i++) {
    const look = skin(MATERIAL.sock, colours[(i >> 1) % colours.length], { span: [0.11 * long, long] });
    const first = p.m.n;
    for (let k = 0; k <= 10; k++) {
      for (const t of [i, i + 1]) p.m.vertex(p.at([x, y + high, z]), [0, 1, 0], 1, [t / (2 * bands), k * 0.62832], look);
      if (k) p.m.index.push(first + 2 * k - 2, first + 2 * k - 1, first + 2 * k, first + 2 * k, first + 2 * k - 1, first + 2 * k + 1);
    }
  }
}

const ORANGE = [0.62, 0.115, 0.02];
const WHITE = [0.60, 0.60, 0.57];

// The strokes of each letter on a box one high, and how wide it is.
const LETTERS = {
  M: [0.8, [[0.08, 0], [0.08, 1]], [[0.72, 0], [0.72, 1]], [[0.1, 0.98], [0.4, 0.05], [0.7, 0.98]]],
  Y: [0.66, [[0.05, 1], [0.33, 0.46], [0.61, 1]], [[0.33, 0.5], [0.33, 0]]],
  S: [0.62, [...arc(0.31, 0.71, 0.23, 0.21, 0.4, 4.71, 14), ...arc(0.31, 0.29, 0.23, 0.21, 1.57, -2.74, 14).slice(1)]],
  T: [0.62, [[0, 0.92], [0.62, 0.92]], [[0.31, 0.92], [0.31, 0]]],
  I: [0.16, [[0.08, 0], [0.08, 1]]],
  C: [0.7, arc(0.36, 0.5, 0.28, 0.42, 0.75, 5.53, 20)],
};

// The launch: synthetic grass, 60 m across the slope and 24 down it, over a hill that steepens as
// it goes. Its name is painted along the bottom to be read from the air, on an older strip that has
// faded, with the newest and darkest grass to either side; and a helicopter may land at one end.
export function launch(p) {
  const [half, top, foot, lift] = [30, -12, 12, 0.05];
  p.yard([[-38, -17], [48, -17], [47, 7], [33, 13.5], [-33, 13.5], [-39, 7]], { y: null, surface: YARD.dirt, soft: 3, clear: true });
  p.yard([[-33, 13.5], [33, 13.5], [36, 30], [-34, 30]], { y: null, soft: 2, clear: true }); // open below, for running off
  const grass = (x, z) => {
    const beside = Math.max(smoothstep(-13, -20, x), smoothstep(6, 13, x));
    const wander = 1.6 * Math.sin(0.31 * x + 1) + 0.9 * Math.sin(0.83 * x);
    const worn = 0.5 + 0.5 * Math.sin(0.23 * x + 0.4 * z) * Math.sin(0.17 * x - 0.31 * z + 2);
    return skin(MATERIAL.concrete, lerp3(lerp3([0.086, 0.110, 0.049], [0.074, 0.095, 0.043], worn), [0.038, 0.068, 0.027], smoothstep(3.5, 8.5, z + wander) * (0.4 + 0.6 * beside)));
  };
  mat(p, spread(-half, half, 41), spread(top, foot, 17), lift, grass);
  const hem = [...spread(-half, half, 31).map((x) => [x, foot]), ...spread(foot, top, 13).slice(1).map((z) => [half, z]), ...spread(half, -half, 31).slice(1).map((x) => [x, top]), ...spread(top, foot, 13).slice(1).map((z) => [-half, z])];
  hem.forEach(([x, z], i) => {
    if (!i) return;
    const [u, v] = hem[i - 1];
    p.face([[u, p.ground(u, v) - 0.2, v], [x, p.ground(x, z) - 0.2, z], [x, p.ground(x, z) + lift, z], [u, p.ground(u, v) + lift, v]], grass(x, z));
  });
  const faded = skin(MATERIAL.concrete, [0.114, 0.124, 0.066]);
  mat(p, spread(-17.8, 10.6, 20), spread(8, foot, 4), lift + 0.008, () => faded);
  // It was laid in strips 4 m wide.
  const seam = skin(MATERIAL.concrete, [0.046, 0.064, 0.029]);
  for (const z of [-8, -4, 0, 4]) stripe(p.small, [[-half, z], [half, z]], 0.035, lift + 0.004, seam);
  for (const line of [[[-half, 8], [half, 8]], [[0, top], [0, 4]], [[-17.8, 10.9], [10.6, 10.9]]]) stripe(p.small, line, 0.035, lift + 0.012, seam);

  const white = skin(MATERIAL.concrete, [0.42, 0.43, 0.41]);
  const [high, foot0] = [3.45, 11.75];
  let x = -10.7;
  for (const letter of 'MYSTIC') {
    const [wide, ...strokes] = LETTERS[letter];
    for (const line of strokes) stripe(p, line.map(([u, v]) => [x + u * high, foot0 - v * high]), 0.16 * high, lift + 0.02, white);
    x += (wide + 0.066) * high;
  }
  const [hx, hz] = [-26.5, -5.7];
  stripe(p, arc(hx, hz, 3.1, 3.1, 0, 2 * Math.PI, 49), 0.35, lift + 0.012, white);
  for (const line of [[[-0.65, -0.85], [-0.65, 0.85]], [[0.65, -0.85], [0.65, 0.85]], [[-0.65, 0], [0.65, 0]]]) stripe(p, line.map(([u, v]) => [hx + u, hz + v]), 0.38, lift + 0.012, white);

  windsock(p, 34.5, -14.5, 5.5, 2.1, [ORANGE, WHITE]);
  windsock(p, -32.5, 8, 2.4, 0.8, [ORANGE]);
  windsock(p, -33, -3, 2.4, 0.8, [ORANGE]);

  // Boulders keep cars off it. Beyond them are the car park and the club's notice board.
  [[50.5, -13, 0.75], [50, -10.6, 0.5], [51.2, -8.4, 0.85], [50.4, -5.9, 0.6], [49.6, -3.6, 0.7], [50.1, -1.2, 0.5], [49, 1.2, 0.8], [48.6, 3.8, 0.6], [47.8, 6.2, 0.7]].forEach(([u, v, size], i) => rock(p, u, p.ground(u, v) + 0.18 * size, v, 1.5 * size, i));
  settle(p.on(44, p.ground(44, -13.6), -13.6), -0.9, 0.9, 0, GREY);
  const board = p.on(53.5, p.ground(53.5, -13.5), -13.5, -Math.PI / 2);
  for (const u of [-1.2, 1.2]) board.box([u - 0.07, -0.5, -0.07], [u + 0.07, 2.25, 0.07], GREY);
  board.box([-1.13, 0.85, -0.03], [1.13, 2.1, 0.03], DARK);
  for (const u of [-0.56, 0.56]) board.sign('panel', u, 1.48, 0.04, { wide: 1.02 });
}

// A paved platform over Bright with a black rail round it: round posts with caps, two rails
// close together at the top, and thin upright bars.
export function platform(at) {
  const p = at.on(0, 0.1);
  const [half, back, front, high] = [3.6, -1.8, 2.2, 1.08];
  p.yard([[-half, back], [half, back], [half, front], [-half, front]], { y: 0, surface: YARD.concrete, soft: 2.6, clear: true });
  p.yard([[-half, front], [half, front], [10, 17], [-10, 17]], { y: null, soft: 1, clear: true }); // the view
  p.yard([[-half - 1, back - 5], [half + 1, back - 5], [half + 1, back], [-half - 1, back]], { y: null, surface: YARD.dirt, soft: 1.5, clear: true });
  const rail = [[-half + 0.1, back + 0.3], [-half + 0.1, front - 0.1], [half - 0.1, front - 0.1], [half - 0.1, back + 0.3]];
  rail.forEach(([x1, z1], i) => {
    if (!i) return;
    const [x0, z0] = rail[i - 1];
    const on = (t, y) => [x0 + (x1 - x0) * t, y, z0 + (z1 - z0) * t];
    const long = Math.hypot(x1 - x0, z1 - z0);
    for (const [y, r] of [[high, 0.034], [high - 0.15, 0.026], [0.1, 0.024]]) p.tube([on(0, y), on(1, y)], r, BLACK, 8);
    const bays = Math.max(1, Math.round(long / 2.3));
    for (let k = i > 1 ? 1 : 0; k <= bays; k++) {
      const [x, , z] = on(k / bays, 0);
      p.turned(x, z, [[0.055, -0.1], [0.055, high + 0.09], [0.062, high + 0.1], [0.062, high + 0.13], [0.05, high + 0.145], [0.001, high + 0.145]], BLACK, 12);
    }
    const n = Math.round(long / 0.115);
    for (let k = 1; k < n; k++) p.small.bar(on(k / n, 0.1), on(k / n, high - 0.15), 0.016, 0.016, BLACK);
  });
}

// The cairn on Clear Spot: slabs of pale stone round a pier that narrows upwards, on what is left
// of an older floor, and on top of it a bronze dial whose raised names point to the hills.
export function cairn(at) {
  const p = at.on(0, -0.52); // the tracks either side cut that far into the summit, and lower
  p.yard(Array.from({ length: 16 }, (_, i) => [0.8 + 5.4 * Math.cos(i * 0.3927), -0.4 + 4.2 * Math.sin(i * 0.3927)]), { y: -0.2, climb: [0.07, -0.09], surface: YARD.dirt, soft: 3, clear: true });
  const old = skin(MATERIAL.concrete, [0.25, 0.20, 0.14]);
  const edge = spread(0, 2 * Math.PI, 31).slice(1).map((t, i) => { // a rough oblong, broken away here and there
    const r = (1 + 0.09 * (chance(i * 3.1) - 0.5)) / ((Math.abs(Math.cos(t)) / 1.72) ** 3.2 + (Math.abs(Math.sin(t)) / 1.2) ** 3.2) ** (1 / 3.2);
    return [r * Math.cos(t) + 0.52, r * Math.sin(t)];
  });
  p.face([...edge].reverse().map(([x, z]) => [x, 0, z]), old);
  edge.forEach(([x, z], i) => {
    const [u, v] = edge[(i + 1) % edge.length];
    p.face([[u * 0.96, -0.6, v * 0.96], [x * 0.96, -0.6, z * 0.96], [x, 0, z], [u, 0, v]], old, { ao: [0.4, 0.4, 0.9, 0.9] });
  });
  p.floor([-0.83, 0, 0], [1.87, 0, 0], 0.75);
  p.floor([0.52, 0, -0.8], [0.52, 0, 0.8], 1.2);
  const [r, high, slope] = [0.54, 1.08, 0.12];
  const round = (far, y, t) => [far * Math.sin(t), y, far * Math.cos(t)];
  const mortar = skin(MATERIAL.concrete, [0.23, 0.185, 0.13]);
  p.turned(0, 0, [[r + 0.05, 0], [r - 0.03, 0.05], [r - 0.03 - slope * high, high], [0.001, high]], mortar, 20, 0.8);
  const pale = (a, b, c) => lerp3(lerp3([0.36, 0.285, 0.18], [0.50, 0.455, 0.355], b), [0.34, 0.185, 0.07], a > 0.84 ? 0.6 : 0.16 * c);
  stonework(p, 2 * Math.PI * r, high, (u, v, out) => round(r - slope * v + out, v, u / r), 31, { long: 0.15, tall: 1.7, round: true, tone: pale });
  const rim = r - slope * high;
  stonework(p, 2 * Math.PI * rim, 0.14, (u, v, out) => round(rim + 0.02 - v, high + 0.6 * out, u / rim), 77, { long: 0.17, tall: 0.8, round: true, tone: pale });
  p.solid(-0.5, 0.5, -0.5, 0.5, high);
  p.turned(0, 0, [[0.315, high], [0.315, high + 0.05], [0.30, high + 0.058], [0.292, high + 0.05], [0.001, high + 0.05]], skin(MATERIAL.steel, [0.045, 0.052, 0.058]), 40);
  const brass = skin(MATERIAL.steel, [0.30, 0.235, 0.12]);
  for (const bearing of [8, 34, 52, 71, 85, 104, 130, 144, 163, 188, 214, 236, 262, 281, 305, 336]) {
    const q = p.on(0, high + 0.05, 0, bearing * RAD - p.facing).small;
    for (const [x, from, to] of [[-0.009, 0.13, 0.275], [0.009, 0.13, 0.235]]) for (let z = from; z < to; z += 0.0125) q.box([x - 0.005, 0, z], [x + 0.005, 0.004, z + 0.0085], brass);
  }
  for (const [x, z, size] of [[1.7, 1.75, 0.3], [0.6, 1.7, 0.22], [-1.55, 1.2, 0.26]]) rock(p.small, x, p.ground(x, z) + 0.12 * size, z, size, x + 3, [0.30, 0.245, 0.165]);
  picnic(p.on(4.4, p.ground(4.4, -1.8), -1.8, 0.5), timber(0.115, 0.10, 0.082, { seed: 60 }), 2.2);
}

// The mast on the summit, with a hut for its radios.
export function mast(p) {
  const [high, wide, narrow, panels] = [24, 0.8, 0.22, 12];
  const corner = (k, y) => {
    const h = wide + ((narrow - wide) * y) / high;
    return [k & 2 ? h : -h, y, (k & 1) ^ (k >> 1) ? h : -h];
  };
  p.yard([[-4, -3], [6, -3], [6, 3], [-4, 3]], { y: null, surface: YARD.gravel, soft: 1.5, clear: true });
  p.yard([[1.7, -2], [5.7, -2], [5.7, 2], [1.7, 2]], { y: -0.8, surface: YARD.gravel, soft: 1.5, clear: true });
  for (let k = 0; k < 4; k++) {
    p.box(corner(k, 0).map((v, c) => (c === 1 ? -0.5 : v - 0.2)), corner(k, 0).map((v, c) => (c === 1 ? 0.12 : v + 0.2)), CONCRETE);
    p.bar(corner(k, 0), corner(k, high), 0.07, 0.07, STEEL, [0, 0, 1]);
    for (let i = 0; i < panels; i++) {
      const [y0, y1] = [i, i + 1].map((j) => (high * j) / panels);
      const next = (k + 1) % 4;
      p.bar(corner(k, y1), corner(next, y1), 0.04, 0.04, STEEL);
      p.bar(corner(i % 2 ? k : next, y0), corner(i % 2 ? next : k, y1), 0.035, 0.035, STEEL);
    }
  }
  for (const [y, turn, r] of [[21.5, 0.4, 0.45], [19.6, 2.1, 0.6], [17.2, -1.3, 0.45]]) {
    const q = p.on(0, y, 0, turn);
    q.tube([[0, 0, 0.42, r * 0.9], [0, 0, 0.5, r], [0, 0, 0.78, r], [0, 0, 0.8, r * 0.97]], r, paint(0.56, 0.56, 0.54), 20);
  }
  for (const [x, z] of [[-0.2, 0.2], [0.2, -0.2]]) p.tube([[x, high - 0.3, z], [x, high + 2.6, z]], 0.025, paint(0.6, 0.6, 0.58), 6);
  const cream = skin(MATERIAL.sheet, [0.42, 0.39, 0.31], { lit: 255 });
  const hut = p.on(3.7, -0.75);
  hut.box([-1.5, -0.3, -1.4], [1.5, 2.5, 1.2], cream);
  hut.box([-1.65, 2.5, -1.55], [1.65, 2.62, 1.35], GALVANISED);
  hut.box([-0.6, 0, 1.2], [0.3, 2.05, 1.23], paint(0.10, 0.13, 0.11));
  hut.solid(-1.5, 1.5, -1.4, 1.2, 2.5);
}

// Beside the landing paddock: its windsock, and a notice board at the end of the car park.
export function landing(p) {
  p.yard([[-1.5, -1.5], [1.5, -1.5], [1.5, 1.5], [-1.5, 1.5]], { y: null, soft: 1, clear: true });
  windsock(p, 0, 0, 7, 3.2, [ORANGE, WHITE]);
  const [x, z] = [28, 21];
  const board = p.on(x, p.ground(x, z), z);
  p.yard([[x - 2, z - 1.5], [x + 2, z - 1.5], [x + 2, z + 2], [x - 2, z + 2]], { y: null, soft: 1, clear: true });
  for (const u of [-0.95, 0.95]) board.box([u - 0.06, -0.4, -0.06], [u + 0.06, 2, 0.06], GREY);
  board.box([-0.89, 0.8, -0.03], [0.89, 1.85, 0.03], DARK);
  board.sign('panel', 0, 1.32, 0.04, { wide: 1.5 });
}

// Where the pilots' families wait: a table, and a gas plate on a brick stand.
export function barbecue(at) {
  const p = at.on(0, 0.04);
  p.yard([[-2.6, -1.8], [2.6, -1.8], [2.6, 1.8], [-2.6, 1.8]], { y: 0, surface: YARD.concrete, soft: 1.5, clear: true });
  picnic(p.on(-1.2, 0, 0, Math.PI / 2), timber(0.19, 0.155, 0.11, { seed: 20 }), 2.1);
  p.box([1, 0, -0.75], [1.8, 0.82, 0.75], skin(MATERIAL.brick, [0.26, 0.115, 0.07]));
  p.box([0.94, 0.82, -0.82], [1.86, 0.88, 0.82], skin(MATERIAL.steel, [0.45, 0.46, 0.46]));
  p.box([1.12, 0.88, -0.45], [1.68, 0.886, 0.45], cloth(0.03, 0.03, 0.03));
}
