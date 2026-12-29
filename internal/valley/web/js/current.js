// A small patch of current around the eye. Paint it when the bank moves,
// from the same stones and timber as the scene, including those behind us.
// RG: metres to bend the streamlines, B: turbulence, A: submerged detail.
// Keep the narrow, upstream breaking lip separate from the broader wake.
import { THREE, uniform, vec3 } from './gpu.js';
import { clamp, lerp, smoothstep } from './maths.js';
import { stoneWaterline } from './stones.js';

export const CURRENT_REACH = 22; // last visible metre of local wakes
const SPAN = 64, SCALE = 16, N = SPAN * SCALE;
const FULL = { left: 0, top: 0, right: N, bottom: N };
const wakeLength = width => Math.min(4.5, 0.4 + 5.5 * width);
const rockSpan = (radius, strength) => Math.ceil((strength ? wakeLength(radius * 0.92) : 1.6 * radius) * SCALE);

// Rocks stay put. Scroll their two maps by whole texels and repaint only
// the strips uncovered by the walk. Keep the strips disjoint because the
// deflections from overlapping wakes add up.
function scroll(rocks, x, z) {
  const dx = (x - rocks.x) * SCALE, dz = (z - rocks.z) * SCALE;
  rocks.x = x;
  rocks.z = z;
  const flow = new Uint32Array(rocks.pixels.buffer);
  const strips = [];
  if (Math.abs(dx) >= N || Math.abs(dz) >= N) {
    strips.push(FULL);
  } else {
    const shift = dz * N + dx;
    for (const map of [flow, rocks.impact]) map.copyWithin(Math.max(0, -shift), Math.max(0, shift));
    const top = Math.max(0, -dz), bottom = Math.min(N, N - dz);
    if (dz) strips.push({ left: 0, right: N, top: dz > 0 ? bottom : 0, bottom: dz > 0 ? N : top });
    if (dx) strips.push({ top, bottom, left: dx > 0 ? N - dx : 0, right: dx > 0 ? N : -dx });
  }
  for (const { left, top, right, bottom } of strips) {
    for (let row = top * N; row < bottom * N; row += N) {
      flow.fill(0x00008080, row + left, row + right);
      rocks.impact.fill(0, row + left, row + right);
    }
  }
  return strips;
}

// The mapped reaches are ordered downstream. Only keep those that could
// give an obstacle in the patch its downstream direction.
export function nearby({ data, index }, x, z) {
  const reaches = [];
  for (let i = 0; i < index.length; i += 6) {
    const a = index[i] * 7, b = index[i + 2] * 7;
    if (data[a + 6] < 0) break; // the ponds
    const u = (data[a] + data[a + 7]) / 2, v = (data[a + 2] + data[a + 9]) / 2;
    const dx = (data[b] + data[b + 7]) / 2 - u, dz = (data[b + 2] + data[b + 9]) / 2 - v;
    const length = Math.hypot(dx, dz);
    if (!length || Math.max(Math.abs(u - x), Math.abs(v - z)) > SPAN / 2 + length + data[a + 5] + 5) continue;
    reaches.push({
      i, u, v, dx: dx / length, dz: dz / length, length, y: data[a + 1], drop: data[b + 1] - data[a + 1],
      start: data[a + 6], end: data[b + 6],
    });
  }
  return reaches;
}

export class Current {
  constructor(water, tiles) {
    this.water = water;
    this.tiles = tiles.filter((t) => t.stones.length).map(({ key, stones }) => ({ key, stones }));
    const texture = new THREE.DataTexture(new Uint8Array(N * N * 4), N, N);
    texture.minFilter = texture.magFilter = THREE.LinearFilter;
    const impact = new THREE.DataTexture(new Uint8Array(N * N), N, N, THREE.RedFormat);
    impact.minFilter = impact.magFilter = THREE.LinearFilter;
    this.shared = { uCurrent: uniform(texture), uImpact: uniform(impact), uCurrentGrid: uniform(vec3()) };
  }

