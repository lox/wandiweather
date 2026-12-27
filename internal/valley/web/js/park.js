// Alpine Park, the town's sports ground since the 1860s. Its pavilion and bandstand were put up
// again from 1975 on the lines of earlier ones. No photograph of either was found: their shapes
// come from a drawing on the map of the Nut Festival, and their colours and fittings are guesses.
// The shelter and the serpent by the creek follow a photograph.
import { FORM } from './forest.js';
import {
  DARK, GALVANISED, balustrade, chance, chute, gable, iron, log, paint, pediment, picnic, settle, sheet, spread, steps, timber,
} from './joinery.js';
import { YARD } from './ribbons.js';
import { MATERIAL, skin } from './solid.js';

const OLD = timber(0.125, 0.10, 0.078, { seed: 30 });
const RAIL = timber(0.215, 0.185, 0.15, { seed: 80 });
const DECK = timber(0.15, 0.125, 0.10);
const TIN = iron(0.30, 0.305, 0.30, { seed: 120 });
const CLAD = skin(MATERIAL.boards, [0.19, 0.145, 0.10], { seed: 35 });
const GREY = log(0.22, 0.195, 0.165, 60, 0.75);
const PINE = log(0.215, 0.205, 0.095, 20, 1);

// A stand of two floors under a steep roof, and at each end a lower roof on posts with its
// boarded gables to the front and the back. It looks out over the oval from the bank.
export function pavilion(at) {
  const p = at.on(0, -0.04);
  const [a, b, deep] = [2.65, 4.75, 1.5]; // half as long as the stand, and as the whole, and half as deep
  const [low, floor, eaves, rise] = [2.15, 2.42, 4.55, 1.8];
  p.yard([[-b - 0.5, -deep - 0.7], [b + 0.5, -deep - 0.7], [b + 0.5, deep + 0.6], [-b - 0.5, deep + 0.6]], { y: -0.02, surface: YARD.dirt, soft: 1.8, clear: true });
  p.yard([[-b - 2, deep + 0.6], [b + 2, deep + 0.6], [b + 1, deep + 7], [-b - 1, deep + 7]], { y: null, soft: 1, clear: true });
  const bays = spread(-a, a, 4);
  const under = p.shaded(0.55);

  for (const z of [-deep, deep]) {
    for (const x of bays) p.box([x - 0.08, -0.4, z - 0.08], [x + 0.08, eaves, z + 0.08], OLD);
    p.bar([-a - 0.3, eaves - 0.05, z], [a + 0.3, eaves - 0.05, z], 0.09, 0.16, OLD);
    p.bar([-a - 0.06, floor - 0.14, z], [a + 0.06, floor - 0.14, z], 0.1, 0.22, OLD);
    balustrade(p, [-a + 0.08, floor, z], [a - 0.08, floor, z], { post: RAIL, fill: 'crossed', high: 1.0, posts: false });
  }
  for (const x of [-a, a]) balustrade(p, [x, floor, -deep + 0.08], [x, floor, deep - 0.08], { post: RAIL, fill: 'crossed', high: 1.0, posts: false });
  gable(p, { x0: -a, x1: a, z0: -deep, z1: deep, eaves, rise, look: TIN, trim: OLD, over: 0.4, ends: 0.35, gutters: false, board: 0.16 });
  for (const x of spread(-a, a, 7)) {
    for (const s of [-1, 1]) under.bar([x, eaves, s * deep], [x, eaves + rise - 0.06, 0], 0.05, 0.1, OLD);
    if (bays.includes(x)) under.bar([x, eaves - 0.06, -deep], [x, eaves - 0.06, deep], 0.07, 0.15, OLD);
  }

  // The upper floor, on joists, with a stair up to it along the back.
  const [well, inner] = [-1.95, -deep + 0.88];
  for (const [x0, x1, z0, z1] of [[-a, a, inner, deep], [0.1, a, -deep, inner], [-a, well, -deep, inner]]) {
    p.face([[x0, floor, z1], [x1, floor, z1], [x1, floor, z0], [x0, floor, z0]], DECK, { ao: 0.6 });
    under.face([[x1, floor - 0.03, z1], [x0, floor - 0.03, z1], [x0, floor - 0.03, z0], [x1, floor - 0.03, z0]], DECK, { ao: 0.6 });
    p.floor([x0, floor, (z0 + z1) / 2], [x1, floor, (z0 + z1) / 2], (z1 - z0) / 2);
  }
  for (const x of spread(-a, a, 12)) under.bar([x, floor - 0.1, x > well && x < 0.1 ? inner : -deep], [x, floor - 0.1, deep], 0.045, 0.14, OLD);
  under.bar([well, floor - 0.1, inner], [0.1, floor - 0.1, inner], 0.06, 0.14, OLD);
  balustrade(p, [well, floor, inner], [0.1, floor, inner], { post: RAIL, fill: 'crossed', high: 0.95, posts: true });
  const stair = p.on(0.1, 0, -deep + 0.46, Math.PI / 2);
  steps(stair, -0.38, 0.38, floor, 0, 10, DECK, 0.235);
  stair.floor([0, 0, 2.5], [0, floor, -0.1], 0.4);
  settle(p.on(0, floor), -2.4, 2.4, -0.35, RAIL);
  settle(p, 0.6, 2.4, -1.1, RAIL);

  // The two ends.
  for (const s of [-1, 1]) {
    const [near, far] = [a + 0.1, b + 0.25];
    const [mid, half] = [(s * (near + far)) / 2, (far - near) / 2];
    const peak = 1.5;
    gable(p.on(mid, 0, 0, Math.PI / 2), { x0: -deep, x1: deep, z0: -half, z1: half, eaves: low, rise: peak, look: TIN, trim: OLD, over: 0, ends: 0.2, gutters: false, board: 0.14 });
    for (const [z, turn] of [[deep, 0], [-deep, Math.PI]]) {
      pediment(p.on(mid, 0, z, turn), half, low, peak, CLAD);
      p.box([s * b - 0.075, -0.6, z - 0.075], [s * b + 0.075, low, z + 0.075], OLD);
      p.bar([s * a, low - 0.07, z], [s * far, low - 0.07, z], 0.08, 0.16, OLD);
    }
    for (const x of [b, a]) p.bar([s * x, low - 0.07, -deep], [s * x, low - 0.07, deep], 0.08, 0.15, OLD);
    settle(p.shaded(0.8).on(s * (b - 0.25), 0, 0, (-s * Math.PI) / 2), -1.2, 1.2, 0, RAIL);
  }
}

