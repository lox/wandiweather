// The Manchester Unity Hall of 1879: one long brick room behind a painted parapet, with a lower
// floor let into the slope behind it. The front, the north side and the gate were measured from three
// photographs matched to one another and to the surveyed outline. Nothing shows the south side or
// the back, so those are only as plain as the rest.
import {
  DARK, GALVANISED, GUTTER, chance, flatArch, gable, gutter, iron, paint, pediment, sheet, spread, stepped, timber, walls,
} from './joinery.js';
import { YARD } from './ribbons.js';
import { CONCRETE, MATERIAL, skin } from './solid.js';

const BRICK = skin(MATERIAL.masonry, [0.345, 0.128, 0.074], { seed: 30 });
const DEEPER = skin(MATERIAL.masonry, [0.285, 0.090, 0.055], { seed: 74 });
const YELLOW = paint(0.56, 0.425, 0.190);
const RENDER = paint(0.33, 0.140, 0.105);
const ROSE = paint(0.27, 0.075, 0.045);
const GREEN = paint(0.024, 0.082, 0.034);
const RAIL = paint(0.050, 0.112, 0.062);
const GATE = paint(0.17, 0.21, 0.17);
const SASH = paint(0.23, 0.185, 0.125);
const GREY = paint(0.31, 0.32, 0.325);
const ROOF = iron(0.42, 0.435, 0.45, { seed: 100 });
const LOWER = iron(0.33, 0.37, 0.42, { seed: 40, lit: 255 });
const WROUGHT = paint(0.055, 0.070, 0.062);
const NETTING = paint(0.17, 0.18, 0.175);
const MAROON = timber(0.13, 0.035, 0.028);

const HALF = 4.32; // of its width
const DEEP = 19.6;
const EAVES = 4.75;
const RISE = 2.79;
const PORCH = { half: 1.615, deep: 3.1, eaves: 3.35, rise: 1.1 };
const TOP = { spring: 7.1, crown: 7.64, half: 1.44 }; // of the curved middle of the parapet
const ROAD = 8; // where the fence stands

export function hall(at) {
  const p = at.on(0, 0.84, 7.9);
  p.yard([[-9, -1.2], [-9, 3.2], [9, 3.2], [9, -8], [4.3, -8], [4.3, -1.2]], { y: -0.42, climb: [0, 0.13], soft: 2.4, clear: true });
  p.yard([[-14, -8], [-4.3, -8], [-4.3, 3], [7.5, 3], [7.5, 7], [13, 7], [13, 14], [-14, 14]], { y: null, clear: true });
  p.yard([[-0.6, 3.05], [0.6, 3.05], [0.6, 8.1], [1.35, 10.8], [-1.35, 10.8], [-0.6, 8.1]], { y: null, surface: YARD.concrete, soft: 0.2, clear: true });
  body(p);
  parapet(p);
  porch(p.on(0, 0, PORCH.deep));
  below(p);
  terraces(p);
  road(p);
}

