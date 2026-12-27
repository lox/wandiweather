// Parts for building the landmarks: somewhere to build from, and the walls, windows,
// roofs, posts, seats and signs to put there. Runs in the worker.
import { earcut } from './earcut.js';
import { CONCRETE, MATERIAL, TIMBER, skin } from './solid.js';

export const paint = (r, g, b, more) => skin(MATERIAL.trim, [r, g, b], more);
export const timber = (r, g, b, more) => skin(MATERIAL.timber, [r, g, b], more);
export const iron = (r, g, b, more) => skin(MATERIAL.iron, [r, g, b], more);
export const cloth = (r, g, b) => skin(MATERIAL.cloth, [r, g, b]);
// Timber not sawn into boards. weathered is how far it has gone grey all over, from 0 to 1.
export const log = (r, g, b, seed, weathered = 0) => timber(r, g, b, { opening: 1, span: [1, 0], seed, lit: Math.round(255 * weathered) });
export const GALVANISED = skin(MATERIAL.steel, [0.40, 0.41, 0.41]);
export const MESH = skin(MATERIAL.mesh, [0.40, 0.41, 0.41]);
export const GUTTER = paint(0.36, 0.375, 0.38);
// What has become of old iron's paint, as the span of its skin: it flakes off, or lichen grows over it, the more so the smaller the number.
export const FLAKING = (rare) => [2, rare];
export const LICHENED = (rare) => [3, rare];
export const DARK = paint(0.035, 0.035, 0.036);
const SOFFIT = timber(0.075, 0.066, 0.056);
const BULB = skin(MATERIAL.lamp, [0.75, 0.70, 0.58]);

const add = (a, b, k = 1) => [a[0] + b[0] * k, a[1] + b[1] * k, a[2] + b[2] * k];
const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const unit = (a) => {
  const l = Math.hypot(...a) || 1;
  return a.map((v) => v / l);
};
const lerp3 = (a, b, t) => a.map((v, i) => v + (b[i] - v) * t);
// A number from 0 to 1 that is always the same for the same k.
export const chance = (k) => {
  const v = Math.sin(k * 127.1 + 11.7) * 43758.5453;
  return v - Math.floor(v);
};
export const spread = (from, to, count) => Array.from({ length: count }, (_, i) => from + ((to - from) * i) / Math.max(1, count - 1));

// Somewhere to build from. Points are metres to the right as seen from in front, up,
// and out towards whoever is looking. Corners go anticlockwise as seen from outside.
export class Place {
  // site holds the two meshes a landmark is built in, coarse for what shows from afar and
  // fine for what does not, and what else it leaves in the scene. facing is a compass bearing,
  // and open the share of the sky's light that reaches what is built here.
  constructor(site, origin, facing, { m = site.coarse, open = 1 } = {}) {
    Object.assign(this, { site, origin, facing, m, open });
    this.right = [-Math.cos(facing), 0, -Math.sin(facing)];
    this.out = [Math.sin(facing), 0, -Math.cos(facing)];
  }

  // The same place, for things too small to see from far away.
  get small() {
    return new Place(this.site, this.origin, this.facing, { m: this.site.fine, open: this.open });
  }

  // The same place with only so much of its light, as under a roof.
  shaded(share) {
    return new Place(this.site, this.origin, this.facing, { m: this.m, open: this.open * share });
  }

  // Another place, some way off and turned clockwise by so many radians.
  on(x = 0, y = 0, z = 0, turn = 0) {
    return new Place(this.site, this.at([x, y, z]), this.facing + turn, this);
  }

  to([x, y, z]) {
    return [this.right[0] * x + this.out[0] * z, y, this.right[2] * x + this.out[2] * z];
  }

  at(p) {
    return add(this.origin, this.to(p));
  }

  // How high the ground stands here against this place's floor, as roads, creeks and the yards
  // laid so far have left it.
  ground(x, z) {
    const [u, , v] = this.at([x, 0, z]);
    return this.site.ground(u, v).y - this.origin[1];
  }

  // Ground levelled within an outline [[x, z], ...], at y and climbing by so much a metre to
  // the right and outwards, or as it lies if y is null. surface is one of YARD in ribbons.js.
  yard(outline, { y = -0.05, climb = [0, 0], surface, soft = 2, clear = false } = {}) {
    const [a, b] = [0, 2].map((k) => climb[0] * this.right[k] + climb[1] * this.out[k]);
    const [x, , z] = this.origin;
    this.site.yards.push({ ring: outline.flatMap(([u, v]) => { const q = this.at([u, 0, v]); return [q[0], q[2]]; }), plane: y === null ? null : [this.origin[1] + y - a * x - b * z, a, b], soft, surface, clear });
  }

  // A shrub or a tree: a form from forest.js, its height, and its crown in twentieths of that.
  plant(x, z, form, height, crown = 8) {
    const [u, , v] = this.at([x, 0, z]);
    this.site.plants.push([u, v, height, form, crown, true]);
  }

  // A boulder: how big it is across the middle, a seed for its shape, and the height of any
  // water it stands in. It is half sunk in the ground unless the height of its middle is given.
  stone(x, z, size, seed, { middle = this.ground(x, z) + 0.35 * size, water = -1000 } = {}) {
    this.site.stones.push([...this.at([x, middle, z]), size, this.origin[1] + water, seed]);
  }

  // A flat face. Its texture runs from the first corner towards the second.
  face(points, look, { ao = 1, uv } = {}) {
    const along = unit(sub(points[1], points[0]));
    const n = unit(points.reduce((sum, q, i) => add(sum, cross(sub(q, points[0]), sub(points[(i + 1) % points.length], points[0]))), [0, 0, 0]));
    const up = cross(n, along);
    this.m.face(points.map((p) => this.at(p)), this.to(n), uv || points.map((p) => [dot(sub(p, points[0]), along), dot(sub(p, points[0]), up)]), look, Array.isArray(ao) ? ao.map((k) => k * this.open) : ao * this.open);
  }

  // A block between two opposite corners. Timber has its grain along the longest side.
  box([x0, y0, z0], [x1, y1, z1], look, ao = 1) {
    const size = [x1 - x0, y1 - y0, z1 - z0];
    const long = size.indexOf(Math.max(...size));
    const grain = look.material === MATERIAL.timber || look.material === MATERIAL.trim;
    for (const [axis, points] of [
      [0, [[x0, y0, z1], [x1, y0, z1], [x1, y1, z1], [x0, y1, z1]]], [0, [[x1, y0, z0], [x0, y0, z0], [x0, y1, z0], [x1, y1, z0]]],
      [2, [[x1, y0, z1], [x1, y0, z0], [x1, y1, z0], [x1, y1, z1]]], [2, [[x0, y0, z0], [x0, y0, z1], [x0, y1, z1], [x0, y1, z0]]],
      [0, [[x0, y1, z1], [x1, y1, z1], [x1, y1, z0], [x0, y1, z0]]], [0, [[x0, y0, z0], [x1, y0, z0], [x1, y0, z1], [x0, y0, z1]]],
    ]) this.face(grain && axis !== long ? [...points.slice(1), points[0]] : points, look, { ao });
  }

