// Wandiligong Primary School, No. 275, on two levels of its hill. The gable to the north and the
// lower wing beside it are the school of 1877, with the tower in the angle between them; the
// classroom to the south followed in 1881, and verandas go round it all. The size of every part was
// worked out from four photographs matched to one another and to the surveyed outline.
import { FORM } from './forest.js';
import {
  DARK, GALVANISED, balustrade, chance, clump, cloth, gable, gutter, iron, paint, pediment, picnic, sheet, spread, steps, timber, walls,
} from './joinery.js';
import { YARD } from './ribbons.js';
import { CONCRETE, MATERIAL, skin } from './solid.js';

const ROOF = iron(0.265, 0.282, 0.295, { seed: 150 });
const BRICK = skin(MATERIAL.masonry, [0.355, 0.155, 0.070], { seed: 22 });
const RED = skin(MATERIAL.masonry, [0.265, 0.075, 0.040], { seed: 60 });
const PALE = skin(MATERIAL.masonry, [0.55, 0.41, 0.235], { seed: 90 });
const BOARDS = skin(MATERIAL.boards, [0.63, 0.57, 0.45], { seed: 70 });
const WHITE = paint(0.66, 0.65, 0.60);
const CREAM = paint(0.58, 0.52, 0.39);
const TAN = paint(0.40, 0.31, 0.21);
const POST = paint(0.195, 0.142, 0.122);
const CEILING = skin(MATERIAL.boards, [0.72, 0.68, 0.60]);
const FASCIA = paint(0.080, 0.047, 0.040);
const DECK = timber(0.16, 0.135, 0.11);
const GREEN = paint(0.082, 0.135, 0.098);
const SHADOW = paint(0.026, 0.036, 0.030);
const SLEEPER = timber(0.16, 0.14, 0.12);

const LOW = -1.26; // the floor of the lower wing, against that of the rest
const OVER = 0.24; // how far the eaves pass the posts
const EAVES = { high: 3.53, low: 2.26 };

// Each roof: where its two gables stand along it, how far from the ridge its walls are, and how
// high are its foot, the clipped tops of its gables and its ridge, which stops short of them.
const MAIN = { x0: -12.88, x1: 11.7, half: 3.69, foot: 5.01, ridge: 9.18, cut: 8.9 };
const LOWER = { x0: -13.17, x1: -0.75, half: 3.76, foot: 3.63, ridge: 7.85, clip: 5.92, short: 2.03 };
const SOUTH = { x0: -2.61, x1: 10.79, half: 4.12, foot: 4.8, ridge: 10.66, clip: 7.97, short: 1.96 };
const across = ({ half, foot, ridge }, y) => (half * (ridge - y)) / (ridge - foot);

export function school(at) {
  const p = at.on(0, 0.05);
  const main = p.on(0, 0, 3.73);
  const lower = p.on(0, 0, 10.95);
  const south = p.on(12.77, 0, 0, Math.PI / 2); // its ridge runs away from the front
  site(p);
  rooms(p);
  for (const [q, shape] of [[main, MAIN], [lower, LOWER], [south, SOUTH]]) steep(q, shape);
  skirts(p);
  gables(p);
  tower(p.on(0.33, 0, 8.7));

  // Verandas, each side from left to right as seen from outside, with how many bays it has.
  const high = { floor: 0, eave: EAVES.high };
  const low = { floor: LOW, eave: EAVES.low, slats: SHADOW };
  veranda(p, [5.56, 9.6], [5.56, 13.05], 1, { ...high, slats: GREEN, rails: true, first: false });
  veranda(p, [5.56, 13.05], [18.99, 13.05], 5, { ...high, slats: GREEN, rails: true });
  veranda(p, [18.99, 13.05], [18.99, -5.01], 6, { ...high, slats: GREEN, rails: true });
  veranda(p, [18.99, -5.01], [5.41, -5.01], 5, high);
  veranda(p, [5.41, -5.01], [5.41, -2.27], 1, high);
  veranda(p, [5.41, -2.27], [-15.11, -2.27], 7, { ...high, first: false });
  veranda(p, [-15.11, -2.27], [-15.11, 9.6], 4, { ...high, slats: SHADOW, rails: [1, 2] });
  veranda(p, [-15.39, 9.9], [-15.39, 16.9], 3, { ...low, rails: true });
  veranda(p, [-15.39, 16.9], [1.34, 16.9], 6, { ...low, rails: true });
  veranda(p, [1.34, 16.9], [1.34, 10.04], 3, { ...low, rails: true, last: false });
  for (const [x0, x1, z0, z1, y] of [[5.56, 18.99, 10.79, 13.05, 0], [16.89, 18.99, -5.01, 10.79, 0], [5.56, 8.65, 9.6, 10.79, 0], [-15.39, 1.34, 14.71, 16.9, LOW], [-0.75, 1.34, 10.04, 14.71, LOW], [-15.39, -13.17, 9.9, 14.71, LOW], [-15.11, -12.88, 1.2, 9.6, 0]]) deck(p, x0, x1, z0, z1, y, DECK);
  for (const [x0, x1, z0, z1] of [[5.41, 18.99, -5.01, -2.61], [-15.11, 8.65, -2.27, 0.04], [-15.11, -12.88, 0.04, 1.2]]) deck(p, x0, x1, z0, z1, 0, CONCRETE);
  // Steps from one floor down to the other.
  const down = p.on(-14.1, LOW, 7.35);
  steps(down, -0.95, 0.95, -LOW, 0, 6, DECK, 0.32);
  down.floor([0, 0, 2.2], [0, -LOW, -0.1], 1);

  // What stands on the roofs: cowls, small gablets to let the air out, and a chimney.
  for (const x of [-11.2, -4.9, 0.9, 5.6]) cowl(main, x, MAIN.ridge);
  for (const x of [-0.2, 4.1, 8.3]) cowl(south, x, SOUTH.ridge);
  for (const x of [-10.1, -4.2]) cowl(lower, x, LOWER.ridge);
  for (const x of [-8.5, -3.1, 2.4]) gablet(main.on(x, 7.3, -across(MAIN, 7.3), Math.PI), MAIN);
  gablet(main.on(4.2, 7.0, across(MAIN, 7.0)), MAIN);
  for (const x of [-9.6, -5.0]) gablet(lower.on(x, 6.0, across(LOWER, 6.0)), LOWER);
  p.box([7.7, 7.5, 3.4], [8.6, 10.35, 4.06], RED);
  p.box([7.62, 10.05, 3.32], [8.68, 10.2, 4.14], RED);
  p.box([7.66, 10.35, 3.36], [8.64, 10.5, 4.1], RED);
  grounds(p);
}

