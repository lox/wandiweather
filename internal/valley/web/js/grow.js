// Grows the tree meshes: a skeleton that reaches for clumps of foliage, sheathed
// in bark and hung with leaf cards. Units are metres for a typical tree of each
// form; instances stretch it to the surveyed height and crown. Runs in the worker.
import { CLUSTER, FORM, WOOD } from './forest.js';

const LEAF = { dryGum: 0, tallGum: 1, pine: 2, broadleaf: 3, poplar: 4, cypress: 5, shrub: 6, apple: 7, nut: 8 };
const BARK = { smooth: 0, rough: 1, pine: 2, grey: 3 };
const ROOT = 1.2; // metres a trunk goes on below the ground

// height and radius are the nominal tree, near the middle of those surveyed so
// that few are stretched far. Many forms come in two builds: trees whose crowns are
// a smaller share of their height than below grow from the slim one. Gums branch:
// forks is how many limbs leave each fork, from the trunk out, and spread how far
// they open. Other leafy trees fill an outline: base is where the crown starts and
// wide where it is broadest, as shares of the height, and top and foot shape it.
const SPECIES = {
  [FORM.dryGum]: { variants: 3, height: 16, radius: 4.6, forks: [3, 2, 2], fork: 0.38, spread: 0.6, rise: 0.12, bunch: 2, clump: 1.0, flat: 0.65, cards: 15, card: 0.95, leaf: LEAF.dryGum, bark: BARK.rough, trunk: 0.145, lean: 0.1, shoots: 2, droop: 0.78,
    slim: { variants: 2, below: 0.25, height: 15, radius: 2.5, forks: [2, 2, 2], fork: 0.5, spread: 0.42, clump: 0.85, trunk: 0.095, lean: 0.12 } },
  [FORM.tallGum]: { variants: 3, height: 19, radius: 4.8, forks: [3, 2, 2], fork: 0.46, spread: 0.52, rise: 0.16, bunch: 2, clump: 1.15, flat: 0.7, cards: 15, card: 1.05, leaf: LEAF.tallGum, bark: BARK.smooth, trunk: 0.16, lean: 0.07, shoots: 2, droop: 0.75,
    slim: { variants: 2, below: 0.25, height: 18, radius: 2.9, forks: [2, 2, 2], fork: 0.55, spread: 0.4, clump: 0.95, trunk: 0.11, lean: 0.09 } },
  [FORM.openGum]: { variants: 2, height: 7, radius: 3.5, forks: [3, 3, 2], fork: 0.16, spread: 0.75, rise: 0.08, bunch: 2, clump: 0.75, flat: 0.75, cards: 14, card: 0.75, leaf: LEAF.tallGum, bark: BARK.smooth, trunk: 0.1, lean: 0.14, shoots: 0, droop: 0.7,
    slim: { variants: 2, below: 0.4, height: 17, radius: 4.8, forks: [3, 3, 2], fork: 0.26, spread: 0.6, rise: 0.12, clump: 1.1, card: 1.0, trunk: 0.17, lean: 0.12 } },
  [FORM.snowGum]: { variants: 1, height: 11, radius: 4.4, forks: [4, 2, 2], fork: 0.12, spread: 0.75, rise: 0.06, bunch: 2, clump: 0.95, flat: 0.6, cards: 16, card: 0.85, leaf: LEAF.dryGum, bark: BARK.smooth, trunk: 0.15, lean: 0.2, shoots: 0, droop: 0.6 },
  // Long skirts have wider gaps between whorls. A short, high crown has
  // fuller shoulders. Both use about the same number of branches.
  [FORM.pine]: { height: 21, radius: 4.0, arms: 5, card: 1.1, leaf: LEAF.pine, bark: BARK.pine, trunk: 0.17, lean: 0.065, stubs: 14,
    crowns: [{ base: 0.32, taper: 0.98, whorl: 0.78, rise: 0.18 }, { base: 0.54, taper: 0.57, whorl: 0.58, rise: 0.30 }] },
  [FORM.youngPine]: { height: 10, radius: 2.5, arms: 5, card: 0.85, leaf: LEAF.pine, bark: BARK.pine, trunk: 0.11, lean: 0.08, stubs: 0,
    crowns: [{ base: 0.06, taper: 1.1, whorl: 0.55, rise: 0.39 }, { base: 0.21, taper: 0.74, whorl: 0.53, rise: 0.53 }] },
  [FORM.broadleaf]: { variants: 2, height: 6.5, radius: 3.8, base: 0.12, wide: 0.5, top: 0.62, foot: 0.62, clumps: 44, clump: 1.0, flat: 0.85, cards: 26, card: 0.75, leaf: LEAF.broadleaf, bark: BARK.grey, trunk: 0.13, lean: 0.03, fork: 0.22, droop: 0.2,
    slim: { variants: 1, below: 0.45, height: 13, radius: 4.2, base: 0.15, wide: 0.48, clumps: 50, clump: 1.25, card: 0.9, trunk: 0.19, fork: 0.3 } },
  [FORM.poplar]: { variants: 1, height: 18, radius: 2.8, base: 0.07, wide: 0.42, top: 0.8, foot: 0.5, clumps: 64, clump: 0.95, flat: 1.5, cards: 22, card: 0.8, leaf: LEAF.poplar, bark: BARK.grey, trunk: 0.24, lean: 0.01, fork: 1, droop: 0.6 },
  [FORM.cypress]: { variants: 1, height: 8, radius: 2.9, base: 0.03, wide: 0.3, top: 1.0, foot: 0.4, clumps: 52, clump: 0.85, flat: 1.25, cards: 22, card: 0.8, leaf: LEAF.cypress, bark: BARK.grey, trunk: 0.2, lean: 0.01, fork: 1, droop: 0.4 },
  [FORM.shrub]: { variants: 2, height: 2.4, radius: 1.5, base: 0.05, wide: 0.5, top: 0.6, foot: 0.75, clumps: 17, clump: 0.5, flat: 0.85, cards: 20, card: 0.42, leaf: LEAF.shrub, bark: BARK.rough, trunk: 0.035, lean: 0.1, fork: 0.05, droop: 0.2 },
  [FORM.apple]: { variants: 1, height: 3.4, radius: 0.95, base: 0.16, wide: 0.5, top: 0.7, foot: 0.6, clumps: 18, clump: 0.45, flat: 1, cards: 18, card: 0.42, leaf: LEAF.apple, bark: BARK.grey, trunk: 0.05, lean: 0.02, fork: 0.9, droop: 0.25 },
  [FORM.nut]: { variants: 1, height: 9, radius: 4.0, base: 0.14, wide: 0.5, top: 0.6, foot: 0.55, clumps: 34, clump: 1.2, flat: 0.8, cards: 24, card: 1.0, leaf: LEAF.nut, bark: BARK.grey, trunk: 0.19, lean: 0.03, fork: 0.22, droop: 0.3 },
  [FORM.wattle]: { variants: 3, height: 5, radius: 1.9, base: 0.09, wide: 0.36, top: 1.05, foot: 0.5, ragged: 0.9, clumps: 32, clump: 0.5, flat: 0.75, cards: 26, card: 0.52, leaf: LEAF.shrub, bark: BARK.grey, trunk: 0.05, lean: 0.14, fork: 0.75, droop: 0.45 },
  [FORM.willow]: { variants: 1, height: 10, radius: 4.6, base: 0.4, wide: 0.62, top: 0.57, foot: 0.35, clumps: 52, clump: 1.1, flat: 0.87, cards: 18, card: 0.96, leaf: LEAF.dryGum, bark: BARK.grey, trunk: 0.24, lean: 0.06, fork: 0.19, droop: 0.87, weeping: true },
};

