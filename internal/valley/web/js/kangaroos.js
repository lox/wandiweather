import { drawHead } from './roo-head.js';
import { random } from './grow.js';
import { PADDOCKS } from './habitat.js';
import { clamp, lerp, smoothstep } from './maths.js';

// Offset in the grazing patch and resting heading. Rotate the whole group
// between paddocks. Leave room between animals for a turn and a sweep of tail.
const SPACING = [[0, 0, 1.29], [2.92, 1.52, -1.38], [-2.83, -0.97, 0.69], [1.7, -4, 2.3], [-2.4, 3.7, -0.4]];
const FUR = [0x83786b, 0x756d61, 0x877564, 0x736861, 0x958672];

const turn = angle => Math.atan2(Math.sin(angle), Math.cos(angle));

// Each animal keeps its own side of the mob and fans out a little into
// open ground. Use the original spacing so repeated scares cannot spread
// them out beyond the edge of their paddock.
function lanes(mob, x, z, dx, dz, length) {
  const nx = dz / length, nz = -dx / length;
  return mob.map(a => {
    const fan = 0.48 * (nx * a.offsetX + nz * a.offsetZ);
    const u = x + a.offsetX + nx * fan - a.x;
    const v = z + a.offsetZ + nz * fan - a.z;
    return { x: a.x, z: a.z, dx: u, dz: v, length: Math.hypot(u, v) };
  });
}

// Pick a lane for the whole mob just once per disturbance. Favour cover
// beyond the run, but leave enough room for the flankers to miss trunks.
function retreat(mob, { camera: { position: eye }, trees }) {
  const { x, z, home } = mob[0];
  const trunks = [];
  trees.around(home.x, home.z, 62, t => {
    if (t.height > 2) trunks.push({ x: t.x, z: t.z });
  });
  const distance = Math.max(1, Math.hypot(x - eye.x, z - eye.z));
  let best;
  for (let i = 0; i < 24; i++) {
    const angle = i * Math.PI / 12;
    const dx = home.x + 26 * Math.sin(angle) - x;
    const dz = home.z + 26 * Math.cos(angle) - z;
    const length = Math.hypot(dx, dz);
    if (length < 14) continue;
    const away = Math.hypot(x + dx - eye.x, z + dz - eye.z);
    if (away < 14) continue;
    const paths = lanes(mob, x + dx, z + dz, dx, dz, length);
    let shelter = 50, clear = true;
    for (const tree of trunks) {
      shelter = Math.min(shelter, Math.hypot(tree.x - x - dx, tree.z - z - dz));
      for (const path of paths) {
        const u = tree.x - path.x, v = tree.z - path.z;
        const f = clamp((u * path.dx + v * path.dz) / (path.length * path.length));
        if ((u - path.dx * f) ** 2 + (v - path.dz * f) ** 2 < 1.5 ** 2) clear = false;
      }
      if (!clear) break;
    }
    // Prefer a first bound away from the visitor, even when the
    // closest shelter lies behind them.
    const direction = ((x - eye.x) * dx + (z - eye.z) * dz) / (length * distance);
    const score = away - length * 0.65 - shelter * 0.22 + 7 * direction;
    if (clear && (!best || score > best.score)) best = { paths, score };
  }
  if (!best) {
    home.retry = 2;
    return;
  }
  // Let the front animals clear the lane first. A rhythm matched to
  // stride length keeps smaller, quicker bounds from causing collisions.
  const [lead] = best.paths;
  const ahead = path => path.x * lead.dx + path.z * lead.dz;
  const order = best.paths.slice().sort((a, b) => ahead(b) - ahead(a));
  for (const [i, a] of mob.entries()) {
    const path = best.paths[i], rank = order.indexOf(path);
    const bounds = Math.ceil(path.length / (3.35 * Math.sqrt(a.scale)));
    const step = path.length / bounds;
    const period = step / (6.72 - 0.14 * rank);
    const heading = Math.atan2(path.dx, -path.dz);
    a.walked = 0;
    a.pause = 2.6 + a.seed;
    a.run = { ...path, bounds, period, step, heading,
      from: a.heading, turn: turn(heading - a.heading), time: -0.42 - rank * 0.128 };
  }
}