// The walls, with their windows and doors.
function rooms(p) {
  const room = { floor: 0, wide: 7, high: 3.9, lit: 26, seed: 60 };
  const brick = { look: BRICK, base: BRICK, corner: null, trim: TAN, sash: CREAM, leaf: TAN, room };
  const tall = (x, y = 0.75) => [{ x, y, w: 0.92, h: 2.35, cols: 3, rows: 3 }, { x, y: y + 2.47, w: 0.92, h: 0.72, hung: false, cols: 3, rows: 2, sill: false }];
  const group = [-1.65, -0.55, 0.55, 1.65].flatMap((x) => tall(x));
  const high = (x) => ({ x, y: 3.0, w: 1.0, h: 1.05, hung: false, cols: 3, rows: 3 });
  walls(p.on(12.77, 0, 10.79), {
    ...brick, x0: -4.12, x1: 4.12, deep: 13.4, high: SOUTH.foot, foot: 2.4, shade: { front: 0.72, right: 0.78, back: 0.8, left: 0.7 },
    front: group, back: group, right: [-3.66, -1.11, 1.44, 3.99].map(high), left: tall(-5.35, 1.0),
  });
  const sash = (x, y, w = 0.86, h = 2.2) => ({ x, y, w, h, cols: 3, rows: 2 });
  walls(p.on(-2.115, 0, 7.42), {
    ...brick, x0: -10.765, x1: 10.765, deep: 7.38, high: MAIN.foot, foot: 1.6, sash: WHITE, shade: { left: 0.75, back: 0.75 },
    back: [...[0.49, 1.89, 3.39, 4.99, 6.59, 7.99].map((x) => sash(x, 1.9)), { x: -6.3, w: 1.1, h: 2.3, door: 'panelled' }, { x: -4.2, w: 1.5, h: 2.6, door: 'plain', leaves: 2 }],
    left: [sash(-0.85, 1.9, 1.0), sash(0.68, 1.9, 1.0), { x: 2.75, w: 0.95, h: 2.15, door: 'panelled' }],
  });
  const lofty = (x, y, w, h) => ({ x, y, w, h, cols: 3, rows: 3 });
  walls(p.on(-6.96, LOW, 14.71), {
    ...brick, x0: -6.21, x1: 6.21, deep: 7.52, high: LOWER.foot - LOW, foot: 1.5, shade: { front: 0.72, right: 0.7, left: 0.75 },
    front: [-3.54, -1.24, 1.06, 3.36].map((x) => lofty(x, 1.56, 1.1, 2.5)), left: [-0.65, 0.3, 1.25, 2.2].map((x) => lofty(x, 1.15, 0.83, 2.9)),
    right: [-1.7, -0.45].flatMap((x) => [{ x, w: 0.98, h: 2.35, door: 'glazed' }, { x, y: 2.47, w: 0.98, h: 0.7, hung: false, cols: 3, sill: false }]),
  });
  // The weatherboarded passage between the tower and the classroom, let in lower down.
  walls(p.on(5.185, -1.35, 9.6), {
    x0: -3.465, x1: 3.465, deep: 2.2, high: 5.1, look: BOARDS, foot: 0.5, base: BOARDS, corner: null, trim: paint(0.30, 0.205, 0.175), sash: WHITE, leaf: paint(0.36, 0.37, 0.33), room,
    front: [
      { x: -2.77, w: 1.0, h: 2.25, door: 'panelled' }, { x: -2.77, y: 2.38, w: 1.0, h: 1.1, hung: false, cols: 2, sill: false },
      ...[-1.15, -0.45].map((x) => ({ x, y: 2.35, w: 0.6, h: 1.2, hung: false, cols: 2, rows: 3 })),
      { x: 1.8, y: 1.35, w: 0.86, h: 2.1, door: 'panelled' }, { x: 1.8, y: 3.57, w: 0.86, h: 0.72, hung: false, cols: 3, sill: false },
    ],
  });
  p.box([5.2, -1.6, 9.6], [5.32, 3.75, 9.68], paint(0.30, 0.205, 0.175));
  for (const [x0, x1, z0, z1, top] of [[8.65, 16.89, -2.61, 10.79, SOUTH.foot], [-12.88, 8.65, 0.04, 7.42, MAIN.foot], [-13.17, -0.75, 7.19, 14.71, LOWER.foot], [-0.91, 1.72, 7.47, 10.04, 11], [1.72, 8.65, 7.4, 9.6, 3.9]]) p.solid(x0, x1, z0, z1, top);
}