export function random(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const add = (a, b, k = 1) => [a[0] + b[0] * k, a[1] + b[1] * k, a[2] + b[2] * k];
const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const len = (a) => Math.hypot(a[0], a[1], a[2]);
const unit = (a) => {
  const l = len(a) || 1;
  return [a[0] / l, a[1] / l, a[2] / l];
};
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const mix = (a, b, t) => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];

class Mesh {
  constructor(height) {
    this.height = height;
    this.position = [];
    this.normal = [];
    this.coord = [];
    this.bend = [];
    this.index = [];
  }

  get count() {
    return this.position.length / 3;
  }

  vertex(p, n, ao, u, v, layer, sway, flutter, card, phase) {
    this.position.push(...p);
    this.normal.push(...n.map((c) => Math.round(c * 127)), Math.round(ao * 127));
    this.coord.push(u, v, layer);
    this.bend.push(Math.round(sway * 255), Math.round(flutter * 255), card, Math.round(phase * 255));
  }

  // A tapering tube through points [x, y, z, radius]. shade(p) is the light left there.
  tube(points, sides, bark, shade, { fluted = false, broken = false } = {}) {
    const start = this.count;
    let side = null;
    // Start high limbs above the skirt of unshed gum bark.
    let along = bark === BARK.smooth ? points[0][1] + ROOT : 0;
    // Start from the ordinary bole width, not the wide buried end, or the
    // same scar appears on both sides of a gum.
    const around = fluted ? 1 : Math.max(1, Math.round((points[0][3] * 6.283) / 0.9));
    points.forEach((p, i) => {
      const a = points[Math.max(0, i - 1)];
      const b = points[Math.min(points.length - 1, i + 1)];
      const dir = fluted && p[1] <= 0 ? [0, 1, 0] : unit(sub(b, a));
      side = unit(cross(dir, side ? cross(side, dir) : Math.abs(dir[1]) > 0.9 ? [1, 0, 0] : [0, 1, 0]));
      const other = cross(dir, side);
      if (i) along += len(sub(p, points[i - 1]));
      const light = shade(p) * (0.75 + 0.25 * Math.min(1, p[3] / 0.05));
      const sway = fluted && p[1] <= 0 ? 0 : Math.min(1, (p[1] / this.height) ** 2 * 0.7);
      const end = broken && i === points.length - 1;
      const flare = fluted ? Math.exp(-Math.max(0, p[1]) * 1.6) : 0;
      for (let k = 0; k <= sides; k++) {
        const t = (k / sides) * Math.PI * 2;
        const n = add([side[0] * Math.cos(t), side[1] * Math.cos(t), side[2] * Math.cos(t)], other, Math.sin(t));
        // Twisted ribs run up from the roots and fade into the trunk. Keep the
        // actual radius so the instance shader stretches only the centreline.
        const rib = fluted ? (0.035 + 0.1 * flare) * Math.cos(3 * t + p[1] * 0.56) + 0.05 * Math.sin(2 * t - p[1] * 0.9) : 0;
        const radius = p[3] * (1 + rib);
        const q = add(p, n, radius);
        if (end) {
          const tear = radius * (Math.sin(t + 1) + 0.64 * Math.sin(3 * t));
          for (let j = 0; j < 3; j++) q[j] += dir[j] * tear;
        }
        // The phase byte on wood records how much bare timber shows through.
        this.vertex(q, n, light, (k / sides) * around, along / 0.9, bark, sway, Math.min(1, radius / WOOD), 0, broken ? 0.54 * i / (points.length - 1) : 0);
      }
      if (end) {
        const centre = this.count;
        this.vertex(add(p, dir, -0.38 * p[3]), dir, light, 0.5, along / 0.9, bark, sway, 0, 0, 1);
        for (let k = centre - sides - 1; k < centre - 1; k++) this.index.push(k, k + 1, centre);
      }
    });
    const ring = sides + 1;
    for (let i = 0; i + 1 < points.length; i++) {
      for (let k = 0; k < sides; k++) {
        const a = start + i * ring + k;
        this.index.push(a, a + 1, a + ring, a + 1, a + ring + 1, a + ring);
      }
    }
  }

