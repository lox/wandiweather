// Small things visible only at walking height. Keep their homes in world
// space, even when a walk or a flight changes which part of the creek we draw.
import { FORM } from './forest.js';
import { frame } from './frame.js';
import { random } from './grow.js';
import { clamp, lerp, smoothstep } from './maths.js';
import { creekHeight, creekLevel } from './ribbons.js';
import { gustAt } from './soundscape.js';

const GUMS = new Set([FORM.openGum, FORM.dryGum, FORM.tallGum, FORM.snowGum]);
const MEADOW = new Set([1, 2, 3, 4, 6, 12]);
const TAU = 2 * Math.PI;
const distance = (a, b) => Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z);
const along = (r, x, z) => clamp(((x - r.ax) * r.dx + (z - r.az) * r.dz) / (r.length ** 2));

function nearest(reaches, x, z, margin) {
  let best;
  for (const r of reaches) {
    const t = along(r, x, z);
    const d = Math.hypot(x - r.ax - t * r.dx, z - r.az - t * r.dz) - r.half;
    if (d < margin) { best = r; margin = d; }
  }
  return best;
}

// RG in Current is displacement in metres, not a velocity. A streamline
// has constant (distance across - displacement across). Follow its tangent
// by rotating that field's gradient 90 degrees. This also slows the approach
// to a snag and speeds up the leaf as it rounds the shoulders.
export function floatLeaf(leaf, r, current, dt) {
  // Limit travel to about a current texel per step, even in a fast riffle.
  const steps = Math.max(1, Math.ceil(dt * Math.max(r.speed, r.end) * 32));
  for (let i = 0; i < steps; i++) driftStep(leaf, r, current, dt / steps);
}

function driftStep(leaf, r, current, dt) {
  const dx = r.dx / r.length, dz = r.dz / r.length;
  const t = along(r, leaf.x, leaf.z);
  const speed = lerp(r.speed, r.end, t);
  let vx = dx, vz = dz, wake = 0;
  const grid = current?.shared?.uCurrentGrid.value;
  if (grid?.z) {
    const { data, width } = current.shared.uCurrent.value.image;
    const scale = width * grid.z;
    const u = (leaf.x - grid.x) * scale + width / 2 - 0.5;
    const v = (leaf.z - grid.y) * scale + width / 2 - 0.5;
    if (Math.min(u, v) >= 1 && Math.max(u, v) < width - 2) {
      const i = Math.floor(u), j = Math.floor(v), k = 4 * (i + width * j);
      const cross = a => data[a] * dz - data[a + 1] * dx;
      const sample = a => lerp(lerp(cross(a), cross(a + 4), u - i),
        lerp(cross(a + width * 4), cross(a + width * 4 + 4), u - i), v - j);
      // A blade needs more room than the shader's point-like flecks,
      // especially over wet timber where Current softens the split.
      const bend = 1.8 * scale / (2 * 112);
      vx += (sample(k + 4 * width) - sample(k - 4 * width)) * bend;
      vz -= (sample(k + 4) - sample(k - 4)) * bend;
      if (Math.hypot(vx, vz) < 0.15) {
        // Even a small tilt breaks a dead-centre stall.
        const slip = 0.04 * Math.cos(leaf.heading ?? 0);
        vx += dz * slip;
        vz -= dx * slip;
      }
      wake = data[k + 2] / 255;
    }
  }
  const step = speed * dt / Math.max(1, Math.hypot(vx, vz) / 2);
  leaf.x += vx * step;
  leaf.z += vz * step;
  leaf.y = r.ay + r.dy * along(r, leaf.x, leaf.z) + 0.008 + 0.045 * wake;
  leaf.spin = wake * (dx * vz - dz * vx) * 8;
}

