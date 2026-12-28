// Territories stay put when the observer moves. Only the few surrounding
// squares need perches or a simulation. Distances are metres, times seconds.
import { Flocks } from './flocks.js';
import { random } from './grow.js';
import { clamp, lerp, smoothstep } from './maths.js';
import { branches, CELL, distance, settle } from './perches.js';

const TAU = Math.PI * 2;
const heading = (a, b) => Math.atan2(b.x - a.x, a.z - b.z);
const angle = x => Math.atan2(Math.sin(x), Math.cos(x));

// Look for a short patch of lawn with enough room for several strides.
function pasture(viewer, habitat, post, rnd, reaches) {
  const a = rnd() * TAU;
  for (let i = 0; i < 6; i++) {
    const x = post.x + 6 * Math.sin(a + i), z = post.z - 6 * Math.cos(a + i);
    if (habitat.cover(x, z) !== 1 || reaches.some(r =>
      Math.hypot(r.ax + r.dx / 2 - x, r.az + r.dz / 2 - z) < r.length / 2 + r.half + 2)) continue;
    const y = viewer.dem.at(x, z);
    if (Math.abs(y - post.y + 1.25) < 1.6) return { x, y, z, grass: true };
  }
}

function resident(species, site, other, rnd) {
  return { species, site, other, rnd, x: site.x, y: site.y, z: site.z,
    heading: rnd() * TAU, scale: 0.92 + rnd() * 0.13, time: 0, wait: 4 + rnd() * 11,
    phase: rnd() * TAU, turn: 0, tail: 0, step: 0, peck: 0, pitch: 0, bank: 0, spread: 0, stroke: 0, call: 0 };
}

function depart(b, to, hop = false) {
  const d = distance(b, to);
  b.flight = { from: { x: b.x, y: b.y, z: b.z }, to, hop, t: 0, span: hop ? 0.26 : 0.4 + d / 7.5,
    arc: hop ? 0.095 : Math.min(4, 0.9 + 0.13 * d), curve: hop ? 0 : d * (b.rnd() - 0.5) * 0.3,
    start: b.heading, bearing: heading(b, to) };
  b.peck = b.step = 0;
}

function fly(b, dt) {
  const f = b.flight;
  const { from, to, span, hop, bearing, curve, arc } = f;
  f.t = Math.min(1, f.t + dt / span);
  const t = f.t, path = 4 * t * (1 - t);
  const u = hop ? t : lerp(t, smoothstep(0, 1, t), 0.45);
  b.x = lerp(from.x, to.x, u) + Math.cos(bearing) * curve * path;
  b.z = lerp(from.z, to.z, u) + Math.sin(bearing) * curve * path;
  b.y = lerp(from.y, to.y, u) + arc * path;
  const tangent = bearing + Math.atan2(4 * curve * (1 - 2 * t), distance(from, to) * (0.55 + 0.675 * path));
  b.heading = f.start + angle(tangent - f.start) * smoothstep(0, 0.24, t);
  b.step = hop ? Math.sin(TAU * t) : 0;
  b.pitch = hop ? -0.15 * Math.sin(TAU * t) : (0.24 - 0.55 * t + 0.7 * smoothstep(0.7, 1, t)) * Math.sqrt(path);
  b.bank = clamp(-curve * 0.48, -0.58, 0.58) * path;
  b.spread = hop ? 0 : smoothstep(0, 0.12, t) * smoothstep(1, 0.86, t);
  b.stroke = b.spread * Math.sin(TAU * t * Math.round(span * 5.1));
  if (t === 1) {
    if (!hop) b.other = b.site.origin ?? b.site;
    b.site = to;
    b.flight = null;
    b.time = 0;
    b.wait = 5 + b.rnd() * 15;
  }
}