  // An old strip of fibrous bark hangs from a joint, tucked under the skin
  // at the top, twisting outwards under its own weight.
  peel({ p, r }, shade, rnd) {
    const start = this.count;
    const angle = rnd() * Math.PI * 2, twist = rnd() * 1.6 - 0.8;
    const drop = Math.min(p[1] * 0.83, r * (3.3 + rnd() * 9));
    const width = r * (0.12 + 0.24 * rnd());
    const phase = rnd() * 0.19;
    for (let i = 0; i <= 7; i++) {
      const t = i / 7, a = angle + t * twist;
      const n = [Math.cos(a), 0, Math.sin(a)];
      const radius = r * (0.63 + Math.min(1, 4 * t) + 0.36 * Math.sin(8 * t));
      const q = add(p, n, radius);
      q[1] -= t * drop;
      const light = shade(q) * (0.68 + 0.24 * t);
      const sway = 0.7 * (q[1] / this.height) ** 2;
      const curl = 1.4 * Math.sin(t * 5 + twist);
      const across = [Math.sin(curl - a), 0, Math.cos(curl - a)];
      const half = width * (0.5 - 0.42 * t ** 3);
      // Below 128 this is wood. Use the spare lower half of the leaf-card
      // byte for loose bark flutter without disturbing the radius or the cap.
      for (const k of [-1, 1]) {
        this.vertex(add(q, across, k * half), n, light, 0.5 + k * half / 0.9, t * drop / 0.9, BARK.rough, sway, radius / WOOD, Math.round(110 * t * t), phase);
      }
      const v = start + 2 * i;
      if (i) this.index.push(v - 2, v - 1, v, v - 1, v + 1, v);
    }
  }

  // A leaf card: centre, half extents, its long axis and facing, with soft normals.
  card(centre, up, face, size, layer, softness, puff, ao, phase, flip) {
    const right = unit(cross(up, face));
    const start = this.count;
    // Each card has a number of its own, spread evenly from 0 to 1 in the upper half
    // of a byte, by which it comes and goes.
    this.cards = (this.cards || 0) + 1;
    const own = 128 + Math.floor(127 * ((this.cards * 0.618034) % 1));
    const sway = Math.min(1, (centre[1] / this.height) ** 2 * 0.7);
    const hangs = layer === LEAF.dryGum || layer === LEAF.tallGum;
    for (const [i, j] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) {
      const p = add(add(centre, right, i * size * 0.5), up, j * size * 0.5);
      const n = unit(mix(face, unit(sub(p, puff)), softness));
      const flutter = hangs ? (j < 0 ? 0.89 + i * 0.11 : 0.14) : (j < 0 ? 1 : 0.675);
      this.vertex(p, n, ao, (flip ? -i : i) * 0.5 + 0.5, 0.5 - j * 0.5, layer, sway, flutter, own, phase);
    }
    this.index.push(start, start + 1, start + 2, start + 1, start + 3, start + 2);
  }

  arrays() {
    return {
      position: new Float32Array(this.position), normal: new Int8Array(this.normal), coord: new Float32Array(this.coord),
      bend: new Uint8Array(this.bend), index: new Uint16Array(this.index),
    };
  }
}

function crownRadius(s, t) {
  // Share of full radius at height share t.
  if (t < s.base || t > 1) return 0;
  const k = t > s.wide ? (t - s.wide) / (1 - s.wide) : (s.wide - t) / (s.wide - s.base);
  return Math.max(0, 1 - k ** (1 / (t > s.wide ? s.top : s.foot))) ** (t > s.wide ? s.top : s.foot);
}

function onSphere(rnd) {
  const y = rnd() * 2 - 1;
  const a = rnd() * Math.PI * 2;
  const r = Math.sqrt(1 - y * y);
  return [Math.cos(a) * r, y, Math.sin(a) * r];
}

// Adds a point halfway along each piece of a limb, so that it bends and does not kink.
function supple(points) {
  const at = (i) => points[Math.min(points.length - 1, Math.max(0, i))];
  return points.flatMap((p, i) => {
    if (i === points.length - 1) return [p];
    const [a, c, d] = [at(i - 1), at(i + 1), at(i + 2)];
    return [p, p.map((v, k) => (9 * (v + c[k]) - a[k] - d[k]) / 16)];
  });
}