// The bandstand: eight sides, boarded to the waist but for the one with the steps, and crossed
// braces under the eaves.
export function bandstand(at) {
  const p = at.on(0, 0.5);
  const [n, R, eave, top] = [8, 2.68, 3.15, 2.5]; // to the posts, to the edge of the roof, and as high as the posts
  const [turn, cos, sin] = [(2 * Math.PI) / n, Math.cos(Math.PI / n), Math.sin(Math.PI / n)];
  const [half, z, waist] = [R * sin, R * cos, 0.78];
  const [ys, high, crown] = [top - 0.12, 2.15, 0.5];
  const roof = (r) => ys + high * (1 - r / eave); // at a corner
  p.yard(spread(0, 2 * Math.PI, 25).slice(1).map((t) => [3.6 * Math.sin(t), 3.6 * Math.cos(t)]), { y: null, soft: 1, clear: true });
  for (let k = 0; k < n; k++) {
    const s = p.on(0, 0, 0, k * turn);
    const under = s.shaded(0.6);
    sheet(s, [[-eave * sin, ys, eave * cos], [eave * sin, ys, eave * cos], [crown * sin, roof(crown), crown * cos], [-crown * sin, roof(crown), crown * cos]], TIN);
    s.bar([eave * sin, ys + 0.03, eave * cos], [crown * sin, roof(crown) + 0.03, crown * cos], 0.18, 0.025, GALVANISED, [sin, 1, cos]);
    s.box([half - 0.07, -1.1, z - 0.07], [half + 0.07, top, z + 0.07], OLD);
    s.bar([-half, top - 0.05, z], [half, top - 0.05, z], 0.07, 0.15, OLD);
    under.bar([eave * sin * 0.98, roof(eave) - 0.07, eave * cos * 0.98], [0.1 * sin, roof(0.1) - 0.07, 0.1 * cos], 0.06, 0.11, OLD);
    under.bar([-half * 0.5, roof(R * 0.5) - 0.06, z * 0.5], [half * 0.5, roof(R * 0.5) - 0.06, z * 0.5], 0.05, 0.08, OLD);
    for (const way of [-1, 1]) s.bar([-way * half, top - 0.16, z + way * 0.02], [way * half, top - 0.78, z + way * 0.02], 0.035, 0.075, RAIL, [0, 0, 1]);
    s.face([[-half, 0, z], [half, 0, z], [0, 0, 0]], DECK, { ao: [0.75, 0.75, 0.6] });
    s.box([-half, -0.18, z - 0.03], [half, -0.01, z + 0.05], OLD);
    if (k % 2 === 0 && k < n / 2) s.floor([0, 0, -z], [0, 0, z], 1.6);
    if (k === 0) continue;
    s.box([-half, -1.1, z - 0.02], [half, waist, z + 0.02], CLAD);
    s.box([-half, waist, z - 0.07], [half, waist + 0.05, z + 0.06], RAIL);
    under.box([-half + 0.18, 0.40, z - 0.44], [half - 0.18, 0.45, z - 0.06], RAIL);
    under.box([-0.04, 0, z - 0.4], [0.04, 0.40, z - 0.06], OLD);
  }
  p.turned(0, 0, [[0.42, roof(crown) - 0.06], [0.42, roof(crown) + 0.16]], DARK, n);
  p.on(0, 0, 0, turn / 2).turned(0, 0, [[0.68, roof(crown) + 0.1], [0.06, roof(crown) + 0.56], [0.001, roof(crown) + 0.6]], TIN, n);
  const foot = p.ground(0, z + 0.7);
  const q = p.on(0, foot, z + 0.03);
  steps(q, -0.85, 0.85, -foot, 0, 2, DECK, 0.3);
  q.floor([0, 0, 0.75], [0, -foot, -0.1], 0.85);
}

