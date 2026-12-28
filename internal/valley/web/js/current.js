// A small patch of current around the eye. Paint it when the bank moves,
// from the same stones and timber as the scene, including those behind us.
// RG: metres to bend the streamlines, B: broken water, A: submerged detail.
import { THREE, uniform, vec3 } from './gpu.js';
import { clamp, smoothstep } from './maths.js';

const SPAN = 64, SCALE = 12, N = SPAN * SCALE;

// The mapped reaches are ordered downstream. Only keep those that could
// give an obstacle in the patch its downstream direction.
function nearby({ data, index }, x, z) {
  const reaches = [];
  for (let i = 0; i < index.length; i += 6) {
    const a = index[i] * 7, b = index[i + 2] * 7;
    if (data[a + 6] < 0) break; // the ponds
    const u = (data[a] + data[a + 7]) / 2, v = (data[a + 2] + data[a + 9]) / 2;
    const dx = (data[b] + data[b + 7]) / 2 - u, dz = (data[b + 2] + data[b + 9]) / 2 - v;
    const length = Math.hypot(dx, dz);
    if (!length || Math.max(Math.abs(u - x), Math.abs(v - z)) > SPAN / 2 + length + data[a + 5] + 5) continue;
    reaches.push({ i, u, v, dx: dx / length, dz: dz / length, length, y: data[a + 1], drop: data[b + 1] - data[a + 1] });
  }
  return reaches;
}

export class Current {
  constructor(water, tiles) {
    this.water = water;
    this.tiles = tiles.filter((t) => t.stones.length).map(({ key, stones }) => ({ key, stones }));
    const texture = new THREE.DataTexture(new Uint8Array(N * N * 4), N, N);
    texture.minFilter = texture.magFilter = THREE.LinearFilter;
    this.shared = { uCurrent: uniform(texture), uCurrentGrid: uniform(vec3()) };
  }

  update(bank) {
    if (bank === this.bank) return;
    this.bank = bank;
    const { uCurrent, uCurrentGrid } = this.shared;
    const grid = uCurrentGrid.value;
    grid.z = 0;
    if (!bank) return [];
    // Snap to whole metres so a new window keeps the same texel centres.
    const x = Math.round(bank.x), z = Math.round(bank.z);
    const reaches = nearby(this.water, x, z);
    if (!reaches.length) return [];
    const pixels = uCurrent.value.image.data;
    new Uint32Array(pixels.buffer).fill(0x00008080);
    const add = (u, v, level, r, strength) => {
      if (Math.max(Math.abs(x - u), Math.abs(z - v)) > SPAN / 2 + 5) return;
      let nearest, best = Infinity;
      for (const reach of reaches) {
        const { dx, dz, length, y, drop } = reach;
        const a = u - reach.u, b = v - reach.v, t = clamp(a * dx + b * dz, 0, length);
        const d = (a - t * dx) ** 2 + (b - t * dz) ** 2;
        if (d < best && Math.abs(level - y - drop * t / length) < 0.8) { best = d; nearest = reach; }
      }
      if (!nearest) return;
      disturb(pixels, (u - x) * SCALE + N / 2, (v - z) * SCALE + N / 2, Math.max(0.08, r), strength, nearest);
    };
    for (const { key, stones } of this.tiles) {
      if (Math.max(Math.abs(x - key[0]), Math.abs(z - key[1])) > 128 + SPAN / 2 + 5) continue;
      for (let i = 0; i < stones.length; i += 6) {
        const radius = stones[i + 3], level = stones[i + 4], submerged = level - stones[i + 1];
        if (submerged < -radius * 0.4) continue;
        // A rock just below the surface still disturbs the current. Deeper
        // ones show through the water without leaving a wake.
        const strength = 1 - smoothstep(0.62 * radius, 1.1 * radius + 0.09, submerged);
        add(stones[i], stones[i + 2], level, radius * 0.92, strength);
      }
    }
    const wood = bank.obstacles;
    for (let i = 0; i < wood.length; i += 4) add(wood[i], wood[i + 1], wood[i + 3], wood[i + 2], 1);
    grid.set(x, z, 1 / SPAN);
    uCurrent.value.needsUpdate = true;
    return reaches.map((r) => r.i);
  }
}

// Potential flow around a round obstacle: subtract r²/d² times the
// transverse distance from each streamline. Fade the disturbance within a
// few radii. The two shoulders leave narrow wakes that spread downstream.
function disturb(pixels, cx, cz, r, strength, { dx, dz }) {
  const tail = Math.min(4.5, 0.4 + 6 * r), reach = strength ? tail : 1.6 * r;
  const span = Math.ceil(reach * SCALE);
  for (let j = Math.max(0, Math.floor(cz) - span); j < Math.min(N, cz + span); j++) {
    for (let i = Math.max(0, Math.floor(cx) - span); i < Math.min(N, cx + span); i++) {
      const x = (i + 0.5 - cx) / SCALE, z = (j + 0.5 - cz) / SCALE;
      const d2 = x * x + z * z, along = x * dx + z * dz, side = x * dz - z * dx;
      if (along < -3 * r || Math.abs(side) > 3 * r || along > tail) continue;
      const k = 4 * (i + j * N);
      const d = Math.sqrt(d2) / r;
      pixels[k + 3] = Math.max(pixels[k + 3], 255 * (1 - smoothstep(0.82, 1.56, d)));
      if (!strength) continue;
      const push = strength * (1 - smoothstep(1.4, 3, d)) / Math.max(1, d * d);
      pixels[k] = clamp(pixels[k] + Math.round(112 * x * push), 0, 255);
      pixels[k + 1] = clamp(pixels[k + 1] + Math.round(112 * z * push), 0, 255);
      const front = 1 - smoothstep(0.92, 1.48, d);
      const trail = smoothstep(0, r, along) * (1 - smoothstep(0.05, 1, along / tail));
      const seam = 1 - smoothstep(0, 0.5 * r + 0.1 + 0.14 * along, Math.abs(Math.abs(side) - 0.65 * r - 0.2 * along));
      const broken = Math.max(front, trail * (0.23 + 0.77 * seam));
      pixels[k + 2] = Math.max(pixels[k + 2], 255 * strength * broken);
    }
  }
}