// A steep roof with its ridge running from left to right.
function steep(p, { x0, x1, half, foot, ridge, clip, short, cut }) {
  const pitch = Math.atan2(ridge - foot, half);
  const lip = 0.3; // how far it passes each gable
  const [a, b] = [x0 - lip, x1 + lip];
  const hc = clip ? across({ half, foot, ridge }, clip) : 0;
  for (const s of [1, -1]) {
    const ends = [[a, 1], [clip ? b : x1, -1]].map(([x, way]) => (clip ? [[x, clip, s * hc], [x + way * short, ridge, 0]] : [[x, ridge, 0]]));
    const [left, right] = [[a, foot, s * half], [cut ?? b, foot, s * half]];
    p.face(s > 0 ? [left, right, ...ends[1], ...[...ends[0]].reverse()] : [right, left, ...ends[0], ...[...ends[1]].reverse()], ROOF);
    p.roof([left, right, ends[1].at(-1), ends[0].at(-1)]);
    for (const [x, way] of clip ? [[a, 1], [b, -1]] : [[a, 1]]) { // a board up each side of the gable, boxed in underneath
      const top = [x, (clip ?? ridge) - 0.1, s * hc];
      p.bar([x, foot - 0.2, s * (half + 0.1)], top, 0.045, 0.3, WHITE, [0, Math.cos(pitch), s * Math.sin(pitch)]);
      const under = [[x, foot - 0.06, s * half], [x + way * lip, foot - 0.06, s * half], [x + way * lip, (clip ?? ridge) - 0.06, s * hc], [x, (clip ?? ridge) - 0.06, s * hc]];
      p.face(way * s > 0 ? under : under.reverse(), WHITE, { ao: 0.6 });
      if (clip) p.tube([[x, clip + 0.02, s * hc], [x + way * short, ridge + 0.02, 0]], 0.055, GALVANISED, 5);
    }
  }
  p.tube([[clip ? a + short : a, ridge + 0.03, 0], [clip ? b - short : x1, ridge + 0.03, 0]], 0.075, GALVANISED, 6);
  if (!clip) return;
  for (const [x, s] of [[b, 1], [a, -1]]) {
    p.face([[x, clip, s * hc], [x, clip, -s * hc], [x - s * short, ridge, 0]], ROOF);
    p.box([x - 0.03, clip - 0.26, -hc], [x + 0.03, clip - 0.02, hc], WHITE);
    p.box([Math.min(x, x - s * lip), clip - 0.1, -hc], [Math.max(x, x - s * lip), clip - 0.06, hc], WHITE, 0.6);
    p.bar([x + s * 0.06, clip - 0.02, -hc - 0.05], [x + s * 0.06, clip - 0.02, hc + 0.05], 0.1, 0.1, FASCIA);
    finial(p, x - s * short, ridge, 0);
  }
}

