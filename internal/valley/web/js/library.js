// The old public library, two brick rooms under two roofs: the front one of 1878 with its porch, and
// another built on behind in 1882. Its sizes come from three photographs, which show all but the back.
import {
  DARK, flatArch, gable, gutter, iron, log, paint, pediment, picnic, sheet, spread, stepped, timber, walls,
} from './joinery.js';
import { YARD } from './ribbons.js';
import { CONCRETE, MATERIAL, skin } from './solid.js';

const BRICK = skin(MATERIAL.masonry, [0.385, 0.118, 0.080], { seed: 26 });
const RUBBED = skin(MATERIAL.masonry, [0.50, 0.285, 0.165], { seed: 50 });
const ROOF = iron(0.50, 0.475, 0.455, { seed: 150 });
const GREEN = paint(0.014, 0.052, 0.042);
const MAROON = paint(0.105, 0.016, 0.020);
const CREAM = paint(0.62, 0.54, 0.34);
const PANEL = paint(0.66, 0.60, 0.45);
const STONE = skin(MATERIAL.concrete, [0.40, 0.34, 0.25]);
const FLASHING = paint(0.50, 0.50, 0.48);
const POT = paint(0.40, 0.145, 0.070);
const TOPIARY = skin(MATERIAL.hedge, [0.045, 0.085, 0.032]);

const HALF = 4.1; // of its width
const [FRONT, REAR] = [5.3, 4.4]; // how deep each room is
const EAVES = 3.6;
const PORCH = { half: 1.06, deep: 2.3, eaves: 2.62, rise: 0.86 };

export function library(at) {
  const p = at.on(-0.08, -0.18, 4.75);
  p.yard([[-6, -FRONT - REAR - 1], [8.5, -FRONT - REAR - 1], [8.5, 3.4], [-6, 3.4]], { y: -0.38, climb: [0, -0.06], soft: 2.5, clear: true });
  p.yard([[-5.2, 0.1], [7.8, 0.1], [7.6, 6.2], [2, 7.6], [-4.6, 7]], { y: null, surface: YARD.gravel, soft: 1.2, clear: true });
  rooms(p);
  porch(p.on(0, 0, PORCH.deep));
  shed(p);
  picnic(p.on(-9.2, p.ground(-9.2, -2.5), -2.5, 0.25), log(0.22, 0.19, 0.155, 70, 0.7), 1.9);
}

function rooms(p) {
  const room = { floor: 0, wide: 7.4, high: 3.4, lit: 0, seed: 130 };
  const window_ = (x) => ({ x, y: 0.92, w: 0.98, h: 1.81, cols: 2, frame: 0.06, sill: false });
  const front = [-2.62, 2.62].map(window_);
  let z = 0;
  for (const [deep, rise, holes] of [[FRONT, 1.65, { front, left: [window_(0)] }], [REAR, 1.68, { left: [window_(0)], back: front }]]) {
    const q = p.on(0, 0, z);
    walls(q, { x0: -HALF, x1: HALF, deep, high: EAVES, look: BRICK, foot: 0.8, base: BRICK, corner: null, trim: CREAM, room, ...holes });
    gable(q, { x0: -HALF, x1: HALF, z0: -deep, z1: 0, eaves: EAVES, rise, look: ROOF, trim: GREEN, over: 0.12, ends: 0.32, gutters: false, board: 0.2 });
    for (const s of [-1, 1]) {
      const end = q.on(s * HALF, 0, -deep / 2, (-s * Math.PI) / 2);
      pediment(end, deep / 2, EAVES, rise, BRICK);
      end.box([-0.17, EAVES + rise - 0.66, 0], [0.17, EAVES + rise - 0.4, 0.02], DARK);
      p.tube([[s * (HALF + 0.06), EAVES - 0.05, -FRONT], [s * (HALF + 0.06), -0.6, -FRONT]], 0.045, GREEN, 7);
    }
    p.solid(-HALF, HALF, z - deep, z, EAVES + 1);
    for (const [side, x, back, turn] of [['front', 0, 0, 0], ['left', -HALF, -deep / 2, Math.PI / 2], ['back', 0, -deep, Math.PI]]) {
      const wall = q.on(x, 0, back, turn);
      for (const h of holes[side] || []) {
        flatArch(wall, { ...h, w: 1.1, h: 1.87 }, 0.39, 0.245, RUBBED);
        wall.box([h.x - 0.64, h.y - 0.2, -0.02], [h.x + 0.64, h.y - 0.06, 0.08], STONE);
      }
    }
    z -= deep;
  }
  // Gutters over a painted board, and what runs down either side of the porch.
  for (const [y, w] of [[EAVES - 0.08, 0.19], [EAVES - 0.19, 0.05]]) p.bar([-HALF - 0.32, y, w], [HALF + 0.32, y, w], 0.1, w > 0.1 ? 0.1 : 0.17, GREEN);
  gutter(p, [-HALF - 0.32, EAVES - 0.08, z - 0.19], [HALF + 0.32, EAVES - 0.08, z - 0.19], GREEN);
  for (const s of [-1, 1]) p.tube([[s * 1.17, EAVES - 0.12, 0.17], [s * 1.17, EAVES - 0.36, 0.06], [s * 1.17, -0.5, 0.06]], 0.045, GREEN, 8);
  p.small.box([-2.73, -0.3, 0], [-2.47, -0.13, 0.012], DARK);
}