// Thickens branches from the tips down, by how much leaf each carries.
function thicken(s, nodes) {
  for (let k = nodes.length - 1; k > 0; k--) nodes[nodes[k].parent].load += nodes[k].load;
  const full = nodes[0].load || 1;
  for (const n of nodes) {
    n.r = Math.max(0.012 * Math.min(1, s.height / 8), s.trunk * (n.load / full) ** (s.forks ? 0.46 : 0.54) * (n.trunk ? 1 - 0.35 * (n.p[1] / s.height) : 0.82));
  }
  // It flares into the ground, and goes on down far enough for the low side of a steep bank.
  for (const n of nodes) if (n.trunk) n.r *= 1 + 0.75 * Math.exp(-n.p[1] / (s.trunk * 1.6));
  nodes[0].p[1] = -ROOT;
  return nodes;
}

// A gum: the trunk forks into a few rising limbs, which fork again, and the leaves
// hang in bunches at the ends with sky between them.
function branching(s, rnd) {
  const up = [0, 1, 0];
  const nodes = [{ p: [0, 0, 0], parent: 0, load: 0, trunk: true }];
  const clumps = [];
  const grow = (parent, p, trunk = false) => nodes.push({ p, parent, load: 0, trunk }) - 1;
  const leaves = (parent, p, r) => {
    clumps.push({ r, node: grow(parent, p) });
    nodes[nodes.length - 1].load = r * r;
  };
  const bunch = (k, dir) => {
    const n = s.bunch + (rnd() < 0.5 ? 1 : 0);
    for (let j = 0; j < n; j++) {
      const [x, y, z] = onSphere(rnd);
      const way = j ? add([x, Math.abs(y) * 0.35 - 0.2, z], dir, 0.25) : [0, 0.1, 0];
      leaves(k, add(nodes[k].p, way, s.clump * 1.25), s.clump * (0.75 + 0.5 * rnd()) * (j ? 0.9 : 1.1));
    }
  };
  const limb = (from, dir, length, order) => {
    const n = Math.max(3, Math.round(length / (order ? 0.75 : 1.1)));
    let k = from;
    let d = dir;
    for (let i = 0; i < n; i++) {
      // It wanders, and turns up towards the light.
      d = unit(add(add(d, onSphere(rnd), order ? 0.17 : 0.05), up, order ? s.rise : 0.02));
      k = grow(k, add(nodes[k].p, d, length / n), !order);
      if (order && order < s.forks.length && i === n >> 1 && rnd() < 0.6) { // a smaller limb partway along
        const [x, , z] = onSphere(rnd);
        const aside = unit(add([x, 0.35, z], d, 0.4));
        const elbow = grow(k, add(add(nodes[k].p, aside, length * 0.22), up, 0.1));
        bunch(grow(elbow, add(nodes[k].p, aside, length * 0.45)), aside);
      }
    }
    if (order === s.forks.length) {
      bunch(k, d);
      return;
    }
    const side = unit(cross(d, Math.abs(d[1]) > 0.95 ? [1, 0, 0] : up));
    const other = cross(d, side);
    const turn = rnd() * 6.283;
    for (let j = 0; j < s.forks[order]; j++) {
      const a = turn + (j / s.forks[order]) * 6.283 + (rnd() - 0.5) * 0.9;
      const wide = s.spread * (j ? 0.85 + 0.5 * rnd() : 0.45); // the first carries on up
      const out = add(side.map((v) => v * Math.cos(a)), other, Math.sin(a));
      const reach = s.height * (1 - s.fork) * [0.46, 0.34, 0.24][order] * (j ? 0.7 + 0.45 * rnd() : 1.05);
      limb(k, unit(add(d.map((v) => v * Math.cos(wide)), out, Math.sin(wide))), reach, order + 1);
    }
  };
  const lean = rnd() * 6.283;
  const tilt = s.lean * (0.3 + rnd());
  limb(0, unit([Math.cos(lean) * tilt, 1, Math.sin(lean) * tilt]), s.fork * s.height, 0);
  // New shoots sprout from the bare trunk.
  const bare = nodes.flatMap((n, k) => (n.trunk && n.p[1] > s.height * 0.2 ? [k] : []));
  for (let i = 0; i < s.shoots; i++) {
    const k = bare[Math.floor(rnd() * bare.length)];
    const a = rnd() * 6.283;
    const r = s.clump * (0.35 + 0.2 * rnd());
    leaves(k, add(nodes[k].p, [Math.cos(a), 0.4, Math.sin(a)], s.trunk + r * 0.7), r);
  }
  // Stretch it to the nominal tree.
  const tall = s.height / Math.max(...clumps.map((c) => nodes[c.node].p[1] + c.r * s.flat * 0.8));
  const reach = clumps.map((c) => Math.hypot(nodes[c.node].p[0], nodes[c.node].p[2]) + c.r * 0.8).sort((a, b) => a - b);
  const wide = s.radius / reach[Math.floor(reach.length * 0.94)];
  for (const n of nodes) n.p = [n.p[0] * wide, n.p[1] * tall, n.p[2] * wide];
  // A slow crook in the bare bole, returning to the first fork. Its crown
  // and the surveyed point at the foot stay put.
  const stem = nodes.filter((n) => n.trunk);
  const bow = rnd() * Math.PI * 2;
  const bend = s.trunk * (0.4 + 1.6 * rnd());
  for (let i = 1; i < stem.length - 1; i++) {
    const t = i / (stem.length - 1);
    stem[i].p = add(stem[i].p, [Math.cos(bow + 2 * t), 0, Math.sin(bow + 2 * t)], bend * Math.sin(Math.PI * t));
  }
  for (const c of clumps) c.p = nodes[c.node].p;
  return { clumps, nodes: thicken(s, nodes) };
}