// A curved blade folded along the midrib. The two halves catch the
// sunlight in turn as it tumbles. On the water only the tip nods.
function blade(batch, leaf, time, scale) {
  const { x, y, z, heading, resting, floating, phase, colour } = leaf;
  const roll = resting ? 0 : floating ? 0.09 * Math.sin(time * 4 + phase) : time * 5.5 + phase;
  const tilt = resting ? 0 : floating ? 0.04 : 0.55 * Math.sin(time * 3.8 + phase);
  const c = Math.cos(heading), s = Math.sin(heading);
  function at(long, wide, fold) {
    const h = wide * Math.sin(roll) + fold * Math.cos(roll);
    const w = wide * Math.cos(roll) - fold * Math.sin(roll);
    const l = long * Math.cos(tilt) - h * Math.sin(tilt);
    return [x + scale * (l * c - w * s), y + scale * (long * Math.sin(tilt) + h * Math.cos(tilt)), z + scale * (l * s + w * c)];
  }
  const base = at(-0.08, 0, 0), vein = at(-0.01, -0.009, 0.005), tip = at(0.096, 0.015, -0.003);
  for (const side of [-1, 1]) {
    const edge = at(-0.01, -0.009 + 0.016 * side, 0);
    const shoulder = at(0.047, 0.011 * side, 0);
    batch.tri(base, vein, edge, colour);
    batch.tri(vein, shoulder, edge, colour);
    batch.tri(vein, tip, shoulder, colour);
  }
}

function insect(batch, bug, time, near) {
  const { kind, x, y, z, heading, phase, size } = bug;
  const c = Math.cos(heading) * size, s = Math.sin(heading) * size;
  const at = (f, w = 0, h = 0) => [x + c * f - s * w, y + h * size, z + s * f + c * w];
  const t = time * (0.91 + 0.08 * Math.cos(phase)) + phase;
  if (kind === 'dragonfly') {
    // A pinched blue abdomen, dark thorax and paired glassy eyes.
    batch.oval(at(0), at(-0.059), 0.0024 * size, 0.002 * size, 0x29949f, [0, 1, 0], 0.5);
    batch.oval(at(-0.014), at(0.01), 0.004 * size, 0.005 * size, 0x194855);
    for (const side of [-1, 1]) {
      if (near) batch.oval(at(0.005, side * 0.003), at(0.015, side * 0.003), 0.003 * size, 0.004 * size, 0x559d99);
      // The hind wings lag the forewings. Break up the outer edge with
      // a dark stigma that stays visible as the membranes turn edge on.
      for (const k of [-1, 1]) {
        const beat = 0.15 + 0.29 * Math.sin(74 * t + k);
        const root = at(k * 0.004), tip = at(k * 0.019, side * 0.052, beat * 0.052);
        const shoulder = at(k * 0.015 - 0.009, side * 0.036, beat * 0.034);
        const edge = at(k * 0.016 + 0.004, side * 0.041, beat * 0.041);
        const membrane = k > 0 ? 0xc7cebc : 0x9bafa8;
        batch.tri(root, edge, shoulder, membrane);
        if (near) {
          const mark = at(k * 0.016 + 0.001, side * 0.042, beat * 0.041);
          batch.tri(edge, mark, tip, 0x443931);
          batch.tri(shoulder, edge, mark, membrane);
          batch.tri(shoulder, tip, mark, membrane);
        } else batch.tri(shoulder, edge, tip, membrane);
      }
    }
  } else {
    // Dark scalloped margins, orange panels and cream forewing spots.
    const beat = 0.5 + (0.46 + 0.42 * Math.sin(4.5 * t)) * Math.sin(49 * t);
    batch.oval(at(-0.017), at(0.014), 0.002 * size, 0.002 * size, 0x37241e);
    for (const side of [-1, 1]) {
      const wing = (f, span) => at(f, side * span * Math.cos(beat), span * Math.sin(beat));
      const centre = wing(0, 0.014);
      let a = at(0.01), b = a;
      for (const [f, span] of BUTTERFLY) {
        const edge = wing(f, span);
        const inner = near && span ? wing(0.8 * f, 0.8 * span + 0.0028) : edge;
        batch.tri(centre, b, inner, 0xd97824);
        if (a !== b) batch.tri(a, b, edge, 0x201819);
        if (inner !== edge) batch.tri(b, inner, edge, span === 0.04 ? 0xffeac6 : 0x201819);
        a = edge;
        b = inner;
      }
    }
  }
}

