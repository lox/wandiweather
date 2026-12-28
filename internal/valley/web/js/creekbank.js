// Undergrowth follows the turns in the water ribbon. The land-cover cells are
// wider than the whole creek, so they cannot tell us which way a bank faces.
import { CLUSTER } from './forest.js';
import { random } from './grow.js';
import { BRAMBLE, FERN, TUSSOCK } from './leaves.js';
import { lerp, smoothstep } from './maths.js';
import { creekBed, creekDrift, creekLevel } from './ribbons.js';

export const BROADLEAF = 3, SHRUB = 6;
export const RUNNER_MAX = 0.32; // metres, below the smallest upright shrub
export const TWIG_REACH = 24;
export const LIMB_RINGS = [0, 0.01, 0.18, 0.36, 0.53, 0.68, 0.85, 0.99, 1];

// Sample behind each bank independently. The central 10 m cell often sees
// water or the other bank. These are visual habitats, not species records.
export function bankHabitat(dem, { cell, width, height, x0, y1 }, map) {
  // The ground texture is released after upload. The original cover class
  // and four-bit canopy fraction fit together in one byte per ten-metre cell.
  const cells = new Uint8Array(width * height);
  for (let i = 0; i < cells.length; i++) cells[i] = map[4 * i] | (map[4 * i + 2] & 0xf0);
  return (x, z, nx, nz) => {
    const col = Math.floor((x - x0) / cell), row = Math.floor((z + y1) / cell);
    if (col < 0 || row < 0 || col >= width || row >= height) return null;
    const value = cells[row * width + col];
    const kind = value & 15, shade = (value >> 4) / 15;
    if (kind === 0 || (kind >= 2 && kind <= 4) || kind === 14) return null;
    const rise = (dem.at(x - nx * cell, z - nz * cell) - dem.at(x, z)) / cell;
    const scrub = kind >= 10 && kind <= 12;
    const open = kind === 1 || kind === 5;
    const damp = kind === 9 || kind === 10;
    return { shade, rise, scrub, open, damp };
  };
}