// Two rails between posts, along points [[x, z], ...] on the ground, the end ones stouter.
function railing(p, points) {
  const q = points.map(([x, z]) => [x, p.ground(x, z), z]);
  q.forEach(([x, y, z], i) => {
    const r = i < 2 || i > q.length - 3 ? 0.105 : 0.08;
    p.tube([[x, y - 0.3, z], [x, y + 1.08, z], [x, y + 1.12, z, r * 0.6]], r, GREY, 8);
    for (const h of i ? [0.46, 0.88] : []) p.bar([q[i - 1][0], q[i - 1][1] + h, q[i - 1][2]], [x, y + h, z], 0.045, 0.13, RAIL);
  });
}

// The way in from White Star Road, with the name between two poplars, and what stands about the
// oval: logs along the road to keep cars off it, and a pair of tall conifers on the far side.
export function gate(p) {
  const on = (x, z, turn = 0) => p.on(x, p.ground(x, z), z, turn);
  p.plant(6.4, -3.6, FORM.poplar, 17, 2);
  p.yard([[1.8, 2], [8, 2], [8, -1.8], [1.8, -1.8]], { y: null, soft: 0.6, clear: true });
  p.yard([[1.8, -1.8], [9.2, -1.8], [9.2, -6], [1.8, -6]], { y: null, soft: 0.4 });
  const name = on(4.7, -0.3, 0.1);
  name.box([-1.16, 0.72, -0.03], [1.16, 1.24, 0.03], OLD);
  name.sign('park', 0, 0.98, 0.034, { back: [0.10, 0.07, 0.05] });
  for (const x of [-1.05, 1.05]) name.tube([[x, -0.3, -0.12], [x, 1.42, -0.12], [x, 1.47, -0.12, 0.05]], 0.09, GREY, 10);
  const west = [[-6.6, -0.8], [-9.1, -1.1], [-11.7, -1.5], [-14.3, -1.9], [-16.9, -2.2], [-19.5, -2.5], [-22.1, -2.8], [-24.7, -3.0]];
  const east = [[9.2, -1.4], [11.8, -1.9], [14.4, -2.4], [17.0, -2.9], [19.6, -3.4], [22.2, -3.9], [24.8, -4.4]];
  for (const line of [west, east]) {
    const [[a, b], [c, d]] = [line[0], line[line.length - 1]];
    p.yard([[a, b + 0.6], [c, d + 0.6], [c, d - 0.6], [a, b - 0.6]], { y: null, soft: 0.4, clear: true });
    p.yard([[a, b], [c, d], [c, -6], [a, -6]], { y: null, soft: 0.4 }); // and no wire behind it
    railing(p, line);
  }
  for (const [i, [x0, z0, x1, z1]] of [[-57, -29.2, -46, -25], [-44.2, -24.4, -31.2, -22.3], [-29.4, -22.2, -16.6, -21.4], [-14.5, -21.3, -4, -21.2]].entries()) {
    const thick = 0.17 + 0.05 * chance(i * 3.3);
    p.tube(spread(0, 1, 9).map((t, k) => {
      const [x, z] = [x0 + (x1 - x0) * t, z0 + (z1 - z0) * t + 0.22 * (chance(i * 9 + k) - 0.5)];
      const r = thick * (1.12 - 0.3 * t);
      return [x, p.ground(x, z) + 0.8 * r, z, r];
    }), thick, log(0.13, 0.115, 0.098, 40 + 50 * i, 0.9), 10);
  }
  for (const [x, z, high] of [[26.5, -188.5, 36], [34.5, -181.5, 34]]) {
    p.yard([[x - 3, z - 3], [x + 3, z - 3], [x + 3, z + 3], [x - 3, z + 3]], { y: null, soft: 0.5, clear: true });
    p.plant(x, z, FORM.cypress, high, 3);
  }
}