  // A straight bar from a to b, w wide and d deep, with its ends closed.
  bar(a, b, w, d, look, up = [0, 1, 0]) {
    const f = unit(sub(b, a));
    const s = unit(cross(f, Math.abs(dot(f, up)) > 0.98 ? [0, 0, 1] : up));
    const u = cross(s, f);
    const at = (p, i, j) => add(add(p, s, (i * w) / 2), u, (j * d) / 2);
    for (const [i, j, k, l] of [[1, -1, 1, 1], [-1, 1, -1, -1], [1, 1, -1, 1], [-1, -1, 1, -1]]) this.face([at(a, i, j), at(b, i, j), at(b, k, l), at(a, k, l)], look);
    this.face([at(a, 1, -1), at(a, 1, 1), at(a, -1, 1), at(a, -1, -1)], look);
    this.face([at(b, -1, -1), at(b, -1, 1), at(b, 1, 1), at(b, 1, -1)], look);
  }

  // A round bar through points [x, y, z] or [x, y, z, radius].
  tube(points, r, look, sides = 8, ao = 1) {
    let side = null;
    let along = 0;
    const first = this.m.n;
    points.forEach((p, i) => {
      const f = unit(sub(points[Math.min(points.length - 1, i + 1)], points[Math.max(0, i - 1)]));
      side = unit(cross(f, side ? cross(side, f) : Math.abs(f[1]) > 0.9 ? [1, 0, 0] : [0, 1, 0]));
      const other = cross(f, side);
      if (i) along += Math.hypot(...sub(p.slice(0, 3), points[i - 1].slice(0, 3)));
      for (let k = 0; k <= sides; k++) {
        const t = (k / sides) * 2 * Math.PI;
        const n = add(side.map((v) => v * Math.cos(t)), other, Math.sin(t));
        this.m.vertex(this.at(add(p, n, p[3] ?? r)), this.to(n), ao * this.open, [along, t * (p[3] ?? r)], look);
      }
    });
    for (let i = 0; i + 1 < points.length; i++) {
      for (let k = 0; k < sides; k++) {
        const a = first + i * (sides + 1) + k;
        this.m.index.push(a, a + 1, a + sides + 1, a + 1, a + sides + 2, a + sides + 1);
      }
    }
    for (const [p, way] of [[points[0], -1], [points[points.length - 1], 1]]) {
      const f = unit(sub(...(way < 0 ? [points[0], points[1]] : [p, points[points.length - 2]])));
      const a = unit(cross(f, Math.abs(f[1]) > 0.9 ? [1, 0, 0] : [0, 1, 0]));
      const b = cross(f, a);
      const ring = Array.from({ length: sides }, (_, k) => add(add(p, a, Math.cos((k / sides) * 6.28319) * (p[3] ?? r)), b, Math.sin((k / sides) * 6.28319) * (p[3] ?? r)));
      this.face(ring, look, { ao, uv: ring.map((q) => [dot(q, a), dot(q, b)]) });
    }
  }

  // A shape turned about an upright through x and z, from its outline [[radius, height], ...], bottom first.
  turned(x, z, outline, look, sides = 16, ao = 1) {
    const at = ([r, y], k) => [x + Math.cos((k / sides) * 6.28319) * r, y, z - Math.sin((k / sides) * 6.28319) * r];
    for (let i = 0; i + 1 < outline.length; i++) {
      const [a, b] = [outline[i], outline[i + 1]];
      const l = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
      const [rise, over] = [(b[1] - a[1]) / l, (a[0] - b[0]) / l];
      const first = this.m.n;
      for (let k = 0; k <= sides; k++) {
        const t = (k / sides) * 6.28319;
        const n = this.to([Math.cos(t) * rise, over, -Math.sin(t) * rise]);
        for (const q of [a, b]) this.m.vertex(this.at(at(q, k)), n, ao * this.open, [t * Math.max(a[0], b[0]), q === a ? 0 : l], look);
        if (k) this.m.index.push(first + 2 * k - 2, first + 2 * k, first + 2 * k - 1, first + 2 * k, first + 2 * k + 1, first + 2 * k - 1);
      }
    }
  }

  // A flat shape [[x, y], ...] cut from board, its back at z and its front thick in front of
  // that. The grain runs across it, or up it if upright.
  plate(outline, z, thick, look, { ao = 1, upright = false } = {}) {
    const area = outline.reduce((s, [x, y], i) => s + x * outline[(i + 1) % outline.length][1] - outline[(i + 1) % outline.length][0] * y, 0);
    const ring = area > 0 ? outline : [...outline].reverse();
    const fill = earcut(ring.flat());
    for (const [depth, way] of [[z + thick, 1], [z, -1]]) {
      const first = this.m.n;
      for (const [x, y] of ring) this.m.vertex(this.at([x, y, depth]), this.to([0, 0, way]), ao * this.open, upright ? [y, x] : [x, y], look);
      for (let i = 0; i < fill.length; i += 3) this.m.index.push(first + fill[i], first + fill[i + (way > 0 ? 1 : 2)], first + fill[i + (way > 0 ? 2 : 1)]);
    }
    ring.forEach(([x, y], i) => {
      const [u, v] = ring[(i + 1) % ring.length];
      this.face(upright ? [[x, y, z], [u, v, z], [u, v, z + thick], [x, y, z + thick]] : [[x, y, z + thick], [x, y, z], [u, v, z], [u, v, z + thick]], look, { ao });
    });
  }

  // A sign from the sheet, its middle at a point on this place's front. back is the colour of
  // its other side, if that can be seen, and roll turns it anticlockwise by so many radians.
  sign(name, x, y, z = 0.03, { wide, tint = [1, 1, 1], back, roll = 0 } = {}) {
    const { at, size } = this.site.signs;
    const [px, py, pw, ph, w, h] = at[name];
    const k = (wide ?? w) / w;
    const [u0, u1, v0, v1] = [px / size[0], (px + pw) / size[0], py / size[1], (py + ph) / size[1]];
    const uv = [[u0, v1], [u1, v1], [u1, v0], [u0, v0]];
    const [a, b] = [(w * k) / 2, (h * k) / 2];
    const [c, s] = [Math.cos(roll), Math.sin(roll)];
    this.face([[-a, -b], [a, -b], [a, b], [-a, b]].map(([u, v]) => [x + u * c - v * s, y + u * s + v * c, z]), skin(MATERIAL.sign, tint), { uv });
    if (back) this.face([[x + a, y - b, z - 0.004], [x - a, y - b, z - 0.004], [x - a, y + b, z - 0.004], [x + a, y + b, z - 0.004]], skin(MATERIAL.sign, back, { opening: 1, span: [1, 0] }), { uv: [uv[1], uv[0], uv[3], uv[2]] });
  }