function body(p) {
  const room = { blind: [0.032, 0.062, 0.049], lit: 60, seed: 90 };
  const tall = (x) => ({ x, y: 1.27, w: 1.1, h: 2.25, cols: 2, frame: 0.02, deep: 0.11, sill: false });
  const back = (z) => z - DEEP / 2; // along the north wall, from how far behind the front
  const front = [-2.96, 2.96].map(tall);
  const north = [tall(back(4.4)), { x: back(9.7), w: 1.25, h: 2.17, door: 'boarded', frame: 0.02 }, tall(back(15.7))];
  const south = [tall(-back(4.4)), tall(-back(10)), tall(-back(15.7))];
  walls(p, { x0: -HALF, x1: HALF, deep: DEEP, high: EAVES, look: BRICK, foot: 3.2, base: BRICK, corner: null, trim: SASH, leaf: paint(0.20, 0.17, 0.14), room, front, right: north, left: south });
  for (const [q, holes, sill] of [[p, front, YELLOW], [p.on(HALF, 0, -DEEP / 2, -Math.PI / 2), north, SASH], [p.on(-HALF, 0, -DEEP / 2, Math.PI / 2), south, SASH]]) {
    for (const h of holes) {
      flatArch(q, h, 0.36, 0.05, DEEPER);
      if (!h.door) q.box([h.x - h.w / 2 - 0.09, h.y - 0.14, -0.02], [h.x + h.w / 2 + 0.09, h.y, 0.09], sill);
    }
  }
  const ridge = p.on(0, 0, -DEEP / 2, Math.PI / 2); // which runs away from the front
  gable(ridge, { x0: -DEEP / 2, x1: DEEP / 2 - 0.45, z0: -HALF, z1: HALF, eaves: EAVES, rise: RISE, look: ROOF, trim: GREY, over: 0.1, ends: 0.3 });
  pediment(p.on(0, 0, -DEEP, Math.PI), HALF, EAVES, RISE, BRICK);
  p.solid(-HALF, HALF, -DEEP, 0, EAVES + 1);
  for (const s of [-1, 1]) for (const z of [-11.4, -18.6]) p.small.tube([[s * (HALF + 0.12), EAVES - 0.12, z], [s * (HALF + 0.06), EAVES - 0.35, z], [s * (HALF + 0.06), z < -12 ? 1.0 : -0.3, z]], 0.04, GREY, 7);
  p.box([-HALF + 0.05, 4.6, -5.2], [-HALF + 0.75, 7.3, -4.4], BRICK);
  p.box([-HALF, 7.08, -5.26], [-HALF + 0.8, 7.2, -4.34], DEEPER);
  p.box([-HALF + 0.1, 7.3, -5.14], [-HALF + 0.7, 7.42, -4.46], CONCRETE);
}

// The front above the eaves, carried up to hide the roof: a string course, a frieze under a
// moulded cornice, and a curved panel between scrolls with the hall's name on it.
function parapet(p) {
  const course = (y0, y1, proud, look, back = 0.4, ends = proud) => p.box([-HALF - ends, y0, -back], [HALF + ends, y1, proud], look);
  course(EAVES, 5.52, 0, BRICK, 0.7);
  course(5.52, 6.62, 0, BRICK, 0.42);
  course(4.69, 4.9, 0.035, YELLOW, 0.02, 0);
  course(5.52, 5.98, 0.03, YELLOW, 0.02, 0);
  for (const [y0, y1, proud] of [[5.98, 6.05, 0.11], [6.05, 6.13, 0.2], [6.13, 6.24, 0.28], [6.24, 6.29, 0.22]]) course(y0, y1, proud, YELLOW);
  course(6.29, 6.58, 0.012, YELLOW, 0.43, 0.005);
  for (const s of [-1, 1]) p.box([s < 0 ? -HALF - 0.03 : 2.62, 6.58, -0.45], [s < 0 ? -2.62 : HALF + 0.03, 6.62, 0.03], GUTTER);

  const { spring, crown, half } = TOP;
  const r = (half ** 2 + (crown - spring) ** 2) / (2 * (crown - spring));
  const from = Math.atan2(spring - crown + r, half);
  const curve = (k) => spread(from, Math.PI - from, 25).map((t) => [k * Math.cos(t), crown - r + k * Math.sin(t)]);
  p.plate([[-half, 6.29], [half, 6.29], ...curve(r)], -0.3, 0.32, RENDER);
  p.plate([[-half - 0.02, 6.6], [half + 0.02, 6.6], ...curve(r + 0.022)], -0.36, 0.33, GUTTER); // flashing over the top
  p.sign('hall', 0.03, 6.87, 0.035, { wide: 1.2 });
  const scroll = [[1.42, 6.55], [1.42, 7.05], [1.6, 7.05], [1.72, 7.08], [1.83, 7.05], [1.91, 6.97], [1.97, 6.84], [2.06, 6.73], [2.17, 6.69], [2.27, 6.71], [2.35, 6.8], [2.42, 6.88], [2.5, 6.91], [2.59, 6.88], [2.65, 6.8], [2.67, 6.55]];
  const disc = (x, y, k) => spread(0, 2 * Math.PI, 15).slice(1).map((t) => [x + k * Math.cos(t), y + k * Math.sin(t)]);
  for (const s of [-1, 1]) {
    p.plate(scroll.map(([x, y]) => [s * x, y]), -0.24, 0.255, YELLOW);
    for (const [x, y, k] of [[1.73, 6.86, 0.1], [2.5, 6.75, 0.075]]) {
      p.plate(disc(s * x, y, k), 0.01, 0.022, ROSE);
      p.small.plate(disc(s * x, y, k * 0.42), 0.03, 0.02, ROSE);
    }
  }
  // Where the power comes in, and a floodlight.
  p.box([-2.34, 5.29, 0], [-1.94, 5.5, 0.16], YELLOW);
  p.small.box([-2.55, 5.27, 0], [-2.4, 5.38, 0.13], DARK);
}