// The grass by the creek, where people picnic and children play. The photograph shows the shelter
// and the serpent; where each thing stands, the swings and the slide are after the drawing.
export function playground(p) {
  const on = (x, z, turn = 0) => p.on(x, p.ground(x, z), z, turn);
  p.yard([[-19, -10], [30, -11], [30, 5], [16, 8], [-19, 9]], { y: null, soft: 1, clear: true });
  shelter(on(-11, -2, -1.3));
  serpent(p);
  p.plant(2.5, -7, FORM.broadleaf, 11, 9);
  p.yard(spread(0, 2 * Math.PI, 19).slice(1).map((t) => [20.8 + 7.6 * Math.cos(t), -3.4 + (3.9 + 0.5 * Math.sin(3 * t)) * Math.sin(t)]), { y: null, surface: YARD.dirt, soft: 0.8, clear: true });
  swings(on(17, -3.5, 0.2));
  slide(on(25.5, -4.6, 0.5));
  for (const [x, z, turn] of [[-15, 5, 0.4], [8, 5.5, -0.5]]) picnic(on(x, z, turn), RAIL, 2.0);
}

function shelter(p) {
  const [half, deep, eaves, rise] = [1.5, 1.9, 2.2, 1.3];
  const boards = skin(MATERIAL.boards, [0.42, 0.265, 0.125], { seed: 60 });
  const barge = paint(0.27, 0.25, 0.125);
  p.yard(spread(0, 2 * Math.PI, 13).slice(1).map((t) => [2.3 * Math.cos(t), 2.8 * Math.sin(t)]), { y: null, surface: YARD.dirt, soft: 0.9, clear: true });
  for (const x of [-half, half]) {
    for (const z of [-deep, 0, deep]) p.tube([[x, -0.3, z], [x, eaves - 0.05, z]], 0.075, PINE, 10);
    p.bar([x, eaves - 0.06, -deep], [x, eaves - 0.06, deep], 0.07, 0.15, barge);
  }
  gable(p.on(0, 0, 0, Math.PI / 2), { x0: -deep, x1: deep, z0: -half, z1: half, eaves, rise, look: iron(0.40, 0.405, 0.40, { lit: 255, seed: 20 }), trim: barge, over: 0.35, ends: 0.22, gutters: false, board: 0.15 });
  for (const [z, turn] of [[deep + 0.02, 0], [-deep - 0.02, Math.PI]]) pediment(p.on(0, 0, z, turn), half, eaves - 0.1, rise + 0.08, boards);
  picnic(p.shaded(0.8).on(-0.35, 0, 0.35, Math.PI / 2), timber(0.27, 0.235, 0.13), 2.3);
  // A barbecue of brick, with a steel plate and a flue.
  const q = p.on(2.9, 0, -3.1, -0.5);
  const brick = skin(MATERIAL.brick, [0.36, 0.175, 0.105], { seed: 90 });
  q.box([-0.85, -0.2, -0.4], [0.85, 0.72, 0.4], brick);
  q.box([-0.85, 0.72, -0.4], [0.85, 0.95, -0.28], brick);
  q.box([-0.6, 0.72, -0.26], [0.35, 0.75, 0.36], paint(0.05, 0.048, 0.045));
  q.box([-0.45, 0.15, 0.402], [0.25, 0.5, 0.404], DARK);
}