const BUTTERFLY = [[0.022, 0.031], [0.011, 0.04], [-0.004, 0.033], [-0.018, 0.025], [-0.021, 0.012], [-0.009, 0]];

// Stable patrols. Dragonflies pause on station between dashes over a
// pool. Butterflies work a looser figure of eight through the grass.
function patrol(bug, seconds, dem) {
  const { reach: r, phase, cx, cz } = bug;
  const t = seconds * (0.86 + 0.13 * Math.sin(phase)) + phase;
  if (r) {
    const dart = smoothstep(-0.36, 0.36, Math.sin(1.53 * t)) - 0.5;
    const forward = dart * Math.min(2.4, r.length * 0.6) + 0.06 * Math.sin(t * 3);
    const side = Math.min(0.9, r.half * 0.5) * Math.sin(1.1 * t) * 0.4 + 0.05 * Math.sin(3.5 * t);
    bug.x = cx + (r.dx * forward + r.dz * side) / r.length;
    bug.z = cz + (r.dz * forward - r.dx * side) / r.length;
    bug.y = r.ay + r.dy * along(r, bug.x, bug.z) + 0.54 + 0.19 * Math.sin(t) + 0.025 * Math.sin(7 * t);
    bug.heading = Math.atan2(r.dz, r.dx) + Math.PI * smoothstep(0.5, -0.5, Math.cos(1.53 * t)) + 0.12 * Math.sin(3 * t);
  } else {
    bug.x = cx + Math.sin(t * 1.4) * 0.85 + 0.09 * Math.sin(t * 5);
    bug.z = cz + Math.sin(t * 2.8) * 0.43;
    bug.y = dem.at(bug.x, bug.z) + 0.72 + 0.36 * Math.sin(1.7 * t) + 0.065 * Math.sin(9 * t);
    bug.heading = Math.atan2(Math.cos(t * 2.8), Math.cos(t * 1.4));
  }
}

// Disperse a few sunlit seed motes through the canopy. Midges stay in
// a tight cloud at the water's edge, bobbing independently of the wind.
function specks(batch, site, env, eye, breeze) {
  const { x, y, z, phase, wet } = site;
  const { weather, seconds } = env;
  const exposure = wet ? 1 : smoothstep(0.86, 0.25, weather.cover) * smoothstep(0, 10, env.sun.altitude);
  if (!exposure || distance(site, eye) > 9) return;
  for (let i = 0; i < 12; i++) {
    const t = seconds + phase + i * 9.72;
    const a = (t * 0.22) % 1, reach = wet ? 0.27 : 2.1;
    const wind = wet ? 0.03 : (a - 0.5) * 0.68 * breeze / Math.max(weather.speed, 0.1);
    const u = x + reach * Math.cos(t * (wet ? 7.3 : 0.84)) + wind * weather.wind[0];
    const v = z + reach * Math.sin(t * (wet ? 4.2 : 1.3)) + wind * weather.wind[1];
    const h = y + (wet ? 0.19 * Math.sin(11 * t) : 0.75 * Math.sin(t) - a * 0.28);
    const d = Math.hypot(u - eye.x, v - eye.z, h - eye.y);
    const radius = 0.005 * exposure * smoothstep(0.3, 1, d) * smoothstep(6, 2.6, d) * (wet ? 1 : Math.sin(a * Math.PI));
    if (radius > 0.001) batch.tri([u - radius, h, v], [u, h + radius * 1.6, v + radius], [u + radius, h - radius, v - radius], i % 3 ? 0xe1c68d : 0x715c39);
  }
}

export class Drift {
  constructor(viewer, habitat) {
    this.viewer = viewer;
    this.habitat = habitat;
    this.leaves = [];
    this.insects = [];
    this.random = random(177);
    this.next = 0;
  }

