// The Diggings, the old goldfield where the creeks meet that the village keeps as a park, and the
// water wheel above it on Grenvilles Road. The signs, the picnic places and the wheel follow
// photographs. None was found of the adit or the Chinese Pavilion: a guide to the walk says the
// adit has fallen in and is full of water, and the pavilion is a guess in the style of the bridges.
import { tiles } from './bridges.js';
import { FORM } from './forest.js';
import {
  DARK, chance, cloth, gable, iron, log, paint, pediment, picnic, rock, rubble, sheet, spread, timber,
} from './joinery.js';
import { YARD } from './ribbons.js';
import { CONCRETE, MATERIAL, skin } from './solid.js';

const STAINED = timber(0.145, 0.068, 0.04, { seed: 70 });
const PALE = timber(0.27, 0.225, 0.14, { seed: 30 });
const WHITE = paint(0.60, 0.61, 0.60);
const ZINC = skin(MATERIAL.steel, [0.21, 0.235, 0.26]);

const oval = (a, b, x = 0, z = 0) => spread(0, 2 * Math.PI, 19).slice(1).map((t) => [x + a * Math.cos(t), z + b * Math.sin(t)]);

// Boards standing on end over part of this place's front.
const upright = (p, x0, x1, y0, y1, look, z = 0) => p.face([[x1, y0, z], [x1, y1, z], [x0, y1, z], [x0, y0, z]], look, { ao: [0.7, 1, 1, 0.7] });

// The picnic shelter by the footbridge at the end of Lardis Lane: a long green roof on posts, with
// a boarded room at one end.
export function lardis(at) {
  const p = at.on(0, 0.03);
  const [half, deep, eaves, rise, room] = [4.5, 1.8, 2.3, 1.5, -2.4];
  p.yard(oval(6.2, 3.6, 0.3, 0.6), { y: null, surface: YARD.dirt, soft: 1.8, clear: true });
  p.yard([[-4.6, 3], [5, 3], [6.4, 13.5], [0.5, 14.5]], { y: null, soft: 1, clear: true }); // open to the bridge
  for (const z of [-deep, deep]) {
    for (const x of [room, -0.4, 1.55]) p.box([x - 0.06, -0.3, z - 0.06], [x + 0.06, eaves - 0.2, z + 0.06], STAINED);
    p.box([half - 0.07, -0.3, z - 0.07], [half + 0.07, eaves, z + 0.07], WHITE);
    p.bar([-half - 0.05, eaves - 0.13, z], [half - 0.07, eaves - 0.13, z], 0.09, 0.26, STAINED);
  }
  for (const x of [room, half]) p.bar([x, eaves - 0.13, -deep], [x, eaves - 0.13, deep], 0.08, 0.24, STAINED);
  for (const [z, turn] of [[deep, 0], [-deep, Math.PI]]) {
    const q = p.on((-half + room) / 2, 0, z, turn);
    const [w, a] = [(half + room) / 2, 0.73];
    upright(q, -w, w, -0.1, 0.8, STAINED);
    for (const s of [-1, 1]) upright(q, Math.min(s * w, s * a), Math.max(s * w, s * a), 0.8, 1.85, STAINED);
    upright(q, -w, w, 1.85, eaves, STAINED);
    for (const s of [-1, 1]) q.face([[s * 0.375 - 0.34, 0.8, -0.05], [s * 0.375 + 0.34, 0.8, -0.05], [s * 0.375 + 0.34, 1.85, -0.05], [s * 0.375 - 0.34, 1.85, -0.05]], timber(0.34, 0.265, 0.15, { opening: 1, span: [1, 0], lit: 255 }), { ao: 0.8 });
    q.box([-0.035, 0.8, -0.05], [0.035, 1.85, 0], DARK);
  }
  for (const [x, turn] of [[-half, Math.PI / 2], [room, -Math.PI / 2]]) upright(p.on(x, 0, 0, turn), -deep, deep, -0.1, eaves, STAINED);
  p.solid(-half, room, -deep, deep, eaves);
  const green = iron(0.092, 0.118, 0.088, { seed: 90 });
  gable(p, { x0: -half, x1: half, z0: -deep, z1: deep, eaves, rise, look: green, trim: paint(0.055, 0.095, 0.07), over: 0.28, ends: 0.1, gutters: false, board: 0.13 });
  pediment(p.on(half + 0.04, 0, 0, -Math.PI / 2), deep + 0.1, eaves - 0.02, rise, WHITE);
  pediment(p.on(-half - 0.04, 0, 0, Math.PI / 2), deep, eaves, rise, STAINED);
  for (const x of [-1.4, 3]) picnic(p.shaded(0.7).on(x, 0, 0, Math.PI / 2), PALE, 2);

  // A board on two white posts, where the paths meet.
  const [u, v] = [5.4, 15.4];
  p.yard(oval(1.4, 1.2, u, v), { y: null, soft: 0.6, clear: true });
  const s = p.on(u, p.ground(u, v), v, -0.7);
  for (const x of [-0.55, 0.55]) s.box([x - 0.035, -0.3, -0.04], [x + 0.035, 1.85, 0.03], WHITE);
  s.box([-0.55, 1.45, 0.03], [0.55, 1.83, 0.05], WHITE);
}