// A serpent of drainpipe, painted green with white spots, that goes in and out of the ground.
function serpent(p) {
  const green = paint(0.010, 0.040, 0.030, { seed: 200 });
  const white = paint(0.66, 0.66, 0.63);
  const [r, R] = [0.2, 0.44]; // of the pipe, and of the hoops it makes
  // Each piece: where its middle is, which way it runs, and how much of a half circle it goes through.
  for (const [i, [x, z, turn, from, to]] of [[6.2, 1.4, 0.35, 0.95, Math.PI], [3.2, 0.2, -0.2, 0, Math.PI], [1.0, 0.0, 1.1, 0, Math.PI], [-1.6, -0.6, -0.15, 0, 2.45]].entries()) {
    const q = p.on(x, p.ground(x, z) - 0.05, z, turn);
    // A point so far round the hoop, so far round the pipe from its outside, and so far from its middle.
    const at = (t, a, d) => [Math.cos(t) * (R + d * Math.cos(a)), Math.sin(t) * (R + d * Math.cos(a)), d * Math.sin(a)];
    q.tube(spread(from, to, 13).map((t) => at(t, 0, 0)), r, green, 16);
    const rings = Math.round((to - from) / 0.62);
    for (const t of spread(from + 0.08, to - 0.08, rings + 1)) q.tube([-0.05, -0.025, 0.025, 0.05].map((d) => [...at(t + d, 0, 0), r + (Math.abs(d) > 0.03 ? 0.004 : 0.03)]), r, green, 16);
    for (let k = 0; k < rings * 3; k++) { // three spots to a length, spaced round it
      const t = from + 0.08 + ((Math.floor(k / 3) + 0.38 + 0.12 * (k % 3)) * (to - from - 0.16)) / rings;
      const a = k * 2.1 + i + 0.5 * chance(k + i);
      const s = Math.min(0.055 + 0.025 * chance(k + 7 * i), 0.17 * (R + r * Math.cos(a)));
      const spot = (c, share) => at(t + (share * s * Math.cos(c)) / (R + r * Math.cos(a)), a + (share * s * Math.sin(c)) / r, r + 0.005);
      for (const c of spread(0, 1.8 * Math.PI, 10)) {
        const d = c + 0.2 * Math.PI;
        q.small.face([spot(c, 0.55), spot(c, 1), spot(d, 1), spot(d, 0.55)], white, { ao: 0.95 });
        q.small.face([spot(c, 0), spot(c, 0.55), spot(d, 0.55)], white, { ao: 0.95 });
      }
    }
    const [u, v] = at(i ? to : from, 0, 0);
    if (i === 0) { // the tail: a white fluke lying flat on a thin post, and a fin from it up the pipe
      q.tube([[u + 0.03, 0, 0], [u + 0.03, v - 0.03, 0]], 0.03, green, 8);
      const fluke = [[-0.1, 0.05], [0.1, 0.12], [0.13, 0.42], [0.2, 0.44], [0.26, 0.2], [0.24, 0], [0.26, -0.2], [0.2, -0.44], [0.13, -0.42], [0.1, -0.12], [-0.1, -0.05]];
      const y = v - 0.02;
      q.face(fluke.map(([d, w]) => [u + d, y, w]), white);
      q.face(fluke.map(([d, w]) => [u + d, y - 0.03, w]).reverse(), white, { ao: 0.6 });
      const fin = (k, side) => at(from + 0.14 * k, side * 0.34 * (1 - k / 5), r + (side ? 0.034 : 0.05));
      for (let k = 0; k < 5; k++) for (const [m, n] of [[1, 0], [0, -1]]) q.face([fin(k, m), fin(k + 1, m), fin(k + 1, n), fin(k, n)], white);
    } else if (i === 3) { // the head, on another
      q.tube([[u, 0, 0], [u, v - 0.1, 0]], 0.03, green, 8);
      q.tube([[u + 0.05, v + 0.05, 0, 0.2], [u - 0.12, v, 0, 0.215], [u - 0.3, v - 0.05, 0, 0.17], [u - 0.38, v - 0.07, 0, 0.08]], 0.2, green, 14);
      for (const s of [-1, 1]) {
        q.small.turned(u - 0.17, s * 0.12, spread(-1.5, 1.5, 6).map((a) => [0.045 * Math.cos(a) + 0.001, v + 0.18 + 0.045 * Math.sin(a)]), white, 8);
        q.small.tube([[u - 0.02, v + 0.15, s * 0.08], [u + 0.02, v + 0.32, s * 0.12, 0.012]], 0.018, green, 5);
      }
    }
  }
}