// Any other leafy tree: clumps fill the outline of its crown, and each is walked
// back to the nearest part of the tree that lies below it.
function filling(s, rnd) {
  const clumps = [];
  const gap = s.clump * 0.95;
  for (let tries = 0; tries < 4000 && clumps.length < s.clumps; tries++) {
    const t = s.base + (1 - s.base) * (0.06 + 0.9 * rnd());
    const reach = crownRadius(s, t) * s.radius * (1 + (s.ragged || 0) * (rnd() - 0.45)) - s.clump * 0.55;
    if (reach < 0 && t < 0.8) continue;
    const a = rnd() * Math.PI * 2;
    const r = Math.max(0, reach) * Math.sqrt(0.25 + 0.75 * rnd());
    const p = [Math.cos(a) * r, Math.min(t * s.height, s.height - s.clump * s.flat * 0.8), Math.sin(a) * r];
    if (clumps.some((c) => Math.hypot(c.p[0] - p[0], (c.p[1] - p[1]) / Math.max(0.7, s.flat), c.p[2] - p[2]) < gap * (tries > 2500 ? 0.65 : 1))) continue;
    clumps.push({ p, r: s.clump * (0.75 + 0.5 * rnd()) });
  }
  const nodes = [];
  const lean = [(rnd() - 0.5) * 2 * s.lean, (rnd() - 0.5) * 2 * s.lean];
  const wob = [rnd() * 6.28, rnd() * 6.28];
  const top = s.fork >= 1 ? 0.96 : Math.min(0.9, s.fork + 0.22);
  const steps = Math.max(5, Math.round(s.height * top / 1.1));
  for (let i = 0; i <= steps; i++) {
    const t = (i / steps) * top;
    const y = t * s.height;
    const k = Math.min(1, t / 0.15);
    nodes.push({ p: [lean[0] * y + Math.sin(t * 7 + wob[0]) * 0.012 * s.height * s.lean * 10 * k, y, lean[1] * y + Math.sin(t * 6 + wob[1]) * 0.012 * s.height * s.lean * 10 * k], parent: Math.max(0, i - 1), load: 0, depth: 0, trunk: true });
  }
  const order = clumps.map((c, i) => [i, len(sub(c.p, [nodes[steps].p[0], Math.min(c.p[1], nodes[steps].p[1]), nodes[steps].p[2]]))]).sort((a, b) => a[1] - b[1]);
  const lowest = Math.min(s.fork, s.base + 0.12) * s.height * 0.72;
  for (const [i] of order) {
    const c = clumps[i].p;
    let best = 0;
    let cost = Infinity;
    nodes.forEach((n, k) => {
      if (n.p[1] < lowest || n.depth > 5) return;
      const d = sub(c, n.p);
      const l = len(d);
      const steep = d[1] / (l || 1);
      const v = l * (1 + 1.6 * Math.max(0, 0.45 - steep)) + n.depth * 0.18;
      if (v < cost) {
        cost = v;
        best = k;
      }
    });
    const from = nodes[best];
    const d = sub(c, from.p);
    const l = len(d);
    const n = Math.max(2, Math.min(7, Math.round(l / 0.8)));
    const kink = onSphere(rnd);
    let parent = best;
    for (let k = 1; k <= n; k++) {
      const t = k / n;
      // Leave the parent rising, then sweep out to the clump.
      const p = add(add(from.p, d, t), [kink[0], Math.abs(kink[1]) + 0.35, kink[2]], Math.sin(t * Math.PI) * l * 0.13);
      nodes.push({ p, parent, load: 0, depth: from.depth + 1, trunk: false });
      parent = nodes.length - 1;
    }
    nodes[parent].load += clumps[i].r ** 2;
    clumps[i].node = parent;
  }
  return { clumps, nodes: thicken(s, nodes) };
}

// Share of the sky seen from a point through clumps of leaves this dense: the light
// left after crossing them, over the upper half and mostly from overhead.
function skyThrough(clumps, flat, dense) {
  const ways = Array.from({ length: 24 }, (_, i) => {
    const r = Math.sqrt((i + 0.5) / 24);
    return [r * Math.cos(i * 2.39996), Math.sqrt(1 - r * r), r * Math.sin(i * 2.39996)];
  });
  return ([px, py, pz]) => {
    let light = 0;
    for (const [wx, wy, wz] of ways) {
      const a = wx * wx + (wy / flat) ** 2 + wz * wz;
      let leaf = 0;
      for (const { p: [x, y, z], r } of clumps) {
        // Where the way out enters and leaves the clump, a sphere once unflattened.
        const [dx, dy, dz] = [px - x, (py - y) / flat, pz - z];
        const b = dx * wx + (dy * wy) / flat + dz * wz;
        const root = b * b - a * (dx * dx + dy * dy + dz * dz - r * r);
        if (root <= 0) continue;
        const half = Math.sqrt(root);
        if (half > b) leaf += (half - b - Math.max(0, -half - b)) / a;
      }
      light += Math.exp(-dense * leaf);
    }
    return light / ways.length;
  };
}

