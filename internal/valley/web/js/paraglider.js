// Gliding over the valley. Positions are metres east, above sea
// level (at the pilot's feet) and south. Positive bank turns clockwise.
import { sampleLanding } from './landing-surface.js';
import { clamp, lerp, smoothstep } from './maths.js';
import { wake, windAt } from './wind.js';

export const AIR = 24000; // same horizontal limit as free flight
export const TRIM_SINK = 1.1; // m/s with hands up
export const TRIM = 10; // horizontal airspeed, m/s
export const STEP_LENGTH = 1.8; // metres per footfall
export const BANK = 0.54; // normal bank at full input, before the spiral develops
export const CIRCLE_LIMIT = 0.78; // strongest sustained turn before spiral entry
const INSIDE_BRAKE = 0.72; // fraction of travel used by steering alone
const GRAVITY = 9.81;
const FOOTING = 0.25; // metres between checks of the ground underfoot
const MAX_STEP = 0.6; // largest change of height a runner can cross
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

// A sudden loss of upflow or headwind takes tension out of the lines.
// Compare both winds along the *current* course, so a turn in steady
// wind cannot unload the wing. Never mutate a previous sample — the
// launch preview shares that history with the runner.
function support(local, previous, blend, head) {
  if (!previous) return { ...local, loss: 0 };
  const loss = previous.up - local.up + 0.45 * (head(previous.wind) - head(local.wind));
  return {
    // Average the pressure deficit across this frame. A long frame
    // otherwise amplifies the same gust compared with short frames.
    loss: loss * (1 - 0.5 * blend),
    up: lerp(previous.up, local.up, blend),
    wind: [lerp(previous.wind[0], local.wind[0], blend), lerp(previous.wind[1], local.wind[1], blend)],
  };
}

