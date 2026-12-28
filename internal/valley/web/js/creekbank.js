// Undergrowth follows the turns in the water ribbon. The land-cover cells are
// wider than the whole creek, so they cannot tell us which way a bank faces.
import { CLUSTER } from './forest.js';
import { random } from './grow.js';
import { FERN, TUSSOCK } from './leaves.js';
import { lerp, smoothstep } from './maths.js';
import { creekBed, creekDrift, creekLevel } from './ribbons.js';

const BROADLEAF = 3, SHRUB = 6;
export const TWIG_REACH = 24;

// Wash a few short twigs up together, mostly pointing along the stream.
// Only keep pieces with both ends on exposed gravel. The vertex shader
// seats each ring of the twig on the more detailed painted surface.
function strand(limbs, a, b, length, nx, nz, half, dry, near) {
  const rnd = random(a.seed ^ 0x74ec);
  const groups = Math.ceil(length / 3.4);
  for (let j = 0; j < groups; j++) {
    const t = (j + 0.15 + 0.7 * rnd()) / groups;
    const offset = half * (0.12 + 0.34 * rnd());
    const cx = lerp(a.x, b.x, t) + nx * offset, cz = lerp(a.z, b.z, t) + nz * offset;
    if (!dry(cx, cz)) continue;
    const angle = Math.atan2(b.z - a.z, b.x - a.x) + rnd() - 0.5;
    const level = lerp(a.y, b.y, t);
    for (let n = 2 + Math.floor(5 * rnd()); n > 0; n--) {
      const turn = angle + (rnd() - 0.5) * (n === 1 ? 4 : 1.45);
      const len = 0.2 + 0.8 * rnd() ** 2;
      const x = cx + (rnd() - 0.5) * 0.75, z = cz + (rnd() - 0.5) * 0.75;
      const tipX = x + Math.cos(turn) * len, tipZ = z + Math.sin(turn) * len;
      const radius = 0.008 + 0.012 * len + 0.009 * rnd();
      if (near(x, z) && dry(x, z) && dry(tipX, tipZ)) limbs.push(x, level, z, level, tipX, tipZ, radius, -1);
    }
  }
}

