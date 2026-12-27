// The trailhead of the bike park under Mystic: its name on a black board, panels about the trails,
// the great M of old bridge timbers, and a shelter. All but the shelter follow a photograph, set out
// on the surveyed ground from the feet of its posts, near where OpenStreetMap has them.
import { DARK, GUTTER, gable, iron, log, paint, picnic, rock, timber } from './joinery.js';
import { YARD } from './ribbons.js';
import { CONCRETE, MATERIAL, skin } from './solid.js';

const BLACK = skin(MATERIAL.steel, [0.018, 0.018, 0.02]);
const stain = (seed) => log(0.052, 0.034, 0.024, seed, 0.45);
const RUST = [0.098, 0.05, 0.037];

// The boards in their row, between round posts, and what stands about the turning place before them.
export function boards(p) {
  p.yard([[-13, 4.7], [-6, -0.5], [4.6, -0.5], [8.4, 2.7], [10, 8.35], [1.6, 9.5], [-6.2, 11.5], [-13, 9]], { y: null, surface: YARD.gravel, soft: 1.4, clear: true });
  p.yard([[-6.5, -0.4], [-5, -3], [5, -3], [5.5, -0.4]], { y: null, soft: 1, clear: true });
  const row = [
    { name: 'mystic', posts: [[-3.97, 3], [-1.69, 2.95]], r: 0.15, x: -2.8, y: 1.68, size: [2.35, 1.28] },
    { name: 'rules', posts: [[-1.15, 2.75], [0.03, 2.55]], r: 0.115, x: -0.55, y: 1.47, size: [1.08, 1.19] },
    { name: 'map', posts: [[0.55, 2.75], [1.72, 2.5]], r: 0.115, x: 1.14, y: 1.43, size: [1.06, 1.166] },
    { name: 'pass', posts: [[2.18, 2.35], [3.97, 2.45]], r: 0.115, x: 3.08, y: 1.5, size: [1.62, 1.02] },
  ];
  for (const { name, posts, r, x, y, size: [w, h] } of row) {
    for (const [u, high] of posts) {
      const g = p.ground(u, 0);
      p.tube([[u, g - 0.5, 0, r * 1.05], [u + 0.02, g + high, 0, r * 0.94]], r, stain(20 + 11 * high), 12);
    }
    const q = p.on(x, (p.ground(posts[0][0], 0) + p.ground(posts[1][0], 0)) / 2, r * 0.97);
    q.box([-w / 2, y - h / 2, 0], [w / 2, y + h / 2, 0.03], BLACK);
    q.sign(name, 0, y, 0.034, { wide: w });
  }
  const on = (x, z, turn = 0) => p.on(x, p.ground(x, z), z, turn);
  on(0.55, 0.115).box([-0.07, 0.35, 0], [0.07, 0.95, 0.012], paint(0.035, 0.16, 0.06));

  const post = on(-5.77, 2.27);
  post.turned(0, 0, [[0.075, -0.3], [0.075, 1.3], [0.06, 1.34], [0.001, 1.36]], paint(0.62, 0.37, 0.06), 14);
  const stop = on(-1.9, 6.9, 1.05);
  stop.box([-0.13, -0.4, -0.13], [0.13, 1.1, 0.1], skin(MATERIAL.trim, [0.017, 0.017, 0.018]));
  stop.box([-0.21, 0.7, 0.1], [0.21, 1.2, 0.106], GUTTER);
  stop.sign('turning', 0, 0.95, 0.109);
  for (const [x, z, size, seed, k] of [[-6.28, 5.99, 1.42, 5, 1], [-4.56, 7.33, 1.0, 12, 0.85], [-8.4, 5.2, 0.9, 23, 0.9], [-2.9, 9.4, 0.75, 31, 0.9]]) rock(p, x, p.ground(x, z) + 0.24 * size * k, z, size, seed, RUST);
}