// The shelter at the swing bridge, dark inside, with a painted map of the walk on its back wall.
export function guide(at) {
  const p = at.on(0, 0.05);
  const [half, deep, eaves, rise] = [1.6, 1.15, 2.3, 0.8];
  const dark = timber(0.062, 0.043, 0.032, { seed: 40 });
  p.yard(oval(2.9, 2.6, 0, 0.5), { y: null, surface: YARD.dirt, soft: 1.5, clear: true });
  p.yard([[-4.5, -5], [4.5, -5], [4.5, 1], [3.5, 10], [-11.5, 10.5], [-12, 3], [-4.5, 1]], { y: null, soft: 1 }); // open to the track
  for (const x of [-half, half]) {
    for (const z of [-deep, deep]) p.box([x - 0.06, -0.3, z - 0.06], [x + 0.06, eaves, z + 0.06], dark);
    upright(p.on(x, 0, 0, x > 0 ? -Math.PI / 2 : Math.PI / 2), -deep, deep, 0.1, eaves, dark);
  }
  for (const z of [-deep, deep]) p.bar([-half, eaves - 0.08, z], [half, eaves - 0.08, z], 0.07, 0.16, dark);
  upright(p.on(0, 0, -deep, Math.PI), -half, half, 0.1, eaves, dark);
  upright(p, -half, half, 0.1, eaves, dark, -deep + 0.03);
  p.sign('diggings', 0, 1.3, -deep + 0.05);
  gable(p, { x0: -half, x1: half, z0: -deep, z1: deep, eaves, rise, look: iron(0.27, 0.275, 0.27, { seed: 60 }), trim: dark, over: 0.3, ends: 0.25, gutters: false, board: 0.13 });
  for (const s of [-1, 1]) pediment(p.on(s * half, 0, 0, (-s * Math.PI) / 2), deep, eaves, rise, dark);
  p.solid(-half, half, -deep - 0.05, -deep + 0.1, eaves);

  // Along the track from it, a table and a fireplace of rough stone with a steel plate over it.
  const on = (x, z, turn = 0) => p.on(x, p.ground(x, z), z, turn);
  p.yard(oval(4.6, 3.2, -8.5, 5.6), { y: null, surface: YARD.dirt, soft: 1.8, clear: true });
  picnic(on(-6.9, 3.9, 1.9), timber(0.15, 0.115, 0.055, { seed: 90 }), 2.3);
  const q = on(-9.8, 7.6, -0.65);
  rubble(q, [-0.5, -0.15, -0.7], [0.5, 0.78, -0.35], 3);
  for (const s of [-1, 1]) rubble(q, [s < 0 ? -0.5 : 0.24, -0.15, -0.35], [s < 0 ? -0.24 : 0.5, 0.68, 0.6], 60 + s);
  q.box([-0.3, 0.6, -0.36], [0.3, 0.63, 0.55], DARK);
  rubble(q, [-0.42, 0.78, -0.66], [0.42, 0.88, -0.2], 90);
}