// buildWater emits two triangles per reach, then the dams and pools. Each
// cross-section is a pair of vertices, offset past the actual water's edge.
export function creekBanks({ data, index, bar }, eyeX, eyeZ, reach) {
  const plants = [], limbs = [], obstacles = [];
  const near = (x, z) => (x - eyeX) ** 2 + (z - eyeZ) ** 2 <= reach * reach;
  const nearTwig = (x, z) => near(x, z) && (x - eyeX) ** 2 + (z - eyeZ) ** 2 <= (TWIG_REACH + 8) ** 2;
  const edge = (i) => {
    const other = i + Math.sign(data[i + 3]) * 7;
    const x = data[i], z = data[i + 2];
    const nx = data[other] - x, nz = data[other + 2] - z;
    const seed = Math.imul(Math.round(x * 10), 7919) ^ Math.round(z * 10);
    const inset = 0.5 * (1 - data[i + 5] / Math.abs(data[i + 3]));
    return { x: x + nx * inset, y: data[i + 1], z: z + nz * inset, seed };
  };
  for (let i = 0; i < index.length; i += 6) {
    const first = index[i] * 7;
    if (data[first + 6] < 0) break;
    const next = index[i + 2] * 7;
    const pad = reach + 2 * Math.abs(data[first + 3]) + 3;
    if (Math.min(data[first], data[next]) > eyeX + pad || Math.max(data[first], data[next]) < eyeX - pad ||
        Math.min(data[first + 2], data[next + 2]) > eyeZ + pad || Math.max(data[first + 2], data[next + 2]) < eyeZ - pad) continue;

    const half = data[first + 5];
    for (const side of [0, 7]) {
      const a = edge(first + side), b = edge(next + side);
      const length = Math.hypot(b.x - a.x, b.z - a.z);
      if (!length) continue;
      const sign = side ? -1 : 1;
      const nx = -sign * (b.z - a.z) / length, nz = sign * (b.x - a.x) / length;
      // Positive on the exposed bar. Sample on the edge so a group of
      // roots sees the same bend as the water.
      const offset = (t) => bar ? lerp(bar[index[i]], bar[index[i + 2]], t) : 0;
      const gravel = (t, x, z) => bar ? sign * (offset(t) + creekDrift(x, z)) : 0;

      // The larger clearings follow the bends. Within them vary the cover
      // once per reach and again every few metres, sharing both end values
      // with neighbouring reaches so there are no seams between them.
      const rnd = random(a.seed), end = random(b.seed);
      const from = rnd(), to = end();
      const patches = [rnd(), rnd(), rnd(), end()];
      const count = Math.ceil(length * 6);
      for (let k = 0; k < count; k++) {
        const t = (k + rnd()) / count;
        const u = lerp(a.x, b.x, t), v = lerp(a.z, b.z, t);
        const bend = gravel(t, u, v);
        const p = Math.floor(3 * t);
        const patch = lerp(patches[p], patches[p + 1], smoothstep(p, p + 1, 3 * t));
        const stand = lerp(from, to, smoothstep(0, 1, t));
        const seed = rnd(), back = 0.12 + 2.35 * rnd();
        // Leave bare gravel below the flood line. Higher up, a few
        // thickets reach back out over the ends of the bar.
        const line = (1.84 - 0.63 * patch) * smoothstep(0.15, 0.62, bend);
        if (back < line) continue;
        const exposed = Math.min(bend, 0.76) * (1 - smoothstep(0.05, 0.63, back - line));
        const cover = smoothstep(0.24, 0.66, stand + 0.62 * (patch - 0.5) - 0.86 * Math.min(bend, exposed));
        if (rnd() > cover) continue;
        const x = u - nx * back, z = v - nz * back;
        const size = (0.54 + 0.78 * cover) * (0.64 + 0.91 * rnd());
        const layer = rnd() < (back < 0.85 ? 0.36 : 0.12) ? TUSSOCK : rnd() < 0.21 ? FERN : rnd() < patch ? SHRUB : BROADLEAF;
        // Large bushes carry many small sprays, low shoots a single one.
        const leaves = layer < FERN && size > 0.94 ? layer + CLUSTER : layer;
        // Cull only after consuming the random sequence for this plant.
        if (near(x, z)) plants.push(x, lerp(a.y, b.y, t), z, seed, nx, nz, size, leaves);
      }
      const depth = (x, z) => {
        const across = sign * (half - (x - a.x) * nx - (z - a.z) * nz);
        const t = ((x - a.x) * (b.x - a.x) + (z - a.z) * (b.z - a.z)) / (length * length);
        return creekLevel(half) - creekBed({ half, across, bend: offset(t) }, x, z);
      };
      const dry = (x, z) => {
        const inset = (x - a.x) * nx + (z - a.z) * nz;
        return inset > 0 && inset < half && depth(x, z) < -0.025;
      };
      strand(limbs, a, b, length, nx, nz, half, dry, nearTwig);
      // The butt of a fallen trunk is caught high on the bank. Shorter
      // sticks lodge in the shallows, often pointing along the flow.
      const wood = random(a.seed ^ 0x2abb);
      if (wood() >= length / 30) continue;
      const t = wood(), u = lerp(a.x, b.x, t), v = lerp(a.z, b.z, t);
      const bend = gravel(t, u, v);
      const stick = wood() < 0.51, large = !stick && wood() < 0.34;
      const back = stick ? -half * (0.45 + 0.24 * wood()) : 0.65 + 0.78 * wood();
      const x = u - nx * back, z = v - nz * back;
      if (!near(x, z)) continue;
      const across = half * (large ? 1.22 + 0.28 * wood() : 0.58 + 0.38 * wood() + 0.24 * Math.tanh(bend));
      const downstream = (stick ? 0.68 + wood() : 2.7 * wood() - 1.0) / length;
      const tipX = u + nx * across + downstream * (b.x - a.x);
      const tipZ = v + nz * across + downstream * (b.z - a.z);
      // A piece buried under a bar cannot break the current.
      if (depth(tipX, tipZ) < 0.025 || (stick && depth(x, z) < 0.025)) continue;
      const radius = stick ? 0.023 + 0.042 * wood() : large ? 0.14 + 0.07 * wood() : 0.052 + 0.054 * wood();
      const level = lerp(a.y, b.y, t);
      const tipLevel = lerp(a.y, b.y, t + downstream);
      // LIMB_VERTEX bends the wood between these exact contacts. Its tip
      // tapers to 42% of the radius at the butt.
      limbs.push(x, level, z, tipLevel, tipX, tipZ, radius, Number(stick));
      obstacles.push(tipX, tipZ, radius * 0.42, tipLevel);
      if (stick) obstacles.push(x, z, radius, level);
    }
  }
  return { plants, limbs, obstacles };
}
