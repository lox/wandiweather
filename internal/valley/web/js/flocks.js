// A clearing and the surrounding gums form one territory. The first few
// birds keep watch in the trees while the seed eaters work the pasture.
import { random } from './grow.js';
import { PADDOCKS } from './habitat.js';
import { lerp, smoothstep } from './maths.js';
import { branches, CELL, distance, forage, settle } from './perches.js';

const EMPTY = [];
const TAU = 2 * Math.PI;
const kinds = ['galah', 'ganggang', 'sulphur', 'yellowtail'];
const habits = {
  galah:      { count: 12, lookouts: 2, duration: 14, beats: 4.7 },
  ganggang:   { count: 2, lookouts: 2, duration: 17, beats: 4.1 },
  sulphur:    { count: 30, lookouts: 18, duration: 18, beats: 3.5 },
  yellowtail: { count: 5, lookouts: 5, duration: 21, beats: 2.4 },
};

function roost(viewer, habitat, field, preview) {
  const [x, z] = PADDOCKS[field], species = kinds[field % kinds.length];
  const { count, lookouts, duration, beats } = habits[species];
  const { trees, dem } = viewer;
  const spare = [];
  const cx = Math.floor(x / CELL), cz = Math.floor(z / CELL);
  for (let i = cx - 2; i <= cx + 2; i++) {
    for (let j = cz - 2; j <= cz + 2; j++) branches(trees, i, j, spare);
  }
  if (!spare.length) return;
  const radius = p => Math.hypot(p.x - x, p.z - z);
  const anchor = spare.reduce((a, b) => radius(a) < radius(b) ? a : b);
  const reach = radius(anchor);
  if (reach < 1) return;
  const dx = (x - anchor.x) / reach, dz = (z - anchor.z) / reach;
  const bearing = Math.atan2(dx, -dz);
  const sites = [];
  spare.sort((a, b) => distance(a, anchor) - distance(b, anchor));
  for (const p of spare) {
    if (sites.length === lookouts || distance(p, anchor) > 23) break;
    if (sites.every(s => distance(s, p) > 1.35)) sites.push(p);
  }

  const rnd = random(72421 + field * 911);
  let forage;
  if (lookouts < count) {
    const depth = species === 'galah' ? 9 : 22;
    for (let i = 0; sites.length < count && i < 120; i++) {
      const back = depth + 9 * rnd();
      const side = 16 * (rnd() - 0.5);
      const a = x - back * dx - side * dz, b = z - back * dz + side * dx;
      if (habitat.cover(a, b) === 1 && sites.every(s => Math.hypot(s.x - a, s.z - b) > 1.25)) {
        sites.push({ x: a, z: b, y: dem.at(a, b), grass: true });
      }
    }
    if (sites.some(s => s.grass)) forage = { x: x - (depth + 4.5) * dx, z: z - (depth + 4.5) * dz };
  }

  // One circuit curves out over open ground, high enough to cross the
  // opposite tree line. Cache the canopy height for the whole group.
  let roof = dem.at(x, z) + 18;
  trees.around(x, z, 72, t => { roof = Math.max(roof, t.y + t.height); });
  const birds = sites.map((site, i) => {
    const angle = bearing + (rnd() - 0.5) * (site.grass ? TAU : 1.9);
    return { species, site, female: i % 2 === 1, scale: 0.94 + 0.11 * rnd(),
      phase: TAU * rnd(), heading: angle, rest: angle, turn: 0, crest: 0, tail: 0,
      peck: 0, call: 0, blink: 0, pitch: 0, bank: 0, spread: 0, stroke: 0, step: 0,
      delay: i ? 0.15 + 0.035 * i + 0.65 * rnd() : 0, beats: beats * (0.92 + 0.16 * rnd()),
      length: Math.min(73, radius(site) + 22) + 8 * (rnd() - 0.5), width: 26 + 10 * rnd(),
      height: roof + 3 + 7 * rnd() - site.y };
  });
  const staged = species === preview;
  const wait = preview === 'flock' ? 2.8 : species === 'yellowtail' ? 9 : 25 + 35 * rnd();
  return { birds, forage, dx, dz, bearing, duration, staged, demo: preview === 'flock', wait, time: 0, flying: false };
}

function rest(b, t, dt) {
  const a = t + b.phase;
  const glance = 0.56 * Math.tanh(2.6 * Math.sin(1.22 * a + 0.6 * Math.sin(2.5 * a)));
  b.turn = lerp(b.turn, glance, 1 - Math.exp(-10 * dt));
  const interval = 3.6 + 0.39 * b.phase;
  const lid = (a % interval + interval) % interval;
  b.blink = smoothstep(0.1, 0.035, Math.abs(lid - 0.1));
  b.tail = Math.sin(a * 6) * smoothstep(0.72, 1, Math.sin(a * 1.75));
  const lift = smoothstep(0.36, 0.96, Math.sin(a * 1.37));
  const alert = Math.max(b.call, lift, smoothstep(7, 3, b.distance) * smoothstep(3, 1, t));
  b.crest = lerp(b.crest, 0.1 + 0.9 * alert, 1 - Math.exp(-6 * dt));
  b.heading = b.rest;
  b.pitch = b.bank = b.stroke = b.spread = b.step = b.peck = 0;
}