// In each stride the hind feet stay planted for the first 18%. The hips
// travel past them, then the ankles swing forward to meet the next landing.
const CONTACT = 0.18;
function bound(a, run, dem) {
  const { x, z, dx, dz, time, period, step, bounds } = run;
  if (time < 0) {
    a.heading = run.from + run.turn * smoothstep(-0.42, -0.12, time);
    a.compress = smoothstep(-0.24, -0.04, time);
    a.running = smoothstep(-0.24, 0, time);
    return;
  }
  a.heading = run.heading;
  const stride = time / period;
  const n = Math.min(bounds, Math.floor(stride)), phase = clamp(stride - n);
  const support = clamp(phase / CONTACT);
  const flight = clamp((phase - CONTACT) / (1 - CONTACT));
  const half = CONTACT / 2;
  let along = stride - half;
  a.running = 1;
  a.compress = support < 1 ? Math.sin(Math.PI * support) : 0;
  a.reach = (phase < CONTACT ? half - phase : lerp(-half, half, smoothstep(0, 1, flight))) * step / a.scale;

  // Start and finish at rest. Under constant acceleration the body
  // moves half as far through these two contacts as the others.
  if (n === 0 && phase < CONTACT) {
    along = half * support ** 2;
    a.reach = -along * step / a.scale;
    a.compress = 1 - smoothstep(0, 1, support);
  } else if (n >= bounds) {
    a.run = null;
    a.settling = phase < 0.85 ? run : null;
    along = bounds - half * (1 - support) ** 2;
    a.reach = (bounds - along) * step / a.scale;
    a.running = smoothstep(0.85, 0, phase);
  }
  a.x = x + dx * along / bounds;
  a.z = z + dz * along / bounds;
  a.sweep = a.reach * a.scale / (step * half);
  a.tail = a.running * Math.sin((phase - 0.19) * 2 * Math.PI) * smoothstep(0, CONTACT, stride);
  a.hop = n < bounds ? Math.sin(Math.PI * flight) : 0;
  if (n >= bounds || !flight) {
    a.y = dem.at(a.x, a.z);
    return;
  }
  // Take gravity from the chord between takeoff and landing. Following
  // the heightfield in mid-air would pull the animal over every bump.
  const height = t => dem.at(x + dx * t / bounds, z + dz * t / bounds);
  const base = lerp(height(n + half), height(n + 1 - half), flight);
  a.y = base + 4.905 * ((1 - CONTACT) * period) ** 2 * flight * (1 - flight);
}

// A few bites at a time within the same patch of grass. Check only the
// next step, including any space a companion is already moving into.
function graze(a, mob, trees) {
  a.pause = 2.9 + a.seed + 0.8 * Math.sin(a.phase);
  const step = 0.23 + 0.04 * a.seed;
  const distance = step * a.scale;
  if (a.walked + distance > 1.4) return;
  const dx = distance * Math.sin(a.heading), dz = -distance * Math.cos(a.heading);
  const x = a.x + dx, z = a.z + dz;
  if (Math.hypot(x - a.home.x, z - a.home.z) > 32) return;
  for (const b of mob) {
    if (a === b) continue;
    const other = b.walk ?? b;
    if (Math.hypot(other.x - x, other.z - z) < 2) return;
  }
  let blocked = false;
  trees.around(x, z, 1.5, t => {
    if (t.height > 1 && Math.hypot(t.x - x, t.z - z) < 1.5) blocked = true;
  });
  if (blocked) return;
  a.walked += distance;
  a.walk = { x, z, dx, dz, step, t: 0 };
}

// Bring the hands and tail forward with the hind feet still planted.
// Brace on that tripod and swing both feet through together. Subtract
// the body's travel from each offset so the supports stay fixed in world space.
function stepForward(a, dt, dem) {
  const walk = a.walk;
  const hurry = a.home.alarm || a.watch > 0.35;
  const t = walk.t = clamp(walk.t + dt * (hurry ? 4 : 1) / (1.06 + 0.32 * a.seed));
  const body = smoothstep(0.03, 0.97, t);
  const hands = smoothstep(0.02, 0.34, t);
  const tail = smoothstep(0, 0.36, t);
  const feet = smoothstep(0.43, 0.81, t);
  a.x = walk.x - walk.dx * (1 - body);
  a.z = walk.z - walk.dz * (1 - body);
  a.y = dem.at(a.x, a.z);
  a.handReach = walk.step * (hands - body);
  a.handLift = 0.056 * 4 * hands * (1 - hands);
  a.tailReach = walk.step * (tail - body);
  a.tailLift = 0.049 * 4 * tail * (1 - tail);
  a.brace = smoothstep(0.31, 0.43, t) * smoothstep(0.97, 0.81, t);
  a.reach = walk.step * (feet - body);
  a.footLift = 0.105 * 4 * feet * (1 - feet);
  if (t === 1) a.walk = null;
}