function porch(p) {
  const { half, deep, eaves, rise } = PORCH;
  const way = { x: 0, w: 1.28, h: 3.3 };
  walls(p, {
    x0: -half, x1: half, deep, high: eaves, look: BRICK, foot: 0.7, base: BRICK, corner: null, trim: GREEN, leaf: GREEN, room: { blind: [0.02, 0.014, 0.018], lit: 0 },
    front: [{ ...way, h: 2.76, door: 'boarded', deep: 0.2, frame: 0.02 }, { ...way, y: 2.8, h: 0.5, hung: false, sill: false, frame: 0.02, deep: 0.2 }],
  });
  flatArch(p, way, 0.34, 0.05, DEEPER);
  pediment(p, half, eaves, rise, BRICK);
  gable(p.on(0, 0, -deep / 2, Math.PI / 2), { x0: -deep / 2, x1: deep / 2, z0: -half, z1: half, eaves, rise, look: ROOF, trim: GREY, over: 0.16, ends: 0.3 });
  p.solid(-half, half, -deep, 0, 4.4);
  stepped(p.on(0, 0, -deep), half, eaves, rise, GUTTER);
  // A downpipe, and the lamp over the door.
  p.tube([[half + 0.2, eaves - 0.2, -deep + 0.1], [half + 0.07, eaves - 0.38, -deep + 0.08], [half + 0.07, -0.4, -deep + 0.08]], 0.035, paint(0.52, 0.51, 0.49), 7);
  p.small.bar([0, 3.28, -0.06], [0, 3.02, -0.06], 0.014, 0.014, DARK);
  p.small.turned(0, -0.06, [[0.09, 2.98], [0.075, 3.0], [0.02, 3.05]], DARK, 10);
  p.lamp([0, 2.95, -0.06], 0.9, 0.035);
}

// The lower floor, which stands out either side towards the back under a low roof, hipped in front.
function below(p) {
  const wide = 3.65;
  const [eave, out, climb] = [0.08, HALF + wide + 0.3, 0.24];
  const top = eave + climb * (out - HALF);
  const look = skin(MATERIAL.masonry, [0.36, 0.17, 0.11], { seed: 120 });
  for (const [s, z] of [[1, -12.95], [-1, -8.4]]) {
    walls(p.on(s * (HALF + wide / 2), -2.2, z), {
      x0: -wide / 2, x1: wide / 2, deep: DEEP + z, high: eave + 2.2, look, foot: 1, base: look, corner: null, trim: SASH, leaf: paint(0.07, 0.065, 0.06), room: { lit: 0, seed: 20 }, shade: { front: 0.7 },
      front: s > 0 ? [{ x: 0.5, w: 1.0, h: 1.98, door: 'boarded' }] : [],
    });
    const [front, hip, back] = [z + 0.3, z + 0.3 - (out - HALF), -DEEP - 0.2];
    const side = [[s * out, eave, front], [s * out, eave, back], [s * HALF, top, back], [s * HALF, top, hip]];
    sheet(p, s > 0 ? side : [side[1], side[0], side[3], side[2]], LOWER);
    const end = [[s * HALF, eave, front], [s * out, eave, front], [s * HALF, top, hip]];
    p.face(s > 0 ? end : [end[1], end[0], end[2]], LOWER);
    const gap = [[s * (HALF + wide), eave, -DEEP], [s * HALF, eave, -DEEP], [s * HALF, top, -DEEP]];
    p.face(s > 0 ? gap : [gap[1], gap[0], gap[2]], look);
    p.tube([[s * out, eave + 0.02, front], [s * HALF, top + 0.02, hip]], 0.05, LOWER, 6);
    gutter(p, [s * (out + 0.04), eave - 0.04, front], [s * (out + 0.04), eave - 0.04, back], GREY);
    gutter(p, [s * HALF, eave - 0.04, front + 0.04], [s * out, eave - 0.04, front + 0.04], GREY);
    p.solid(Math.min(s * HALF, s * (HALF + wide)), Math.max(s * HALF, s * (HALF + wide)), -DEEP, z, top);
  }
}