  // The stream list comes from the listener's spatial index. Cache the few
  // reaches close enough to carry insects or receive a leaf. Trees.around
  // reuses its result, so retain only the crown data we need.
  patch(eye, reaches) {
    const { trees, dem } = this.viewer;
    if (this.origin && distance(eye, this.origin) < 4 && this.loaded === trees.tiles?.length) return;
    this.origin = { x: eye.x, y: eye.y, z: eye.z };
    this.loaded = trees.tiles?.length;
    this.streams = reaches.filter(r => {
      const t = along(r, eye.x, eye.z);
      return Math.hypot(r.ax + t * r.dx - eye.x, r.az + t * r.dz - eye.z) < r.half + 23;
    });
    this.crowns = [];
    this.tips = [];
    trees.around(eye.x, eye.z, 19, tree => {
      if (!GUMS.has(tree.form)) return;
      const radius = trees.shapes[tree.shape].radius * tree.wide;
      const { x, z } = tree;
      const y = tree.y + tree.height * 0.68;
      const d = Math.hypot(eye.x - x, eye.z - z);
      if (d < 13) this.crowns.push({ x, z, y, radius });
      // The wind catches the exposed outer tips over the stream. A
      // narrow line of these gums can stand in front of hundreds inland.
      if (d >= 13 + radius) return;
      const r = nearest(this.streams, x, z, radius * 0.9);
      if (r) {
        const t = along(r, x, z);
        const angle = Math.atan2(r.az + t * r.dz - z, r.ax + t * r.dx - x);
        this.tips.push({ x, z, y, radius, angle });
      }
    });
    this.patrols = [];
    this.motes = [];
    const i = Math.round(eye.x / 9), j = Math.round(eye.z / 9);
    for (let a = i - 2; a <= i + 2; a++) for (let b = j - 2; b <= j + 2; b++) {
      const rand = random(Math.imul(a, 73856093) ^ Math.imul(b, 19349663));
      const x = 9 * a + 5 * rand() - 2.5, z = 9 * b + 5 * rand() - 2.5;
      const r = nearest(this.streams, x, z, 2);
      const phase = rand() * TAU;
      if (r) {
        const t = along(r, x, z);
        const cx = r.ax + r.dx * t, cz = r.az + r.dz * t;
        this.patrols.push({ kind: 'dragonfly', phase, cx, cz, reach: r });
        this.motes.push({ x: lerp(cx, x, 0.65), y: r.ay + t * r.dy + 1.05, z: lerp(cz, z, 0.65), phase, wet: true });
      } else if (rand() < 0.55 && MEADOW.has(this.habitat.cover(x, z))) {
        this.patrols.push({ kind: 'butterfly', phase, cx: x, cz: z });
      }
      if (this.crowns.length) this.motes.push({ x, y: dem.at(x, z) + 1.95, z, phase });
    }
    const range = bug => (bug.cx - eye.x) ** 2 + (bug.cz - eye.z) ** 2;
    this.patrols.sort((a, b) => range(a) - range(b));
  }

  shed(dt, weather, breeze) {
    this.next -= dt;
    if (this.next > 0 || this.leaves.length >= 9) return;
    const rand = this.random;
    const tips = this.tips.length && (!this.crowns.length || rand() < 0.4);
    const trees = tips ? this.tips : this.crowns;
    if (!trees.length) return;
    this.next = (1.7 + 3 * rand()) / (0.75 + Math.min(2, breeze * 0.3));
    const tree = trees[Math.floor(rand() * trees.length)];
    const angle = tips ? tree.angle + 0.88 * (rand() - 0.5) : TAU * rand();
    const r = (tips ? 0.74 + rand() * 0.25 : 0.38 + rand() * 0.53) * tree.radius;
    this.leaves.push({
      x: tree.x + Math.cos(angle) * r, y: tree.y, z: tree.z + Math.sin(angle) * r,
      phase: rand() * TAU, heading: angle, size: 0.72 + 0.5 * rand(),
      colour: [0xc1974e, 0x997046, 0x908643, 0x85603a][Math.floor(rand() * 4)],
      life: 24, fall: 1 + 0.66 * rand() + 0.06 * weather.rain,
    });
  }