function swings(p) {
  const pipe = paint(0.30, 0.31, 0.30);
  const [half, high] = [1.55, 2.3];
  p.tube([[-half - 0.1, high, 0], [half + 0.1, high, 0]], 0.035, pipe, 8);
  for (const x of [-half, half]) for (const s of [-1, 1]) p.tube([[x * 1.12, -0.2, s * 1.05], [x, high, 0]], 0.03, pipe, 8);
  for (const [x, sway] of [[-0.75, 0.06], [0.75, -0.03]]) {
    for (const s of [-1, 1]) p.small.bar([x + s * 0.22, high, 0], [x + s * 0.22, 0.48, sway], 0.012, 0.012, GALVANISED);
    p.box([x - 0.24, 0.45, sway - 0.08], [x + 0.24, 0.48, sway + 0.08], DARK);
  }
}

function slide(p) {
  const pipe = paint(0.30, 0.31, 0.30);
  chute(p, 0, 0.46, [[0, 1.75], [0.35, 1.7], [2.35, 0.42], [2.8, 0.3]], GALVANISED);
  for (const x of [-0.25, 0.25]) {
    p.tube([[x, -0.2, -0.95], [x, 1.75, -0.12], [x, 2.35, -0.05], [x, 2.4, 0.1], [x, 1.8, 0.35]], 0.02, pipe, 6);
    p.tube([[x, -0.2, 0.05], [x, 1.68, 0.05]], 0.022, pipe, 6);
    p.tube([[x, -0.2, 2.5], [x, 0.36, 2.5]], 0.022, pipe, 6);
  }
  for (const t of spread(0.12, 0.92, 7)) p.box([-0.25, 1.95 * t - 0.2 - 0.015, -0.95 + 0.83 * t - 0.05], [0.25, 1.95 * t - 0.2 + 0.015, -0.95 + 0.83 * t + 0.05], pipe);
}
