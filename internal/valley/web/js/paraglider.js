// Gliding over the valley. Positions are metres east, above sea
// level (at the pilot's feet) and south. Positive bank turns clockwise.
import { clamp, lerp, smoothstep } from './maths.js';
import { wake, windAt } from './wind.js';

export const AIR = 24000; // same horizontal limit as free flight
export const TRIM_SINK = 1.1; // m/s with hands up
export const TRIM = 10; // horizontal airspeed, m/s
export const BANK = 0.54; // normal bank at full input, before the spiral develops
export const CIRCLE_LIMIT = 0.78; // strongest sustained turn before spiral entry
const INSIDE_BRAKE = 0.72; // fraction of travel used by steering alone
const GRAVITY = 9.81;
const HALF_SPAN = 5; // metres to the outer cells
const LINES = 6.25; // seat to canopy, metres

// Wind over a slope gives way to the prevailing flow higher up. Thermal
// lift is shared with the birds and other wings, and fades near the ground.
export function ridgeLift(height, slope, wind) {
  const uphill = wind[0] * slope[0] + wind[1] * slope[1];
  return clamp(0.8 * uphill, -2, 4) * smoothstep(300, 20, height);
}

export function lift({ x, y, z, height }, slope, air, dem, wind = windAt(x, z, height, air)) {
  const thermal = (air.thermals?.lift(x, y, z) ?? 0) * smoothstep(0, 30, height);
  return ridgeLift(height, slope, wind) + thermal + wake(x, y, z, dem, air);
}

function sample(x, y, z, dem, air) {
  const slope = [0, 0];
  const height = y - dem.at(x, z, slope);
  const wind = windAt(x, z, height, air);
  return { wind, up: lift({ x, y, z, height }, slope, air, dem, wind) };
}

// Approximate polar for a recreational wing. Minimum sink is just below
// trim. Deep brake adds drag much faster than the first few centimetres.
function sink(speed, bank = 0) {
  const dv = speed - TRIM;
  const straight = TRIM_SINK + 0.16 * dv + (dv < 0 ? 0.08 : 0.045) * dv ** 2
    + 0.06 * Math.max(0, -dv - 1) ** 3;
  // Induced drag grows with load factor squared. In a bank the extra
  // load is sec²(bank) - 1, or tan²(bank).
  return straight + 2.5 * Math.tan(bank) ** 2;
}

export class Paraglider {
  constructor(explorer, { x, y, z, heading }) {
    this.explorer = explorer;
    this.x = x;
    this.y = y;
    this.z = z;
    this.height = y - explorer.floor(x, z, y);
    this.heading = this.course = heading; // nose and direction of travel through the air
    this.yawRate = 0;
    this.turnLoad = this.spiral = 0;
    this.bank = this.airBank = 0;
    this.speed = TRIM;
    this.climb = 0;
    this.lift = 0;
    this.result = null;
    this.weight = this.leftBrake = this.rightBrake = 0;
    this.flare = null;
    this.standing = 0;
    this.inflation = 1;
    this.running = this.departing = false;
    this.fallSpeed = 0;
    this.stride = this.gait = 0;
    this.swing = this.swingRate = 0;
    this.surge = this.surgeRate = 0;
    this.bodyRoll = this.bodyPitch = this.pitch = 0;
  }

  // One input shifts weight and pulls the inside toggle. Pulling both
  // brakes uses up some of the available travel on the inside.
  steer(dt, turn, bar, roll) {
    const both = Math.max(0, -bar);
    const pull = INSIDE_BRAKE * turn;
    const left = clamp(both - Math.min(0, pull));
    const right = clamp(both + Math.max(0, pull));
    const response = 1 - Math.exp(-3 * dt);
    this.weight = lerp(this.weight, turn, response);
    this.leftBrake = lerp(this.leftBrake, left, response);
    this.rightBrake = lerp(this.rightBrake, right, response);
    const differential = (this.rightBrake - this.leftBrake) / INSIDE_BRAKE;
    this.airBank = lerp(this.airBank, roll, 1 - Math.exp(-4 * dt));
    // A long, hard pull on one side progressively winds the wing into
    // a dive. Release or reverse the pull and the extra load unwinds.
    const drive = Math.sign(differential) * smoothstep(CIRCLE_LIMIT, 1, Math.abs(differential));
    const building = drive * this.turnLoad >= 0 && Math.abs(drive) > Math.abs(this.turnLoad);
    this.turnLoad = lerp(this.turnLoad, drive, 1 - Math.exp(-dt * (building ? 0.38 : 1.8)));
    this.spiral = smoothstep(0.44, 0.94, Math.abs(this.turnLoad));
    const bank = BANK * (0.34 * this.weight + 0.66 * differential);
    const previousBank = this.bank;
    this.bank = clamp(bank + this.airBank + 0.56 * Math.sign(this.turnLoad) * this.spiral, -1.14, 1.14);
    // Tension on both sets of lines carries the seat through most of
    // the wing's roll. The remaining swing is free to lag and overshoot.
    this.swing += 0.7 * (this.bank - previousBank);
    return (right - left) / INSIDE_BRAKE - differential;
  }