// Vary the reach, height, wingbeat and takeoff time of each bird. The
// tangent to the circuit gives a continuous heading all the way home.
function fly(b, group, elapsed) {
  const { duration, dx, dz, bearing } = group;
  const left = duration - elapsed;
  // Accelerate through the first downstroke and brake into the landing.
  // Integrating both ramps preserves the duration of the complete circuit.
  const ramp = 0.54, t = Math.min(elapsed, left);
  const run = t < ramp ? t * t / (2 * ramp) : t - ramp / 2;
  const phase = run / (duration - ramp);
  const a = Math.PI * (elapsed < left ? phase : 1 - phase);
  const s = Math.sin(a), c = Math.cos(a);
  const along = b.length * s, across = b.width * s * s * c;
  b.x += along * dx - across * dz;
  b.z += along * dz + across * dx;
  b.y += b.height * s * (1.42 - 0.42 * s);
  const forward = b.length * c, side = b.width * s * (2 - 3 * s * s);
  // Unwrap the tangent through the bank. Choose the equivalent resting
  // angle nearest the return bearing before folding the wings.
  const tangent = Math.atan2(side, forward) - (forward < 0 && side > 0 ? TAU : 0);
  const rest = elapsed < left || b.rest < bearing ? b.rest : b.rest - TAU;
  const air = smoothstep(0, 0.42, elapsed) * smoothstep(0, 0.52, left);
  b.heading = lerp(rest, bearing + tangent, air);
  b.spread = air;
  b.bank = air * (0.19 * c * c - 0.54 * Math.pow(s, 8));
  b.pitch = air * (0.34 * c + 0.8 * smoothstep(1.4, 0, left));
  b.blink = 0;
  b.turn *= 1 - air;
  b.tail *= 1 - air;
  b.peck *= 1 - air;
  b.crest = 1 - 0.94 * air;
  const glide = smoothstep(0.35, 0.9, Math.cos(2.4 * elapsed + b.phase)) * smoothstep(0, 0.4, s);
  b.stroke = air * lerp(Math.sin(TAU * b.beats * elapsed + b.phase), 0.14, glide);
}

function move(group, viewer, habitat, dt, env, grounded) {
  const eye = viewer.camera.position;
  const { birds, staged, duration } = group;
  // If the weather turns during a staggered departure, only the birds
  // already off their branches complete the circuit.
  if (grounded && group.flying) group.cutoff = Math.min(group.cutoff, group.time);
  group.time += dt;
  if (!group.flying && !grounded && !staged && group.time > 0.5) {
    const alarm = birds.some(b => distance(eye, b.site) < (b.site.grass ? 5 : 3.5));
    const high = eye.y - birds[0].site.y;
    const passing = high > 10 && high < 68 && distance(eye, birds[0].site) < 82;
    if ((!group.demo && (alarm || passing)) || group.time >= group.wait) {
      group.flying = true;
      group.cutoff = Infinity;
      group.time = dt;
    }
  }
  for (const b of birds) {
    settle(b, env.weather);
    const elapsed = group.time - b.delay;
    if (group.flying && b.delay < group.cutoff && elapsed > 0 && elapsed < duration) {
      fly(b, group, elapsed);
      b.distance = distance(eye, b);
    } else {
      b.distance = distance(eye, b);
      rest(b, group.time, dt);
      if (!group.flying && !grounded && !b.call && b.site.grass) {
        forage(b, dt, viewer.dem, habitat, env.reaches);
        const d = b.heading - group.bearing;
        b.rest = group.bearing + Math.atan2(Math.sin(d), Math.cos(d));
      }
    }
  }
  if (group.flying && group.time > duration + 2) {
    group.flying = false;
    group.time = -8;
  }
  return !grounded && group.flying && group.time < 2.5 ? birds[0] : null;
}

export class Flocks {
  constructor(viewer, habitat, { preview } = {}) {
    this.viewer = viewer;
    this.habitat = habitat;
    this.preview = preview;
  }

  land(weather) {
    const group = this.group;
    if (!group) return;
    if (group.flying) group.time = -8;
    group.flying = false;
    this.takeoff = null;
    for (const b of group.birds) {
      settle(b, weather);
      b.distance = distance(this.viewer.camera.position, b);
      b.heading = b.rest;
      b.bank = b.pitch = b.spread = b.stroke = b.step = b.blink = b.peck = 0;
    }
  }

  update(dt, env, grounded) {
    const eye = this.viewer.camera.position;
    this.takeoff = null;
    // Territories are spaced hundreds of metres apart. Don't traverse
    // any trees until a clearing is within sight, including from above.
    const field = PADDOCKS.findIndex(([x, z]) => (eye.x - x) ** 2 + (eye.z - z) ** 2 < 265 ** 2);
    // A slow forest worker can finish the far side of this clearing
    // after the near side. Ignore unrelated 256 m tiles and let a flock
    // already in flight finish its circuit before changing its perches.
    const { tiles } = this.viewer.trees;
    let survey = field !== this.field;
    if (field >= 0 && !survey && this.tiles !== tiles.length && !this.group?.flying) {
      const [x, z] = PADDOCKS[field], reach = 3 * CELL;
      survey = !this.group || tiles.slice(this.tiles).some(t =>
        x >= t.x - reach && x <= t.x + 256 + reach && z >= t.z - reach && z <= t.z + 256 + reach);
      this.tiles = tiles.length;
    }
    if (survey) {
      this.field = field;
      this.tiles = tiles.length;
      this.group = field < 0 ? null : roost(this.viewer, this.habitat, field, this.preview);
    }
    this.forage = this.group?.forage;
    if (env.reduced) this.land(env.weather);
    else if (this.group) this.takeoff = move(this.group, this.viewer, this.habitat, dt, env, grounded);
    return this.group?.birds ?? EMPTY;
  }
}