function limbs(nodes) {
  const children = nodes.map(() => []);
  nodes.forEach((n, k) => k && children[n.parent].push(k));
  const out = [];
  const follow = (k, from) => {
    const line = from === null ? [] : [from];
    for (;;) {
      line.push(k);
      const next = children[k].sort((a, b) => nodes[b].load - nodes[a].load);
      if (!next.length) break;
      for (const side of next.slice(1)) follow(side, k);
      k = next[0];
    }
    out.push(line);
  };
  follow(0, null);
  return out;
}

// Storm damage leaves a swollen collar and a bare, sometimes forked snag.
// Attach to a stem joint kept in both meshes, before varying the side count.
function snags(nodes, rnd) {
  const joints = nodes.filter((n, i) => n.trunk && i % 2 === 0 && n.p[1] > 1.3);
  if (!joints.length || rnd() < 0.34) return [];
  const { p, r } = joints[Math.floor(rnd() * joints.length)];
  const angle = rnd() * Math.PI * 2;
  const out = (a, rise) => [Math.cos(a), rise, Math.sin(a)];
  const length = r * (3.8 + 6.5 * rnd());
  const elbow = add(p, out(angle, 0.3 + rnd()), length * 0.44);
  const tip = add(elbow, out(angle + 0.38, rnd() - 0.28), length * 0.56);
  const limbs = [[[...p, r * 0.62], [...elbow, r * 0.36], [...tip, r * 0.22]]];
  if (rnd() < 0.42) limbs.push([[...elbow, r * 0.23], [...add(elbow, out(angle - 0.8, 1.1), length * 0.27), r * 0.12]]);
  return limbs;
}

// Round the snag at its joint only. The last half of the limb, where
// the feet sit, keeps the same slope and taper at both detail levels.
function perchBend(limb) {
  if (limb.length !== 3) return limb;
  const [base, joint, tip] = limb;
  const bend = [base];
  for (let i = 0; i <= 4; i++) {
    const t = i / 4;
    const a = 0.36 * (1 - t) ** 2, b = 0.3 * t * t;
    bend.push(joint.map((v, k) => v + a * (base[k] - v) + b * (tip[k] - v)));
  }
  bend.push(tip);
  return bend;
}

// Slender shoots arch out of the crown and turn down. Keep the same
// endpoints in the coarser mesh, with fewer sprays along each shoot.
function weepingShoots(m, s, clumps, shade, detail) {
  const rnd = random(317);
  for (const { p: start, r } of clumps) {
    if (Math.hypot(start[0], start[2]) < s.radius * 0.5) continue;
    const az = Math.atan2(start[2], start[0]);
    const drop = Math.min(start[1] - 1.1, 2.1 + 3.6 * rnd());
    const light = shade(start);
    for (let j = -2; j <= 2; j++) {
      const angle = az + j * 0.4 + (rnd() - 0.5) * 0.27;
      const out = [Math.cos(angle), 0, Math.sin(angle)];
      const length = drop * (0.65 + 0.35 * rnd()), reach = r * (0.66 + 0.44 * rnd());
      const phase = rnd();
      const at = (t) => add(add(start, out, reach * (1 - (1 - t) ** 5)), [0, -length, 0], t);
      const count = Math.ceil(length / (detail ? 1.1 : 0.68));
      if (!detail && j === 0) m.tube([0, 0.12, 0.36, 0.68, 1].map((t) => [...at(t), 0.021 - 0.018 * t]), 3, s.bark, shade);
      for (let i = 0; i < count; i++) {
        const a = at(i / count), b = at((i + 1) / count);
        const p = mix(a, b, 0.5);
        const axis = sub(a, b);
        const face = unit(cross(cross(axis, out), axis));
        const width = (detail ? 0.94 : 0.65) * (1 - 0.35 * i / count);
        m.card(p, axis.map((v) => v * 1.25 / width), face, width, s.leaf, 0.44, start, light, phase, i % 2);
      }
    }
  }
}

