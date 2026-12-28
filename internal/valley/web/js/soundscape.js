// The listener shares the viewer's east, up, south coordinate system.
// Project a sound into the camera frame. Web Audio faces down negative Z.
import { clamp, lerp, smoothstep } from './maths.js';

export function relative({ camera, yaw, pitch, roll = 0 }, point) {
  const eye = camera.position;
  const x = point.x - eye.x, y = point.y - eye.y, z = point.z - eye.z;
  const right = x * Math.cos(yaw) + z * Math.sin(yaw);
  const forward = x * Math.sin(yaw) - z * Math.cos(yaw);
  const up = y * Math.cos(pitch) - forward * Math.sin(pitch);
  // The pilot view banks about the forward axis after yaw and pitch.
  return {
    right: right * Math.cos(roll) + up * Math.sin(roll),
    front: forward * Math.cos(pitch) + y * Math.sin(pitch),
    up: up * Math.cos(roll) - right * Math.sin(roll),
  };
}

// Match NOISE_GLSL in frame.js and windAt in trees.js. Sample once for the
// listener, in metres relative to the same moving gusts as the foliage.
function hash(x, z) {
  let v = Math.imul(x, 0x9e3779b1) ^ Math.imul(z, 0x85ebca77);
  v = Math.imul(v ^ v >>> 16, 0x7feb352d);
  v = Math.imul(v ^ v >>> 15, 0x846ca68b);
  return ((v ^ v >>> 16) >>> 8) / 16777216;
}

// A bend may put the fast channel and a pool on opposite sides of the
// listener. Pan the shared babble between them as their contributions change.
export function runningWater({ pool, riffle }) {
  const fast = 0.82 * riffle.gain, gain = 0.55 * pool.gain + fast;
  const t = gain ? fast / gain : 0;
  return { gain, x: lerp(pool.x, riffle.x, t), y: lerp(pool.y, riffle.y, t), z: lerp(pool.z, riffle.z, t) };
}

// Check the line of sight over intervening hills. The elevation survey
// predates the creek cuts, so lift the endpoints out of the uncut ground.
export function obstruction(dem, eye, point) {
  const distance = Math.hypot(point.x - eye.x, point.z - eye.z);
  if (distance <= 12) return 0;
  const from = Math.max(eye.y, dem.at(eye.x, eye.z));
  const to = Math.max(point.y, dem.at(point.x, point.z));
  let above = 0;
  const steps = Math.ceil(distance / 5);
  for (let i = 1; i < steps; i++) {
    const t = i / steps;
    const ground = dem.at(lerp(eye.x, point.x, t), lerp(eye.z, point.z, t));
    above = Math.max(above, ground - lerp(from, to, t));
  }
  return smoothstep(0.6, 4, above) * smoothstep(12, 25, distance);
}

const ease = t => t ** 3 * (t * (6 * t - 15) + 10);
export function gustAt(x, z, { speed, gust }) {
  const u = x * 0.022, v = z * 0.022;
  const i = Math.floor(u), j = Math.floor(v);
  const row = k => lerp(hash(i, k), hash(i + 1, k), ease(u - i));
  const noise = lerp(row(j), row(j + 1), ease(v - j));
  return lerp(speed * 0.55, gust, smoothstep(0.3, 0.8, noise));
}