// Follow the main stem through the same rings as LIMB_VERTEX. Clip each
// span to where the water intersects the wood, leaving dry arches clear.
function wetStem(segments, x, z, tipX, tipZ, radius, stick, level, tipLevel, waterAt, depth) {
  const dx = tipX - x, dz = tipZ - z, phase = 43 * radius;
  let prev;
  for (const t of LIMB_RINGS) {
    // A trunk starts up on the bank. Its last few rings follow the water
    // independently of the height at which the butt is buried.
    if (!stick && t < 0.53) continue;
    const bow = Math.sin(Math.PI * t);
    const turn = bow * (0.034 * Math.sin(5 * t + 7 * phase) + 0.009 * Math.sin(17 * t + 12 * phase));
    const u = t === 1 ? tipX : x + dx * t - dz * turn;
    const v = t === 1 ? tipZ : z + dz * t + dx * turn;
    const y = waterAt(u, v);
    const lift = lerp(stick ? -0.33 : 2.5, -0.16, t) + bow * (1 + Math.sin(13 * t + 8 * phase));
    const h = Math.abs(lerp(level, tipLevel, t) + radius * lift - y);
    const r = radius * (1 - 0.58 * t);
    // A ring has six sides. Its width narrows as the waterline moves
    // away from the centre towards the upper or lower pair of vertices.
    const clearance = 0.866 * r - h;
    const wet = clearance > 0 && depth(u, v) > 0.01;
    const point = [u, v, r - h / Math.sqrt(3), y];
    if (prev && prev.wet && wet) segments.push(...prev.point, ...point);
    if (prev && prev.wet !== wet) {
      // A gravel shelf can end the contact before the stem lifts clear.
      // Bisect from the wet side, keeping the last point still in water.
      let inside = wet ? 1 : 0, outside = 1 - inside;
      for (let i = 0; i < 6; i++) {
        const s = (inside + outside) / 2;
        if (lerp(prev.clearance, clearance, s) > 0 && depth(lerp(prev.point[0], u, s), lerp(prev.point[1], v, s)) > 0.01) inside = s;
        else outside = s;
      }
      if (inside > 0 && inside < 1) {
        const end = prev.point.map((value, i) => lerp(value, point[i], inside));
        if (wet) segments.push(...end, ...point);
        else segments.push(...prev.point, ...end);
      }
    }
    prev = { point, wet, clearance };
  }
}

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
export function creekBanks({ data, index, bar }, eyeX, eyeZ, reach, habitat) {
  const plants = [], limbs = [], segments = [];
  const inRange = (x, z) => (x - eyeX) ** 2 + (z - eyeZ) ** 2 <= reach * reach;
  const nearTwig = (x, z) => inRange(x, z) && (x - eyeX) ** 2 + (z - eyeZ) ** 2 <= (TWIG_REACH + 8) ** 2;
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
    const pad = reach + 2 * Math.abs(data[first + 3]) + 11;
    if (Math.min(data[first], data[next]) > eyeX + pad || Math.max(data[first], data[next]) < eyeX - pad ||
        Math.min(data[first + 2], data[next + 2]) > eyeZ + pad || Math.max(data[first + 2], data[next + 2]) < eyeZ - pad) continue;

    const half = data[first + 5];
    for (const side of [0, 7]) {
      const a = edge(first + side), b = edge(next + side);
      const length = Math.hypot(b.x - a.x, b.z - a.z);
      if (!length) continue;
      const sign = side ? -1 : 1;
      const nx = -sign * (b.z - a.z) / length, nz = sign * (b.x - a.x) / length;
      const site = habitat?.((a.x + b.x) / 2 - 3 * nx, (a.z + b.z) / 2 - 3 * nz, nx, nz);
      const grade = Math.abs(a.y - b.y) / length;
      // Dense canes on breaks in the lowland canopy, sparse under closed
      // forest. A shaded, fast tributary gets a lower fern-rich fringe.
      const bramble = site?.scrub ? (1 - smoothstep(0.52, 0.94, site.shade)) *
        (1 - smoothstep(0.025, 0.09, grade)) * (1 - smoothstep(490, 670, a.y)) : 0;
      const fern = site?.damp ? 0.18 + 0.52 * site.shade : 0.21;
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
      const patchAt = (t) => {
        const p = Math.min(2, Math.floor(3 * t));
        return lerp(patches[p], patches[p + 1], smoothstep(p, p + 1, 3 * t));
      };
      const floodLine = (patch, bend) => (1.84 - 0.63 * patch) * smoothstep(0.15, 0.62, bend);
      // A clearing behind a bank can leave a grassy strip at the water.
      // In that case keep the default mix and check each root and runner.
      const near = habitat && !site ? (x, z) => inRange(x, z) && habitat(x, z, nx, nz) : inRange;
      const count = Math.ceil(length * 6);
      for (let k = 0; k < count; k++) {
        const t = (k + rnd()) / count;
        const u = lerp(a.x, b.x, t), v = lerp(a.z, b.z, t);
        const bend = gravel(t, u, v);
        const patch = patchAt(t);
        const stand = lerp(from, to, smoothstep(0, 1, t));
        const seed = rnd(), back = 0.12 + 2.35 * rnd();
        // Leave bare gravel below the flood line. Higher up, a few
        // thickets reach back out over the ends of the bar.
        const line = floodLine(patch, bend);
        if (back < line) continue;
        const exposed = Math.min(bend, 0.76) * (1 - smoothstep(0.05, 0.63, back - line));
        const cover = smoothstep(0.24, 0.66, stand + 0.62 * (patch - 0.5) - 0.86 * Math.min(bend, exposed));
        if (rnd() > cover) continue;
        const x = u - nx * back, z = v - nz * back;
        const size = (0.54 + 0.78 * cover) * (0.64 + 0.91 * rnd());
        const fringe = (back < 0.85 ? 0.36 : 0.12) + (site?.open ? 0.48 : 0);
        const thicket = bramble * smoothstep(0.23, 0.68, stand * 0.56 + patch * 0.44 - 0.22 * bend);
        const layer = rnd() < fringe ? TUSSOCK : seed < thicket ? BRAMBLE : rnd() < fern ? FERN : rnd() < patch ? SHRUB : BROADLEAF;
        const height = Math.max(0.34, size * (site?.open ? 0.65 : layer === BRAMBLE ? 1.18 : half < 2 ? 0.82 : 1));
        // Large bushes carry many small sprays, low shoots a single one.
        const leaves = layer < FERN && size > 0.94 ? layer + CLUSTER : layer;
        // Cull only after consuming the random sequence for this plant.
        if (near(x, z)) plants.push(x, lerp(a.y, b.y, t), z, seed, nx, nz, height, leaves);
        // Root a pair of low runners on the light side of some thickets.
        // Sample them independently so moving the window across a parent
        // never moves its shoots or changes the next plant in the sequence.
        if ((layer >= FERN && layer !== BRAMBLE) || height < 0.8 || seed > 0.26 || back < line + 0.38) continue;
        const runner = random(seed * 0x100000000);
        for (const way of [-1, 1]) {
          const along = t + way * (0.06 + 0.16 * runner()) / length;
          const up = back - 0.1 - 0.15 * runner();
          const edgeX = lerp(a.x, b.x, along), edgeZ = lerp(a.z, b.z, along);
          const rx = edgeX - nx * up, rz = edgeZ - nz * up;
          const turn = runner(), height = RUNNER_MAX * (0.48 + 0.52 * runner());
          if (along < 0 || along > 1 || !near(rx, rz)) continue;
          if (up < floodLine(patchAt(along), gravel(along, edgeX, edgeZ))) continue;
          plants.push(rx, lerp(a.y, b.y, along), rz, turn, nx, nz, height, layer);
        }
      }
      // Extend established bramble stands into rising scrub, stopping at
      // changes in land use. Keep this draw independent of the waterline.
      if (bramble > 0 && site.rise > 0.03) {
        const spread = random(a.seed ^ 0xd12e);
        const width = 7.5 * smoothstep(0.03, 0.26, site.rise);
        for (let i = 0; i < length * width * 0.86; i++) {
          const t = spread(), back = 2.35 + width * spread(), seed = spread();
          const u = lerp(a.x, b.x, t), v = lerp(a.z, b.z, t);
          const x = u - nx * back, z = v - nz * back;
          if (!inRange(x, z)) continue;
          const density = 0.56 * lerp(from, to, t) + 0.44 * patchAt(t) - 0.22 * gravel(t, u, v);
          if (seed > bramble * smoothstep(0.23, 0.68, density) || !habitat(x, z, nx, nz)?.scrub) continue;
          plants.push(x, lerp(a.y, b.y, t), z, seed, nx, nz, 1.28 + patchAt(t) * 0.85, BRAMBLE);
        }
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
      if (!inRange(x, z)) continue;
      const across = half * (large ? 1.22 + 0.28 * wood() : 0.58 + 0.38 * wood() + 0.24 * Math.tanh(bend));
      const downstream = (stick ? 0.68 + wood() : 2.7 * wood() - 1.0) / length;
      const tipX = u + nx * across + downstream * (b.x - a.x);
      const tipZ = v + nz * across + downstream * (b.z - a.z);
      // A piece buried under a bar cannot break the current.
      if (depth(tipX, tipZ) < 0.025 || (stick && depth(x, z) < 0.025)) continue;
      const radius = stick ? 0.023 + 0.042 * wood() : large ? 0.14 + 0.07 * wood() : 0.052 + 0.054 * wood();
      const level = lerp(a.y, b.y, t);
      const tipLevel = lerp(a.y, b.y, t + downstream);
      const waterAt = (u, v) => level + (b.y - a.y) * ((u - x) * (b.x - a.x) + (v - z) * (b.z - a.z)) / (length * length);
      limbs.push(x, level, z, tipLevel, tipX, tipZ, radius, Number(stick));
      wetStem(segments, x, z, tipX, tipZ, radius, stick, level, tipLevel, waterAt, depth);
    }
  }
  return { plants, limbs, segments };
}