  // A lamp, which lights what is around it at night.
  lamp(p, strength = 1, r = 0.035) {
    this.site.lamps.push([...this.at(p), strength]);
    if (r) this.turned(p[0], p[2], [-90, -45, 0, 45, 90].map((a) => [r * Math.cos((a * Math.PI) / 180) + 0.001, p[1] + r * Math.sin((a * Math.PI) / 180)]), BULB, 8);
  }

  // A floor to stand on: from one end to the other along the middle, and half its width.
  floor(a, b, half) {
    this.site.decks.push(...this.at(a), ...this.at(b), half);
  }

  // A flat piece of roof, which no name is drawn across. It is kept in pieces of four corners.
  roof(points) {
    const last = points.length - 1;
    for (let i = 1; i < last; i += 2) this.site.roofs.push(...[0, i, i + 1, Math.min(i + 2, last)].flatMap((k) => this.at(points[k])));
  }

  // A block nobody can walk through, up to a height.
  solid(x0, x1, z0, z1, top) {
    const [x, y, z] = this.at([(x0 + x1) / 2, top, (z0 + z1) / 2]);
    this.site.footprints.push(x, z, (x1 - x0) / 2, (z1 - z0) / 2, Math.PI - this.facing, y);
  }
}

// A flat wall at this place's front with holes for its doors and windows, each { x, y, w, h }
// from the middle of its foot. ao(x, y) is how open the wall is there.
export function wall(p, { x0, x1, low = 0, high, holes = [], look, ao = () => 1 }) {
  const cuts = (list, a, b) => [...new Set([a, b, ...list.filter((v) => v > a && v < b)])].sort((u, v) => u - v);
  const xs = cuts([...holes.flatMap((h) => [h.x - h.w / 2, h.x + h.w / 2]), ...spread(x0, x1, Math.round((x1 - x0) / 3) + 1)], x0, x1);
  const ys = cuts(holes.flatMap((h) => [h.y, h.y + h.h]), low, high);
  for (let i = 0; i + 1 < xs.length; i++) {
    for (let j = 0; j + 1 < ys.length; j++) {
      const [x, y] = [(xs[i] + xs[i + 1]) / 2, (ys[j] + ys[j + 1]) / 2];
      if (holes.some((h) => Math.abs(x - h.x) < h.w / 2 && y > h.y && y < h.y + h.h)) continue;
      const points = [[xs[i], ys[j]], [xs[i + 1], ys[j]], [xs[i + 1], ys[j + 1]], [xs[i], ys[j + 1]]];
      p.face(points.map(([u, v]) => [u, v, 0]), look, { ao: points.map(([u, v]) => ao(u, v)), uv: points.map(([u, v]) => [u - x0, v - low]) });
    }
  }
}

// The four sides of a hole, set back into the wall.
function reveal(p, { x, y, w, h }, deep, look) {
  const [a, b, c, d] = [x - w / 2, x + w / 2, y, y + h];
  for (const [from, to] of [[[a, c], [b, c]], [[b, c], [b, d]], [[b, d], [a, d]], [[a, d], [a, c]]]) {
    p.face([[from[0], from[1], 0], [to[0], to[1], 0], [to[0], to[1], -deep], [from[0], from[1], -deep]], look, { ao: [0.8, 0.8, 0.5, 0.5] });
  }
}

// A flat ring of boards about a hole, wide out from its edge and standing proud of z.
function surround(p, { x, y, w, h }, wide, z, proud, look, foot = true) {
  const [a, b, c, d] = [x - w / 2, x + w / 2, y, y + h];
  p.box([a - wide, foot ? c - wide : c, z], [a, d + wide, z + proud], look);
  p.box([b, foot ? c - wide : c, z], [b + wide, d + wide, z + proud], look);
  p.box([a, d, z], [b, d + wide, z + proud], look);
  if (foot) p.box([a, c - wide, z], [b, c, z + proud], look);
}

// Glass, and the room behind it, so wide and high with this pane somewhere along it, or a blind
// drawn down behind it if it has the colour of one.
export function glass(p, { x, y, w, h }, z, { floor = 0, wide = 4, high = 2.7, lit = 150, seed = 100, blind } = {}) {
  const spare = Math.max(0.01, wide - w);
  const left = x - w / 2 - ((((x * 1.7 + seed) % spare) + spare) % spare);
  const look = skin(MATERIAL.glass, blind || [1, 1, 1], { lit, seed, opening: blind ? 1 : 0, span: [wide, high] });
  const points = [[x - w / 2, y], [x + w / 2, y], [x + w / 2, y + h], [x - w / 2, y + h]];
  p.face(points.map(([u, v]) => [u, v, z]), look, { uv: points.map(([u, v]) => [u - left, v - floor]) });
}

// A window: its frame, two sashes if it is hung, bars across the panes, and a sill.
export function pane(p, hole, { trim, sash = trim, hung = true, cols = 1, rows = 1, deep = 0.09, frame = 0.09, sill = true, room } = {}) {
  const { x, y, w, h } = hole;
  const q = p.small;
  reveal(p, hole, deep + 0.02, sash);
  surround(p, hole, frame, 0, 0.022, trim, !sill);
  if (sill) p.box([x - w / 2 - frame - 0.03, y - 0.07, -0.01], [x + w / 2 + frame + 0.03, y, 0.075], trim);
  const leaves = hung ? [[y, h / 2 + 0.02, -deep], [y + h / 2 - 0.02, h / 2 + 0.02, -deep + 0.035]] : [[y, h, -deep]];
  for (const [low, tall, z] of leaves) {
    const part = { x, y: low + 0.05, w: w - 0.1, h: tall - 0.1 };
    surround(q, part, 0.05, z, 0.035, sash);
    for (let i = 1; i < cols; i++) q.box([x - w / 2 + (w * i) / cols - 0.011, low + 0.05, z], [x - w / 2 + (w * i) / cols + 0.011, low + tall - 0.05, z + 0.03], sash);
    for (let j = 1; j < rows; j++) q.box([x - w / 2 + 0.05, low + (tall * j) / rows - 0.011, z], [x + w / 2 - 0.05, low + (tall * j) / rows + 0.011, z + 0.03], sash);
    glass(p, part, z + 0.012, room);
  }
}