// Where the walk leaves Centenary Avenue: a white sign on steel posts, and an older one behind it.
export function trailhead(at) {
  const on = (x, z, turn = 0) => at.on(x, at.ground(x, z), z, turn);
  at.yard(oval(2.6, 3.6, 0.4, -1.6), { y: null, soft: 1, clear: true });
  const p = on(0, 0);
  for (const x of [-0.6, 0.6]) p.tube([[x, -0.4, -0.03], [x, 2.34, -0.03]], 0.032, ZINC, 8);
  for (const [name, y] of [['walk-name', 2.11], ['walk-more', 1.72]]) {
    p.box([-0.6, y - 0.18, 0.004], [0.6, y + 0.18, 0.016], WHITE);
    p.sign(name, 0, y, 0.019);
  }
  const old = on(1.1, -3.9, -0.15);
  const green = timber(0.045, 0.062, 0.048, { opening: 1, span: [1, 0], seed: 200, lit: 200 });
  for (const x of [-0.5, 0.5]) old.box([x - 0.06, -0.3, -0.09], [x + 0.06, 0.98, 0.03], green);
  for (const [name, y] of [['bush', 0.93], ['swing', 0.73]]) {
    old.box([-0.65, y - 0.085, 0.03], [0.65, y + 0.085, 0.065], green);
    old.sign(name, 0, y, 0.068);
  }
  for (const [x, z] of [[-1.2, -5.4], [-1.7, -7], [-5, -6.4]]) {
    const q = on(x, z, 0.3).small;
    q.box([-0.05, -0.2, -0.012], [0.05, 0.95, 0.012], WHITE);
    q.box([-0.03, 0.72, 0.012], [0.03, 0.84, 0.016], paint(0.45, 0.015, 0.012));
  }
}

// The street sign at the turn to the swing bridge, its arms reaching to the right.
export function fingerpost(at) {
  const p = at.on(0, at.ground(0, 0));
  at.yard(oval(1, 1), { y: null, soft: 0.5, clear: true });
  p.box([-0.05, -0.5, -0.05], [0.05, 2.95, 0.05], paint(0.36, 0.36, 0.33));
  for (const [name, y, edge] of [['to-diggings', 2.76, [0.55, 0.48, 0.32]], ['to-bridge', 2.55, [0.02, 0.07, 0.35]]]) {
    const q = p.on(0.47, y, 0);
    q.box([-0.42, -0.095, -0.012], [0.42, 0.095, 0.012], paint(...edge));
    q.sign(name, 0, 0, 0.015);
    q.on(0, 0, 0, Math.PI).sign(name, 0, 0, 0.015);
  }
}