function leafy(s, rnd, perches) {
  const { clumps, nodes } = (s.forks ? branching : filling)(s, rnd);
  const lines = limbs(nodes);
  const broken = s.forks ? snags(nodes, rnd) : [];
  // A bare snag gives a clear view below the crown. Keep the centreline
  // and tangent so both feet follow the slope of the bark.
  for (const limb of broken) {
    const elbow = limb.at(-2), tip = limb.at(-1);
    const t = Math.min(0.5, 0.28 / len(sub(tip, elbow)));
    const perch = tip.map((v, i) => v + t * (elbow[i] - v));
    if (perch[3] > 0.012 && Math.hypot(perch[0], perch[2]) > 0.3) perches.push([...perch, ...sub(tip, elbow)]);
  }
  // Half the leaf in a clump faces any one way.
  const sky = skyThrough(clumps, s.flat, (0.5 * 0.35 * s.cards * s.card ** 2) / (4.19 * s.clump ** 3 * s.flat));
  const shade = (p) => 0.25 + 0.7 * sky(p);
  const heart = [0, 1, 2].map((i) => clumps.reduce((sum, c) => sum + c.p[i], 0) / clumps.length);

  const build = (detail) => {
    const m = new Mesh(s.height);
    for (const line of lines) {
      const thick = nodes[line[Math.min(1, line.length - 1)]].r;
      if (detail === 1 && thick < s.trunk * (s.forks ? 0.1 : 0.16) && !(s.forks && nodes[line[0]].trunk)) continue;
      const pts = line.map((k) => [...nodes[k].p, nodes[k].r]);
      for (let turn = 0; turn < 2; turn++) for (let i = 1; i + 1 < pts.length; i++) pts[i][3] = (pts[i - 1][3] + 2 * pts[i][3] + pts[i + 1][3]) / 4;
      if (line[0] !== 0) { // it leaves the limb below at a slant, already its own size
        pts[0] = [...mix(pts[0], mix(nodes[nodes[line[0]].parent].p, pts[1], 0.5), 0.5), Math.min(pts[0][3], pts[1][3] * 1.1)];
        pts.unshift([...nodes[nodes[line[0]].parent].p, pts[0][3] * 0.35]);
      }
      // A limb thins to nothing in the leaves.
      pts.forEach((p, i) => { p[3] *= Math.min(1, 0.12 + 0.3 * (pts.length - 1 - i)); });
      const sides = detail === 1 ? (line[0] === 0 ? 5 : 3) : thick > s.trunk * 0.5 ? 9 : thick > s.trunk * 0.2 ? 6 : 4;
      const fluted = s.forks && line[0] === 0;
      const path = detail === 1 ? pts.filter((_, i) => i % 2 === 0 || i === pts.length - 1) : pts;
      if (detail && s.forks && !fluted && perches.length < 4) {
        for (let i = 2; i + 1 < path.length; i++) {
          const [x, y, z, r] = path[i], [a, b, c] = path[i + 1];
          if (r > 0.02 && y > 1 && Math.hypot(x, z) > 0.65 && Math.abs(y - b) < 0.7 * Math.hypot(x - a, z - c)) {
            perches.push([...path[i], ...sub(path[i + 1], path[i])]);
            break;
          }
        }
      }
      if (fluted) path.splice(1, 0, [0, 0, 0, s.trunk * 1.45]);
      m.tube(detail === 0 && thick > s.trunk * 0.18 ? supple(path) : path, sides, s.bark, shade, { fluted });
    }
    for (const limb of broken) {
      m.tube(detail === 0 ? perchBend(limb) : limb, detail === 0 ? 7 : 4, s.bark, shade, { broken: true });
    }
    if (detail === 0) {
      if (s.bark === BARK.smooth) {
        const joints = nodes.filter((n) => n.trunk && n.p[1] > 0.5);
        const count = 2 + Math.floor(rnd() * 4);
        for (let i = 0; i < count; i++) m.peel(joints[Math.floor(rnd() * joints.length)], shade, rnd);
      }
      const r1 = random(55);
      const twig = 0.022 * Math.min(1, s.height / 13);
      for (const c of clumps) {
        const from = nodes[nodes[c.node].parent];
        for (let k = 0; k < 4; k++) {
          const way = onSphere(r1);
          const tip = add(c.p, [way[0], Math.abs(way[1]) * 0.7, way[2]], c.r * 0.7);
          const bow = add(mix(from.p, tip, 0.55), [0, 1, 0], c.r * 0.12);
          m.tube([[...from.p, twig], [...bow, twig * 0.6], [...tip, twig * 0.15]], 3, s.bark, shade);
        }
      }
    }
    const r2 = random(77);
    for (const c of clumps) {
      const share = Math.min(1, (c.r / s.clump) ** 2);
      const massed = Math.round(share * (detail === 1 ? Math.max(6, s.cards * 0.46) : s.cards * 0.12));
      const n = detail === 1 ? massed : massed + Math.round(share * s.cards);
      const phase = r2();
      for (let i = 0; i < n; i++) {
        const mass = i < massed;
        const size = s.card * (mass ? 1.75 : 1) * Math.min(1.1, 0.3 + (0.7 * c.r) / s.clump);
        const o = onSphere(r2);
        const f = Math.cbrt(0.25 + 0.75 * r2()) * (detail === 1 ? 0.7 : mass ? 0.45 : 1);
        if (o[1] < -0.55) o[1] *= 0.5;
        const p = add(c.p, [o[0] * c.r * f, o[1] * c.r * f * s.flat, o[2] * c.r * f]);
        // Gum leaves hang; elm and chestnut leaves lie out to the light.
        const out = unit([o[0], o[1] * 0.6 + 0.25, o[2]]);
        const tip = unit(mix(onSphere(r2), [out[0] * 0.3, -1, out[2] * 0.3], s.droop));
        let face = unit(mix(onSphere(r2), out, 0.45));
        face = unit(sub(face, tip.map((v) => v * (face[0] * tip[0] + face[1] * tip[1] + face[2] * tip[2]))));
        const flutter = s.forks && !mass ? (phase + i * 0.017) % 1 : phase;
        m.card(p, tip.map((v) => -v), face, size * (0.8 + 0.4 * r2()), s.leaf + (mass ? CLUSTER : 0), 0.8, mix(heart, c.p, 0.65), 0.12 + 0.88 * sky(p), flutter, r2() < 0.5);
      }
    }
    if (s.weeping) weepingShoots(m, s, clumps, shade, detail);
    return m.arrays();
  };
  return [build(0), build(1)];
}