// Bricks stood on end over an opening, fanning out towards the top.
export function flatArch(p, { x, y = 0, w, h }, high, splay, look) {
  const at = (t, u, z) => [x + (t - 0.5) * (w + 2 * splay * u), y + h + high * u, z];
  const n = Math.round((w + splay) / 0.088);
  p.face([at(0, 0, 0.006), at(1, 0, 0.006), at(1, 1, 0.006), at(0, 1, 0.006)], paint(...look.colour.map((c, i) => 0.55 * c + 0.45 * [0.33, 0.275, 0.205][i])));
  for (let i = 0; i < n; i++) {
    const k = 0.78 + 0.44 * chance(x * 7 + i);
    const [a, b] = [(i + 0.07) / n, (i + 0.93) / n];
    p.small.face([at(a, 0.02, 0.014), at(b, 0.02, 0.014), at(b, 0.99, 0.014), at(a, 0.99, 0.014)], { ...look, colour: look.colour.map((c) => c * k) }, { ao: 0.95 });
  }
}

// A door of one leaf or two: panelled, glazed, boarded or plain.
export function door(p, { x, y = 0, w, h }, { trim, look, kind = 'panelled', leaves = 1, deep = 0.1, frame = 0.1, room } = {}) {
  const q = p.small;
  const hole = { x, y, w, h };
  reveal(p, hole, deep, trim);
  surround(p, hole, frame, 0, 0.025, trim, false);
  const each = w / leaves;
  for (let i = 0; i < leaves; i++) {
    const [a, b] = [x - w / 2 + i * each + 0.01, x - w / 2 + (i + 1) * each - 0.01];
    const z = -deep;
    if (kind === 'boarded') {
      p.face([[b, y, z], [b, y + h, z], [a, y + h, z], [a, y, z]], { ...look, material: MATERIAL.timber });
      for (const v of [0.22, 0.78]) q.box([a + 0.04, y + h * v - 0.06, z], [b - 0.04, y + h * v + 0.06, z + 0.02], look);
    } else {
      p.face([[b, y, z], [b, y + h, z], [a, y + h, z], [a, y, z]], look, { ao: 0.75 });
      if (kind === 'plain') continue;
      const mid = (a + b) / 2;
      const tiers = kind === 'glazed' ? [[0.95, h - 0.14]] : [[0.24, 0.78], [0.98, h - 0.14]];
      for (const u of [a, b - 0.11]) q.box([u, y, z], [u + 0.11, y + h, z + 0.028], look);
      for (const [v0, v1] of [[0, tiers[0][0]], ...tiers.slice(1).map((t, k) => [tiers[k][1], t[0]]), [h - 0.14, h]]) q.box([a + 0.11, y + v0, z], [b - 0.11, y + v1, z + 0.028], look);
      if (kind === 'glazed') glass(p, { x: mid, y: y + 0.95, w: b - a - 0.22, h: h - 1.09 }, z + 0.014, room);
      else q.box([mid - 0.05, y, z], [mid + 0.05, y + h, z + 0.026], look);
    }
    const hand = i ? a + 0.055 : b - 0.055;
    q.turned(hand, z + 0.05, [[0.001, y + 0.99], [0.028, y + 1.01], [0.028, y + 1.03], [0.001, y + 1.05]], GUTTER, 6);
  }
}

// Four walls round a rectangle, as far across as x0 to x1 and back from this place to -deep, and
// what is let into each: { x, y, w, h } and how it is glazed or hung, for pane or for door.
// dado is a lower band of something else, { high, look, cap }, and foot how far a base goes down.
export function walls(p, { x0, x1, deep, high, look, dado, foot = 0, base = CONCRETE, trim, sash, leaf, room, corner = trim, front = [], right = [], back = [], left = [], shade = {} }) {
  const [mid, half] = [(x0 + x1) / 2, (x1 - x0) / 2];
  for (const [side, openings, x, z, turn, wide] of [['front', front, mid, 0, 0, half], ['right', right, x1, -deep / 2, -Math.PI / 2, deep / 2], ['back', back, mid, -deep, Math.PI, half], ['left', left, x0, -deep / 2, Math.PI / 2, deep / 2]]) {
    const q = p.on(x, 0, z, turn).shaded(shade[side] ?? 1);
    const holes = openings.map((o) => ({ y: 0, ...o }));
    const across = { x0: -wide, x1: wide, holes };
    const ao = (u, v) => 0.72 + 0.28 * Math.min(1, v / 1.5);
    if (dado) {
      wall(q, { ...across, high: dado.high, look: dado.look, ao });
      wall(q, { ...across, low: dado.high, high, look, ao });
      for (const [a, b] of gaps(-wide, wide, holes.filter((h) => h.y < dado.high && h.y + h.h > dado.high))) q.box([a, dado.high - 0.03, 0], [b, dado.high + 0.03, 0.03], dado.cap || trim);
    } else wall(q, { ...across, high, look, ao });
    if (foot) q.face([[-wide, -foot, 0], [wide, -foot, 0], [wide, 0, 0], [-wide, 0, 0]], base, { ao: [0.45, 0.45, 0.7, 0.7] });
    for (const o of holes) (o.door ? door : pane)(q, o, { trim, sash, look: leaf, room, ...o, kind: o.door });
    if (corner && deep / 2 !== wide) for (const e of [-1, 1]) q.box([e * wide - 0.05, 0, -0.05], [e * wide + 0.05, high, 0.02], corner);
  }
}

// What is left of a line from a to b outside some openings on it.
function gaps(a, b, holes) {
  const out = [];
  let from = a;
  for (const { x, w } of [...holes].sort((u, v) => u.x - v.x)) {
    if (x - w / 2 > from) out.push([from, x - w / 2]);
    from = Math.max(from, x + w / 2);
  }
  if (b > from) out.push([from, b]);
  return out;
}

// A sheet of roof between its eave, a to b from left to right as seen from outside, and its top,
// c to d back again. under is its lining, and ao how much light that gets.
export function sheet(p, [a, b, c, d], look, under = SOFFIT, ao = 0.4) {
  p.face([a, b, c, d], look);
  p.roof([a, b, c, d]);
  const [, y] = unit(cross(sub(b, a), sub(d, a)));
  const [e, f, g, h] = [a, b, c, d].map((q) => add(q, [0, -0.03 / y, 0])); // straight down, for linings to meet along a ridge
  p.face([f, e, h, g], under, { ao });
}

export function gutter(p, a, b, look = GUTTER) {
  p.bar(a, b, 0.11, 0.1, look);
}