// Relative amplitudes for each recording. Wildlife is a simulation, driven by
// the displayed season and Sun and the weather at the selected time.
export function acousticFrame({ clearance, sun, month, breeze, seconds }, weather, habitat) {
  const { pool, riffle, canopy, roof, sheltered } = habitat;
  const water = Math.max(pool.gain, riffle.gain);
  const trees = canopy.gain;
  const low = smoothstep(80, 12, clearance);
  const shelter = sheltered ? 0.38 : 1;
  const wind = 1 - Math.exp(-breeze / 5);
  const rain = 1 - Math.exp(-Math.sqrt(Math.max(0, weather.rain - 0.05)) * 0.56);
  const day = smoothstep(-5, 4, sun.altitude);
  const morning = sun.azimuth < 180;
  const twilight = 1 - smoothstep(3, 28, Math.abs(sun.altitude));
  const warm = smoothstep(10, 22, weather.temp ?? 16);
  const summer = month >= 11 || month <= 3;
  const quiet = (1 - smoothstep(3, 13, breeze)) * (1 - smoothstep(0.2, 7, weather.rain));
  const birds = low * day * quiet * (0.46 + 0.54 * trees);
  const insects = low * warm * quiet;
  // Different periods let the insect chorus swell and fall away from the wind.
  const pulse = 0.73 + 0.17 * Math.sin(seconds * 0.71) + 0.1 * Math.sin(seconds * 1.21);
  return {
    pool: 0.98 * pool.gain * smoothstep(36, 3, pool.distance),
    riffle: runningWater(habitat).gain,
    rush: 0.7 * riffle.gain,
    wind: (0.14 + 0.83 * wind + 0.24 * (1 - low)) * (1 - 0.48 * trees) * shelter,
    leaves: trees * (0.09 + 1.05 * wind) * shelter,
    rain: rain * (0.66 + 0.38 * trees) * shelter,
    roof: rain * roof.gain * (sheltered ? 0.95 : 0.67),
    drops: rain * water * 0.62,
    thunder: weather.storm ? 0.77 : 0,
    cicada: summer ? 0.18 * insects * trees * smoothstep(6, 32, sun.altitude) * pulse : 0,
    crickets: 0.48 * insects * (1 - day) * pulse,
    frog: low * (1 - day) * (0.4 + 0.6 * warm) * smoothstep(0, 0.22, water)
      * (0.35 + 0.49 * weather.wet) * (1 - smoothstep(3, 12, weather.rain)),
    magpie: birds * (0.44 + (morning ? 0.41 : 0.15) * twilight),
    kookaburra: birds * (0.18 + 0.52 * twilight),
    currawong: birds * (0.37 + 0.21 * trees),
  };
}

// Choose a point once per call. HRTF panning then follows the listener,
// even halfway through a turn or a walk past a singing bird.
export function callPoint(name, { camera, trees }, near, wind, random = Math.random) {
  const eye = camera.position;
  const angle = random() * Math.PI * 2;
  if (name === 'frog') {
    const { x, y, z } = near.pool;
    return { x: x + 3 * Math.cos(angle), y: y + 0.1, z: z + 3 * Math.sin(angle) };
  }
  if (name === 'thunder') {
    const bearing = Math.atan2(-wind[1], -wind[0]) + (random() - 0.5);
    return { x: eye.x + 180 * Math.cos(bearing), y: eye.y + 45, z: eye.z + 180 * Math.sin(bearing) };
  }
  // Over open paddocks a distant call can still carry from off in the sky.
  const range = 15 + 22 * random();
  const target = { x: eye.x + Math.cos(angle) * range, y: eye.y + 9, z: eye.z + Math.sin(angle) * range };
  let perch = target, best = 24;
  trees.around(target.x, target.z, best, tree => {
    if (tree.height < 4) return;
    const d = Math.hypot(tree.x - target.x, tree.z - target.z);
    if (d >= best) return;
    best = d;
    // Trees.around reuses one object for the entire visit.
    perch = { x: tree.x, y: tree.y + 0.76 * tree.height, z: tree.z };
  });
  return perch;
}

// Use the audio clock. Dragging the time strip must never queue a day's
// worth of calls. Start again with a short wait when a habitat comes alive.
export function chorus(random = Math.random) {
  const groups = [
    { names: ['magpie', 'currawong', 'kookaburra'], gap: 12, spread: 18 },
    { names: ['frog'], gap: 9, spread: 13 },
    { names: ['thunder'], gap: 24, spread: 35 },
  ];
  return (time, levels, available) => {
    const calls = [];
    for (const g of groups) {
      const live = g.names.filter(name => levels[name] > 0.035 && available.has(name));
      if (!live.length) {
        g.next = undefined;
        continue;
      }
      g.next ??= time + 1.6 + random() * 4;
      if (time < g.next) continue;
      const choices = live.length === 1 ? live : live.filter(name => name !== g.last);
      const total = choices.reduce((n, name) => n + levels[name], 0);
      let pick = random() * total;
      g.last = choices.find(name => (pick -= levels[name]) <= 0) ?? choices.at(-1);
      calls.push(g.last);
      g.next = time + g.gap + g.spread * random() + 8 * (1 - clamp(total));
    }
    return calls;
  };
}