// The roofs of the verandas, which run on from the foot of the steep ones at an easier pitch: the
// two ends of each eave, then where it meets the wall, from left to right as seen from outside.
function skirts(p) {
  const [h, l] = [EAVES.high, EAVES.low];
  const [n, s, m] = [LOWER.foot, SOUTH.foot, MAIN.foot];
  for (const [y0, y1, a, b, c, d] of [
    [h, s, [5.32, 13.29], [19.23, 13.29], [16.89, 10.79], [8.65, 10.79]], [h, s, [19.23, 13.29], [19.23, -5.25], [16.89, -2.61], [16.89, 10.79]],
    [h, s, [19.23, -5.25], [5.32, -5.25], [8.65, -2.61], [16.89, -2.61]], [h, s, [5.32, -5.25], [5.32, 13.29], [8.65, 10.79], [8.65, -2.61]],
    [h, m, [5.41, -2.51], [-15.35, -2.51], [-12.88, 0.04], [8.9, 0.04]], [h, m, [-15.35, -2.51], [-15.35, 9.84], [-12.88, 7.42], [-12.88, 0.04]],
    [h, m, [-15.35, 9.84], [5.41, 9.84], [8.9, 7.42], [-12.88, 7.42]],
    [l, n, [-15.63, 9.9], [-15.63, 17.14], [-13.17, 14.71], [-13.17, 9.9]], [l, n, [-15.63, 17.14], [1.58, 17.14], [-0.75, 14.71], [-13.17, 14.71]],
    [l, n, [1.58, 17.14], [1.58, 9.9], [-0.75, 9.9], [-0.75, 14.71]],
  ]) sheet(p, [[a[0], y0, a[1]], [b[0], y0, b[1]], [c[0], y1, c[1]], [d[0], y1, d[1]]], ROOF, CEILING, 0.75);
}

// A veranda's posts, struts, beam and gutter from u to v, with its rails and what closes in its foot.
function veranda(p, u, v, bays, { floor, eave, slats, rails, first = true, last = true }) {
  const long = Math.hypot(v[0] - u[0], v[1] - u[1]);
  const q = p.on(u[0], floor, u[1], Math.atan2(v[1] - u[1], v[0] - u[0]));
  const high = eave - floor;
  q.bar([0, high - 0.03, 0], [long, high - 0.03, 0], 0.09, 0.19, FASCIA);
  gutter(q, [-OVER, high - 0.05, OVER + 0.04], [long + OVER, high - 0.05, OVER + 0.04], FASCIA);
  const under = q.shaded(0.85);
  spread(0, long, bays + 1).forEach((x, i) => {
    if ((i || first) && (i < bays || last)) under.box([x - 0.06, slats ? -0.3 : 0, -0.06], [x + 0.06, high - 0.1, 0.06], POST);
    for (const way of [-1, 1]) if (i + way >= 0 && i + way <= bays) under.bar([x + way * 0.05, high - 0.62, 0], [x + way * 0.47, high - 0.11, 0], 0.055, 0.075, CREAM, [0, 0, 1]);
    if (i < bays && (rails === true || rails?.includes(i))) balustrade(q, [x + 0.06, 0, 0], [x + long / bays - 0.06, 0, 0], { post: CREAM, fill: 'crossed', posts: false });
  });
  if (!slats) return;
  // Slats down to the lowest ground on this side, and the dark behind them.
  const foot = Math.min(...spread(0, long, 5).map((x) => q.ground(x, 0))) - 0.15;
  if (foot > -0.25) return;
  q.face([[0, foot, -0.12], [long, foot, -0.12], [long, -0.02, -0.12], [0, -0.02, -0.12]], slats === GREEN ? paint(0.045, 0.075, 0.055) : SHADOW, { ao: [0.5, 0.5, 0.9, 0.9] });
  q.box([-0.06, -0.17, -0.05], [long + 0.06, -0.02, 0.02], slats === GREEN ? GREEN : POST);
  for (let y = -0.2; y > foot; y -= 0.13) q.small.box([-0.05, y - 0.095, -0.05], [long + 0.05, y, -0.02], slats === GREEN ? GREEN : paint(0.045, 0.055, 0.046));
}

function deck(p, x0, x1, z0, z1, y, look) {
  p.face([[x0, y, z1], [x1, y, z1], [x1, y, z0], [x0, y, z0]], look, { ao: 0.72 });
  const wide = x1 - x0 > z1 - z0;
  const [x, z] = [(x0 + x1) / 2, (z0 + z1) / 2];
  p.floor(wide ? [x0, y, z] : [x, y, z0], wide ? [x1, y, z] : [x, y, z1], (wide ? z1 - z0 : x1 - x0) / 2);
}

// Tall slits with louvres in them.
function slits(p, xs, y, w, h, frame) {
  for (const x of xs) {
    p.face([[x - w / 2, y, 0.012], [x + w / 2, y, 0.012], [x + w / 2, y + h, 0.012], [x - w / 2, y + h, 0.012]], DARK);
    for (let v = y + 0.06; v < y + h - 0.03; v += 0.125) p.small.bar([x - w / 2, v, 0.02], [x + w / 2, v, 0.02], 0.02, 0.05, WHITE);
    if (frame) for (const s of [-1, 1]) p.box([x + s * (w / 2 + 0.02) - 0.02, y, 0], [x + s * (w / 2 + 0.02) + 0.02, y + h, 0.05], frame);
  }
}