// A gable roof with its ridge running left to right, over walls from z0 to z1. Its eaves
// drop below the tops of the walls as they pass out over them.
export function gable(p, { x0, x1, z0, z1, eaves, rise, look, trim, cap = look.material === MATERIAL.iron ? GUTTER : look, over = 0.35, ends = 0.35, gutters = GUTTER, board = 0.17 }) {
  const mid = (z0 + z1) / 2;
  const half = (z1 - z0) / 2;
  const drop = (over * rise) / half;
  const [a, b, top] = [x0 - ends, x1 + ends, eaves + rise + 0.04];
  for (const s of [1, -1]) {
    const z = mid + s * (half + over);
    const eave = [[a, eaves - drop + 0.04, z], [b, eaves - drop + 0.04, z], [b, top, mid], [a, top, mid]];
    sheet(p, s > 0 ? eave : [eave[1], eave[0], eave[3], eave[2]], look);
    if (gutters) gutter(p, [a, eaves - drop - 0.01, z + s * 0.05], [b, eaves - drop - 0.01, z + s * 0.05], gutters);
    else p.box([a, eaves - drop - 0.12, z - 0.015], [b, eaves - drop + 0.03, z + 0.015], trim);
    for (const x of [a, b]) p.bar([x, eaves - drop - board / 2 + 0.03, z], [x, top - board / 2, mid], 0.035, board, trim, [0, Math.cos(Math.atan2(rise, half)), s * Math.sin(Math.atan2(rise, half))]);
  }
  p.tube([[a, top + 0.04, mid], [b, top + 0.04, mid]], 0.06, cap, 6);
  return top;
}

// Flashing where a gable roof meets the wall behind it, stepped up with the courses of brick.
export function stepped(p, half, eaves, rise, look) {
  for (const s of [-1, 1]) {
    for (let x = 0.1; x < half + 0.1; x += 0.118) {
      const y = eaves + rise + 0.06 - (x * rise) / half;
      p.small.box([Math.min(s * x, s * (x + 0.118)), y - 0.06, 0], [Math.max(s * x, s * (x + 0.118)), y + 0.075, 0.012], look);
    }
  }
}

// What is left of a ring of points [x, y] where a x + b y is no more than c.
const cutBack = (ring, a, b, c) => ring.flatMap((p, i) => {
  const q = ring[(i + 1) % ring.length];
  const [s, t] = [p, q].map(([x, y]) => a * x + b * y - c);
  const at = s / (s - t);
  return [...(s <= 0 ? [p] : []), ...(s < 0 !== t < 0 ? [[p[0] + (q[0] - p[0]) * at, p[1] + (q[1] - p[1]) * at]] : [])];
});

// Rough stones of no regular shape, fitted together in mortar over something wide and high, where
// at(u, v, out) is a point on it. They are about so long, tall times as high, and carry on
// all the way about if it is round.
export function stonework(p, wide, high, at, seed, { long = 0.24, tall = 0.75, round = false, tone = (a, b) => [0.15 + 0.07 * b, 0.13 + 0.055 * b - 0.02 * a, 0.10 + 0.05 * b - 0.035 * a] } = {}) {
  const [cols, rows] = [Math.max(round ? 5 : 1, Math.round(wide / long)), Math.max(1, Math.round(high / (long * tall)))];
  const name = (i, j) => seed + 7.3 * (((i % cols) + cols) % cols) + 61.7 * j; // the same after a whole turn
  const middle = (i, j) => [((i + 0.25 + 0.5 * (j & 1) + 0.8 * (chance(name(i, j)) - 0.5)) / cols) * wide, ((j + 0.5 + 0.75 * (chance(name(i, j) + 1) - 0.5)) / rows) * high];
  for (let j = 0; j < rows; j++) {
    for (let i = 0; i < cols; i++) {
      const [x, y] = middle(i, j);
      const [x0, x1] = round ? [x - 2 * long, x + 2 * long] : [0, wide];
      let ring = [[x0, 0], [x1, 0], [x1, high], [x0, high]];
      for (let v = Math.max(0, j - 2); v <= Math.min(rows - 1, j + 2); v++) {
        for (let u = i - 2; u <= i + 2; u++) {
          if ((u === i && v === j) || (!round && (u < 0 || u >= cols))) continue;
          const [s, t] = middle(u, v);
          const [a, b] = [s - x, (t - y) / tall ** 2];
          ring = cutBack(ring, a, b, (a * (s + x) + b * (t + y)) / 2);
        }
      }
      ring = ring.filter(([u, v], k) => Math.hypot(u - ring[(k + 1) % ring.length][0], v - ring[(k + 1) % ring.length][1]) > 0.025);
      if (ring.length < 3) continue;
      const [a, b, c] = [2, 3, 4].map((k) => chance(name(i, j) + k));
      const [cx, cy] = [0, 1].map((k) => ring.reduce((sum, q) => sum + q[k], 0) / ring.length);
      const inward = (by) => ring.map(([u, v]) => {
        const far = Math.hypot(u - cx, v - cy) || 1;
        return [u + ((cx - u) * Math.min(by, far / 2)) / far, v + ((cy - v) * Math.min(by, far / 2)) / far];
      });
      const [rim, front] = [inward(0.011), inward(0.03 + 0.012 * c)];
      const out = (u, v) => 0.03 + 0.02 * a + 0.12 * (b - 0.5) * (u - cx) + 0.12 * (c - 0.5) * (v - cy);
      const look = skin(MATERIAL.concrete, tone(a, b, c));
      p.face(front.map(([u, v]) => at(u, v, out(u, v))), look);
      ring.forEach((_, k) => {
        const n = (k + 1) % ring.length;
        p.face([at(...rim[k], 0), at(...rim[n], 0), at(...front[n], out(...front[n])), at(...front[k], out(...front[k]))], look, { ao: [0.5, 0.5, 0.9, 0.9] });
      });
    }
  }
}