  update(bank) {
    if (bank === this.bank) return;
    this.bank = bank;
    const { uCurrent, uImpact, uCurrentGrid } = this.shared;
    const grid = uCurrentGrid.value;
    grid.z = 0;
    if (!bank) return [];
    // Snap to whole metres so a new window keeps the same texel centres.
    const x = Math.round(bank.x), z = Math.round(bank.z);
    const reaches = bank.reaches ?? nearby(this.water, x, z);
    if (!reaches.length) return [];
    const output = { pixels: uCurrent.value.image.data, impact: uImpact.value.image.data };
    this.rocks ??= {
      x: Infinity, z: Infinity,
      pixels: new Uint8Array(output.pixels.length), impact: new Uint8Array(output.impact.length),
    };
    const rocks = this.rocks;
    const strips = scroll(rocks, x, z);
    const add = (u, v, level, obstacle, target, clip = FULL) => {
      if (Math.max(Math.abs(x - u), Math.abs(z - v)) > SPAN / 2 + 5) return;
      let nearest, speed, best = Infinity;
      for (const reach of reaches) {
        const { dx, dz, length, y, drop } = reach;
        const a = u - reach.u, b = v - reach.v, t = clamp(a * dx + b * dz, 0, length);
        const d = (a - t * dx) ** 2 + (b - t * dz) ** 2;
        if (d < best && Math.abs(level - y - drop * t / length) < 0.8) {
          best = d;
          nearest = reach;
          speed = lerp(reach.start, reach.end, t / length);
        }
      }
      if (!nearest) return;
      disturb(target, (u - x) * SCALE + N / 2, (v - z) * SCALE + N / 2, obstacle, nearest, speed, clip);
    };
    for (const { key, stones } of this.tiles) {
      if (Math.max(Math.abs(x - key[0]), Math.abs(z - key[1])) > 128 + SPAN / 2 + 5) continue;
      for (let i = 0; i < stones.length; i += 6) {
        const u = stones[i], v = stones[i + 2];
        const radius = stones[i + 3], level = stones[i + 4], submerged = level - stones[i + 1];
        if (submerged < -radius * 0.4) continue;
        // A rock just below the surface still disturbs the current. Deeper
        // ones show through the water without leaving a wake.
        const strength = 1 - smoothstep(0.62 * radius, 1.1 * radius + 0.09, submerged);
        const span = rockSpan(radius, strength);
        const cx = (u - x) * SCALE + N / 2, cz = (v - z) * SCALE + N / 2;
        for (const clip of strips) {
          if (cx + span <= clip.left || cx - span >= clip.right || cz + span <= clip.top || cz - span >= clip.bottom) continue;
          add(u, v, level, { radius, strength, submerged, seed: stones[i + 5] }, rocks, clip);
        }
      }
    }
    // Timber follows the selected bank geometry. Never bake it into the rock maps.
    output.pixels.set(rocks.pixels);
    output.impact.set(rocks.impact);
    // Contiguous wet rings act as one obstruction. Dry arches interrupt it.
    const wood = bank.segments;
    for (let a = 0, b; a < wood.length; a = b) {
      b = a + 8;
      while (b < wood.length && wood[b - 4] === wood[b] && wood[b - 3] === wood[b + 1]) b += 8;
      const u = (wood[a] + wood[b - 4]) / 2, v = (wood[a + 1] + wood[b - 3]) / 2;
      const spans = [];
      for (let i = a; i < b; i += 8) {
        const dx = wood[i + 4] - wood[i], dz = wood[i + 5] - wood[i + 1];
        spans.push({
          x: wood[i] - u, z: wood[i + 1] - v, dx, dz, length2: dx * dx + dz * dz,
          from: wood[i + 2], to: wood[i + 6],
        });
      }
      add(u, v, (wood[a + 3] + wood[b - 1]) / 2, { radius: wood[a + 2], strength: 1, spans }, output);
    }
    grid.set(x, z, 1 / SPAN);
    uImpact.value.needsUpdate = uCurrent.value.needsUpdate = true;
    return reaches.map((r) => r.i);
  }
}

// Radius of the rock at water level in this direction, interpolating
// between the two neighbouring rays of the slice through its mesh.
function waterline(line, x, z) {
  const t = (1 + Math.atan2(z, x) / (2 * Math.PI)) * line.length;
  const i = Math.floor(t);
  return lerp(line[i % line.length], line[(i + 1) % line.length], t - i);
}