// The adit: a cutting into the rise beside the path, with water standing in it and its timbers down.
export function adit(at) {
  const p = at.on(0, at.ground(0, 0));
  const [half, near, far, floor] = [1.1, 2.4, -3.4, -1.15];
  const [level, mouth, top] = [p.ground(0, near + 0.8) - 0.5, far - 0.25, p.ground(0, far - 0.8)];
  p.yard(oval(4.6, 5.6, 0, 0.6), { y: null, soft: 1, clear: true });
  p.yard([[-half, near], [half, near], [half - 0.2, far], [-half + 0.2, far]], { y: floor, surface: YARD.dirt, soft: 1.5, clear: true });
  p.face([[-half - 1, level, near + 0.8], [half + 1, level, near + 0.8], [half + 1, level, far - 0.6], [-half - 1, level, far - 0.6]], skin(MATERIAL.steel, [0.018, 0.02, 0.012]), { ao: 0.6 });
  const old = (seed) => log(0.085, 0.066, 0.05, seed, 0.6);
  p.box([-0.95, floor - 0.3, mouth - 1.3], [0.95, top - 0.04, mouth - 0.01], skin(MATERIAL.concrete, [0.10, 0.075, 0.05]), 0.6); // earth fallen in behind
  p.face([[-0.8, floor, mouth], [0.8, floor, mouth], [0.62, top, mouth], [-0.62, top, mouth]], DARK, { ao: 0.2 });
  p.tube([[-0.86, floor - 0.3, mouth + 0.12, 0.12], [-0.64, top + 0.05, mouth + 0.06, 0.1]], 0.1, old(40), 9);
  p.tube([[0.84, floor - 0.3, mouth + 0.14, 0.11], [0.98, top - 0.35, mouth + 0.7, 0.1]], 0.1, old(90), 9);
  p.tube([[-0.98, top + 0.14, mouth + 0.08, 0.12], [0.9, top - 0.34, mouth + 0.3, 0.11]], 0.1, old(140), 9);
  p.tube([[-0.35, level - 0.12, far + 2.6, 0.09], [0.85, level + 0.42, far + 0.6, 0.08]], 0.09, old(190), 9);
  for (let i = 0; i < 34; i++) {
    const [a, b, c] = [chance(i + 3), chance(i * 5 + 1), chance(i * 9 + 2)];
    const [x, z] = [(a - 0.5) * 3.2, mouth - 0.12 - 1.2 * b];
    if (i < 22) rock(p, x, (Math.abs(x) < 1 ? top : p.ground(x, z)) + 0.08 * c, z, 0.34 + 0.4 * c, i);
    else p.stone((i % 2 ? 1 : -1) * (half + 0.4 + 0.5 * a), near - 5.2 * b, 0.12 + 0.14 * c, b);
  }
  // A rail to keep walkers back.
  const rail = (seed) => log(0.14, 0.115, 0.085, seed, 0.75);
  const posts = [[-2.9, 3.7], [-1, 4], [1, 4], [2.9, 3.7]].map(([x, z]) => [x, p.ground(x, z), z]);
  posts.forEach(([x, y, z], i) => {
    p.tube([[x, y - 0.4, z], [x, y + 1.05, z]], 0.065, rail(30 * i), 8);
    if (i) for (const h of [0.5, 0.95]) p.tube([[posts[i - 1][0], posts[i - 1][1] + h, posts[i - 1][2]], [x, y + h, z]], 0.045, rail(30 * i + 9), 8);
  });
  const q = p.on(3.4, p.ground(3.4, 3.4), 3.4, 0.35);
  for (const x of [-0.4, 0.4]) q.box([x - 0.04, -0.3, -0.05], [x + 0.04, 1.1, -0.01], PALE);
  q.sign('panel', 0, 1.0, 0, { wide: 0.9, back: [0.10, 0.09, 0.07] });
}