function porch(p) {
  const { half, deep, eaves, rise } = PORCH;
  walls(p, {
    x0: -half, x1: half, deep, high: eaves, look: BRICK, foot: 0.8, base: BRICK, corner: null, trim: MAROON, leaf: MAROON, room: { lit: 0, seed: 40 },
    front: [{ x: 0, w: 0.92, h: 2.2, door: 'panelled', deep: 0.14, frame: 0.02 }, { x: 0, y: 2.33, w: 0.92, h: 0.28, hung: false, sill: false, frame: 0.02, deep: 0.14 }],
  });
  p.box([-0.46, 2.2, -0.14], [0.46, 2.33, -0.05], MAROON);
  pediment(p.on(0, 0, 0.012), half, eaves, rise, PANEL);
  p.sign('library', 0.01, 2.905, 0.02);
  gable(p.on(0, 0, -deep / 2, Math.PI / 2), { x0: -deep / 2, x1: deep / 2, z0: -half, z1: half, eaves, rise, look: ROOF, trim: GREEN, over: 0.17, ends: 0.25, gutters: false, board: 0.16 });
  stepped(p.on(0, 0, -deep), half, eaves, rise, FLASHING);
  p.solid(-half, half, -deep, 0, 3.4);

  // Two steps, a number, and a tub either side with a bush clipped into balls.
  p.box([-0.64, -0.22, 0], [0.64, -0.01, 0.36], STONE);
  p.box([-0.72, -0.62, 0], [0.72, -0.22, 0.72], CONCRETE);
  p.floor([0, -0.22, 0.72], [0, -0.01, 0], 0.65);
  p.box([-0.98, 1.4, 0], [-0.59, 1.73, 0.016], MAROON);
  const ground = -0.52;
  for (const s of [-1, 1]) {
    p.turned(s * 0.93, 0.42, [[0.1, ground - 0.02], [0.155, ground + 0.27], [0.175, ground + 0.27], [0.175, ground + 0.33], [0.15, ground + 0.33], [0.14, ground + 0.29], [0.001, ground + 0.29]], POT, 14);
    for (const [y, r] of [[0.46, 0.13], [0.65, 0.105]]) p.turned(s * 0.93, 0.42, spread(-1.45, 1.45, 7).map((a) => [r * Math.cos(a), ground + y + r * Math.sin(a)]), TOPIARY, 12);
  }
  // An enamel shade over the door, on a bracket.
  p.small.bar([0, 2.68, 0], [0, 2.62, 0.13], 0.014, 0.014, DARK);
  p.small.turned(0, 0.14, [[0.13, 2.52], [0.1, 2.57], [0.035, 2.6], [0.03, 2.65], [0.001, 2.66]], paint(0.45, 0.40, 0.33), 12);
  p.lamp([0, 2.51, 0.14], 0.8, 0.032);
}

// The lean-to on the south side: old posts, a door, corrugated iron, and a screen of brush.
function shed(p) {
  const [a, b, z0, z1] = [HALF, HALF + 2.75, -FRONT - REAR + 0.1, -FRONT - 0.35];
  const [high, low] = [2.62, 1.86];
  const at = (x) => high + ((low - high) * (x - a)) / (b - a);
  const old = timber(0.115, 0.10, 0.085);
  sheet(p, [[b + 0.2, at(b + 0.2), z1 + 0.15], [b + 0.2, at(b + 0.2), z0 - 0.1], [a, high, z0 - 0.1], [a, high, z1 + 0.15]], iron(0.24, 0.25, 0.25, { seed: 210 }));
  p.bar([a, high - 0.1, z1], [b + 0.1, at(b + 0.1) - 0.1, z1], 0.06, 0.13, old);
  for (const x of [a + 0.16, a + 1.2, b - 0.05]) p.box([x - 0.055, -0.6, z1 - 0.055], [x + 0.055, at(x) - 0.12, z1 + 0.055], old);
  const tin = iron(0.10, 0.125, 0.115, { seed: 230 });
  p.face([[a + 1.75, -0.5, z1 - 0.06], [b, -0.5, z1 - 0.06], [b, at(b) - 0.1, z1 - 0.06], [a + 1.75, at(a + 1.75) - 0.1, z1 - 0.06]], tin);
  p.face([[a + 1.75, -0.4, z1 - 0.3], [a + 1.25, -0.4, z1 - 0.3], [a + 1.25, 2.2, z1 - 0.3], [a + 1.75, 2.0, z1 - 0.3]].reverse(), paint(0.05, 0.012, 0.014), { ao: 0.5 });
  const side = p.on(b, 0, (z0 + z1) / 2, -Math.PI / 2);
  const half = (z1 - z0) / 2;
  side.face([[-half, -0.6, 0], [half, -0.6, 0], [half, low - 0.05, 0], [-half, low - 0.05, 0]], tin);
  const rear = p.on((a + b) / 2, 0, z0, Math.PI);
  rear.face([[-(b - a) / 2, -0.4, 0], [(b - a) / 2, -0.4, 0], [(b - a) / 2, high - 0.05, 0], [-(b - a) / 2, low - 0.05, 0]], tin);
  p.shaded(0.35).face([[a, -0.3, z1], [b, -0.3, z1], [b, -0.3, z0], [a, -0.3, z0]], CONCRETE);
  p.solid(a, b, z0, z1 - 0.1, 2.4);
}
