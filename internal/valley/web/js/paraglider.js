// Gliding over the valley. Positions are metres east, above sea
// level (at the pilot's feet) and south. Positive bank turns clockwise.
import { clamp, lerp, smoothstep } from './maths.js';

export const AIR = 24000; // same horizontal limit as free flight
export const TRIM_SINK = 1.1; // m/s with hands up
export const TRIM = 10; // horizontal airspeed, m/s
export const BANK = 0.54; // radians at full input

// Wind over a slope gives way to the prevailing flow higher up. Thermal
// lift is shared with the birds and other wings, and fades near the ground.
export function ridgeLift(height, slope, wind) {
  const uphill = wind[0] * slope[0] + wind[1] * slope[1];
  return clamp(0.8 * uphill, -2, 4) * smoothstep(300, 20, height);
}

export function lift({ x, y, z, height }, slope, { wind, thermals }) {
  return ridgeLift(height, slope, wind) + (thermals?.lift(x, y, z) ?? 0) * smoothstep(0, 30, height);
}

export class Paraglider {
  constructor(explorer, { x, y, z, heading }) {
    this.explorer = explorer;
    this.x = x;
    this.y = y;
    this.z = z;
    this.height = y - explorer.floor(x, z, y);
    this.heading = heading;
    this.bank = 0;
    this.speed = TRIM;
    this.climb = 0;
    this.lift = 0;
    this.result = null;
  }

  fly(dt, turn, bar, air, approachSink) {
    if (this.result || dt <= 0) return;
    const { explorer } = this;
    const { dem, trees } = explorer.viewer;
    // Integrate the turn in small steps even when the renderer is busy.
    const steps = Math.ceil(dt * 60);
    const step = dt / steps;
    for (let i = 0; i < steps; i++) {
      this.bank = lerp(this.bank, turn * BANK, 1 - Math.exp(-3 * step));
      this.speed = lerp(this.speed, TRIM + 4 * bar, 1 - Math.exp(-1.8 * step));
      this.heading += 9.81 * Math.tan(this.bank) / this.speed * step;
      this.x += (Math.sin(this.heading) * this.speed + air.wind[0]) * step;
      this.z += (-Math.cos(this.heading) * this.speed + air.wind[1]) * step;
    }
    if (Math.abs(this.x) > AIR || Math.abs(this.z) > AIR) {
      this.x = clamp(this.x, -AIR, AIR);
      this.z = clamp(this.z, -AIR, AIR);
      this.result = 'boundary';
      return;
    }
    const { x, z } = this;
    const slope = [0, 0];
    let ground = dem.at(x, z, slope);
    if (this.y - ground < 40) ground = explorer.floor(x, z, this.y);
    this.height = this.y - ground;
    // The glider sinks fastest under deep brake, on speed bar and in tight turns.
    const sink = TRIM_SINK + 0.085 * (this.speed - TRIM) ** 2 + 4 * this.bank ** 2;
    // Autonomous pilots can control their descent on a landing circuit.
    // Apply that rate before testing the new height against trees and ground.
    this.lift = approachSink == null ? lift(this, slope, air) : 0;
    this.climb = approachSink == null ? this.lift - sink : -approachSink;
    this.y += this.climb * dt;
    this.height = this.y - ground;

    if (this.height < 70 && trees.top(x, z, 2) > this.y) this.result = 'trees';
    else if (this.height < 40) {
      const point = { x, y: this.y + 1, z };
      explorer.bump(point);
      if (x !== point.x || z !== point.z) this.result = 'building';
      else if (this.height <= 0) {
        this.height = 0;
        this.y = ground;
        this.result = 'landed';
      }
    }
  }
}