  fall(leaf, dt, time, weather, breeze) {
    const { ground, dem, current } = this.viewer;
    const t = time + leaf.phase;
    leaf.life -= dt;
    if (leaf.resting) return true;
    if (leaf.floating) {
      const r = nearest(this.streams, leaf.x, leaf.z, 0);
      if (!r) return false;
      floatLeaf(leaf, r, current, dt);
      leaf.heading += (0.35 * Math.sin(t * 2) + leaf.spin) * dt;
    } else {
      const carry = 0.37 * breeze / Math.max(0.1, weather.speed);
      leaf.x += dt * (0.79 * Math.cos(t * 3) + weather.wind[0] * carry);
      leaf.z += dt * (0.66 * Math.sin(t * 4) + weather.wind[1] * carry);
      leaf.y -= dt * leaf.fall * (1 + 0.25 * Math.sin(5 * t));
      leaf.heading += dt * (1 + Math.sin(t) * 2.4);
    }
    const { x, y, z } = leaf;
    const r = nearest(this.streams, x, z, 3.5);
    let floor = dem.at(x, z), level = -Infinity;
    if (r) {
      const s = along(r, x, z), half = r.half;
      level = r.ay + s * r.dy;
      const d = Math.hypot(x - r.ax - r.dx * s, z - r.az - r.dz * s);
      const across = (x - r.ax) * r.dz < (z - r.az) * r.dx ? -d : d;
      const bend = lerp(r.bend ?? 0, r.endBend ?? 0, s);
      floor = creekHeight({ across, d, half, bend, y: level - creekLevel(half) }, x, z, floor);
      const painted = ground.paint.waterDepth(x, z);
      if (painted != null) floor = dem.at(x, z) + ground.paint.lift(x, z);
      const depth = painted ?? level - floor;
      if (d > half || depth < 0.012) level = -Infinity;
    }
    if (level > -Infinity) {
      if (y <= level + 0.008) {
        leaf.floating = true;
        leaf.y = level + 0.008;
      }
    } else if (y <= floor || leaf.floating) {
      leaf.floating = false;
      leaf.resting = true;
      leaf.y = floor + 0.008;
      leaf.life = 5;
    }
    return true;
  }

  update(dt, env, batch) {
    const { camera: { position: eye }, clearance, dem } = this.viewer;
    const { reduced, sun, weather, month, seconds, reaches } = env;
    this.insects.length = 0;
    if (reduced || clearance > 18 || sun.altitude < -4) {
      this.leaves.length = 0;
      return;
    }
    this.patch(eye, reaches);
    const gusts = frame.uGusts.value;
    const breeze = gustAt(eye.x - gusts.x, eye.z - gusts.y, weather);
    const summer = month < 6 || month > 8;
    if (summer && (weather.temp ?? 18) > 11 && sun.altitude > -2 && weather.rain < 0.35 && weather.speed < 6) {
      if (sun.altitude > 5 && (weather.temp ?? 18) > 14) {
        for (const bug of this.patrols) {
          patrol(bug, seconds, dem);
          const d = distance(eye, bug);
          bug.size = smoothstep(0.15, 0.6, d) * smoothstep(13, 7, d);
          if (bug.size < 0.08) continue;
          insect(batch, bug, seconds, d < 5);
          this.insects.push(bug);
          if (this.insects.length >= 6) break;
        }
      }
      for (const site of this.motes) specks(batch, site, env, eye, breeze);
    }
    this.shed(dt, weather, breeze);
    for (let i = this.leaves.length - 1; i >= 0; i--) {
      const leaf = this.leaves[i];
      if (leaf.life <= 0 || distance(leaf, eye) > 20 || !this.fall(leaf, dt, seconds, weather, breeze)) {
        this.leaves.splice(i, 1);
        continue;
      }
      const size = leaf.size * smoothstep(0, 1, leaf.life) * smoothstep(17, 12, distance(leaf, eye));
      if (size) blade(batch, leaf, seconds + leaf.phase, size);
    }
  }
}