function move(b, dt, env, viewer) {
  b.time += dt;
  b.phase += dt;
  if (b.flight) return fly(b, dt);
  settle(b, env.weather);
  const near = b.distance < (b.site.grass ? 4.8 : 3.2);
  const t = b.phase;
  const scan = Math.tanh(3.4 * Math.sin(1.47 * t + 0.75 * Math.sin(t * 2.7)));
  // The big bill steadies as it lifts into a laugh. Ease between notes
  // instead of twitching sideways with each peak of the recording.
  b.turn = b.species === 'kookaburra'
    ? lerp(b.turn, scan * (0.3 - 0.2 * b.call), 1 - Math.exp(-9 * dt))
    : 0.77 * scan;
  b.tail = Math.sin(t * 8) * smoothstep(0.66, 0.96, Math.sin(t * 2.15));
  b.peck = b.site.grass && !near && !b.call ? smoothstep(0.52, 0.94, Math.sin(t * 4.6)) : 0;
  // A second perch belongs to this bird alone, including on the return trip.
  if (b.other && ((near && b.time > 0.45) || (b.time > b.wait && !b.call)) && distance(b.other, viewer.camera.position) > 4.5) {
    depart(b, b.other);
  } else if (b.site.grass && b.time > 2.5 && !b.call && !b.peck && !b.site.origin) {
    const x = b.x + 0.36 * Math.sin(b.heading), z = b.z - 0.36 * Math.cos(b.heading);
    depart(b, { x, y: viewer.dem.at(x, z), z, grass: true, origin: b.site }, true);
  }
}

// Follow adjacent centreline segments through a bend. Never jump from
// one creek to another at a confluence or turn onto a dry bank.
function course(reaches, eye) {
  let anchor, nearest = 36;
  for (const r of reaches) {
    const d = Math.hypot(eye.x - r.ax - r.dx / 2, eye.z - r.az - r.dz / 2);
    if (r.half >= 2 && d < nearest) { anchor = r; nearest = d; }
  }
  if (!anchor) return;
  const run = [anchor];
  let length = anchor.length;
  for (const forward of [true, false]) {
    let extra = 0;
    while (extra < 13) {
      const a = forward ? run.at(-1) : run[0];
      const next = reaches.find(b => b.half >= 2 && !run.includes(b) && (forward
        ? a.ax + a.dx === b.ax && a.az + a.dz === b.az : b.ax + b.dx === a.ax && b.az + b.dz === a.az));
      if (!next) break;
      if (forward) run.push(next);
      else run.unshift(next);
      extra += next.length;
      length += next.length;
    }
  }
  if (length >= 16) return { run, anchor, length, radius: Math.min(length / 2 - 0.5, 18) };
}

function skim({ run, length, radius }, a, k) {
  let u = length / 2 + radius * Math.sin(a);
  for (let i = 0; i < run.length; i++) {
    const r = run[i];
    if (u > r.length) { u -= r.length; continue; }
    // Round the corner over half a segment on either side. Both position
    // and the normal used for the offset agree at the shared vertex.
    const first = u < r.length / 2;
    const next = run[i + (first ? -1 : 1)] ?? r;
    const width = Math.min(3, r.length / 2, next.length / 2);
    const blend = Math.max(0, 1 - (first ? u : r.length - u) / width);
    const dx = r.dx / r.length, dz = r.dz / r.length;
    const ex = next.dx / next.length - dx, ez = next.dz / next.length - dz;
    const bow = (first ? -1 : 1) * width * 0.25 * blend * blend;
    const across = Math.min(1.7, r.half * 0.5) * Math.cos(a) * (1 + 0.27 * Math.sin(5 * a + k));
    const rise = 0.27 + (2.7 + k) * Math.sin(a) ** 4 + 0.27 * Math.cos(a * 4 + k) ** 2;
    return { x: r.ax + u * dx + bow * ex - across * (dz + blend * 0.5 * ez), y: r.ay + r.dy * u / r.length + rise,
      z: r.az + u * dz + bow * ez + across * (dx + blend * 0.5 * ex) };
  }
}

function swoop(b, path, seconds, k, dt) {
  const a = seconds * (7.4 + 0.36 * k) / path.radius + k * 2.1;
  const p = skim(path, a, k), q = skim(path, a + 0.05, k), before = skim(path, a - 0.05, k);
  const d = Math.hypot(q.x - before.x, q.z - before.z);
  Object.assign(b, p);
  b.heading = heading(before, q);
  b.pitch = Math.atan2(q.y - before.y, d);
  const bank = clamp(angle(heading(p, q) - heading(before, p)) * 7, -1.13, 1.13);
  b.bank = lerp(b.bank ?? bank, bank, 1 - Math.exp(-8 * dt));
  b.stroke = Math.sin(TAU * seconds * (6.9 + 0.3 * k)) * smoothstep(0.1, 0.6, Math.sin(4 * a + k));
  b.spread = 1 - 0.28 * Math.abs(b.bank);
}