// A rock broken from the hill: where its middle is, how big it is across, a seed for its shape, and its colour.
// Each face is what the rest leave of a plane. Six make a rough block, and the others take off its corners.
export function rock(p, x, y, z, size, seed, colour = [0.215, 0.165, 0.115]) {
  const cuts = Array.from({ length: 17 }, (_, k) => {
    const r = [0, 1, 2, 3].map((c) => chance(seed * 7.3 + k * 3.1 + c * 1.7) - 0.5);
    return k < 6 ? [unit([0, 1, 2].map((c) => (c === k >> 1 ? 2 * (k & 1) - 1 : 0) + 0.55 * r[c])), (0.4 + 0.1 * r[3]) * size] : [unit(r.slice(0, 3)), (0.5 + 0.12 * r[3]) * size];
  });
  const q = p.on(x, y, z, 6.28 * chance(seed + 1));
  // The faces are then broken up and knocked about, alike on both sides of an edge.
  const knock = (v) => v.map((c, i) => {
    const [a, b] = [v[(i + 1) % 3] / size, v[(i + 2) % 3] / size];
    return c + size * (0.035 * Math.sin(5.3 * a + 3.9 * b + seed + 2 * i) + 0.022 * Math.sin(8.7 * b - 11.3 * a + 3 * seed + i));
  });
  const shatter = (corners) => {
    const [long, a, b, c] = [0, 1, 2].map((i) => [Math.hypot(...sub(corners[i], corners[(i + 1) % 3])), corners[i], corners[(i + 1) % 3], corners[(i + 2) % 3]]).reduce((u, v) => (v[0] > u[0] ? v : u));
    const mid = lerp3(a, b, 0.5);
    return long < 0.24 * size ? [corners] : [...shatter([a, mid, c]), ...shatter([mid, b, c])];
  };
  cuts.forEach(([n, far], k) => {
    const a = unit(cross(n, Math.abs(n[1]) > 0.9 ? [1, 0, 0] : [0, 1, 0]));
    const b = cross(n, a);
    const ring = cuts.reduce((left, [m, d], j) => (j === k ? left : cutBack(left, dot(m, a), dot(m, b), d - far * dot(m, n))), [[-size, -size], [size, -size], [size, size], [-size, size]]);
    if (ring.length < 3) return;
    const corners = ring.map(([u, v]) => add(add(n.map((c) => c * far), a, u), b, v)).map(([u, v, w]) => [1.15 * u, 0.8 * v, w]);
    const tone = 0.82 + 0.36 * chance(seed + 9 * k);
    const look = skin(MATERIAL.concrete, colour.map((c) => c * tone), { opening: 1, seed: Math.floor(255 * chance(seed + 5 * k)) });
    for (let i = 2; i < corners.length; i++) {
      for (const piece of shatter([corners[0], corners[i - 1], corners[i]])) {
        q.face(piece.map(knock), look, { uv: piece.map((v) => [dot(v, a), dot(v, b)]), ao: piece.map(([, v]) => Math.min(1, 0.75 + 0.7 * (v / size))) });
      }
    }
  });
}

// A block of stonework, between two opposite corners.
export function rubble(p, [x0, y0, z0], [x1, y1, z1], seed) {
  p.box([x0, y0, z0], [x1, y1, z1], skin(MATERIAL.concrete, [0.085, 0.075, 0.06]), 0.7);
  [
    [x1 - x0, y1 - y0, (u, v, h) => [x0 + u, y0 + v, z1 + h]],
    [x1 - x0, y1 - y0, (u, v, h) => [x1 - u, y0 + v, z0 - h]],
    [z1 - z0, y1 - y0, (u, v, h) => [x1 + h, y0 + v, z1 - u]],
    [z1 - z0, y1 - y0, (u, v, h) => [x0 - h, y0 + v, z0 + u]],
    [x1 - x0, z1 - z0, (u, v, h) => [x0 + u, y1 + h, z1 - v]],
  ].forEach(([wide, high, at], i) => stonework(p, wide, high, at, seed + 211 * i));
}

// The triangle of wall under a gable's end, on a place whose front is that end.
export function pediment(p, half, eaves, rise, look, ao = 0.9) {
  p.face([[-half, eaves, 0], [half, eaves, 0], [0, eaves + rise, 0]], look, { ao, uv: [[0, 0], [2 * half, 0], [half, rise]] });
}

// A roof that slopes one way, from the wall at z0 out to z1, on rafters.
export function lean(p, { x0, x1, z0, z1, y0, y1, look, rafter = SOFFIT, gap = 0.9, under }) {
  sheet(p, [[x0, y1, z1], [x1, y1, z1], [x1, y0, z0], [x0, y0, z0]], look, under);
  for (const x of spread(x0 + 0.04, x1 - 0.04, Math.round((x1 - x0) / gap) + 1)) p.small.bar([x, y0 - 0.09, z0], [x, y1 - 0.09, z1 - 0.02], 0.045, 0.1, rafter);
}

// A curved piece of timber in the angle between a post and the beam over it, way to the right or left.
export function bracket(p, x, y, z, way, size, look, thick = 0.05) {
  const arc = (r) => Array.from({ length: 9 }, (_, i) => {
    const t = (i / 8) * (Math.PI / 2);
    return [x + way * (size - r * Math.cos(t)), y - size + r * Math.sin(t)];
  });
  p.plate([...arc(size * 0.97), ...arc(size * 0.72).reverse()], z - thick / 2, thick, look);
}

// Pickets with rounded tops along a line on the ground, from a to b.
export function pickets(p, a, b, look, { high = 0.75, gap = 0.135, wide = 0.085, posts = true } = {}) {
  const l = Math.hypot(b[0] - a[0], b[2] - a[2]);
  const q = p.on(a[0], a[1], a[2], Math.atan2(b[2] - a[2], b[0] - a[0])).small;
  const lift = (x) => ((b[1] - a[1]) * x) / l;
  for (const v of [0.18, high - 0.22]) q.bar([0, v, -0.02], [l, v + lift(l), -0.02], 0.03, 0.06, look);
  for (const x of spread(wide / 2, l - wide / 2, Math.max(2, Math.round(l / gap)))) {
    const y = lift(x);
    q.plate([[x - wide / 2, y + 0.05], [x + wide / 2, y + 0.05], [x + wide / 2, y + high - 0.04], [x + wide / 4, y + high], [x - wide / 4, y + high], [x - wide / 2, y + high - 0.04]], 0, 0.02, look);
  }
  if (posts) for (const x of spread(0, l, Math.max(2, Math.round(l / 2.4)))) q.box([x - 0.045, lift(x), -0.1], [x + 0.045, lift(x) + high + 0.03, -0.01], look);
}

// A fence of chain mesh on steel posts, along points [[x, z], ...] on the ground, with barbed wire over it.
export function chainlink(p, points, { high = 1.65, barbs = 3, gap = 3 } = {}) {
  const q = p.small;
  const run = points.flatMap((b, i) => {
    if (!i) return [b];
    const a = points[i - 1];
    const n = Math.max(1, Math.round(Math.hypot(b[0] - a[0], b[1] - a[1]) / gap));
    return Array.from({ length: n }, (_, j) => [0, 1].map((k) => a[k] + ((b[k] - a[k]) * (j + 1)) / n));
  }).map(([x, z]) => [x, p.ground(x, z), z]);
  let along = 0;
  run.forEach(([x, y, z], i) => {
    q.tube([[x, y - 0.4, z], [x, y + high + 0.17 * barbs + 0.04, z]], 0.026, GALVANISED, 7);
    if (!i) return;
    const [u, v, w] = run[i - 1];
    const l = Math.hypot(x - u, z - w);
    q.face([[u, v + 0.04, w], [x, y + 0.04, z], [x, y + high, z], [u, v + high, w]], MESH, { uv: [[along, 0], [along + l, 0], [along + l, high], [along, high]] });
    for (const h of [0.05, high, ...spread(high + 0.17, high + 0.17 * barbs, barbs)]) q.bar([u, v + h, w], [x, y + h, z], 0.0045, 0.0045, GALVANISED);
    along += l;
  });
}