function advance(a, dt, { dem, trees }, eye, distance, mob) {
  a.phase += dt * a.tempo;
  const run = a.run ?? a.settling;
  if (run) {
    a.bite = a.chew = 0;
    a.watch = 0;
    a.lastRange = distance;
    a.gaze *= Math.exp(-dt * 7);
    a.alert = lerp(a.alert, 1, 1 - Math.exp(-dt * 8));
    run.time += dt;
    bound(a, run, dem);
    return;
  }

  // Unhurried intervals on lookout, with smaller head turns separated
  // by stillness. Each animal keeps its own rhythm after the first glance.
  a.interval -= dt;
  if (a.interval <= 0) {
    a.lookout = !a.lookout;
    a.interval = (a.lookout ? 3.5 + (a.joey ? 1.9 : 0) : 8) + 1.4 * Math.sin(a.phase);
  }
  a.glance -= dt;
  if (a.glance <= 0) {
    a.glance = 1.36 + 0.6 * Math.sin(a.phase * 1.8);
    a.look = Math.sin(a.phase * 2.5) * 0.74;
  }
  // Motion towards the animal, rather than proximity alone, holds
  // its attention. Give it time to turn its head before the body.
  const approaching = a.lastRange == null ? distance < 8.5 : distance < a.lastRange - 0.4;
  if (approaching) a.watch = smoothstep(13, 8.5, distance);
  if (a.lastRange == null || approaching || distance > a.lastRange) a.lastRange = distance;
  a.watch = Math.max(0, a.watch - dt * a.tempo * 0.23);
  const grazing = !a.lookout && a.watch < 0.05 && a.alert < 0.01 && !a.home.alarm;
  if (grazing && !a.walk && a.interval > 1.5) {
    a.pause -= dt;
    if (a.pause <= 0) graze(a, mob, trees);
  }
  // Crop, pull, chew. Keep the muzzle clear while transferring weight.
  const jaw = a.phase * 3.2 + a.seed * 6;
  const pull = smoothstep(-0.26, 0.8, Math.sin(jaw + 0.52 * Math.sin(a.phase)));
  const bite = a.walk ? 0 : pull * (1 - a.alert) * smoothstep(0, 0.32, a.pause);
  a.bite = lerp(a.bite, bite, 1 - Math.exp(-dt * 14));
  a.chew = (0.5 + 0.5 * Math.sin(jaw * 3.28)) * (1 - 0.76 * a.bite) * (1 - 0.82 * a.alert);
  if (a.walk) return stepForward(a, dt, dem);
  const alert = a.lookout ? 1 : smoothstep(0.12, 0.63, a.watch);
  a.alert = lerp(a.alert, alert, 1 - Math.exp(-dt * (alert > a.alert ? 7 : 3)));
  const error = turn(Math.atan2(eye.x - a.x, a.z - eye.z) - a.heading);
  const look = clamp(error, -1.12, 1.12);
  const target = lerp(a.look * (0.26 + 0.74 * a.alert), look, a.watch);
  a.gaze = lerp(a.gaze, target, 1 - Math.exp(-dt * 7));
  a.heading += (error - look * 0.7) * a.watch * a.alert * (1 - Math.exp(-dt * 1.7));
}