// What fills each gable. Seen from the road the classroom's has an arch of red brick in it, and the name.
function gables(p) {
  const end = (q, shape, look) => {
    const hc = across(shape, shape.clip);
    q.face([[-shape.half, shape.foot - 0.1, 0], [shape.half, shape.foot - 0.1, 0], [hc, shape.clip, 0], [-hc, shape.clip, 0]], look, { ao: 0.88 });
  };
  const arch = (a, b, from, to) => spread(from, to, 21).map((t) => [a * Math.cos(t), SOUTH.foot - 0.05 + b * Math.sin(t)]);
  for (const [q, named] of [[p.on(12.77, 0, 10.79), true], [p.on(12.77, 0, -2.61, Math.PI), false]]) {
    end(q, SOUTH, RED);
    const hc = across(SOUTH, SOUTH.clip);
    q.plate([[-4.12, SOUTH.foot - 0.05], ...arch(2.25, 2.5, Math.PI, 0), [4.12, SOUTH.foot - 0.05], [hc, SOUTH.clip], [-hc, SOUTH.clip]], 0.0, 0.09, BRICK, { ao: 0.88 });
    q.plate([...arch(2.47, 2.72, Math.PI, 0), ...arch(2.25, 2.5, 0, Math.PI)], 0.0, 0.115, RED, { ao: 0.9 });
    slits(q, [-0.5, 0, 0.5], 5.85, 0.25, 0.9, PALE);
    if (named) q.sign('school', 0, 5.32, 0.06, { wide: 2.85 });
    // Fretwork hung under the boards.
    for (const s of [-1, 1]) {
      const [a, b] = [[s * 4.05, SOUTH.foot - 0.05], [s * (hc + 0.08), SOUTH.clip - 0.16]];
      for (const t of spread(0.03, 0.97, 13)) q.small.box([a[0] + (b[0] - a[0]) * t - 0.075, a[1] + (b[1] - a[1]) * t - 0.27, 0.27], [a[0] + (b[0] - a[0]) * t + 0.075, a[1] + (b[1] - a[1]) * t - 0.1, 0.3], WHITE);
    }
    for (const x of spread(-hc + 0.12, hc - 0.12, 13)) q.small.box([x - 0.07, SOUTH.clip - 0.36, 0.27], [x + 0.07, SOUTH.clip - 0.24, 0.3], WHITE);
  }
  const near = p.on(-0.75, 0, 10.95, -Math.PI / 2);
  end(near, LOWER, skin(MATERIAL.masonry, [0.31, 0.105, 0.05], { seed: 44 }));
  slits(near, [-0.42, 0, 0.42], 4.5, 0.2, 0.8);
  const far = p.on(-13.17, 0, 10.95, Math.PI / 2);
  end(far, LOWER, WHITE);
  slits(far, [-0.42, 0, 0.42], 4.65, 0.2, 0.75);
  far.box([-0.8, 4.52, 0], [0.8, 4.58, 0.04], WHITE);

  // The front: painted brick, a panel with holes cut in it across the point, and a spike of turned timber.
  const front = p.on(MAIN.x0, 0, 3.73, Math.PI / 2);
  pediment(front, MAIN.half, MAIN.foot - 0.1, MAIN.ridge - MAIN.foot, WHITE);
  slits(front, [-0.6, 0, 0.6], 6.3, 0.26, 0.75);
  front.box([-1.0, 6.14, 0], [1.0, 6.21, 0.05], WHITE);
  front.box([-1.05, 7.86, 0.24], [1.05, 8.02, 0.34], WHITE);
  front.plate([[-1.0, 8.02], [1.0, 8.02], [0, 9.12]], 0.27, 0.03, WHITE);
  for (const s of [-1, 1]) front.plate(spread(0, 2 * Math.PI, 10).slice(1).map((t) => [s * 0.3 + 0.09 * Math.cos(t), 8.33 + 0.12 * Math.sin(t)]), 0.29, 0.02, DARK);
  front.tube([[0, 7.5, 0.33, 0.02], [0, 7.62, 0.33, 0.07], [0, 9.0, 0.33, 0.075], [0, 9.5, 0.33, 0.12], [0, 10.4, 0.33, 0.1], [0, 12.15, 0.33, 0.012]], 0.08, WHITE, 8);
}