// A string of flags sagging between two points.
export function bunting(p, a, b, sag, colours, { gap = 0.34, wide = 0.2, long = 0.27 } = {}) {
  const q = p.small;
  const l = Math.hypot(...sub(b, a));
  const at = (t) => add(lerp3(a, b, t), [0, -4 * sag * t * (1 - t), 0]);
  const n = Math.max(2, Math.round(l / gap));
  const along = unit(sub(b, a));
  for (let i = 0; i < n; i++) {
    q.bar(at(i / n), at((i + 1) / n), 0.008, 0.012, DARK);
    const c = at((i + 0.5) / n);
    const look = colours[i % colours.length];
    const lean = [0.05 * Math.sin(i * 2.4), 0, 0.05 * Math.cos(i * 1.7)];
    q.face([add(c, along, -wide / 2), add(add(c, [0, -long, 0]), lean), add(c, along, wide / 2)], look);
  }
}

// Bulbs on a wire sagging between two points.
export function festoon(p, a, b, sag, gap = 0.6, strength = 0.2) {
  const q = p.small;
  const l = Math.hypot(...sub(b, a));
  const at = (t) => add(lerp3(a, b, t), [0, -4 * sag * t * (1 - t), 0]);
  const n = Math.max(2, Math.round(l / gap));
  for (let i = 0; i < n; i++) {
    q.bar(at(i / n), at((i + 1) / n), 0.008, 0.008, DARK);
    if (i) q.lamp(add(at(i / n), [0, -0.05, 0]), strength, 0.028);
  }
}

// A hurricane lantern hung from a hook.
export function lantern(p, x, y, z, strength = 0.5) {
  const q = p.small;
  const tin = paint(0.10, 0.075, 0.05);
  q.turned(x, z, [[0.001, y - 0.3], [0.075, y - 0.3], [0.075, y - 0.25], [0.035, y - 0.23]], tin, 8);
  q.turned(x, z, [[0.04, y - 0.12], [0.06, y - 0.1], [0.025, y - 0.03], [0.001, y - 0.03]], tin, 8);
  for (const s of [-1, 1]) q.bar([x + s * 0.065, y - 0.25, z], [x + s * 0.065, y - 0.09, z], 0.012, 0.012, tin);
  q.bar([x, y - 0.03, z], [x, y, z], 0.008, 0.008, DARK);
  q.lamp([x, y - 0.18, z], strength, 0.04);
}

// A seat of two slabs, one to sit on and one to lean on, facing out.
export function settle(p, x0, x1, z, look, { high = 0.45, back = 0.42 } = {}) {
  p.box([x0, high - 0.06, z], [x1, high, z + 0.36], look);
  p.box([x0, high + 0.2, z - 0.07], [x1, high + 0.2 + back * 0.6, z - 0.01], look);
  for (const x of spread(x0 + 0.3, x1 - 0.3, Math.max(2, Math.round((x1 - x0) / 2.2)))) {
    p.box([x - 0.06, -0.2, z + 0.03], [x + 0.06, high - 0.06, z + 0.33], look);
    p.box([x - 0.05, -0.2, z - 0.03], [x + 0.05, high + 0.2 + back * 0.6, z + 0.05], look);
  }
}

// The picnic table of every park: trestle legs, and a bench each side.
export function picnic(p, look, long = 1.9) {
  const h = long / 2;
  for (let i = 0; i < 5; i++) p.box([-h, 0.71, -0.37 + i * 0.15], [h, 0.75, -0.23 + i * 0.15], look);
  for (const s of [1, -1]) {
    for (let i = 0; i < 2; i++) p.box([-h, 0.42, s * 0.7 + i * 0.14 - 0.14], [h, 0.46, s * 0.7 + i * 0.14 - 0.01], look);
    for (const x of [-h + 0.3, h - 0.3]) p.bar([x, -0.14, s * 0.69], [x, 0.71, s * 0.26], 0.045, 0.1, look, [0, 0, 1]);
  }
  for (const x of [-h + 0.3, h - 0.3]) for (const [y, w] of [[0.38, 0.82], [0.67, 0.36]]) p.box([x + 0.025, y - 0.045, -w], [x + 0.07, y + 0.045, w], look);
}

// A table with straight legs.
export function table(p, long, deep, high, top, leg = top) {
  p.box([-long / 2, high - 0.045, -deep / 2], [long / 2, high, deep / 2], top);
  for (const x of [-long / 2 + 0.08, long / 2 - 0.08]) for (const z of [-deep / 2 + 0.08, deep / 2 - 0.08]) p.box([x - 0.03, 0, z - 0.03], [x + 0.03, high - 0.045, z + 0.03], leg);
}

// A bentwood chair, facing out.
export function chair(p, look, seat = look, high = 0.45) {
  p.turned(0, 0, [[0.001, high - 0.03], [0.2, high - 0.03], [0.2, high], [0.001, high]], seat, 10);
  for (const [x, z] of [[-0.15, 0.15], [0.15, 0.15]]) p.bar([x * 1.15, 0, z * 1.2], [x, high - 0.02, z], 0.026, 0.026, look);
  p.tube([[-0.19, 0, -0.2], [-0.17, high, -0.17], [-0.16, high + 0.3, -0.21], [-0.09, high + 0.41, -0.23], [0.09, high + 0.41, -0.23], [0.16, high + 0.3, -0.21], [0.17, high, -0.17], [0.19, 0, -0.2]], 0.014, look, 5);
}

// A market umbrella: its panels, a valance, and a pole. look may be a list, for stripes from the edge up.
export function umbrella(p, look, { r = 1.5, high = 2.45, drop = 0.55, valance = 0.14, sides = 8, pole = 0.024 } = {}) {
  const at = (k, s, y) => [Math.cos((k / sides) * 6.28319) * r * s, y, -Math.sin((k / sides) * 6.28319) * r * s];
  for (let k = 0; k < sides; k++) {
    const eave = high - drop;
    const bands = [look].flat();
    bands.forEach((cloth_, i) => {
      const [s, t] = [i, i + 1].map((j) => 1 - j / bands.length);
      const [y0, y1] = [s, t].map((j) => high - drop * j);
      p.face([at(k, s, y0), at(k + 1, s, y0), ...(t ? [at(k + 1, t, y1), at(k, t, y1)] : [[0, high, 0]])], cloth_);
    });
    p.roof([at(k, 1, eave), at(k + 1, 1, eave), [0, high, 0]]);
    p.face([at(k, 1, eave - valance), at(k + 1, 1, eave - valance), at(k + 1, 1, eave), at(k, 1, eave)], bands[0]);
    p.small.bar(at(k, 0.98, eave - 0.02), [0, high - 0.03, 0], 0.012, 0.018, GUTTER);
  }
  p.tube([[0, 0, 0], [0, high + 0.06, 0]], pole, GUTTER, 8);
  p.turned(0, 0, [[0.27, 0], [0.27, 0.07], [0.05, 0.1], [0.05, 0.25]], DARK, 12);
}