// An open pavilion on red posts under a tiled roof that turns up at the corners.
export function pagoda(at) {
  const p = at.on(0, 0.16);
  const [red, teal, slate] = [paint(0.27, 0.03, 0.025), paint(0.035, 0.15, 0.135), skin(MATERIAL.concrete, [0.19, 0.195, 0.195])];
  const [half, beam, eave, top] = [1.55, 2.5, 2.2, 0.16]; // to the posts, up to the eaves, and out to the edges of the roof
  p.yard(oval(5, 5), { y: null, soft: 1, clear: true });
  p.yard([[-2.1, -2.1], [2.1, -2.1], [2.1, 2.1], [-2.1, 2.1]], { y: -0.1, surface: YARD.gravel, soft: 2.2, clear: true });
  p.box([-1.95, -0.5, -1.95], [1.95, 0, 1.95], CONCRETE);
  p.floor([0, 0, -1.95], [0, 0, 1.95], 1.95);
  const tiers = [[eave, beam], [1.15, beam + 0.42], [top, beam + 1.45]]; // half as wide, and how high, up the roof
  const lift = (t) => 0.26 * Math.max(0, Math.abs(t) / eave - 0.45) ** 2 / 0.3;
  for (let k = 0; k < 4; k++) {
    const q = p.on(0, 0, 0, (k * Math.PI) / 2);
    const under = q.shaded(0.6);
    q.turned(half, half, [[0.17, 0], [0.17, 0.09], [0.12, 0.14], [0.09, 0.15], [0.085, beam + 0.1]], red, 12);
    q.bar([-half, beam - 0.02, half], [half, beam - 0.02, half], 0.09, 0.16, red);
    q.bar([-half, beam - 0.36, half], [half, beam - 0.36, half], 0.06, 0.08, red);
    for (let i = 0; i < 7; i++) q.small.bar([-half + (i + 0.5) * (half / 3.5), beam - 0.34, half], [-half + (i + 0.5) * (half / 3.5), beam - 0.08, half], 0.03, 0.03, red);
    for (const s of [-1, 1]) q.small.plate([[s * (half - 0.09), beam - 0.42], [s * (half - 0.55), beam - 0.42], [s * (half - 0.42), beam - 0.5], [s * (half - 0.3), beam - 0.52], [s * (half - 0.18), beam - 0.66], [s * (half - 0.09), beam - 0.85]], half - 0.02, 0.04, teal);
    tiers.slice(1).forEach(([high, y1], i) => {
      const [wide, y0] = tiers[i];
      const up = q.to([0, wide - high, y1 - y0]);
      tiles(q.m, wide, (t) => q.at([-t, y0 + (i ? 0 : lift(t)), wide]), (t) => {
        const r = Math.max(high, Math.abs(t));
        return q.at([-t, y0 + ((y1 - y0) * (wide - r)) / (wide - high) + (i ? 0 : (lift(t) * (r - high)) / (wide - high)), r]);
      }, up, q.to([-1, 0, 0]));
      sheet(under, [[-wide, y0 - 0.05, wide - 0.02], [wide, y0 - 0.05, wide - 0.02], [high, y1 - 0.05, high], [-high, y1 - 0.05, high]], red, timber(0.12, 0.05, 0.03), 0.5);
    });
    const hip = [[eave + 0.16, beam + 0.36], [eave, beam + 0.2], [1.7, beam + 0.2], [1.15, beam + 0.45], [0.6, beam + 0.98], [top, beam + 1.47]];
    q.tube(hip.map(([r, y], i) => [r, y + 0.03, r, i ? 0.055 : 0.02]), 0.055, slate, 7);
    if (!k) continue; // the way in
    q.box([-half + 0.12, 0.42, half - 0.42], [half - 0.12, 0.47, half - 0.02], red);
    for (const x of [-1, 0, 1]) q.box([x - 0.04, 0, half - 0.36], [x + 0.04, 0.42, half - 0.08], red);
    q.bar([-half, 0.86, half], [half, 0.86, half], 0.06, 0.07, red);
    for (const x of spread(-half + 0.2, half - 0.2, 12)) q.small.bar([x, 0.47, half], [x, 0.84, half], 0.03, 0.03, red);
  }
  p.turned(0, 0, [[0.2, beam + 1.42], [0.2, beam + 1.52], [0.08, beam + 1.56], [0.12, beam + 1.68], [0.09, beam + 1.78], [0.001, beam + 1.92]], slate, 10);
}