// The tower: slits, a stage of louvres painted white, and a roof that spreads at the eaves.
function tower(p) {
  const [hx, hz] = [1.39, 1.34];
  const sides = [[0, hz, 0, hx], [hx, 0, -Math.PI / 2, hz], [0, -hz, Math.PI, hx], [-hx, 0, Math.PI / 2, hz]].map(([x, z, turn, half]) => [p.on(x, 0, z, turn), half]);
  walls(p.on(0, -1.6, hz), { x0: -hx, x1: hx, deep: 2 * hz, high: 11.4, look: BRICK, foot: 0.6, base: BRICK, corner: null, trim: CREAM, sash: WHITE, room: { floor: 5.6, lit: 0, seed: 7 }, front: [{ x: 0, y: 6.7, w: 0.5, h: 1.0 }] });
  const course = (y0, y1, proud, look) => p.box([-hx - proud, y0, -hz - proud], [hx + proud, y1, hz + proud], look);
  course(9.36, 9.52, 0.03, PALE);
  course(7.42, 7.56, 0.03, PALE);
  course(6.46, 6.6, 0.02, skin(MATERIAL.masonry, [0.12, 0.085, 0.08]));
  course(9.77, 9.86, 0.07, WHITE);
  course(10.56, 10.72, 0.05, WHITE);
  p.box([-hx, 9.8, -hz], [hx, 10.6, hz], DARK);
  for (const [q, half] of sides) {
    slits(q, [-0.47, 0, 0.47], 7.62, 0.22, 0.92);
    for (const x of [-0.47, 0, 0.47]) q.plate([[x - 0.17, 8.54], [x + 0.17, 8.54], [x + 0.12, 8.82], [x, 9.05], [x - 0.12, 8.82]], 0, 0.02, RED);
    q.box([-half, 9.86, 0], [half, 9.98, 0.045], WHITE);
    for (const x of spread(-half + 0.08, half - 0.08, 4)) q.box([x - 0.08, 9.86, 0], [x + 0.08, 10.6, 0.05], WHITE);
    for (let y = 10.03; y < 10.55; y += 0.095) q.bar([-half, y, 0.005], [half, y, 0.005], 0.055, 0.03, WHITE, [0, 0.7, 0.7]);
  }
  // From the eaves up: how far out it is each way at each height.
  const [e, k, top] = [[1.55, 10.7, 1.5], [0.98, 11.17, 1.13], 12.42];
  const g = [k[0] * ((top - 11.85) / (top - k[1])), 11.85, 0.71];
  for (const s of [1, -1]) {
    p.face([[-s * e[0], e[1], s * e[2]], [s * e[0], e[1], s * e[2]], [s * k[0], k[1], s * k[2]], [-s * k[0], k[1], s * k[2]]], ROOF);
    p.face([[-s * k[0], k[1], s * k[2]], [s * k[0], k[1], s * k[2]], [s * g[0], g[1], s * g[2]], [-s * g[0], g[1], s * g[2]]], ROOF);
    p.face([[s * e[0], e[1], s * e[2]], [s * e[0], e[1], -s * e[2]], [s * k[0], k[1], -s * k[2]], [s * k[0], k[1], s * k[2]]], ROOF);
    p.face([[s * k[0], k[1], s * k[2]], [s * k[0], k[1], -s * k[2]], [s * g[0], g[1], -s * g[2]], [s * g[0], g[1], s * g[2]]], ROOF);
    p.face([[s * g[0], g[1], s * g[2]], [s * g[0], g[1], -s * g[2]], [0, top, -s * g[2]], [0, top, s * g[2]]], ROOF);
    p.face([[-s * g[0], g[1], s * g[2]], [s * g[0], g[1], s * g[2]], [0, top, s * g[2]]], WHITE);
    p.on(0, 0, s * g[2], s > 0 ? 0 : Math.PI).plate(spread(0, 2 * Math.PI, 9).slice(1).map((t) => [0.09 * Math.cos(t), 12.03 + 0.09 * Math.sin(t)]), 0, 0.015, DARK);
    p.bar([-e[0], e[1] - 0.05, s * e[2]], [e[0], e[1] - 0.05, s * e[2]], 0.06, 0.1, WHITE);
    p.bar([s * e[0], e[1] - 0.05, -e[2]], [s * e[0], e[1] - 0.05, e[2]], 0.06, 0.1, WHITE);
    finial(p, 0, top, s * g[2], 0.8);
  }
  p.face([[-e[0], e[1] - 0.03, -e[2]], [e[0], e[1] - 0.03, -e[2]], [e[0], e[1] - 0.03, e[2]], [-e[0], e[1] - 0.03, e[2]]], WHITE, { ao: 0.6 });
}

// A cross of wrought iron on a flared foot.
function finial(p, x, y, z, high = 1.15) {
  const look = paint(0.42, 0.42, 0.40);
  p.turned(x, z, [[0.15 * high, y - 0.08], [0.055, y + 0.1], [0.03, y + 0.25], [0.001, y + 0.27]], look, 8);
  p.tube([[x, y, z], [x, y + high, z, 0.012]], 0.022, look, 5);
  for (const [u, w] of [[0.17, 0], [0, 0.17]]) p.small.bar([x - u, y + high * 0.62, z - w], [x + u, y + high * 0.62, z + w], 0.03, 0.03, look);
  p.small.turned(x, z, [[0.001, y + high * 0.4], [0.045, y + high * 0.44], [0.001, y + high * 0.48]], look, 6);
}