// Posts, a top rail and bars or crossed pieces between, along a line from a to b.
export function balustrade(p, a, b, { post, rail = post, high = 0.95, gap = 1.9, fill = 'rods', posts = true } = {}) {
  const l = Math.hypot(b[0] - a[0], b[2] - a[2]);
  const q = p.on(a[0], a[1], a[2], Math.atan2(b[2] - a[2], b[0] - a[0]));
  const climb = (b[1] - a[1]) / l;
  const n = Math.max(1, Math.round(l / gap));
  const at = (x, y) => [x, y + climb * x, 0];
  q.bar(at(0, high), at(l, high), 0.09, 0.05, rail);
  for (let i = 0; i <= n; i++) if (posts) q.bar(at((l * i) / n, 0), at((l * i) / n, high), 0.07, 0.07, post, [0, 0, 1]);
  const s = q.small;
  if (fill === 'rods') for (const y of spread(0.16, high - 0.12, 6)) s.bar(at(0, y), at(l, y), 0.014, 0.014, rail);
  else if (fill === 'pickets') {
    q.bar(at(0, 0.12), at(l, 0.12), 0.05, 0.06, rail);
    for (const x of spread(0.1, l - 0.1, Math.max(2, Math.round(l / 0.19)))) s.bar(at(x, 0.12), at(x, high), 0.045, 0.045, rail, [0, 0, 1]);
  } else if (fill === 'crossed') {
    q.bar(at(0, 0.1), at(l, 0.1), 0.06, 0.05, rail);
    const m = Math.max(1, Math.round(l / 0.95));
    for (let i = 0; i < m; i++) {
      const [u, v] = [(l * i) / m, (l * (i + 1)) / m];
      q.bar(at(u, 0.12), at(v, high - 0.03), 0.03, 0.05, rail, [0, 0, 1]);
      q.bar(at(u, high - 0.03), at(v, 0.12), 0.03, 0.05, rail, [0, 0, 1]);
      if (i) q.bar(at(u, 0.1), at(u, high), 0.045, 0.05, rail, [0, 0, 1]);
    }
  }
}

// Steps down from z, the edge of a floor at height y, each tread as deep as the last.
export function steps(p, x0, x1, y, z, count, look, tread = 0.29) {
  for (let i = 1; i <= count; i++) {
    const top = y - (y * i) / (count + 1);
    p.box([x0, top - 0.045, z + (i - 1) * tread], [x1, top, z + i * tread + 0.02], look);
  }
  for (const x of [x0 + 0.03, x1 - 0.03]) p.bar([x, y - 0.12, z], [x, 0, z + count * tread], 0.05, 0.2, look);
}

// A wheel on an axle that runs from side to side: its radius, how wide it is, its tyre and its
// hub, and how many bars of tread stand out from it.
export function wheel(p, x, y, z, r, wide, tyre, metal, { hub = 0.5 * r, lugs = 0 } = {}) {
  const h = wide / 2;
  p.tube([[x - h, y, z, r * 0.84], [x - h * 0.8, y, z, r * 0.97], [x, y, z, r], [x + h * 0.8, y, z, r * 0.97], [x + h, y, z, r * 0.84]], r, tyre, 24);
  for (const s of [-1, 1]) p.tube([[x + s * h * 0.9, y, z, hub], [x + s * (h + 0.012), y, z, hub]], hub, metal, 18);
  for (let k = 0; k < lugs; k++) {
    for (const s of [-1, 1]) {
      const t = ((k + (s > 0 ? 0.5 : 0)) / lugs) * 2 * Math.PI;
      const at = (d, a) => [x + s * d, y + Math.sin(t + a) * r, z + Math.cos(t + a) * r];
      p.small.bar(at(h * 0.95, 0), at(h * 0.08, 0.2), 0.05, 0.075, tyre, [0, Math.sin(t), Math.cos(t)]);
    }
  }
}

// A slide going out from this place: its middle, its width, and its run [[out, height], ...].
export function chute(p, x, wide, run, look) {
  const h = wide / 2;
  for (let i = 0; i + 1 < run.length; i++) {
    const [[z0, y0], [z1, y1]] = [run[i], run[i + 1]];
    p.face([[x - h, y1, z1], [x + h, y1, z1], [x + h, y0, z0], [x - h, y0, z0]], look);
    p.face([[x + h, y1 - 0.03, z1], [x - h, y1 - 0.03, z1], [x - h, y0 - 0.03, z0], [x + h, y0 - 0.03, z0]], look, { ao: 0.5 });
    for (const s of [-1, 1]) p.bar([x + s * h, y0 + 0.05, z0], [x + s * h, y1 + 0.05, z1], 0.035, 0.17, look);
  }
}

// A bed of soil edged with sleepers.
export function bed(p, x0, x1, z0, z1, high, edge = TIMBER) {
  const soil = skin(MATERIAL.concrete, [0.075, 0.052, 0.036]);
  for (const [a, b] of [[[x0, z1 - 0.07], [x1, z1]], [[x0, z0], [x1, z0 + 0.07]], [[x0, z0], [x0 + 0.07, z1]], [[x1 - 0.07, z0], [x1, z1]]]) p.box([a[0], -0.25, a[1]], [b[0], high, b[1]], edge);
  p.face([[x0, high - 0.05, z1], [x1, high - 0.05, z1], [x1, high - 0.05, z0], [x0, high - 0.05, z0]], soil, { ao: 0.8 });
}

// A clump of long arching leaves.
export function clump(p, r, high, look) {
  const q = p.small;
  for (let i = 0; i < 34; i++) {
    const [a, k] = [i * 2.39996, chance(i + p.origin[0])];
    const [s, c, far] = [Math.sin(a), Math.cos(a), r * (0.45 + 0.55 * k)];
    const at = (t, w) => [s * far * t * t + c * w, high * (0.75 + 0.3 * chance(i * 3)) * (1.75 * t - 1.05 * t * t), c * far * t * t - s * w];
    for (let j = 0; j < 3; j++) {
      const [t, u] = [j / 3, (j + 1) / 3];
      const wide = (v) => 0.014 * (1.25 - v);
      q.face([at(t, -wide(t)), at(t, wide(t)), at(u, wide(u)), at(u, -wide(u))], look, { ao: 0.5 + 0.5 * u });
    }
  }
}