  // Unequal brake drag yaws the nose ahead of the flight path on entry.
  // Bank curves the velocity vector. Side force and yaw damping bring
  // them back into alignment, with opposite slip on rollout.
  turn(dt, brakeChange) {
    const slip = this.heading - this.course;
    const rate = GRAVITY * Math.tan(this.bank) / this.speed;
    const yaw = rate + 0.94 * brakeChange - 2.4 * slip;
    this.yawRate = lerp(this.yawRate, yaw, 1 - Math.exp(-9 * dt));
    this.heading += this.yawRate * dt;
    this.course += (rate + 0.45 * slip) * dt;
  }

  // The lines lean into a turn. The seat is a damped pendulum under
  // the wing, driven by lateral and forward acceleration in its own frame.
  suspend(dt, acceleration) {
    const lateral = GRAVITY * Math.tan(this.bank);
    const roll = lateral * Math.cos(this.swing) - GRAVITY * Math.sin(this.swing);
    const pitch = acceleration * Math.cos(this.surge) - GRAVITY * Math.sin(this.surge);
    this.swingRate += dt * (roll / LINES - 1.65 * this.swingRate);
    this.surgeRate += dt * (pitch / LINES - 1.55 * this.surgeRate);
    this.swing += this.swingRate * dt;
    this.surge += this.surgeRate * dt;
    const settle = 1 - Math.exp(-6 * dt);
    this.bodyRoll = lerp(this.bodyRoll, 0.66 * this.swing, settle);
    this.bodyPitch = lerp(this.bodyPitch, -0.55 * this.surge, settle);
  }

  // Cap sprint speed on foot. Once over a lip, keep the velocity and
  // height from Walk until the wing can support the pilot.
  startRun(groundSpeed, fallSpeed = 0) {
    this.fallSpeed = this.height > 0 ? fallSpeed : 0;
    this.running = !this.fallSpeed;
    if (this.running) {
      this.y -= this.height;
      this.height = 0;
    }
    this.speed = 0;
    this.standing = 1;
    this.inflation = 0;
    this.groundSpeed = this.running ? clamp(groundSpeed, 0, 7.5) : Math.max(0, groundSpeed);
    this.runTime = 0;
  }

  inflate(dt, air) {
    const height = this.height + lerp(1, LINES, this.inflation);
    this.wind = windAt(this.x, this.z, height, air);
    const along = this.wind[0] * Math.sin(this.heading) - this.wind[1] * Math.cos(this.heading);
    this.speed = Math.max(0, this.groundSpeed - along);
    this.inflation = clamp(this.inflation + dt * clamp(this.speed - 3, -2, 7) / 6.6);
    return this.inflation === 1 && this.speed >= 6;
  }

  // A late deployment has no footing to push against. The opening
  // canopy adds drag, but the pilot keeps falling until it fills.
  drop(dt, air) {
    const steps = Math.ceil(dt * 60);
    const step = dt / steps;
    for (let i = 0; i < steps && this.fallSpeed && !this.result; i++) {
      const ready = this.inflate(step, air);
      this.fallSpeed = Math.min(40, this.fallSpeed + step * (GRAVITY - 0.6 * this.inflation * this.fallSpeed ** 2));
      this.climb = -this.fallSpeed;
      this.x += step * this.groundSpeed * Math.sin(this.heading);
      this.z -= step * this.groundSpeed * Math.cos(this.heading);
      this.y += step * this.climb;
      this.contact(this.explorer.floor(this.x, this.z, this.y));
      if (this.result === 'landed') this.result = 'aborted';
      if (ready) {
        this.fallSpeed = 0;
        this.departing = true;
      }
    }
  }