// Concrete either side at the level of the hall's floor: a ramp to the north door, held up by a
// wall, and a slab to the south with an iron rail at its edge.
function terraces(p) {
  const [a, b, c] = [HALF, 6.05, 6.25];
  const ramp = [[0.9, -0.36], [-8.6, -0.1], [-12.9, -0.06]];
  ramp.slice(1).forEach(([z1, y1], i) => {
    const [z0, y0] = ramp[i];
    p.face([[a, y0, z0], [b, y0, z0], [b, y1, z1], [a, y1, z1]], CONCRETE, { ao: 0.85 });
    p.face([[b, y1, z1], [b, y0, z0], [b, y0 + 0.07, z0], [b, y1 + 0.07, z1]], CONCRETE);
    p.face([[b, y0 + 0.07, z0], [c, y0 + 0.07, z0], [c, y1 + 0.07, z1], [b, y1 + 0.07, z1]], CONCRETE);
    p.face([[c, -2.6, z0], [c, -2.6, z1], [c, y1 + 0.07, z1], [c, y0 + 0.07, z0]], CONCRETE, { ao: [0.5, 0.5, 0.95, 0.95] });
    p.floor([(a + b) / 2, y0, z0], [(a + b) / 2, y1, z1], 0.85);
  });
  p.box([b, -1.2, 0.9], [c, -0.29, 1.5], CONCRETE);
  p.face([[a, -1.2, 0.9], [b, -1.2, 0.9], [b, -0.36, 0.9], [a, -0.36, 0.9]], CONCRETE);
  const level = (z) => (z > -8.6 ? -0.36 + ((0.9 - z) / 9.5) * 0.26 : -0.08) + 0.07;
  const posts = [...spread(0.4, -12.75, 7).map((z) => [b + 0.1, level(z), z]), [a + 0.35, level(-12.75), -12.75]];
  for (const [x, y, z] of posts) p.tube([[x, y - 0.1, z], [x, y + 0.92, z]], 0.024, GALVANISED, 7);
  for (const h of [0.92, 0.48]) p.tube(posts.map(([x, y, z]) => [x, y + h, z]), 0.022, GALVANISED, 7);

  const slab = [-10.4, -HALF, -6.3, -0.3];
  p.box([slab[0], -1.9, slab[2]], [slab[1], -0.1, slab[3]], CONCRETE);
  p.floor([slab[0], -0.1, -3.3], [slab[1], -0.1, -3.3], 3);
  const n = 12;
  const at = (i, y) => [slab[0] + 0.05 + ((slab[1] - slab[0] - 0.1) * i) / n, y - 0.1, slab[2] + 0.06];
  for (let i = 0; i <= n; i += 3) p.box([at(i, 0)[0] - 0.02, -0.12, slab[2] + 0.04], [at(i, 0)[0] + 0.02, 0.93, slab[2] + 0.08], WROUGHT);
  for (const y of [1.0, 0.5]) p.bar(at(0, y), at(n, y), 0.03, 0.025, WROUGHT);
  for (let i = 0; i < n; i++) p.small.tube(spread(0, 1, 9).map((t) => at(i + t, 0.97 - 1.7 * t * (1 - t))), 0.009, WROUGHT, 4);
  for (let i = 0; i < 2 * n; i++) p.small.bar(at(i / 2, 0), at(i / 2, i % 2 ? 0.55 : 0.97), 0.012, 0.012, WROUGHT, [0, 0, 1]);

  // Bricks laid under the north window, and a seat on them.
  p.face([[PORCH.half, -0.17, 1.8], [HALF, -0.17, 1.8], [HALF, -0.4, 0.02], [PORCH.half, -0.4, 0.02]], DEEPER, { ao: 0.75 });
  const seat = p.on(2.95, -0.18, 1.35);
  seat.box([-1.2, 0.41, -0.06], [1.2, 0.46, 0.34], MAROON);
  seat.box([-1.2, 0.62, -0.16], [1.2, 0.93, -0.12], MAROON);
  for (const x of [-0.9, 0.9]) {
    seat.bar([x, 0, -0.18], [x, 0.41, 0.06], 0.07, 0.1, MAROON, [0, 0, 1]);
    seat.bar([x, 0, 0.36], [x, 0.41, 0.2], 0.07, 0.1, MAROON, [0, 0, 1]);
    seat.bar([x, 0.36, -0.02], [x, 0.93, -0.1], 0.07, 0.06, MAROON, [0, 0, 1]);
  }
}