// For a round stone the transverse streamline coordinate is s(1 - r²/d²).
// Extend that around the actual outline, and split at the middle of a snag
// while measuring the bow wave from the nearest wet part of its stem.
function disturb({ pixels, impact }, cx, cz, { radius, strength, submerged, seed, spans }, { dx, dz }, speed, clip) {
  const line = !spans && strength ? stoneWaterline(radius, submerged, seed) : null;
  const half = spans ? Math.hypot(spans[0].x, spans[0].z) : 0;
  const width = spans ? Math.abs(spans[0].x * dz - spans[0].z * dx) + radius : radius * 0.92;
  const tail = spans ? Math.min(4.5, 0.4 + 2.4 * width) : wakeLength(width);
  const span = spans ? Math.ceil((half + tail) * SCALE) : rockSpan(radius, strength);
  const breaking = smoothstep(0.72, 1.36, speed);
  // The same streamline wraps around a stone in a pool and in a rapid.
  // Only the height and roughness of the wake follow the speed at contact.
  const swell = 0.16 + 0.84 * smoothstep(0.35, 1.45, speed);
  for (let j = Math.max(clip.top, Math.floor(cz) - span); j < Math.min(clip.bottom, cz + span); j++) {
    for (let i = Math.max(clip.left, Math.floor(cx) - span); i < Math.min(clip.right, cx + span); i++) {
      const x = (i + 0.5 - cx) / SCALE, z = (j + 0.5 - cz) / SCALE;
      const along = x * dx + z * dz, side = x * dz - z * dx;
      if (along < -half - 3 * radius - 0.25 || Math.abs(side) > 3 * width + 0.25 || along > half + tail) continue;
      const k = 4 * (i + j * N);
      let u = x, v = z, r = radius;
      if (spans) {
        let best = Infinity;
        for (const s of spans) {
          const t = clamp(((x - s.x) * s.dx + (z - s.z) * s.dz) / Math.max(1e-9, s.length2));
          const a = x - s.x - t * s.dx, b = z - s.z - t * s.dz, d2 = a * a + b * b;
          if (d2 < best) { best = d2; u = a; v = b; r = lerp(s.from, s.to, t); }
        }
      } else {
        const d = Math.sqrt(x * x + z * z) / radius;
        pixels[k + 3] = Math.max(pixels[k + 3], 255 * (1 - smoothstep(0.75, 1.44, d)));
        if (!strength) continue;
        // Blend out the irregular outline beyond the face. A hard cutoff
        // here would leave a second, circular crease in the current.
        if (line && d < 2.25) r = lerp(waterline(line, x, z), radius, smoothstep(1.42, 2.25, d));
      }
      const distance = Math.sqrt(u * u + v * v), gap = distance - r;
      const forward = u * dx + v * dz;
      const face = clamp(-forward / Math.max(0.01, distance));
      const size = spans ? clamp(width * 0.6, 0.10, 0.42) : Math.max(0.07, r);
      const fade = 1 - smoothstep(0.45, 2.1, gap / size);
      const push = strength * fade * (size / (size + Math.max(0, gap))) ** 2;
      // The component along the flow delays the approach and speeds up
      // passage at the shoulders. Limit the deflection of thin branches.
      const split = side * (spans ? 0.67 : 1);
      pixels[k] = clamp(pixels[k] + Math.round(112 * push * (dz * split + dx * forward)), 0, 255);
      pixels[k + 1] = clamp(pixels[k + 1] + Math.round(112 * push * (dz * forward - dx * split)), 0, 255);

      // The impact is strongest just outside the upstream waterline. A
      // submerged rock can wrinkle the water but cannot form a white rim.
      const band = Math.min(0.146, 0.085 + 0.13 * r);
      const lip = 1 - smoothstep(0, band, Math.abs(gap - 0.26 * band));
      const front = lip * smoothstep(0, 0.84, face);
      if (spans || (line && r > 0)) impact[k / 4] = Math.max(impact[k / 4], 255 * breaking * front * strength);

      // Softer, diverging streaks shed off the shoulders into the lee.
      const trail = smoothstep(0, Math.max(r, 0.06), forward) * (1 - smoothstep(0.08, 1, forward / tail));
      const seam = 1 - smoothstep(0, 0.36 * width + 0.075 + 0.11 * Math.max(0, forward), Math.abs(Math.abs(side) - 0.82 * width - 0.18 * forward));
      const wake = (0.1 + 0.55 * seam) * trail;
      const rough = swell * Math.max(front, wake, 0.25 * lip);
      pixels[k + 2] = Math.max(pixels[k + 2], 255 * strength * rough * (spans ? 0.58 : 1));
    }
  }
}