// Local coordinates are metres forward, up and across. One skin runs from
// the tip of the tail through the pelvis, ribcage and throat. Sections roll
// with the spine as the animal leans over its hands to crop the grass.
function draw(a, dem, batch, distance, grazing, viewScale) {
  const close = distance < 42 * a.scale * viewScale;
  const { x, y, z, scale, fur, phase, hop, reach, running, compress, alert } = a;
  const s = Math.sin(a.heading), c = Math.cos(a.heading);
  // Feet are the fixed origin. When a grazer sits back to look around,
  // the rump travels behind the heels and the shins straighten beneath it.
  const sit = alert * (1 - running);
  const back = sit * (a.joey ? 0.126 : 0.225);
  const point = (f, h, w = 0) => [
    x + scale * ((f - back) * s + w * c), y + scale * h, z + scale * (w * s - (f - back) * c),
  ];
  const floor = (f, w = 0) => {
    const p = point(f, 0, w);
    return (dem.at(p[0], p[2]) - y) / scale;
  };
  const side = width => [scale * width * c, 0, scale * width * s];
  const oval = (p, q, w, h, tint, taper = 0) => batch.oval(p, q, scale * w, scale * h, tint, undefined, taper);
  const section = (f, h, w, width, depth, angle, tint = fur, under = tint, ao = 1) => {
    const r = -Math.sin(angle) * depth * scale;
    return [point(f, h, w), side(width), [r * s, Math.cos(angle) * depth * scale, -r * c], tint, under, ao];
  };
  const pose = (feed, watch, run) => lerp(lerp(feed, watch, alert), run, running);
  // Swing two lengths about the pelvis and shoulder. Interpolating the
  // ends directly would pull the chin into the chest on the way up.
  const { brace, handReach, handLift, footLift, seed } = a;
  const build = smoothstep(0.91, 1.11, scale) + 0.24 * (seed - 0.5);
  const bulk = 0.92 + 0.18 * build;
  const hip = pose(0.618, 0.62, 0.62 + 0.045 * hop) - 0.115 * compress + 0.055 * brace;
  const shift = Math.sin(phase * 1.27) * 0.016 * (1 - running);
  const breath = Math.sin(phase * 2.55) * 0.005;
  const spine = pose(-0.37 - 0.15 * brace, (a.joey ? 1.09 : 0.9) + 0.095 * (seed - 0.5) + 0.12 * a.watch, 0.08 + 0.12 * a.sweep);
  const length = 0.49 + sit * (a.joey ? 0.014 : 0.068);
  const shoulder = length * Math.cos(spine);
  const rise = length * Math.sin(spine) + pose(floor(shoulder), 0, 0) + breath;
  const chest = hip + rise;
  const feedingTilt = -0.79;
  const tilt = pose(feedingTilt, a.joey ? 1.19 : 1.135, 0.42);
  const neck = shoulder + pose(0.34, 0.315, 0.3) * Math.cos(tilt);
  const feed = 0.204 + floor(neck + 0.08) + 0.039 * (1 - a.bite) + 0.065 * brace;
  const skull = chest + (0.28 + 0.035 * sit) * Math.sin(tilt)
    + pose(feed - chest - 0.28 * Math.sin(feedingTilt), 0, 0);
  const carry = a.joey ? sit : 0;
  const wrist = shoulder + pose(0.117, 0.105, 0.092) + handReach - 0.008 * carry;
  if (grazing && distance < 23) {
    // Same axes as point(), inverted to put grass roots in local metres.
    // Pair each contact's forward offset with the load it bears.
    const fade = smoothstep(23, 15, distance);
    const down = fade * (1 - running) * (1 - smoothstep(0, 0.37, alert));
    const muzzle = neck + 0.084;
    grazing.uGrazers.value.set([
      x, z, s / scale, -c / scale,
      reach, fade * smoothstep(0.09, 0, footLift + hop * 0.25),
      a.tailReach - back, fade * smoothstep(0.06, 0, a.tailLift + running * 0.4),
      wrist - back + 0.04, down * smoothstep(0.06, 0, handLift),
      muzzle - back, down * smoothstep(0.35, 0.21, skull - floor(muzzle)),
    ], 12 * grazing.uGrazerCount.value++);
  }
  const belly = 0xc2b6a6, throat = 0xcec1ac;
  const trunk = (f, h, w, d, angle, under = belly, shade = 1) =>
    section(f, h, shift, w * bulk, d * (0.96 + 0.08 * build), angle, fur, under, shade);
  const tail = (t, h, r, bend, tint = fur) => {
    // The lower third stays on the ground during the push. The arch
    // changes shape as the hips travel past that support.
    const support = smoothstep(0.19, 0.57, t);
    const f = -t * 1.22 + support * a.tailReach;
    const line = hip + t * (0.16 * a.tail - 0.12);
    const sway = lerp(shift, 0.055 * Math.sin(seed * 9), support);
    const rest = h + support * (floor(f, sway) + a.tailLift)
      + 0.055 * brace * (1 - support) * smoothstep(0.19, 0.26, t);
    return section(f, lerp(rest, line, running), sway, r, r * 1.08, lerp(bend, 0.1, running), tint, tint,
      lerp(0.56 + 0.44 * smoothstep(0.04, 0.22, h), 1, running));
  };
  batch.loft([
    tail(1, 0.044, 0.005, -0.1, 0x2a2726),
    tail(0.975, 0.041, 0.023, -0.07, 0x393534),
    tail(0.875, 0.038, 0.03, 0, 0x504944),
    tail(0.76, 0.043, 0.037, 0.025),
    tail(0.64, 0.055, 0.047, 0.13),
    tail(0.58, 0.069, 0.05, 0.28),
    tail(0.525, 0.094, 0.055, 0.46),
    tail(0.45, 0.158, 0.068, 0.76),
    tail(0.36, 0.276, 0.083, 0.98),
    tail(0.27, 0.408, 0.094, 0.91),
    tail(0.19, hip - 0.089, 0.117, 0.81),
    trunk(-0.125, hip - 0.026, 0.148, 0.152, pose(0.27, 0.78, 0.26), fur, 0.87),
    trunk(-0.047, hip + 0.006, 0.177, 0.202, pose(0.04, 0.87, 0.19), 0xb4a693, 0.92),
    trunk(0.008, hip + 0.022 + 0.031 * sit, 0.181, 0.213, pose(-0.12, 0.9, 0.17), belly, 0.93),
    trunk(shoulder * 0.18, hip + rise * 0.18 + 0.021, 0.184, 0.223, spine * 0.92, belly, 0.91),
    trunk(shoulder * 0.39, hip + rise * 0.39 + 0.018, 0.175, 0.211, spine, belly, 0.95),
    trunk(shoulder * 0.58, hip + rise * 0.58 + 0.012, 0.163, 0.186, spine + 0.04),
    trunk(shoulder * 0.8, hip + rise * 0.8 + 0.006, 0.151, 0.176, spine),
    trunk(shoulder, chest, 0.134, 0.151, lerp(spine, tilt, 0.45), throat),
    trunk(lerp(shoulder, neck, 0.26), lerp(chest, skull, 0.26), 0.106, 0.121, tilt, throat),
    trunk(lerp(shoulder, neck, 0.52), lerp(chest, skull, 0.52), 0.083, 0.094, tilt, throat, 0.96),
    trunk(lerp(shoulder, neck, 0.76), lerp(chest, skull, 0.76), 0.074, 0.081, tilt, throat, 0.92),
    trunk(neck - 0.012, skull - pose(0.003, 0.029, 0.018), 0.069, 0.074, tilt, throat, 0.81),
    trunk(neck + 0.014, skull, 0.054, 0.048, tilt * 0.7, throat, 0.73),
  ], close ? 22 : 10);

  drawHead(a, batch, point, neck, skull, shift, close);
  if (a.joey) {
    // A soft pouch rooted in the abdomen. Slide the little head back
    // beneath the skin before she leans forward or pushes off.
    const peek = smoothstep(0.64, 0.98, alert) * (1 - smoothstep(0, 0.54, running));
    const pocket = (along, out, w, d, tint, ao) => section(
      along * Math.cos(spine) + out * Math.sin(spine),
      hip + along * Math.sin(spine) - out * Math.cos(spine) + pose(floor(0.2), 0, 0),
      shift, w, d, spine, tint, 0xcbbba6, ao);
    batch.loft([
      pocket(-0.107, 0.103, 0.05, 0.058, fur, 0.76),
      pocket(-0.064, 0.152, 0.103, 0.089, fur, 0.84),
      pocket(0.017, 0.179, 0.134, 0.116, fur, 0.95),
      pocket(0.102, 0.189, 0.124, 0.111, 0xaa9681, 0.96),
      pocket(0.172, 0.199, 0.104, 0.082 + 0.018 * peek, 0xb29e88, 0.91),
      pocket(0.193, 0.21, 0.088, 0.067 + 0.02 * peek, 0x907d69, 0.68),
      pocket(0.188, 0.21, 0.073, 0.053 + 0.02 * peek, 0x4a382e, 0.54),
    ], close ? 16 : 8);
    if (peek > 0) {
      const stretch = Math.sin(phase * 2.1 - seed * 5);
      const f = 0.104 + (0.257 + 0.011 * stretch) * peek;
      const h = hip + 0.041 + (0.108 + 0.014 * stretch) * peek;
      const look = 0.51 + 0.58 * Math.sin(1.58 * phase) + 0.24 * a.gaze;
      const w = shift + 0.035 * peek * look;
      const young = (u, v, r = 0) => point(f + 0.5 * u, h + 0.59 * v, w + 0.59 * r);
      oval(point(f - 0.094, h - 0.125, shift), point(f + 0.014, h + 0.018, w),
        0.049, 0.049, 0x948574, 0.19);
      drawHead({ phase: 1.43 * phase, seed: 1 - seed, gaze: look, alert: 1, running: 0,
        watch: a.watch, fur: 0x908172 }, batch, young, 0, 0, 0, close);
    }
  }

  for (const sign of [-1, 1]) {
    // The deep thigh folds over a much slimmer shin. The long foot rests
    // flat from hock to toe, swinging forward under the body in flight.
    const leg = (f, h, w, r, d, angle, tint = fur, shade = 1) =>
      section(f, h, w * sign, r, d, angle, tint, tint, shade);
    const knee = pose(0.208, 0.18, 0.19 + 0.38 * reach) + 0.056 * compress + 0.35 * reach * brace;
    const fold = hip - pose(0.244, 0.235, 0.225 - 0.076 * hop) + sign * shift;
    const ankle = -0.115 + reach + back, width = 0.114;
    const hock = 0.058 + 1.4 * footLift + 0.177 * hop + floor(ankle, sign * width) * (1 - hop);
    batch.loft([
      leg(-0.03, hip + 0.148, 0.054, 0.035, 0.053, -1.33),
      leg(-0.026, hip + 0.117, 0.094, 0.076, 0.122, -1.33),
      leg(-0.015, hip + 0.076, 0.121, 0.092, 0.161, -1.34),
      leg(0.006, hip + 0.019, 0.133, 0.107 * bulk, 0.189, -1.36),
      leg(knee * 0.23, hip - 0.05, 0.144, 0.115 * bulk, 0.205, -1.37),
      leg(knee * 0.44, lerp(hip, fold, 0.5), 0.15, 0.111, 0.19, -1.4),
      leg(knee * 0.69, lerp(hip, fold, 0.77), 0.151, 0.098, 0.152, -1.45),
      leg(knee * 0.91, fold + 0.006, 0.15, 0.081, 0.105, -1.53),
      leg(knee * 0.98, fold - 0.025, 0.15, 0.067, 0.079, -1.65),
      leg(knee - 0.014, fold - 0.049, 0.15, 0.059, 0.067, -1.91 + 0.23 * sit),
      leg(lerp(knee, ankle, 0.19), lerp(fold, hock, 0.23), 0.146, 0.056, 0.068, -2.15 + 0.5 * sit, fur, 0.79),
      leg(lerp(knee, ankle, 0.43), lerp(fold, hock, 0.41), 0.131, 0.045, 0.053, -2.2 + 0.46 * sit, 0x968776, 0.93),
      leg(lerp(knee, ankle, 0.74), lerp(fold, hock, 0.71), 0.118, 0.033, 0.037, -2.13 + 0.43 * sit, 0x998a75),
      leg(ankle, hock, width, 0.032, 0.043, -1.8, 0x928369, 0.82),
      leg(ankle, hock - 0.029, width, 0.022, 0.024, -1.62, 0x594d45, 0.48),
    ], close ? 18 : 8);
    // The heel leads the toes off the ground. Keep the outer toe and
    // the taper of the long central claw on that same rolling plane.
    const footHeight = u => {
      const t = u / 0.36;
      const local = (1.4 - 0.52 * t) * footLift + floor(ankle + u, sign * width) + lerp(0.043, 0.016, t);
      const airborne = 0.219 - t * (0.15 - 0.062 * a.sweep);
      return lerp(local, airborne, hop);
    };
    const foot = (u, w, d, tint) => leg(ankle + u, footHeight(u), width, w, d,
      -0.4 * hop - 1.4 * footLift, tint, 0.58 + 0.42 * hop + 2 * footLift);
    batch.loft([
      foot(-0.045, 0.009, 0.01, 0x625548),
      foot(-0.031, 0.026, 0.031, 0x716255),
      foot(-0.006, 0.032, 0.038, 0x75665a),
      foot(0.038, 0.03, 0.034, 0x968772),
      foot(0.112, 0.027, 0.026, 0x857563),
      foot(0.205, 0.036, 0.024, 0x69594c),
      foot(0.255, 0.032, 0.026, 0x3f342e),
      foot(0.292, 0.022, 0.018, 0x332c27),
      foot(0.319, 0.018, 0.016, 0x2a231e),
      foot(0.337, 0.011, 0.012, 0x201c19),
      foot(0.36, 0.003, 0.004, 0x191716),
    ], close ? 10 : 6);

    if (close) {
      const toe = (u, w) => point(ankle + u, footHeight(u), sign * (width + w));
      oval(toe(0.19, 0.021), toe(0.305, 0.032), 0.014, 0.016, 0x362d26, 0.23);
      oval(toe(0.279, 0.031), toe(0.32, 0.032), 0.008, 0.009, 0x191716, 0.42);
    }

    // The forearms close towards the belly as the animal stands. Leave
    // room around the pouch, and allow the elbows to flex on a slow step.
    const hand = pose(0.117, 0.039, 0.069) + 0.077 * carry;
    // Release the ground early as the chest rises, then carry the
    // wrists with the shoulders for the rest of the swing.
    const planted = floor(wrist + 0.047, sign * hand) + 0.104 + handLift;
    const paw = pose(lerp(planted, chest - 0.36, smoothstep(0, 0.14, alert)),
      chest - 0.373 + sign * shift, chest - 0.17) + 0.062 * carry;
    const elbow = shoulder + pose(0.015, 0.014, -0.03) + handReach * 0.36 - handLift * 0.34;
    const joint = chest - pose(0.18, 0.163, 0.158) + 0.32 * handLift;
    const curl = pose(0.038, -0.019, -0.035);
    // Follow the forearm, including the nearly horizontal fold in a bound.
    const bend = Math.atan2(paw - joint, wrist - elbow);
    const arm = (f, h, w, r, d, tint = fur, ao = 1, turn = 0) => {
      const upper = smoothstep(joint - 0.12, chest, h);
      const muscle = 1 + upper * (0.18 * build - 0.13);
      const angle = lerp(-Math.PI / 2, bend, turn);
      return leg(f, h, w + sign * shift * upper, r * muscle, d * muscle, angle, tint, ao);
    };
    const forearm = (t, r, d, tint) => arm(lerp(elbow, wrist, t), lerp(joint, paw, t),
      lerp(0.148, hand, t * (0.89 + 0.11 * t)), r, d, tint, 1, 0.6 + 0.4 * Math.sin(Math.PI * t));
    batch.loft([
      arm(shoulder - 0.04, chest + 0.081, 0.054, 0.029, 0.036),
      arm(shoulder - 0.017, chest + 0.055, 0.079, 0.051, 0.058),
      arm(shoulder - 0.004, chest + 0.019, 0.098, 0.062, 0.065),
      arm(shoulder + 0.002, chest - 0.031, 0.121, 0.064, 0.072),
      arm(shoulder, chest - 0.078, 0.14, 0.055, 0.06),
      arm(elbow - 0.012, joint + 0.044, 0.148, 0.047, 0.05),
      arm(elbow, joint, 0.148, 0.04, 0.044, fur, 0.86, 0.42),
      forearm(0.14, 0.041, 0.044),
      forearm(0.29, 0.042, 0.046),
      forearm(0.56, 0.038, 0.04, 0x978873),
      forearm(0.81, 0.029, 0.033, 0x97856e),
      arm(wrist, paw, hand, 0.026, 0.028, 0x675543, 1, 0.42),
      arm(wrist + 0.009, paw - 0.032, hand, 0.035, 0.027, 0x4a3b2e),
      arm(wrist + 0.4 * curl, paw - 0.055, hand, 0.026, 0.016, 0x38291e),
      arm(wrist + curl, paw - 0.081, hand, 0.016, 0.012, 0x25211e),
      arm(wrist + curl * 1.25, paw - 0.091, hand, 0.005, 0.004, 0x1a1815),
    ], close ? 12 : 7);
    // Let the digits fan away from the palm and then hook underneath.
    if (close) for (let digit = -2; digit <= 2; digit++) {
      const w = sign * (hand + 0.014 * digit);
      const tip = paw - 0.098 + 0.003 * digit * digit;
      const pad = point(wrist + 0.012, paw - 0.034, w);
      const knuckle = point(wrist + 0.46 * curl + 0.01, tip + 0.018, w);
      const nail = point(wrist + 1.4 * curl, tip, w + sign * digit * 0.002);
      oval(pad, knuckle, 0.008, 0.011, 0x392d21, 0.04);
      oval(point(wrist + 0.46 * curl + 0.011, tip + 0.027, w), nail, 0.006, 0.008, 0x191512, 0.54);
    }
  }
}