// A cowl on the ridge.
function cowl(p, x, y) {
  p.turned(x, 0, [[0.2, y - 0.3], [0.19, y + 0.42], [0.36, y + 0.5], [0.36, y + 0.55], [0.06, y + 0.74], [0.001, y + 0.75]], GALVANISED, 12);
}

// A little louvred gable let into a slope, out from it at a place on the slope.
function gablet(p, { half, foot, ridge }) {
  const [w, h] = [0.36, 0.52];
  const back = (h * half) / (ridge - foot);
  p.face([[-w, 0, 0.02], [w, 0, 0.02], [0, h, 0.02]], WHITE);
  for (const y of [0.09, 0.18, 0.27]) p.small.box([-w * (1 - y / h) + 0.06, y - 0.02, 0.02], [w * (1 - y / h) - 0.06, y + 0.025, 0.028], DARK);
  p.face([[w + 0.05, -0.05, 0.08], [w + 0.05, -0.05, 0.0], [0, h + 0.05, -back], [0, h + 0.05, 0.08]], ROOF);
  p.face([[-w - 0.05, -0.05, 0.0], [-w - 0.05, -0.05, 0.08], [0, h + 0.05, 0.08], [0, h + 0.05, -back]], ROOF);
}

// Ground cut level behind the school, where a roofed play area and a block of toilets stand now.
// No photograph shows either: they are plain, on the outline surveyed for them.
function site(p) {
  p.yard([[-19, 1.5], [-15, 1.5], [16, 1.5], [21, 1.5], [21, -14.4], [4.3, -14.4], [4.3, -18.4], [-13.4, -18.4], [-19, -10]], { y: -0.04, surface: YARD.seal, soft: 2.8, clear: true });
  p.yard([[-16.6, 1], [20, 1], [20, 14.4], [2.4, 14.4], [2.4, 18.4], [-16.6, 18.4]], { y: null, soft: 0.5, clear: true });
  const cover = p.on(-3.95, 0, -10.7);
  const pale = iron(0.52, 0.48, 0.39, { lit: 255 });
  gable(cover, { x0: -7.75, x1: 7.75, z0: -6.1, z1: 6.1, eaves: 3.55, rise: 1.15, look: pale, trim: CREAM, over: 0.3, ends: 0.3 });
  for (const x of spread(-7.4, 7.4, 4)) {
    for (const z of [-5.9, 5.9]) cover.tube([[x, -0.1, z], [x, 3.5, z]], 0.06, GALVANISED, 8);
    for (const s of [-1, 1]) cover.bar([x, 3.46, s * 6], [x, 4.58, 0], 0.09, 0.18, GALVANISED);
  }
  for (const z of [-5.9, 5.9]) cover.bar([-7.75, 3.42, z], [7.75, 3.42, z], 0.09, 0.2, GALVANISED);
  const block = p.on(10.4, 0, -6.6);
  const brown = skin(MATERIAL.brick, [0.30, 0.175, 0.115], { seed: 130 });
  walls(block, { x0: -6.2, x1: 6.2, deep: 6.4, high: 2.75, look: brown, base: brown, foot: 0.4, corner: null, trim: CREAM, leaf: GREEN, room: { floor: 0, lit: 0, seed: 11 }, front: [{ x: -4, w: 0.9, h: 2.1, door: 'plain' }, { x: 3.4, w: 0.9, h: 2.1, door: 'plain' }, ...[-1.6, 0.4].map((x) => ({ x, y: 1.9, w: 1.1, h: 0.5, hung: false }))] });
  for (const s of [-1, 1]) pediment(p.on(10.4 + s * 6.2, 0, -9.8, (-s * Math.PI) / 2), 3.2, 2.75, 0.8, brown);
  gable(block, { x0: -6.2, x1: 6.2, z0: -6.4, z1: 0, eaves: 2.75, rise: 0.8, look: iron(0.30, 0.31, 0.31, { lit: 120 }), trim: CREAM, over: 0.4, ends: 0.3 });
  p.solid(4.2, 16.6, -13, -6.6, 3.5);
}