function conifer(s, rnd) {
  const arms = [];
  const top = s.height;
  // Keep the sheltered side short over several tiers of branches. Each
  // tree's existing rotation turns this uneven outline in the stand.
  const side = rnd() * 2 * Math.PI;
  for (let y = s.base * s.height; y < top - 0.25; y += s.whorl * (0.75 + 0.5 * rnd()) * (y > top * 0.85 ? 0.7 : 1)) {
    const t = (y / s.height - s.base) / (1 - s.base);
    const reach = s.radius * Math.min(1, 0.45 + t * 3.2) * (1 - t) ** s.taper + 0.18;
    const turn = rnd() * 6.28;
    const n = s.arms - (t > 0.8 ? 1 : 0);
    const tier = 0.84 + 0.28 * rnd();
    for (let k = 0; k < n; k++) {
      const a = turn + (k / n) * 6.283 + (rnd() - 0.5) * 0.5;
      const spread = 0.90 + 0.16 * Math.cos(a - side + t) + 0.34 * (rnd() - 0.5);
      arms.push({ y, a, l: reach * Math.min(1.1, tier * spread), t });
    }
  }
  const lean = (rnd() - 0.5) * s.lean * s.height;
  const trunk = Array.from({ length: 12 }, (_, i) => {
    const t = i / 11;
    return [lean * t * t, i ? t * s.height * 0.985 : -ROOT, 0, s.trunk * (1 - t) ** 0.85 * (1 + 0.65 * Math.exp((-t * s.height) / (s.trunk * 2))) + 0.012];
  });
  const at = (y) => lean * (y / s.height) ** 2;
  const build = (detail) => {
    const m = new Mesh(s.height);
    const r2 = random(191);
    m.tube(detail ? trunk.filter((_, i) => i % 3 === 0 || i === 11) : trunk, detail ? 5 : 9, s.bark, () => 0.85);
    if (!detail) {
      for (let i = 0; i < s.stubs; i++) { // dead lower branches
        const y = s.height * (0.12 + (s.base - 0.12) * r2());
        const a = r2() * 6.28;
        const l = 0.5 + r2() * 1.1;
        m.tube([[at(y), y, 0, 0.022], [at(y) + Math.cos(a) * l, y + l * 0.05, Math.sin(a) * l, 0.006]], 3, s.bark, () => 0.7);
      }
    }
    for (const b of arms) {
      const rise = s.rise + (b.t - 0.4) * 0.7;
      const tip = [at(b.y) + Math.cos(b.a) * b.l, b.y + b.l * rise * 0.75, Math.sin(b.a) * b.l];
      const root = [at(b.y), b.y, 0];
      if (!detail) m.tube([[...root, 0.035 * (1 - b.t) + 0.012], [...mix(root, tip, 0.55), 0.018], [...tip, 0.005]], 3, s.bark, () => 0.6);
      const dir = unit(sub(tip, root));
      const n = detail ? Math.max(1, Math.round((b.l / s.card) * 1.4)) : Math.max(2, Math.round((b.l / s.card) * 3.1));
      for (let i = 0; i < n; i++) {
        const f = detail ? (i + 0.75) / n : 0.24 + 0.8 * ((i + r2() * 0.8) / n);
        const p = mix(root, tip, Math.min(f, 1.02));
        const spin = r2() * 6.28;
        const flat = unit(cross(dir, [0, 1, 0]));
        const lift = cross(flat, dir);
        const face = unit(add(flat.map((v) => v * Math.cos(spin) * 0.8), lift, Math.sin(spin) >= 0 ? Math.sin(spin) + 0.5 : Math.sin(spin) - 0.5));
        const axis = unit(add(dir, onSphere(r2), 0.35));
        const deep = Math.min(1, (f * b.l) / Math.max(0.4, s.radius * 0.8 * (1 - b.t) ** s.taper));
        m.card(p, axis, unit(cross(cross(axis, face), axis)), s.card * (detail ? 1.7 : 1) * (0.8 + 0.4 * r2()) * (1 - 0.35 * b.t), s.leaf + (detail ? CLUSTER : 0), 0.62, [at(b.y), b.y - 0.8, 0], Math.min(1, 0.34 + 0.56 * deep + 0.12 * b.t), b.a / 6.4 % 1, r2() < 0.5);
      }
    }
    // The leading shoot.
    for (let k = 0; k < 4; k++) m.card([lean, s.height - s.card * 0.32, 0], [0, 1, 0], [Math.cos(k * 1.57), 0, Math.sin(k * 1.57)], s.card * 0.8, s.leaf, 0.5, [lean, s.height - 1.5, 0], 1, 0, false);
    return m.arrays();
  };
  return [build(0), build(1)];
}

// Every shape, those of a form together with the slim ones last.
export function growTrees() {
  return Object.entries(SPECIES).flatMap(([form, s]) => {
    const builds = s.slim ? [s, { ...s, ...s.slim }] : [s];
    return builds.flatMap(({ crowns, variants, ...build }, slim) => {
      const { height, radius, trunk, bark, below = 0 } = build;
      return Array.from({ length: crowns?.length ?? variants }, (_, v) => {
        const rnd = random(1000 + form * 97 + v * 13 + slim * 41);
        const perches = [];
        const lods = crowns ? conifer({ ...build, ...crowns[v] }, rnd) : leafy(build, rnd, perches);
        return { form: Number(form), height, radius, trunk, bark, below, lods, perches };
      });
    });
  });
}