export class Birds {
  constructor(viewer, habitat, options) {
    this.viewer = viewer;
    this.habitat = habitat;
    this.cells = new Map();
    this.flock = [];
    this.swallows = [];
    this.groups = new Flocks(viewer, habitat, options);
    this.cockatoos = [];
    this.takeoff = null;
  }

  // Only search new squares, including when the worker finishes planting.
  survey(eye, reaches) {
    const { trees } = this.viewer;
    const cx = Math.floor(eye.x / CELL), cz = Math.floor(eye.z / CELL);
    if (this.cx === cx && this.cz === cz && this.tiles === trees.tiles.length) return;
    this.cx = cx;
    this.cz = cz;
    const changed = this.tiles !== trees.tiles.length;
    this.tiles = trees.tiles.length;
    const cells = new Map();
    for (let i = cx - 2; i <= cx + 2; i++) for (let j = cz - 2; j <= cz + 2; j++) {
      const key = i * 65536 + j;
      const residents = this.cells.get(key) ?? [];
      cells.set(key, residents);
      if (this.cells.has(key) && (!changed || residents.some(b => b.species !== 'magpie'))) continue;
      const x = (i + 0.5) * CELL, z = (j + 0.5) * CELL;
      const inside = p => Math.floor(p.x / CELL) === i && Math.floor(p.z / CELL) === j;
      const rnd = random(key ^ 55423);
      const [perch, next] = branches(trees, i, j);
      if (perch) residents.push(resident(rnd() < 0.5 ? 'kookaburra' : 'currawong', perch, next, rnd));
      if (this.cells.has(key)) continue;
      const posts = this.habitat.posts(x, z, CELL * 0.72).filter(inside);
      const post = posts[Math.floor(rnd() * posts.length)];
      if (post) {
        const other = pasture(this.viewer, this.habitat, post, rnd, reaches) ??
          posts.find(p => distance(p, post) > 5 && distance(p, post) < 19);
        residents.push(resident('magpie', post, other, rnd));
      }
    }
    this.cells = cells;
    this.flock = [...cells.values()].flat();
  }

  update(dt, env) {
    const { weather, sun, reaches, reduced, month, seconds } = env;
    const eye = this.viewer.camera.position;
    this.active = sun.altitude > -4 && weather.gust < 18 && weather.rain < 6;
    this.takeoff = null;
    if (this.active) {
      this.cockatoos = this.groups.update(dt, env);
      this.takeoff = this.groups.takeoff;
    }
    this.aloft = env.clearance >= 70;
    if (this.aloft) {
      this.swallows.length = 0;
      return;
    }
    if (this.active) {
      this.survey(eye, reaches);
      for (const b of this.flock) {
        b.distance = distance(b, eye);
        if (b.distance >= 60) continue;
        if (!reduced || b.flight) move(b, dt, env, this.viewer);
        else settle(b, weather);
      }
    }
    if (!this.active || reduced || month >= 5 && month <= 8 || sun.altitude < 2 ||
      weather.temp < 12 || weather.rain > 0.4 || weather.speed > 8) {
      this.swallows.length = 0;
      return;
    }
    if (!this.path || Math.hypot(this.path.anchor.ax - eye.x, this.path.anchor.az - eye.z) > 52) {
      this.path = course(reaches, eye);
    }
    if (!this.path) {
      this.swallows.length = 0;
      return;
    }
    for (let k = 0; k < 2; k++) {
      const b = this.swallows[k] ??= { species: 'swallow' };
      swoop(b, this.path, seconds, k, dt);
      b.distance = distance(b, eye);
    }
  }

  singer(species) {
    if (!this.active) return;
    if (this.takeoff?.species === species && this.takeoff.distance < 80) return this.takeoff;
    let best;
    for (const b of this.cockatoos) {
      if (b.species !== species || b.distance > (b.spread ? 80 : 48)) continue;
      if (!best || b.distance < best.distance) best = b;
    }
    if (this.aloft) return best;
    for (const b of this.flock) {
      if (b.species !== species || b.flight || b.distance > 48) continue;
      if (!best || b.distance < best.distance) best = b;
    }
    return best;
  }
}