function fold(current, target, dt) {
  // A gust reaching the other tip starts a new fold, even if weaker.
  const entering = current * target < 0 || Math.abs(target) > Math.abs(current);
  const rate = entering ? 15 : 1.85;
  const value = lerp(current, target, 1 - Math.exp(-dt * rate));
  return !target && Math.abs(value) < 0.001 ? 0 : value;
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

// Use the floor under the pilot, including creek banks and sloping decks.
// Where the deck ends abruptly, use its continuous side. A uniformly
// steep slope is still a slope even if it is too steep to run on.
function grade(before, centre, after) {
  const a = centre - before, b = after - centre;
  if (Math.abs(a - b) <= MAX_STEP) return (a + b) / (2 * FOOTING);
  const near = Math.abs(a) < Math.abs(b) ? a : b;
  return Math.abs(near) <= MAX_STEP ? near / FOOTING : 0;
}

function touchdown(p) {
  const { explorer, x, y, z, height, result, speed, forwardSpeed, course, wind, climb } = p;
  const floor = (x, z) => explorer.floor(x, z, y, p.footing?.at(x, z));
  const sx = grade(floor(x - FOOTING, z), y, floor(x + FOOTING, z));
  const sz = grade(floor(x, z - FOOTING), y, floor(x, z + FOOTING));
  const vx = forwardSpeed * Math.sin(course) + (wind?.[0] ?? 0);
  const vz = -forwardSpeed * Math.cos(course) + (wind?.[1] ?? 0);
  // Resolve the incoming world velocity against the upward normal
  // (-sx, 1, -sz). Only its tangent carries the pilot into the run.
  const length = Math.hypot(sx, 1, sz);
  const closing = (sx * vx + sz * vz - climb) / length;
  const tx = vx - sx * closing / length, tz = vz - sz * closing / length;
  const groundSpeed = Math.hypot(tx, climb + closing / length, tz);
  return {
    x, y, z, height, result, speed, groundSpeed, impact: Math.max(0, closing), slope: [sx, sz],
    groundLift: p.footing?.at(x, z), waterDepth: p.footing?.at(x, z, 2),
    dx: groundSpeed ? tx / groundSpeed : 0, dz: groundSpeed ? tz / groundSpeed : 0,
  };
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
    this.stall = this.stallDrop = 0;
    this.frontal = 0;
    this.tuck = 0; // negative on the left, positive on the right
    this.bank = this.airBank = 0;
    this.forwardSpeed = TRIM;
    this.sink = TRIM_SINK; // down through the airmass, m/s
    this.climb = 0;
    this.lift = 0;
    this.result = this.touchdown = null;
    this.compression = this.stumble = 0;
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

  // The seat can drift backwards through the air in a full stall.
  // Instruments and line noise use the magnitude even then.
  get speed() { return Math.abs(this.forwardSpeed); }

  // A panel already folded under the nose cannot also tuck at the tip.
  get frontFold() { return this.frontal * (1 - this.stall); }
  get tipFold() { return this.tuck * (1 - this.frontal) * (1 - this.stall); }
  get leftFold() { return Math.max(0, -this.tipFold); }
  get rightFold() { return Math.max(0, this.tipFold); }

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
    const authority = 1 - this.stall - 0.8 * this.frontFold;
    const spiralBank = 0.56 * Math.sign(this.turnLoad) * this.spiral;
    this.bank = clamp(authority * (bank + this.airBank + spiralBank) + 0.52 * this.tipFold, -1.14, 1.14);
    // Tension on both sets of lines carries the seat through most of
    // the wing's roll. The remaining swing is free to lag and overshoot.
    this.swing += 0.7 * (this.bank - previousBank);
    return authority * ((right - left) / INSIDE_BRAKE - differential);
  }

  // Model loss of attached flow only after both toggles have travelled
  // well past the slow-glide range and the wing has shed its speed. The
  // canopy needs time to refill even if the pilot lets go immediately.
  separate(dt) {
    const pull = Math.min(this.leftBrake, this.rightBrake);
    const deep = smoothstep(0.86, 0.99, pull);
    const slow = smoothstep(6.85, 6.15, this.speed);
    const target = deep * slow;
    const before = this.stall;
    this.stall = lerp(before, target, 1 - Math.exp(-dt * (target > before ? 1.45 : 2.9)));
    if (!target && this.stall < 0.001) this.stall = 0;

    // As the flow breaks away, the wing kicks back and the seat drops.
    // Only newly lost support adds sink (m/s). Drag arrests the drop
    // even if the pilot holds the brakes all the way down.
    this.surgeRate -= Math.max(0, this.stall - before);
    const loss = smoothstep(0.35, 0.92, this.stall) - smoothstep(0.35, 0.92, before);
    this.stallDrop = Math.min(4, this.stallDrop * Math.exp(-1.9 * dt) + 8 * Math.max(0, loss));
    if (!this.stall && this.stallDrop < 0.001) this.stallDrop = 0;
  }

  // Unequal brake drag yaws the nose ahead of the flight path on entry.
  // Bank curves the velocity vector. Side force and yaw damping bring
  // them back into alignment, with opposite slip on rollout.
  turn(dt, brakeChange) {
    const slip = this.heading - this.course;
    const rate = GRAVITY * Math.tan(this.bank) / Math.max(5, this.speed);
    // Drag on the folded tip pulls the nose towards the missing lift.
    const yaw = rate + 0.94 * brakeChange + 0.8 * this.tipFold - 2.4 * slip;
    this.yawRate = lerp(this.yawRate, yaw, 1 - Math.exp(-9 * dt));
    this.heading += this.yawRate * dt;
    this.course += (rate + 0.45 * slip) * dt;
  }

  // The lines lean into a turn. The seat is a damped pendulum under
  // the wing, driven by lateral and forward acceleration in its own frame.
  suspend(dt, acceleration) {
    const lateral = GRAVITY * Math.tan(this.bank);
    const roll = lateral * Math.cos(this.swing) - GRAVITY * Math.sin(this.swing);
    // In a vertical descent the canopy rocks about a point aft of the
    // pilot. Flow from below drives small swings, while drag on a fast
    // sweep limits their amplitude. Normal damping returns on recovery.
    const restoring = GRAVITY * (1 + 2.25 * this.stall);
    const pitch = acceleration * Math.cos(this.surge) - restoring * Math.sin(this.surge + 0.25 * this.stall);
    const damping = lerp(1.55, 1.3 * this.surgeRate ** 2 - 0.28, this.stall);
    this.swingRate += dt * (roll / LINES - 1.65 * this.swingRate);
    this.surgeRate += dt * (pitch / LINES - damping * this.surgeRate);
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
    this.forwardSpeed = 0;
    this.standing = 1;
    this.inflation = 0;
    this.groundSpeed = this.running ? clamp(groundSpeed, 0, 7.5) : Math.max(0, groundSpeed);
    this.runTime = 0;
  }

  inflate(dt, air) {
    const height = this.height + lerp(1, LINES, this.inflation);
    this.wind = windAt(this.x, this.z, height, air);
    const along = this.wind[0] * Math.sin(this.heading) - this.wind[1] * Math.cos(this.heading);
    this.forwardSpeed = Math.max(0, this.groundSpeed - along);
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
    const x = this.x + (this.touchdown?.dx ?? Math.sin(this.heading)) * distance;
    const z = this.z + (this.touchdown?.dz ?? -Math.cos(this.heading)) * distance;
    if (this.touchdown) sampleLanding(this, x, z, 0);
    const y = this.explorer.floor(x, z, this.y, this.footing?.at(x, z));
    if (launch && y < this.y && this.takeOff(launch)) return true;
    if (Math.abs(y - this.y) > MAX_STEP || this.explorer.viewer.trees.top(x, z, 2) > y + 1) return false;
    const point = { x, y: y + 1.7, z };
    this.explorer.bump(point, true);
    if (point.x !== x || point.z !== z) return false;
    this.stride += this.touchdown ? Math.hypot(x - this.x, y - this.y, z - this.z) : distance;
    this.x = x;
    this.y = y;
    this.z = z;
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
  runOut(dt) {
    const { groundSpeed, impact } = this.touchdown;
    if (!this.running) {
      this.running = true;
      this.runTime = 0;
      this.groundSpeed = groundSpeed;
      this.standing = 1;
      this.climb = this.bank = this.stride = 0;
    }
    this.runTime += dt;
    // Knees yield first. A hard arrival puts the pilot off balance
    // through the following steps, then they straighten up for Walk.
    const t = this.runTime;
    this.compression = clamp(impact / 5) * smoothstep(0, 0.1, t) * smoothstep(0.55, 0.1, t);
    this.stumble = smoothstep(1.5, 5, impact) * smoothstep(0, 0.25, t) * smoothstep(1.25, 0.25, t);
    const settle = Math.exp(-dt * 6);
    this.swing *= settle;
    this.surge *= settle;
    this.surgeRate *= settle;
    this.stallDrop *= settle;
    this.pitch *= settle;
    this.bodyPitch *= settle;
    this.weight *= settle;
    this.leftBrake = this.rightBrake = 1;
    this.bodyRoll *= settle;
    // Integrate only the moving part of the last frame. Even the
    // fastest arrival comes to rest in a second as the wing settles.
    const braking = Math.max(10, groundSpeed);
    const moving = Math.min(dt, this.groundSpeed / braking);
    const distance = moving * (this.groundSpeed - 0.5 * braking * moving);
    this.groundSpeed = Math.max(0, this.groundSpeed - dt * braking);
    const steps = Math.ceil(distance / FOOTING);
    for (let i = 0; i < steps; i++) {
      if (!this.step(distance / steps)) {
        this.groundSpeed = 0;
        break;
      }
    }
    this.forwardSpeed = this.groundSpeed;
    this.inflation = smoothstep(1.05, 0.24, this.runTime);
    return this.runTime >= 1.5;
  }

  // A jump in the weather timeline is not a gust passing the pilot.
  resetAir() {
    this.leftAir = this.centreAir = this.rightAir = null;
    this.wind = this.loadedLift = null;
  }

  // Fast entry, slower refill. The bar reduces the margin in broken
  // air. A constant downdraft by itself only changes the glide path.
  unload(dt, bar, left, centre, right, head) {
    const blend = 1 - Math.exp(-dt / 0.55);
    this.leftAir = support(left, this.leftAir, blend, head);
    this.centreAir = support(centre, this.centreAir, blend, head);
    this.rightAir = support(right, this.rightAir, blend, head);
    const difference = this.rightAir.loss - this.leftAir.loss;
    const peak = Math.max(this.leftAir.loss, this.rightAir.loss);
    const threshold = 2.1 - 0.95 * bar;
    const strength = smoothstep(threshold, threshold + 1.45, peak);
    const uneven = smoothstep(0.35, 1.25, Math.abs(difference));
    const target = Math.sign(difference) * strength * uneven * (1 - this.stall);
    this.tuck = fold(this.tuck, target, dt);

    // Only a coherent loss across all three samples folds the nose.
    const broad = Math.min(this.leftAir.loss, this.centreAir.loss, this.rightAir.loss);
    const margin = 3.25 - 1.85 * bar;
    const nose = smoothstep(margin, margin + 1.25, broad) * (1 - this.stall);
    this.frontal = fold(this.frontal, nose, dt);
  }

  load(dem, air, dt, bar) {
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
    this.unload(dt, bar, left, centre, right, head);
    // A change of wind along the track changes airspeed immediately.
    // Turning through a steady wind must never create that impulse.
    const { wind } = centre;
    if (this.wind) {
      // A rising gust limit during recovery cannot accelerate the wing.
      const floor = Math.min(this.forwardSpeed, 5 - 6 * this.stall - 2 * this.frontFold);
      this.forwardSpeed = clamp(this.forwardSpeed + head(wind) - head(this.wind), floor, 17);
    }
    this.wind = wind;
    return { wind, rising, roll };
  }

  descent(dt, initial, bar, approachSink) {
    // The landing circuit predicts the descent of an open wing.
    const foldSink = 2.85 * Math.abs(this.tipFold) + 4.6 * this.frontFold;
    if (approachSink != null) return approachSink + foldSink;

    // Express kinetic energy per unit weight in metres. Diving to gain
    // speed costs that much height, on top of the aerodynamic losses.
    const spent = (this.speed ** 2 - initial ** 2) / (2 * GRAVITY);
    // The normal glide polar ends at deep brake. Beyond it the pilot
    // descends under the diminished area of the crumpled wing.
    const glide = sink(this.stall || this.frontFold ? Math.max(6, this.speed) : this.speed, this.bank);
    // The refilling wing checks the fall on each forward swing.
    const stalled = 8.3 - 0.8 * this.surgeRate;
    const drag = lerp(glide, stalled, this.stall) + this.stallDrop + foldSink;
    if (spent >= 0) return drag + spent / dt;
    // One flare per approach. Only a fresh brake pull converts lost
    // kinetic energy into metres of reduced sink. A long pull runs out.
    if (this.height <= 4 && initial > 8 && bar < -0.55 && this.flare == null) {
      this.flare = { height: 0, active: true, from: this.height };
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
    const intact = 1 - this.frontFold - Math.abs(this.tipFold);
    const recovered = (bar < 0 ? 0.15 : 0.78) * intact ** 4;
    return drag + recovered * spent / dt;
  }

  fly(dt, turn, bar, air, approachSink) {
    if (this.result || dt <= 0) return;
    const { explorer } = this;
    const { dem } = explorer.viewer;
    const { wind, rising, roll } = this.load(dem, air, dt, bar);
    // Integrate the turn in small steps even when the renderer is busy.
    const initial = this.forwardSpeed;
    if (this.height > 6) this.flare = null;
    if (this.flare && bar >= -0.55) this.flare.active = false;
    if (this.height > 2) this.departing = false;
    let lost = 0;
    const steps = Math.ceil(dt * 60);
    const step = dt / steps;
    for (let i = 0; i < steps; i++) {
      const brakeChange = this.steer(step, turn, bar, roll);
      const previous = this.forwardSpeed;
      if (approachSink == null) this.separate(step);
      const glide = lerp(TRIM + 4 * bar, 14.5, this.spiral);
      const area = 1 - 0.28 * Math.abs(this.tipFold) - 0.72 * this.frontFold;
      const drift = -0.32 - 0.5 * this.surgeRate;
      const target = lerp(glide, drift, this.stall) * area;
      const drag = 1.8 + 2.5 * this.frontFold;
      this.forwardSpeed = lerp(previous, target, 1 - Math.exp(-drag * step));
      // Let the slope fall away before spending clearance to accelerate
      // from running speed. The wing has no energy reserve at liftoff.
      if (this.departing && this.forwardSpeed > previous) {
        const available = Math.max(0, this.height) * 1.6 * step;
        this.forwardSpeed = Math.min(this.forwardSpeed, Math.sqrt(previous ** 2 + 2 * GRAVITY * available));
      }
      this.suspend(step, (this.forwardSpeed - previous) / step);
      this.turn(step, brakeChange);
      this.x += (Math.sin(this.course) * this.forwardSpeed + wind[0]) * step;
      this.z += (-Math.cos(this.course) * this.forwardSpeed + wind[1]) * step;
      // Loss of lift can unload the pilot only as far as free fall.
      // Limit the acceleration through the air before applying lift.
      const sink = this.descent(step, previous, bar, approachSink);
      const unloaded = this.stall || this.tuck || this.frontal;
      this.sink = unloaded ? Math.min(sink, this.sink + GRAVITY * step) : sink;
      lost += this.sink * step;
    }
    if (Math.abs(this.x) > AIR || Math.abs(this.z) > AIR) {
      this.x = clamp(this.x, -AIR, AIR);
      this.z = clamp(this.z, -AIR, AIR);
      this.result = 'boundary';
      return;
    }
    const { x, z } = this;
    let ground = dem.at(x, z);
    if (this.y - ground < 40) {
      sampleLanding(this, x, z, this.y - ground);
      ground = explorer.floor(x, z, this.y, this.footing?.at(x, z));
    }
    const descent = lost / dt;
    // A change in lift loads the canopy first. Let the harness follow
    // over a fraction of a second, without adding energy in steady air.
    this.lift = approachSink == null ? rising : 0;
    this.loadedLift ??= this.lift;
    const change = this.lift - this.loadedLift;
    this.loadedLift += change * (1 - Math.exp(-dt / 0.22));
    const angle = 0.046 * change - 0.026 * (this.forwardSpeed - initial) / dt - 0.25 * this.surge
      - 0.16 * this.stall * this.surgeRate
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
        if (this.fallSpeed) this.result = 'aborted';
        else {
          this.result = 'landed';
          this.touchdown = touchdown(this);
        }
      }
    }
  }
}