// A pier of flat stones of every size, bedded in mortar and leaning in towards a rounded top.
function pier(p, x, z, high = 1.17) {
  const q = p.on(x, p.ground(x, z) - 0.06, z);
  const half = (y) => 0.445 - 0.085 * (y / high) - 0.13 * Math.max(0, (y / high - 0.88) / 0.12) ** 2;
  const mortar = skin(MATERIAL.concrete, [0.235, 0.185, 0.125]);
  for (const y of spread(0, high * 7 / 8, 8)) {
    const w = half(y + high / 16) - 0.022;
    q.box([-w, y, -w], [w, y + high / 8, w], mortar, 0.62);
  }
  const colour = (k) => {
    const [a, b] = [chance(k), chance(k * 1.7 + 3)];
    const of = b < 0.13 ? [0.40, 0.215, 0.095] : b < 0.22 ? [0.205, 0.125, 0.095] : b < 0.34 ? [0.33, 0.295, 0.235] : [0.47, 0.355, 0.215];
    return skin(MATERIAL.concrete, of.map((v) => v * (0.72 + 0.42 * a)));
  };
  // One stone: a rough outline that its face stands out from, with its corners knocked off.
  const stone = (face, u0, u1, v0, v1, back, k) => {
    const [w, h] = [u1 - u0, v1 - v0];
    const cut = (i) => (0.12 + 0.3 * chance(k + i * 1.3)) * Math.min(w * 0.5, h);
    const rim = [[u0 + cut(0), v0], [u1 - cut(1), v0], [u1, v0 + cut(2)], [u1, v1 - cut(3)], [u1 - cut(4), v1], [u0 + cut(5), v1], [u0, v1 - cut(6)], [u0, v0 + cut(7)]];
    const [mu, mv, proud, tip] = [(u0 + u1) / 2, (v0 + v1) / 2, 0.012 + 0.026 * chance(k * 2.3), (chance(k * 4.1) - 0.5) * 0.12];
    const front = rim.map(([u, v]) => [mu + (u - mu) * (1 - 0.022 / w), mv + (v - mv) * (1 - 0.022 / h), back + proud + (v - mv) * tip]);
    const look = colour(k);
    face.face(front, look, { ao: 0.96 });
    rim.forEach(([u, v], i) => {
      const j = (i + 1) % rim.length;
      face.face([[u, v, back - 0.03], [...rim[j], back - 0.03], front[j], front[i]], look, { ao: [0.45, 0.45, 0.85, 0.85] });
    });
  };
  for (let side = 0; side < 4; side++) {
    const face = q.small.on(0, 0, 0, (side * Math.PI) / 2);
    for (let y = 0.01, k = 100 * side + 10 * x; y < high - 0.05; k += 17) {
      const tall = Math.min(high - y, 0.06 + 0.085 * chance(k * 3.3) ** 1.5);
      const w = half(y + tall / 2) + 0.012;
      for (let u = -w, i = 1; u < w - 0.01; i++) {
        let next = u + 0.1 + 0.27 * chance(k * 7.1 + i);
        if (next > w - 0.08) next = w;
        const split = tall > 0.1 && chance(k * 5.7 + i) < 0.45 ? y + tall * (0.4 + 0.2 * chance(k + i)) : 0;
        const parts = split ? [[y, split], [split, y + tall]] : [[y, y + tall]];
        parts.forEach(([v0, v1], j) => stone(face, u + 0.005, next - 0.005, v0 + 0.004, v1 - 0.004, half((v0 + v1) / 2), k * 11 + i * 3 + j));
        u = next;
      }
      y += tall;
    }
  }
  const top = half(high * 0.97) * Math.SQRT2;
  q.on(0, 0, 0, Math.PI / 4).turned(0, 0, [[top * 1.05, high - 0.12], [top * 1.04, high - 0.05], [top * 0.94, high + 0.015], [top * 0.74, high + 0.06], [top * 0.4, high + 0.09], [0.001, high + 0.1]], skin(MATERIAL.concrete, [0.42, 0.345, 0.235]), 4);
  p.solid(x - 0.45, x + 0.45, z - 0.45, z + 0.45, q.origin[1] - p.origin[1] + high);
  return q;
}