  // The launch stride can start partway through a frame. Only commit
  // the remaining time after checking the flight path on a separate copy.
  takeOff({ remaining, dt, turn, bar, air }) {
    const trial = Object.assign(Object.create(Paraglider.prototype), this, {
      running: false, departing: true, gait: 1,
    });
    trial.fly(remaining, turn, bar, air);
    if (trial.result === 'landed') return false;
    if (trial.result) {
      this.result = 'aborted';
      return true;
    }
    const next = Object.assign(Object.create(Paraglider.prototype), trial);
    if (trial.flare) next.flare = { ...trial.flare };
    // A few millimetres of clearance can disappear as the wing accelerates.
    // Check a full second at the current frame rate, up to the physics rate.
    const steps = Math.min(60, Math.ceil(1 / dt));
    for (let i = 0; i < steps; i++) {
      next.fly(1 / steps, turn, bar, air);
      if (next.result) return false;
    }
    Object.assign(this, trial);
    return true;
  }

  // Advance on foot, stopping short of walls, sharp drops and trees.
  step(distance, launch) {
    const x = this.x + Math.sin(this.heading) * distance;
    const z = this.z - Math.cos(this.heading) * distance;
    const y = this.explorer.floor(x, z, this.y);
    if (launch && y < this.y && this.takeOff(launch)) return true;
    if (Math.abs(y - this.y) > 0.6 || this.explorer.viewer.trees.top(x, z, 2) > y + 1) return false;
    const point = { x, y: y + 1.7, z };
    this.explorer.bump(point, true);
    if (point.x !== x || point.z !== z) return false;
    this.x = x;
    this.y = y;
    this.z = z;
    this.stride += distance;
    return true;
  }

  run(dt, turn, air, bar = 0) {
    if (dt <= 0) return;
    const steps = Math.ceil(dt * 60);
    const step = dt / steps;
    for (let i = 0; i < steps && this.running && !this.result; i++) {
      this.runTime += step;
      this.groundSpeed = lerp(this.groundSpeed, 7.5, 1 - Math.exp(-1.6 * step));
      const launch = this.inflate(step, air) ? { remaining: dt - i * step, dt, turn, bar, air } : null;
      if (this.runTime >= 6 || !this.step(step * this.groundSpeed, launch)) this.result = 'aborted';
      if (this.running) {
        this.heading += turn * step * 0.85;
        this.course = this.heading;
      }
    }
  }

  // Only the visitor runs out a landing. Other pilots end their flight
  // at the touchdown point so that traffic can reuse the wing.
  runOut(dt, air) {
    if (!this.running) {
      // The sound mix runs after the first stride has moved and slowed us.
      const { x, y, z, height, speed, result } = this;
      this.touchdown = { x, y, z, height, speed, result };
      this.running = true;
      this.runTime = 0;
      const [east, south] = this.wind ?? air.wind;
      this.groundSpeed = clamp(this.speed * Math.cos(this.heading - this.course) + east * Math.sin(this.heading) - south * Math.cos(this.heading), 0, 7.5);
      this.standing = 1;
      this.climb = this.bank = this.stride = 0;
    }
    this.runTime += dt;
    const settle = Math.exp(-dt * 6);
    this.swing *= settle;
    this.surge *= settle;
    this.pitch *= settle;
    this.bodyPitch *= settle;
    this.weight *= settle;
    this.leftBrake = this.rightBrake = 1;
    this.bodyRoll *= settle;
    this.groundSpeed = Math.max(0, this.groundSpeed - dt * 10);
    if (this.groundSpeed && !this.step(this.groundSpeed * dt)) this.groundSpeed = 0;
    this.speed = this.groundSpeed;
    this.inflation = smoothstep(1.05, 0.24, this.runTime);
    return this.runTime >= 1.5;
  }

  load(dem, air) {
    // Sample the actual span once per frame. Lift on the left pushes
    // that side up, banking right, even when both hands are raised.
    const dx = Math.cos(this.heading), dz = Math.sin(this.heading);
    const span = HALF_SPAN * Math.cos(this.bank);
    const tip = HALF_SPAN * Math.sin(this.bank);
    const y = this.y + LINES;
    const centre = sample(this.x, y, this.z, dem, air);
    const left = sample(this.x - dx * span, y + tip, this.z - dz * span, dem, air);
    const right = sample(this.x + dx * span, y - tip, this.z + dz * span, dem, air);
    const rising = (left.up + 2 * centre.up + right.up) / 4;
    const forwardX = Math.sin(this.course), forwardZ = -Math.cos(this.course);
    const head = wind => -wind[0] * forwardX - wind[1] * forwardZ;
    // Average out very small variations across the fabric so gentle
    // changes of slope don't continually steer the pilot off course.
    const difference = left.up - right.up;
    const tilt = 0.09 * difference * smoothstep(0.08, 0.32, Math.abs(difference));
    const roll = clamp(tilt + 0.025 * (head(left.wind) - head(right.wind)), -0.18, 0.18);
    // A change of wind along the track changes airspeed immediately.
    // Turning through a steady wind must never create that impulse.
    const { wind } = centre;
    if (this.wind) this.speed = clamp(this.speed + head(wind) - head(this.wind), 5, 17);
    this.wind = wind;
    return { wind, rising, roll };
  }