export class Kangaroos {
  constructor(viewer, { watchMothers = false } = {}) {
    this.viewer = viewer;
    const rand = random(741), individual = random(1673);
    this.mobs = (viewer.habitat?.paddocks ?? PADDOCKS).map(([x, z], field) => {
      const home = { x, z, y: viewer.dem.at(x, z), dusk: 13 + rand() * 11, retry: 0 };
      const angle = field * 2.4, c = Math.cos(angle), s = Math.sin(angle);
      return SPACING.slice(0, 3 + Math.floor(rand() * 3)).map(([u, v, direction], i) => {
        const offsetX = u * c - v * s, offsetZ = u * s + v * c;
        const seed = individual();
        const joey = i === 1 && seed > 0.32 && seed < 0.6;
        const lookout = i === 0 || (watchMothers && joey);
        return {
          seed, joey, lookout,
          pause: 0.7 + 2.05 * seed, walked: 0, bite: 0, chew: 0,
          handReach: 0, handLift: 0, tailReach: 0, tailLift: 0, footLift: 0, brace: 0,
          home, offsetX, offsetZ, x: x + offsetX, z: z + offsetZ, y: viewer.dem.at(x + offsetX, z + offsetZ),
          heading: turn(angle + direction + 0.34 * (rand() - 0.5)), phase: rand() * 14, tempo: 0.76 + rand() * 0.42,
          scale: 1.05 - 0.08 * i + rand() * 0.07, fur: FUR[Math.floor(rand() * FUR.length)],
          interval: lookout ? 5.9 + 1.2 * i : 4.8 + 1.94 * (i - 1),
          alert: lookout ? 1 : 0, lastRange: null, watch: 0, gaze: i ? 0 : -0.46,
          look: i ? 0.5 * Math.cos(i * 2) : -0.46, glance: 1.22 + i * 0.5,
          hop: 0, reach: 0, running: 0, compress: 0, sweep: 0, tail: 0,
        };
      });
    });
    this.animals = this.mobs.flat();
  }