// What stands along the road: two piers with a gate between, green rails and netting, and a flagpole.
function road(p) {
  const at = (x, y) => [x, p.ground(x, ROAD) + y, ROAD];
  pier(p, -1.98, ROAD);
  pier(p, 1.53, ROAD).small.box([-0.14, 0.82, 0.36], [0.14, 0.91, 0.425], DARK); // with a plate on it
  for (const xs of [[1.95, 2.35, 4.6, 7.2, 9.8, 12.4], [-11, -8.4, -5.5, -2.75, -2.4]]) {
    xs.forEach((x, i) => {
      if (i !== (xs[0] > 0 ? 0 : 4)) p.bar(at(x, -0.3), at(x, 0.98), 0.075, 0.075, RAIL, [0, 0, 1]);
      if (!i) return;
      const u = xs[i - 1];
      for (const [y, w, d] of [[0.9, 0.07, 0.08], [0.24, 0.05, 0.06], [0.06, 0.05, 0.17]]) p.bar(at(u, y), at(x, y), w, d, RAIL);
      const mesh = p.small;
      for (const y of spread(0.34, 0.8, 5)) mesh.bar(at(u, y), at(x, y), 0.004, 0.004, NETTING);
      for (const v of spread(u, x, Math.max(2, Math.round((x - u) / 0.13)))) mesh.bar(at(v, 0.26), at(v, 0.88), 0.004, 0.004, NETTING, [0, 0, 1]);
    });
  }
  // Iron bars either side of the gate, which has scrolls over it.
  for (const x of [-1.5, -0.47, 0.5, 1.06]) p.bar(at(x, -0.2), at(x, x === -1.5 ? 1.2 : 1.05), x === -1.5 ? 0.06 : 0.035, 0.035, x === -1.5 ? RAIL : GATE, [0, 0, 1]);
  for (const [u, x] of [[-1.5, -0.47], [-0.45, 0.48], [0.5, 1.06]]) {
    for (const y of [0.12, 0.98]) p.bar(at(u, y), at(x, y), 0.028, 0.02, GATE);
    for (const v of spread(u, x, Math.round((x - u) / 0.12) + 1).slice(1, -1)) p.small.bar(at(v, 0.04), at(v, 1.0), 0.014, 0.014, GATE, [0, 0, 1]);
  }
  for (const s of [-1, 1]) {
    p.small.tube(spread(0, 1, 11).map((t) => at(0.015 + s * 0.46 * (1 - t), 0.98 + 0.24 * Math.sin((t * Math.PI) / 2))), 0.009, GATE, 5);
    p.small.tube(spread(0, 1, 15).map((t) => at(0.015 + s * (0.21 + 0.09 * (1 - 0.6 * t) * Math.cos(7.5 * t)), 1.06 + 0.075 * (1 - 0.6 * t) * Math.sin(7.5 * t))), 0.007, GATE, 4);
  }
  const foot = p.ground(1.56, ROAD - 0.55);
  p.tube([[1.56, foot - 0.1, ROAD - 0.55, 0.05], [1.56, foot + 4.9, ROAD - 0.55, 0.045], [1.56, foot + 4.95, ROAD - 0.55, 0.032], [1.56, foot + 8.2, ROAD - 0.55, 0.026]], 0.05, GALVANISED, 9);
  p.small.turned(1.56, ROAD - 0.55, [[0.001, foot + 8.18], [0.05, foot + 8.23], [0.001, foot + 8.28]], GALVANISED, 8);
}