// A bank of canna lilies along points [[x, z], ...]: broad leaves standing up from the ground, and
// heads of red flowers over them.
function cannas(p, line, wide, count, high) {
  const reds = [cloth(0.55, 0.03, 0.02), cloth(0.62, 0.07, 0.035), cloth(0.42, 0.012, 0.015)];
  const greens = [cloth(0.055, 0.10, 0.02), cloth(0.08, 0.13, 0.03), cloth(0.045, 0.075, 0.02), cloth(0.06, 0.062, 0.03)];
  for (let i = 0; i < count; i++) {
    const t = ((i + chance(i * 1.7 + line[0][0])) / count) * (line.length - 1);
    const k = Math.min(line.length - 2, Math.floor(t));
    const [x, z] = [0, 1].map((c) => line[k][c] + (line[k + 1][c] - line[k][c]) * (t - k) + (chance(i * 3.1 + 7 * c) - 0.5) * wide);
    const q = p.on(x, p.ground(x, z), z, chance(i) * 6.28).small;
    const tall = high * (0.62 + 0.42 * chance(i * 5.3));
    for (let j = 0; j < 7; j++) {
      const [a, r] = [j * 2.4 + chance(i + j), chance(i * 7 + j)];
      const [s, c, foot, long] = [Math.sin(a), Math.cos(a), tall * (0.04 + 0.085 * j), 0.5 * tall * (0.75 + 0.4 * r)];
      const point = (u, v) => { // so far along the leaf and across it, folded a little along its middle
        const out = 0.02 + long * (0.16 + 0.34 * r) * u * (0.4 + u);
        return [s * out + c * v, foot + long * u * (1.05 - 0.3 * u) + Math.abs(v) * 0.4, c * out - s * v];
      };
      const w = 0.085 + 0.03 * r;
      for (const e of [-1, 1]) {
        const half = [[0, 0], [0, e * 0.015], [0.32, e * w], [0.62, e * w * 0.8], [1, 0]].map(([u, v]) => point(u, v));
        q.face(e > 0 ? half : half.reverse(), greens[(i + (j >> 2)) % 4], { ao: e > 0 ? [0.4, 0.4, 0.7, 0.9, 1] : [1, 0.9, 0.7, 0.4, 0.4] });
      }
    }
    if (chance(i * 11) > 0.55) continue;
    const [dx, top] = [0.05 * (chance(i * 2) - 0.5), tall * (1.0 + 0.16 * chance(i * 13))];
    q.bar([0, tall * 0.4, 0], [dx, top, 0], 0.013, 0.013, paint(0.07, 0.035, 0.03));
    for (let j = 0; j < 11; j++) { // petals standing up round the stalk, some of them falling open
      const [a, r, open] = [j * 2.4 + i, 0.07 + 0.05 * chance(i * 3 + j), chance(i * 7 + j * 3)];
      const [s, c, y] = [Math.sin(a), Math.cos(a), top - 0.26 * chance(i + j * 5)];
      q.face([[0, 0.12], [0.45, 0.42], [0.95, 0.3], [1.05, -0.12], [0.5, -0.4]].map(([u, v]) => {
        const out = r * u * (0.25 + 0.75 * open);
        return [dx + s * out + c * r * v, y + r * u * (1.1 - 0.9 * open * u), c * out - s * r * v];
      }), reds[(i + (j >> 1)) % 3]);
    }
  }
}