  descent(dt, initial, bar) {
    // Express kinetic energy per unit weight in metres. Diving to gain
    // speed costs that much height, on top of the aerodynamic losses.
    const spent = (this.speed ** 2 - initial ** 2) / (2 * GRAVITY);
    const drag = sink(this.speed, this.bank);
    if (spent >= 0) return drag + spent / dt;
    // One flare per approach. Only a fresh brake pull converts lost
    // kinetic energy into metres of reduced sink. A long pull runs out.
    if (this.height <= 4 && initial > 8 && bar < -0.55 && this.flare == null) {
      this.flare = { height: 0, active: true };
    }
    if (this.flare?.active) {
      this.flare.height -= 0.7 * spent;
      const saved = Math.min(this.flare.height, (drag - 0.52) * dt);
      this.flare.height -= saved;
      if (this.flare.height <= 0) this.flare.active = false;
      return drag - saved / dt;
    }
    // A clean rollout turns some excess airspeed back into height.
    // Pulling both brakes dissipates more of it in drag.
    const recovered = bar < 0 ? 0.15 : 0.78;
    return drag + recovered * spent / dt;
  }

  fly(dt, turn, bar, air, approachSink) {
    if (this.result || dt <= 0) return;
    const { explorer } = this;
    const { dem } = explorer.viewer;
    const { wind, rising, roll } = this.load(dem, air);
    // Integrate the turn in small steps even when the renderer is busy.
    const initial = this.speed;
    if (this.height > 6) this.flare = null;
    if (this.flare && bar >= -0.55) this.flare.active = false;
    if (this.height > 2) this.departing = false;
    let lost = 0;
    const steps = Math.ceil(dt * 60);
    const step = dt / steps;
    for (let i = 0; i < steps; i++) {
      const brakeChange = this.steer(step, turn, bar, roll);
      const previous = this.speed;
      const target = lerp(TRIM + 4 * bar, 14.5, this.spiral);
      this.speed = lerp(previous, target, 1 - Math.exp(-1.8 * step));
      // Let the slope fall away before spending clearance to accelerate
      // from running speed. The wing has no energy reserve at liftoff.
      if (this.departing && this.speed > previous) {
        const available = Math.max(0, this.height) * 1.6 * step;
        this.speed = Math.min(this.speed, Math.sqrt(previous ** 2 + 2 * GRAVITY * available));
      }
      this.suspend(step, (this.speed - previous) / step);
      this.turn(step, brakeChange);
      this.x += (Math.sin(this.course) * this.speed + wind[0]) * step;
      this.z += (-Math.cos(this.course) * this.speed + wind[1]) * step;
      lost += (approachSink ?? this.descent(step, previous, bar)) * step;
    }
    if (Math.abs(this.x) > AIR || Math.abs(this.z) > AIR) {
      this.x = clamp(this.x, -AIR, AIR);
      this.z = clamp(this.z, -AIR, AIR);
      this.result = 'boundary';
      return;
    }
    const { x, z } = this;
    let ground = dem.at(x, z);
    if (this.y - ground < 40) ground = explorer.floor(x, z, this.y);
    const descent = lost / dt;
    // A change in lift loads the canopy first. Let the harness follow
    // over a fraction of a second, without adding energy in steady air.
    this.lift = approachSink == null ? rising : 0;
    this.loadedLift ??= this.lift;
    const change = this.lift - this.loadedLift;
    this.loadedLift += change * (1 - Math.exp(-dt / 0.22));
    const angle = 0.046 * change - 0.026 * (this.speed - initial) / dt - 0.25 * this.surge
      - 0.05 * bar - 0.23 * this.spiral + (this.flare?.active ? 0.06 : 0);
    this.pitch = lerp(this.pitch, clamp(angle, -0.25, 0.25), 1 - Math.exp(-7 * dt));
    this.climb = approachSink == null ? this.loadedLift - descent : -descent;
    this.y += this.climb * dt;
    this.contact(ground);
    // Let the last stride finish as the lines take the pilot's weight.
    this.gait = Math.max(0, this.gait - 3 * dt);
    this.standing = smoothstep(5, 1, this.height);
  }

  contact(ground) {
    const { x, z, explorer } = this;
    this.height = this.y - ground;
    if (this.height < 70 && explorer.viewer.trees.top(x, z, 2) > this.y) this.result = 'trees';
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