function grounds(p) {
  const on = (x, z, turn = 0) => p.on(x, p.ground(x, z), z, turn);
  // Up from the path to the low door: steps in the slope, and rails to hold.
  p.yard([[-33, 27.8], [-33, 26.3], [-18, 25.2], [0.85, 23.9], [0.85, 19.6], [1.7, 14], [1.8, 10], [3.4, 10], [3.3, 14], [2.4, 19.6], [2.4, 25.3], [-18, 26.7]], { y: null, surface: YARD.concrete, soft: 0.4, clear: true });
  for (let i = 0; i < 4; i++) {
    const z = 23 - i * 0.95;
    p.box([0.75, p.ground(1.6, z) - 0.3, z - 0.95], [2.55, p.ground(1.6, z) + 0.12, z], CONCRETE);
  }
  for (const [x, a, b] of [[0.6, 23.4, 19.4], [2.75, 23.4, 19.4], [3.5, 13.4, 10.6]]) {
    const [g, h] = [p.ground(x, a), p.ground(x, b)];
    p.small.tube([[x, g - 0.1, a], [x, g + 0.82, a], [x, g + 0.95, a - 0.15], [x, h + 0.95, b + 0.15], [x, h + 0.82, b], [x, h - 0.1, b]], 0.024, GALVANISED, 6);
  }
  // Beds along the foot of the verandas, edged with bricks.
  for (const [x0, x1, z0, z1] of [[5.3, 19.2, 13.1, 14.9], [-15.6, 0.2, 17.0, 19.2]]) {
    p.yard([[x0, z0], [x1, z0], [x1, z1], [x0, z1]], { y: null, surface: YARD.dirt, soft: 0.5, clear: true });
    for (let x = x0; x < x1; x += 0.27) on(x + 0.12, z1 + 0.05, 0.1 * (chance(x) - 0.5)).small.box([-0.115, -0.08, -0.055], [0.115, 0.05 + 0.02 * chance(x * 3), 0.055], RED);
  }
  for (const [i, x] of spread(7.0, 18.2, 6).entries()) p.plant(x, 13.95, FORM.shrub, 1.5 + 0.7 * chance(i * 7), 6);
  for (const [i, x] of spread(-15.2, -0.6, 11).entries()) p.plant(x, 18.0 + 0.4 * chance(i), FORM.shrub, 1.1 + 0.9 * chance(i * 5), 11);
  for (const x of [-12.4, -10.6, -4.2, 8.2, 12.6, 16.2]) clump(on(x, x < 0 ? 18.7 : 14.5), 0.6, 0.85, cloth(0.05, 0.10, 0.03));
  picnic(on(-13.6, 23.2, 0.15), timber(0.10, 0.085, 0.07), 2.1);

  // The fence above the road, of wire bent into hoops over a board.
  const wire = paint(0.36, 0.37, 0.36);
  const [a, b, z, n] = [-31, 24, 30, 21];
  for (const x of spread(a, b, n + 1)) on(x, z).box([-0.05, -0.2, -0.05], [0.05, 0.98, 0.05], SLEEPER);
  const hoop = [[-0.16, 0.1], ...spread(Math.PI, 0, 9).map((t) => [0.16 * Math.cos(t), 0.78 + 0.17 * Math.sin(t)]), [0.16, 0.1]];
  for (let i = 0; i < n; i++) {
    const [u, v] = [a + ((b - a) * i) / n, a + ((b - a) * (i + 1)) / n];
    const [g, h] = [p.ground(u, z), p.ground(v, z)];
    const at = (x) => g + ((h - g) * (x - u)) / (v - u);
    p.bar([u, g + 0.1, z], [v, h + 0.1, z], 0.03, 0.2, paint(0.16, 0.05, 0.04));
    for (const y of [0.3, 0.55]) p.small.bar([u, g + y, z], [v, h + y, z], 0.01, 0.01, wire);
    for (const x of spread(u + 0.16, v - 0.16, 15)) p.small.tube(hoop.map(([w, y]) => [x + w, at(x) + y, z]), 0.0055, wire, 3);
  }

  // Where the cars pull in: sealed ground, a wall of sleepers above it and white posts below.
  p.yard([[-60, 34], [-55, 17], [-47, 17.4], [-39, 19.8], [-33.2, 23.3], [-33.8, 29], [-33, 37], [-46, 39]], { y: null, surface: YARD.seal, soft: 1, clear: true });
  const wall = [[-46, 17.2], [-42.2, 18.4], [-38.4, 20.0], [-35.6, 21.4], [-32.8, 23.2]];
  for (let i = 0; i + 1 < wall.length; i++) {
    const [[x0, z0], [x1, z1]] = [wall[i], wall[i + 1]];
    const foot = Math.min(p.ground(x0, z0), p.ground(x1, z1));
    for (const y of [0.0, 0.21, 0.42]) p.bar([x0, foot + y, z0], [x1, foot + y, z1], 0.12, 0.2, SLEEPER);
  }
  for (const w of [24.6, 26.2, 27.8, 29.4, 31.0]) on(-33.4, w).box([-0.05, -0.2, -0.05], [0.05, 1.0, 0.05], paint(0.72, 0.72, 0.70));
}