// A timber water wheel put up again beside the road at a bend, among cannas. Its photograph is in
// the shire's heritage review, and the hills behind it there show where it stands.
export function waterwheel(at) {
  const p = at.on(0, at.ground(0, 0));
  const [R, hub, n] = [1.82, 1.9, 16];
  const old = timber(0.225, 0.21, 0.185, { opening: 1, span: [1, 0], seed: 120, lit: 235 });
  const spin = (r, t, z) => [r * Math.sin(t), hub + r * Math.cos(t), z];
  p.yard(oval(3, 2.6, 0, 0.6), { y: null, soft: 1, clear: true });
  for (let k = 0; k < n; k++) {
    const [t, u] = [k, k + 1].map((j) => ((j + 0.1) / n) * 2 * Math.PI);
    for (const z of [-0.24, 0.24]) {
      p.bar(spin(0.1, t, z), spin(R, t, z), 0.055, 0.075, old, [0, 0, 1]);
      p.bar(spin(R - 0.02, t, z), spin(R - 0.02, u, z), 0.05, 0.1, old);
      const m = (t + u) / 2;
      for (const [a, b] of [[t, m], [m, u]]) p.bar(spin(0.6 * R, a, z * 1.18), spin(0.6 * R, b, z * 1.18), 0.035, 0.15, old);
    }
    const [s, c] = [Math.sin(t), Math.cos(t)];
    p.face([spin(0.67 * R, t, -0.23), spin(0.67 * R, t, 0.23), spin(0.96 * R, t, 0.23), spin(0.96 * R, t, -0.23)], old, { uv: [[0, 0], [0.46, 0], [0.46, 0.4], [0, 0.4]] });
    p.face([spin(0.67 * R, t, 0.23), spin(0.67 * R, t, -0.23), spin(0.96 * R, t, -0.23), spin(0.96 * R, t, 0.23)].map(([x, y, z]) => [x - 0.02 * c, y + 0.02 * s, z]), old, { uv: [[0, 0], [0.46, 0], [0.46, 0.4], [0, 0.4]] });
  }
  p.tube([[0, hub, -0.62], [0, hub, 0.62]], 0.1, log(0.2, 0.185, 0.16, 20, 0.9), 12);
  for (const z of [-0.5, 0.5]) for (const [x, r] of [[-0.42, 0.1], [0.62, 0.08]]) p.tube([[x, -0.4, z * 1.5, r * 1.1], [x * 0.08, hub + 0.08, z, r]], r, log(0.2, 0.185, 0.16, 60, 0.9), 9);
  p.tube([[-0.02, hub - 0.15, 0.6], [-0.5, hub + 1.25, 0.66], [-0.66, hub + 1.62, 0.68], [-0.63, hub + 1.72, 0.68]], 0.018, WHITE, 7);
  p.box([-1.5, -0.5, 1.1], [-1.2, 1.55, 1.4], skin(MATERIAL.concrete, [0.52, 0.515, 0.49]));
  p.tube([[0.86, -0.3, 0.95], [0.86, 1.36, 0.95]], 0.04, DARK, 8);
  p.tube([[0.7, 1.34, 0.95], [1.02, 1.34, 0.95]], 0.03, DARK, 8);
  p.bar([-1.15, 0.72, 1.0], [-0.2, 0.02, 1.15], 0.05, 0.05, DARK);
  p.plant(0.5, 0.75, FORM.shrub, 1.5, 9);

  // The fence along the boundary, and the lilies either side.
  for (const line of [[[-5.2, 21.7], [-4.1, 16], [-3.2, 11], [-2.4, 6.6], [-1.6, 3.2]], [[2.2, -0.4], [5.5, -2.2], [9, -3.6], [13, -5.2], [17.5, -7.1], [22, -8.9]]]) {
    const posts = line.map(([x, z]) => [x, p.ground(x, z), z]);
    posts.forEach(([x, y, z], i) => {
      p.small.bar([x, y - 0.3, z], [x + 0.02, y + 1.2, z], 0.035, 0.03, paint(0.05, 0.028, 0.022));
      if (i) for (const h of [0.35, 0.7, 1.08]) p.small.bar([posts[i - 1][0], posts[i - 1][1] + h, posts[i - 1][2]], [x, y + h, z], 0.004, 0.004, ZINC);
    });
    const [a, b] = [line[0], line[line.length - 1]];
    p.yard([[a[0] - 1.6, a[1]], [a[0] + 1.6, a[1]], [b[0] + 1.6, b[1]], [b[0] - 1.6, b[1]]], { y: null, soft: 0.8, clear: true });
  }
  cannas(p, [[-5.6, 19.8], [-4.8, 15.6], [-3.6, 11.4]], 2.4, 240, 2.1);
  cannas(p, [[3, -1], [6.6, -3], [10, -4.6], [14, -6.2], [18, -7.9], [22.5, -9.7]], 2, 400, 2.0);
}
