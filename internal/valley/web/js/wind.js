// The same moving field as valueNoise in frame.js and windAt in trees.js.
// Keep the integer products at 32 bits, including west and north of origin.
import { lerp, smoothstep } from './maths.js';

function hash(x, z) {
  let h = Math.imul(x, 0x9e3779b1) ^ Math.imul(z, 0x85ebca77);
  h = Math.imul(h ^ (h >>> 16), 0x7feb352d);
  h = Math.imul(h ^ (h >>> 15), 0x846ca68b);
  return ((h ^ (h >>> 16)) >>> 8) / 16777216;
}

const fade = t => t ** 3 * (t * (t * 6 - 15) + 10);

function noise(x, z) {
  const i = Math.floor(x), j = Math.floor(z);
  const u = fade(x - i), v = fade(z - j);
  return lerp(lerp(hash(i, j), hash(i + 1, j), u), lerp(hash(i, j + 1), hash(i + 1, j + 1), u), v);
}

// The listener and wing sample metres relative to the moving gust field.
export function gustAt(x, z, { speed, gust }) {
  const n = noise(x * 0.022, z * 0.022);
  return lerp(speed * 0.55, gust, smoothstep(0.3, 0.8, n));
}

// Height above the local terrain. At windsock height use the shader's
// full gust, fading towards the prevailing wind above the ridge.
export function windAt(x, z, height, air) {
  const { wind, speed, gusts } = air;
  if (!gusts || speed < 0.05) return wind;
  const local = gustAt(x - gusts.x, z - gusts.y, air);
  const strength = lerp(local, speed, 0.75 * smoothstep(10, 200, height));
  const scale = strength / speed * lerp(0.55, 1, smoothstep(0, 5, height));
  return [wind[0] * scale, wind[1] * scale];
}

// A higher spur upwind disturbs the air in its lee. Shorter eddies
// travel with the main gusts. They can load one side of a wing at a time.
export function wake(x, y, z, dem, { wind, speed, gusts }) {
  if (!gusts || speed < 1) return 0;
  const dx = wind[0] / speed, dz = wind[1] / speed;
  const crest = Math.max(dem.at(x - 50 * dx, z - 50 * dz), dem.at(x - 140 * dx, z - 140 * dz));
  const shelter = smoothstep(0, 40, crest - y);
  if (!shelter) return 0;
  const eddy = noise((x - gusts.x) * 0.065, (z - gusts.y) * 0.065);
  return shelter * Math.min(2.4, (speed - 1) * 0.4) * (eddy * 2 - 1.15);
}