  update(dt, { sun, weather, reduced, viewScale = 1 }, batch, grazing) {
    if (sun.altitude < -8 || sun.altitude > 24 || weather.rain >= 2 || weather.gust > 17) return;
    const { camera: { position: eye }, dem } = this.viewer;
    for (const mob of this.mobs) {
      const { home } = mob[0];
      if (sun.altitude > home.dusk || Math.hypot(home.x - eye.x, home.z - eye.z, home.y - eye.y) > 190) continue;
      const range = a => Math.hypot(a.x - eye.x, a.y - eye.y, a.z - eye.z);
      home.retry = Math.max(0, home.retry - dt);
      if (!reduced && !home.retry && !mob.some(a => a.run || a.settling)) {
        // Finish a weight transfer quickly before pushing off. Choose
        // the route from the new footholds, even if the walker backs up.
        if (mob.some(a => range(a) < 6.5)) home.alarm = true;
        if (home.alarm && !mob.some(a => a.walk)) {
          home.alarm = false;
          retreat(mob, this.viewer);
        }
      }
      for (const a of mob) {
        const d = range(a);
        if (!reduced) advance(a, dt, this.viewer, eye, d, mob);
        if (d < 156) draw(a, dem, batch, d, grazing, viewScale);
      }
    }
  }
}