// The great M: two posts, a beam that climbs right across them with the name cut into it, and a
// shorter one that comes down to meet it.
export function bigM(p) {
  const [half, thick] = [1.65, 0.44];
  const wood = (seed) => log(0.235, 0.082, 0.024, seed, 0.12);
  p.yard([[-2.6, -1], [2.6, -1], [2.6, 1], [-2.6, 1]], { y: null, surface: YARD.gravel, soft: 1.2, clear: true });
  const [left, right] = [-half, half].map((x) => p.ground(x, 0));
  const t = thick / 2;
  p.box([-half - t, left - 0.6, -t], [-half + t, 3.4, t], wood(20));
  p.box([half - t, right - 0.6, -t], [half + t, 3.72, t], wood(75));
  const [from, to] = [[-half - 0.18, 1.18, 0.05], [half + 0.5, 4.08, 0.05]];
  p.bar(from, to, 0.4, 0.34, wood(130), [0, 0, 1]);
  p.bar([-half - 0.2, 3.86, 0], [0.12, 2.52, 0], 0.38, 0.3, wood(190), [0, 0, 1]);
  // Plates bolted on where they meet, and a sleeve about the foot that stands in the wet.
  const plate = (x, y0, y1, out = 0.012) => p.box([x - t - out, y0, -t - out], [x + t + out, y1, t + out], BLACK);
  plate(-half, left - 0.1, left + 0.92);
  plate(-half, 3.0, 3.42);
  plate(half, 3.05, 3.74);
  plate(half, right - 0.1, right + 0.06);
  p.box([-half - 0.32, 1.02, 0.2], [-half + 0.34, 1.62, 0.235], BLACK);
  for (const [x, y] of [[-half - 0.12, 3.1], [-half + 0.12, 3.3], [half - 0.13, 3.2], [half + 0.13, 3.6], [-half - 0.2, 1.15], [-half + 0.2, 1.5]]) p.small.turned(x, t + 0.03, [[0.022, y - 0.02], [0.022, y + 0.02]], GUTTER, 6);
  const roll = Math.atan2(to[1] - from[1], to[0] - from[0]);
  p.sign('beam', 0.62, from[1] + (0.62 - from[0]) * Math.tan(roll), 0.05 + 0.17 + 0.004, { wide: 1.6, roll });
  p.solid(-half - t, -half + t, -t, t, 3.4);
  p.solid(half - t, half + t, -t, t, 3.7);
}

// A shelter beside the trails: an iron roof on posts over tables. Only one end of it is in the photograph.
export function shelter(at) {
  const p = at.on(0, 0.08);
  const [half, deep, eaves, rise] = [4, 2.4, 2.55, 1.15];
  const brown = timber(0.10, 0.07, 0.05, { seed: 66 });
  p.yard([[-half - 0.5, -deep - 0.5], [half + 0.5, -deep - 0.5], [half + 0.5, deep + 0.5], [-half - 0.5, deep + 0.5]], { y: -0.02, surface: YARD.concrete, soft: 2, clear: true });
  p.yard([[-half, deep + 0.4], [half, deep + 0.4], [2, 7], [-3, 7]], { y: null, surface: YARD.gravel, soft: 1.5, clear: true });
  p.box([-half - 0.3, -0.5, -deep - 0.3], [half + 0.3, 0, deep + 0.3], CONCRETE);
  for (const z of [-deep, deep]) {
    for (const x of [-half, -half / 3, half / 3, half]) p.box([x - 0.09, 0, z - 0.09], [x + 0.09, eaves - 0.2, z + 0.09], brown);
    p.bar([-half - 0.2, eaves - 0.12, z], [half + 0.2, eaves - 0.12, z], 0.1, 0.24, brown);
  }
  for (const x of [-half, half]) p.bar([x, eaves - 0.12, -deep], [x, eaves - 0.12, deep], 0.1, 0.24, brown);
  for (const x of [-half, 0, half]) p.bar([x, eaves, 0], [x, eaves + rise - 0.1, 0], 0.1, 0.1, brown, [0, 0, 1]);
  gable(p, { x0: -half, x1: half, z0: -deep, z1: deep, eaves, rise, look: iron(0.23, 0.235, 0.24, { seed: 40, lit: 200 }), trim: DARK, over: 0.5, ends: 0.55 });
  // A low wall of boards keeps the weather off the back and one end.
  const boards_ = timber(0.12, 0.085, 0.06, { seed: 100 });
  p.box([-half + 0.09, 0.1, -deep - 0.03], [half - 0.09, 1.15, -deep + 0.03], boards_);
  p.box([-half - 0.03, 0.1, -deep + 0.09], [-half + 0.03, 1.15, deep - 0.09], boards_);
  for (const x of [-2, 1.6]) picnic(p.shaded(0.7).on(x, 0, 0, Math.PI / 2), timber(0.20, 0.165, 0.12, { seed: 60 + 20 * x }), 2.1);
  for (const [x, look] of [[2.9, paint(0.035, 0.115, 0.05)], [3.5, paint(0.05, 0.05, 0.055)]]) {
    const q = p.on(x, p.ground(x, deep + 0.7), deep + 0.7);
    q.box([-0.25, -0.04, -0.25], [0.25, 0.95, 0.25], look);
    q.box([-0.27, 0.95, -0.28], [0.27, 1.02, 0.28], look);
  }
}
