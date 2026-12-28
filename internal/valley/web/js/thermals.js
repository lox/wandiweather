// Thermal sources over the detailed valley. Cache the ground once, then
// let the current Sun, passing cloud and wind pick out the warmest patches.
import { random } from './grow.js';
import { clamp, lerp, smoothstep } from './maths.js';

const STEP = 160; // metres between samples, before jitter
const SPACING = 850; // nearby patches feed a single column
// Relative heating by manifest.cover class. Bare soil and clearings warm
// readily, damp forest and creek banks much less, open water not at all.
const HEAT = [0, 1, 0.84, 0.8, 0.92, 1.1, 1.05, 0.72, 0.86, 0.6, 0.55, 0.7, 0.9, 0, 1.04];

function patches(dem, { x0, y1, width, height, cell }, map) {
  const jitter = random(523);
  const sites = [];
  for (let j = STEP / 2; j < height * cell; j += STEP) {
    for (let i = STEP / 2; i < width * cell; i += STEP) {
      const u = i + (jitter() - 0.5) * STEP * 0.8;
      const v = j + (jitter() - 0.5) * STEP * 0.8;
      if (u >= width * cell || v >= height * cell) continue;
      const k = 4 * (Math.floor(v / cell) * width + Math.floor(u / cell));
      const surface = HEAT[map[k]] * (1 - 0.32 * map[k + 2] / 255);
      if (!surface) continue;
      const x = x0 + u, z = v - y1, y = dem.at(x, z);
      // Measure the whole hillside rather than the face of a single bank.
      const e = dem.at(x + 80, z), w = dem.at(x - 80, z);
      const n = dem.at(x, z - 80), s = dem.at(x, z + 80);
      const dx = (e - w) / 160, dz = (s - n) / 160;
      const shoulder = clamp((y - (e + w + n + s) / 4) / 18, -1, 1);
      const exposure = surface * (1 + 0.18 * shoulder) / Math.hypot(1, dx, dz);
      sites.push({ x, y, z, dx, dz, exposure, strength: 0 });
    }
  }
  return sites;
}

// Trace back towards the Sun, with shorter steps on the nearest spur.
// A valley floor can be in shade even with the Sun well above the horizon.
function sunshine(dem, p, [east, up, south]) {
  const incidence = up - east * p.dx - south * p.dz;
  if (incidence <= 0) return 0;
  for (let d = 60; d < 6000 && d * up < 1800; d += Math.min(120, d * 0.4)) {
    if (dem.at(p.x + d * east, p.z + d * south) > p.y + d * up) return 0;
  }
  return p.exposure * incidence;
}

export const thermalRadius = height => 125 + Math.min(65, height * 0.15);

export class Thermals {
  constructor(dem, cover, map) {
    this.dem = dem;
    this.sites = patches(dem, cover, map);
    this.sources = [];
    this.elapsed = 0;
  }

  update(dt, { wind, heap, wet, base, practice = false }, sun, shadows, time) {
    this.base = base;
    this.wind = wind;
    const energy = heap * (1 - wet) * smoothstep(12, 5, Math.hypot(...wind));
    const shade = shadows.shadeStatus;
    this.pending = sun[1] > 0 && energy > 0 && shade === 'pending';
    if (sun[1] <= 0 || !energy || this.pending) {
      for (const p of this.sources) p.strength = 0;
      this.sources.length = 0;
      this.time = null;
      return;
    }

    // The clock can stand still in practice, run fast or jump a whole season.
    // Rebuild at equilibrium on a jump. Otherwise update once a second.
    this.elapsed += dt;
    const passed = Math.abs(time - (this.time ?? time)) / 1000;
    // Ease into fallback sunlight after a missed refresh, then use the
    // measured shadows immediately when the GPU recovers.
    const recovered = this.shade === 'unavailable' && shade === 'ready';
    const reset = this.time == null || passed > 15 * 60 || this.practice !== practice || recovered;
    this.shade = shade;
    this.practice = practice;
    if (!reset && this.elapsed < 1) return;
    const seconds = Math.max(this.elapsed, passed);
    this.time = time;
    this.elapsed = 0;

    // Only trace terrain shadows again when the Sun moves about half a degree.
    const moved = !this.sun || sun.some((v, i) => Math.abs(v - this.sun[i]) > 0.008);
    if (moved) this.sun = sun;
    const warm = [];
    for (const p of this.sites) {
      if (moved) p.sun = sunshine(this.dem, p, sun);
      const uphill = wind[0] * p.dx + wind[1] * p.dz;
      const release = 1 + clamp(0.16 * uphill, -0.4, 0.25);
      p.target = p.sun * 3.8 * energy * release * shadows.cloudSun(p.x, p.y, p.z);
      if (p.target > 0.6 && p.y + 60 < base) {
        // Established columns resist small shifts in where the peak lies.
        p.rank = p.target + (reset ? 0 : p.strength * 0.15);
        warm.push(p);
      } else p.target = 0;
    }

    warm.sort((a, b) => b.rank - a.rank);
    const peaks = [];
    for (const p of warm) {
      if (peaks.some(q => (p.x - q.x) ** 2 + (p.z - q.z) ** 2 < SPACING ** 2)) p.target = 0;
      else peaks.push(p);
    }
    // A cloud cools an existing source over several seconds. Allow another
    // patch to build beside it while it fades. Retain site identity for birds.
    const blend = 1 - Math.exp(-seconds / 12);
    this.sources = [];
    for (const p of this.sites) {
      p.strength = reset ? p.target : lerp(p.strength, p.target, blend);
      if (p.strength > 0.05) this.sources.push(p);
      else if (!p.target) p.strength = 0;
    }
  }

  centre(source, altitude) {
    const drift = Math.max(0, altitude - source.y) * 0.15;
    return { x: source.x + drift * this.wind[0], z: source.z + drift * this.wind[1] };
  }

  lift(x, y, z) {
    if (y >= this.base) return 0;
    let best = 0;
    for (const p of this.sources) {
      const height = y - p.y;
      if (height <= 10 || p.strength <= best) continue;
      const centre = this.centre(p, y);
      const radius = thermalRadius(height);
      const distance2 = (x - centre.x) ** 2 + (z - centre.z) ** 2;
      if (distance2 < radius ** 2) {
        const core = smoothstep(radius, 20, Math.sqrt(distance2)) * smoothstep(10, 60, height);
        best = Math.max(best, p.strength * core);
      }
    }
    return best * smoothstep(this.base, this.base - 120, y);
  }
}
