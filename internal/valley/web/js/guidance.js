// Steering shared by the other pilots and the optional Sunny practice guide.
// Angles are clockwise from north. Correct the course for wind across the wing.
import { clamp, lerp } from './maths.js';
import { BANK, CIRCLE_LIMIT, TRIM, TRIM_SINK } from './paraglider.js';

export function headingError(p, course, wind) {
  const [east, south] = p.wind ?? wind;
  const across = east * Math.cos(course) + south * Math.sin(course);
  const error = course - Math.asin(clamp(across / Math.max(0.1, p.speed), -1, 1)) - (p.course ?? p.heading);
  return Math.atan2(Math.sin(error), Math.cos(error));
}

// Keep a deliberate turn, even when the next waypoint is directly behind.
export function guidedTurn(bank) {
  return clamp(bank / BANK, -CIRCLE_LIMIT, CIRCLE_LIMIT);
}

// Follow the tangent, turning in when outside the circle.
export function circleBank(p, { x, z }, radius, wind) {
  const dx = x - p.x, dz = z - p.z;
  const course = Math.atan2(dz, dx) + Math.atan((Math.hypot(dx, dz) - radius) / 28);
  const bank = Math.atan(p.speed ** 2 / (9.81 * radius));
  return clamp(bank + headingError(p, course, wind), -BANK, BANK);
}

const RADIUS = 36;
const RANGE = 1500;

// Estimate the height left on arrival at trim and aim for the column there.
// A strong core on the other side of a spur may be out of reach.
function approach(p, source, { thermals, wind }) {
  if (source.strength < 2 || p.y >= thermals.base - 75) return null;
  const c = thermals.centre(source, p.y);
  const d = Math.hypot(c.x - p.x, c.z - p.z);
  if (d > RANGE) return null;
  const along = (wind[0] * (c.x - p.x) + wind[1] * (c.z - p.z)) / Math.max(1, d);
  const y = p.y - TRIM_SINK * d / (TRIM + along);
  const { x, z } = thermals.centre(source, y);
  if (y < source.y + 65 || thermals.lift(x, y, z) < 1.9) return null;

  const { dem, trees } = p.explorer.viewer;
  const clear = (x, y, z) => y > dem.at(x, z) + 25 && y > trees.top(x, z, 5) + 5;
  const steps = Math.ceil(d / 35);
  for (let i = 1; i <= steps; i++) {
    const t = i / steps;
    if (!clear(lerp(p.x, x, t), lerp(p.y, y, t), lerp(p.z, z, t))) return null;
  }
  for (let i = 0; i < 8; i++) {
    const angle = i * Math.PI / 4;
    if (!clear(x + 50 * Math.cos(angle), y, z + 50 * Math.sin(angle))) return null;
  }
  // Turning back costs height before the glide even begins. Prefer a
  // climb we can enter on our present course over one behind the wing.
  const turn = headingError(p, Math.atan2(x - p.x, p.z - z), wind);
  return { source, score: (0.65 + 0.35 * Math.cos(turn)) * source.strength / (d + 150), y };
}

export class LiftGuide {
  constructor() {
    this.source = null;
    this.circling = false;
    this.following = false;
    this.next = 0;
  }

  update(p, air, dt) {
    const { thermals, wind } = air;
    this.next -= dt;
    const available = this.source && this.source.strength >= 2 && thermals.sources.includes(this.source);
    if (this.next <= 0 || (this.source && !available)) {
      // Stay with an established climb as long as it is still usable.
      let best = available ? approach(p, this.source, air) : null;
      if (!best) {
        this.following = this.circling = false;
        for (const s of thermals.sources) {
          const candidate = approach(p, s, air);
          if (candidate && (!best || candidate.score > best.score)) best = candidate;
        }
      }
      this.source = best?.source ?? null;
      this.arrival = best?.y;
      this.next = 0.5;
    }
    if (!this.source) return 0;

    const c = thermals.centre(this.source, this.arrival);
    this.distance = Math.hypot(c.x - p.x, c.z - p.z);
    this.error = headingError(p, Math.atan2(c.x - p.x, p.z - c.z), wind);
    if (this.distance > 95) this.circling = false;
    if (!this.circling && this.distance < 48 && p.climb > 0) {
      this.circling = true;
      this.entry = p.y;
    }
    if (!this.following) return 0;
    // The guide can steer. Height and speed still come from the wing.
    if (this.circling) return guidedTurn(circleBank(p, thermals.centre(this.source, p.y), RADIUS, wind));
    return guidedTurn(this.error);
  }
}
