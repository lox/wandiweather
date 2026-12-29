import { landingSurface } from './landing-surface.js';
import { clamp, lerp, smoothstep } from './maths.js';
import { BANK, STEP_LENGTH, TRIM } from './paraglider.js';
import { locate, settle, voice } from './sound-voice.js';
import { relative } from './soundscape.js';

export const flightLoops = ['slipstream', 'ripstop'];
export const flightClips = [...flightLoops, 'webbing', 'billow', 'settle', 'paddock', 'shingle', 'boardwalk', 'splashdown'];

// Listen to changes in the air supporting the canopy. Net climb includes the
// pilot's own sink in a turn, so would make braking sound like a thermal.
export class WingLoad {
  constructor(p) {
    this.lift = p.lift;
    this.bank = p.bank;
    this.speed = p.speed;
  }

  sample(p, distance, dt) {
    const shift = clamp(Math.abs(p.bank - this.bank) / BANK + Math.abs(p.speed - this.speed) / 5);
    // At trim a strong thermal builds by about 0.3 m/s in this interval.
    const buffet = clamp(Math.abs(p.lift - this.lift) / 0.55);
    this.lift = lerp(this.lift, p.lift, 1 - Math.exp(-dt / 0.72));
    this.bank = lerp(this.bank, p.bank, 1 - Math.exp(-dt / 0.38));
    this.speed = lerp(this.speed, p.speed, 1 - Math.exp(-dt / 0.45));
    const speed = p.speed / TRIM, bank = p.bank / BANK;
    const pressure = speed * speed, stall = p.stall ?? 0;
    const load = 1 / Math.cos(p.bank);
    // The first drop and each swing move air past the pilot even when
    // forward speed is zero. Neither puts tension back on the lines.
    const drop = smoothstep(0, 0.35, stall) * clamp((p.stallDrop ?? 0) / 3.2, -0.15, 1);
    const sweep = stall * clamp((p.surgeRate ?? 0) / 0.65, -1, 1);
    const rush = (0.27 + 0.36 * pressure + 0.14 * buffet) * (1 - 0.75 * stall);
    const cloth = 0.21 + 0.14 * speed + 0.44 * buffet + 0.22 * shift + 0.51 * stall;
    // The chase camera eases back to the harness on final approach.
    const close = smoothstep(20, 1.5, distance);
    return {
      air: (rush + 0.3 * drop + 0.08 * Math.abs(sweep)) * lerp(0.4, 1, close),
      hiss: pressure * (1 - stall) * (1 + 0.35 * buffet) * lerp(0.21, 1, close),
      pan: -0.23 * bank,
      lineHz: 1770 * speed * Math.sqrt(load) * (1 + 0.04 * buffet),
      fabric: (cloth + 0.16 * sweep) * lerp(0.65, 1, close),
      gear: lerp(0.12, 1, close),
      shift, buffet, drop, sweep,
    };
  }
}

// Keep the rustle at the end of the lines as the wing swings behind
// the pilot and surges ahead again. Match the rotation order in wing.js.
function canopy(p) {
  const swing = p.swing ?? p.bank, surge = p.surge ?? 0;
  const side = 6 * Math.sin(swing), vertical = 6 * Math.cos(swing);
  const ahead = vertical * Math.sin(surge);
  const sin = Math.sin(p.heading), cos = Math.cos(p.heading);
  return {
    x: p.x + side * cos + ahead * sin,
    y: p.y + 0.5 + vertical * Math.cos(surge),
    z: p.z + side * sin - ahead * cos,
  };
}

export function passingWing(viewer, p) {
  const eye = viewer.camera.position;
  if (Math.abs(p.x - eye.x) > 75 || Math.abs(p.z - eye.z) > 75 || Math.abs(p.y - eye.y) > 75) return null;
  const { right, front, up } = relative(viewer, canopy(p));
  const distance = Math.hypot(right, front, up);
  if (distance >= 65) return null;
  return {
    distance, pan: right / Math.hypot(distance, 3),
    amount: smoothstep(65, 25, distance) / (1 + (distance / 13) ** 2),
    cutoff: (front < 0 ? 5400 : 9600) / (1 + distance * 0.045),
  };
}

// Each boot has a 450 ms slot. Skip its lead-in so the strike coincides
// with the foot planting, even on gravel where it can start 150 ms in.
const leadIn = {
  paddock: [0.1, 0.07, 0.08, 0.08], shingle: [0.07, 0.1, 0.08, 0.14],
  boardwalk: [0.09, 0.12, 0.12, 0.06], splashdown: [0, 0, 0.16, 0.14],
};
const steps = { grass: 'paddock', gravel: 'shingle', water: 'splashdown', wood: 'boardwalk', hard: 'boardwalk' };
const LAUNCH_WINDOW = 0.35; // seconds to allow for clips still decoding

function foldPan({ leftFold = 0, frontFold = 0, rightFold = 0 }, threshold) {
  const deepest = Math.max(leftFold, rightFold, frontFold);
  if (deepest < threshold) return null;
  if (frontFold === deepest || leftFold === rightFold) return 0;
  return leftFold > rightFold ? -0.66 : 0.66;
}

export class FlightSound {
  constructor(ctx, output, recordings) {
    this.ctx = ctx;
    this.output = output;
    this.recordings = recordings;
    this.loops = new Map();
    this.shots = new Set();
  }

  shot(name, amount, side, rate = 1, delay = 0, offset = 0, length = Infinity) {
    const clip = this.recordings.get(name);
    if (!clip || offset >= clip.buffer.duration) return;
    const ctx = this.ctx, source = ctx.createBufferSource();
    source.buffer = clip.buffer;
    source.playbackRate.value = rate;
    const pan = ctx.createStereoPanner(), level = ctx.createGain();
    pan.pan.value = side;
    source.connect(pan).connect(level).connect(this.output);
    const at = ctx.currentTime + delay;
    const duration = Math.min(length, clip.buffer.duration - offset);
    const end = at + duration / rate;
    level.gain.value = 0;
    level.gain.setValueAtTime(0, at);
    level.gain.linearRampToValueAtTime(amount, at + 0.008);
    level.gain.setValueAtTime(amount, end - 0.045);
    level.gain.linearRampToValueAtTime(0, end);
    const shot = { source, level };
    this.shots.add(shot);
    source.onended = () => this.shots.delete(shot);
    source.start(at, offset, duration);
  }

  footfalls(surface, count, pace) {
    const first = Math.floor(Math.random() * 4);
    let delay = 0;
    for (let i = 0; i < count; i++) {
      const side = i % 2 ? 0.2 : -0.2;
      const rate = (surface === 'hard' ? 1.42 : 0.95) + Math.random() * 0.12;
      this.shot(steps[surface], 0.68 - 0.09 * i, side, rate, delay, (first + i) % 4 * 0.45, 0.45);
      delay += pace + i * 0.055 + Math.random() * 0.024;
    }
  }

  landingStep(step, amount, rate) {
    const { surface } = this.landing;
    const clip = steps[surface], slot = step % 4, skip = leadIn[clip][slot];
    this.shot(clip, amount, step % 2 ? 0.2 : -0.2, surface === 'hard' ? 1.42 * rate : rate,
      0, slot * 0.45 + skip, 0.45 - skip);
  }

  transition(viewer, explorer) {
    const previous = this.pilot;
    const p = this.pilot = explorer?.pilot ?? null;
    this.mode = explorer?.mode;
    this.landing = null;
    // An immediate mode switch or another launch cancels queued footfalls.
    const now = this.ctx.currentTime;
    for (const { source, level } of this.shots) {
      const gain = level.gain.value;
      level.gain.cancelScheduledValues(now);
      level.gain.setValueAtTime(gain, now);
      level.gain.linearRampToValueAtTime(0, now + 0.035);
      source.stop(now + 0.04);
    }
    this.shots.clear();
    if (!explorer) return;
    if (p) {
      this.load = new WingLoad(p);
      this.nextShift = this.nextFlutter = 0;
      this.flutterReady = true;
      this.opening = true;
      this.stalled = p.stall > 0.4;
      this.tuck = foldPan(p, 0.14);
      this.lastFold = now;
      this.run = p.groundStart && explorer.glideView.elapsed <= LAUNCH_WINDOW ? landingSurface(viewer, p.groundStart) : null;
    } else if (previous?.result === 'landed' && this.mode === 'walk') {
      const touchdown = previous.touchdown ?? previous;
      const force = clamp((touchdown.impact ?? 1) / 5);
      this.landing = { surface: landingSurface(viewer, touchdown), step: 0 };
      this.landingStep(0, 0.27 + 0.72 * force, 1.08 - 0.34 * force);
      this.shot('settle', 0.74, 0.3, 0.94 + Math.random() * 0.1, 0.42);
    }
  }

  // Independent start points in a shared noise buffer feed a broad band
  // past each ear and a narrow, slightly wandering band for each line.
  noiseBuffer() {
    if (!this.noise) {
      const buffer = this.ctx.createBuffer(1, this.ctx.sampleRate * 2, this.ctx.sampleRate);
      const data = buffer.getChannelData(0);
      for (let i = 0; i < data.length; i++) data[i] = Math.random() * 2 - 1;
      this.noise = { buffer, loop: { start: 0, end: buffer.duration } };
    }
    return this.noise;
  }

  loop(key, name, amount, rate, cutoff, direction, band) {
    const time = this.ctx.currentTime;
    let v = this.loops.get(key);
    if (!v) {
      const clip = band ? this.noiseBuffer() : this.recordings.get(name);
      if (!clip) return;
      v = voice(this.ctx, this.output, clip, rate, typeof direction === 'object');
      if (band) {
        v.filter.type = 'bandpass';
        v.filter.Q.value = band;
      }
      v.filter.frequency.value = cutoff;
      this.loops.set(key, v);
    }
    v.active = true;
    settle(v.level.gain, amount, time, 0.065);
    settle(v.source.playbackRate, rate, time, 0.09);
    settle(v.filter.frequency, cutoff, time, 0.045);
    if (v.pan.pan) settle(v.pan.pan, direction, time, 0.045);
    else locate(v.pan, direction, time);
    return v;
  }

  fly(viewer, explorer, dt) {
    const p = this.pilot, time = this.ctx.currentTime;
    // Restoring sound on the first Glide click can race the downloads.
    // Allow each cue a short window, then skip it if already in flight.
    if (explorer.glideView.elapsed <= LAUNCH_WINDOW) {
      if (this.opening && this.recordings.has('billow')) {
        this.shot('billow', 0.7, 0, 0.93 + Math.random() * 0.12);
        this.opening = false;
      }
      if (this.run && this.recordings.has(steps[this.run])) {
        this.footfalls(this.run, 2, 0.25);
        this.run = null;
      }
    }
    const eye = viewer.camera.position;
    const distance = Math.hypot(p.x - eye.x, p.y - eye.y, p.z - eye.z);
    const m = this.load.sample(p, distance, dt);
    const speed = p.speed / TRIM;
    const open = explorer.launch ? smoothstep(0, 1.3, explorer.launch.elapsed) : 1;
    const pulse = Math.sin(time * 3.3 + Math.sin(time * 1.7)) * Math.sin(time * 5.9);
    this.loop('air', 'slipstream', m.air * open, 0.65 + speed * 0.38 - 0.1 * m.drop, 2600 + speed * 4700, m.pan);
    this.loop('wing', 'ripstop', m.fabric * (1 + 0.18 * pulse), 0.82 + speed * 0.19 + m.buffet * 0.22 + 0.11 * m.sweep,
      3100 + 6800 * m.gear, relative(viewer, canopy(p)));
    for (const side of [-1, 1]) {
      const flutter = Math.sin(time * (side < 0 ? 8.3 : 6.7) + pulse);
      const air = m.hiss * open * (1 + m.pan * side);
      this.loop(side, null, 0.085 * air * (1 + flutter * (0.07 + 0.22 * m.buffet)),
        1, 640 + 940 * speed + 190 * flutter, 0.79 * side, 0.82);
      const fold = Math.max(p.frontFold ?? 0, (side < 0 ? p.leftFold : p.rightFold) ?? 0);
      this.loop(side * 2, null, 0.075 * air * (1 - fold) * (1 + 0.19 * pulse), 1,
        m.lineHz * (1 + side * 0.033 + 0.014 * flutter), 0.52 * side, 24);
    }
    if (m.shift > 0.22 && time >= this.nextShift) {
      this.shot('webbing', m.gear * 0.64, -m.pan * 1.65, 0.92 + Math.random() * 0.15,
        0, Math.floor(Math.random() * 5) * 0.85, 0.85);
      this.nextShift = time + 1.3;
    }
    this.cloth(p, m, time);
  }

  cloth(p, m, time) {
    // Separate the loss of tension from the snap as the cells refill.
    // Skip the quiet lead-in on the launch recording to catch the surge.
    if (!this.stalled && p.stall > 0.4) {
      this.stalled = true;
      this.shot('ripstop', 0.76, 0, 0.92, 0, 3.96, 0.52);
      this.nextFlutter = time + 0.7;
    } else if (this.stalled && p.stall < 0.18) {
      this.stalled = false;
      this.shot('billow', 0.47, 0, 1.15, 0, 0.61, 0.48);
    }
    // A single fold may travel from tip to nose to opposite tip. Follow
    // it across a brief zero crossing and snap where it finally clears.
    const pan = foldPan(p, this.tuck === null ? 0.14 : 0.06);
    if (pan !== null) {
      if (this.tuck === null) {
        if (pan === 0) this.shot('ripstop', 0.98, 0, 0.78, 0, 5.98, 0.53);
        else this.shot('ripstop', 0.82, pan, 1.23, 0, 2.64, 0.48);
      }
      this.tuck = pan;
      this.lastFold = time;
    } else if (this.tuck !== null && time - this.lastFold > 0.08) {
      if (this.tuck === 0) this.shot('billow', 0.55, 0, 0.97, 0, 0.62, 0.52);
      else this.shot('billow', 0.34, this.tuck, 1.36, 0, 0.62, 0.38);
      this.tuck = null;
      this.nextFlutter = time + 0.45;
    }
    // The same turbulent edge can also register as a generic flutter.
    if (this.tuck !== null || foldPan(p, 0.01) !== null) this.flutterReady = false;
    else if (m.buffet < 0.16) this.flutterReady = true;
    if (m.buffet > 0.43 && this.flutterReady && time >= this.nextFlutter) {
      this.shot('ripstop', 0.48 * m.gear, m.pan, 1.08 + Math.random() * 0.27, 0, Math.random() < 0.5 ? 7.44 : 8.57, 0.5);
      this.flutterReady = false;
      this.nextFlutter = time + 1.7;
    }
  }

  update(viewer, explorer, pilots) {
    const time = this.ctx.currentTime;
    const dt = clamp(time - (this.last ?? time), 0.001, 0.2);
    this.last = time;
    // The pilot starts walking before the camera finishes leaving Glide.
    // Keep the same audio state through the handoff so the steps play once.
    const flight = explorer?.pilot?.result === 'landed' ? { mode: 'walk' } : explorer;
    if ((flight?.pilot ?? null) !== this.pilot || flight?.mode !== this.mode) this.transition(viewer, flight);
    if (this.pilot) this.fly(viewer, explorer, dt);
    if (this.landing && explorer?.pilot) {
      const step = Math.floor(explorer.pilot.stride / STEP_LENGTH);
      if (step > this.landing.step) {
        this.landing.step = step;
        const pace = clamp(explorer.pilot.groundSpeed / 8);
        this.landingStep(step, 0.26 + 0.35 * pace, 0.92 + 0.14 * pace);
      }
    }
    // Keep the distance history on the pilot. A launch can reuse a mesh.
    if (explorer) for (const wing of pilots) {
      const { p } = wing;
      if (!p) continue;
      const near = passingWing(viewer, p);
      if (!near) continue;
      const previous = this.loops.get(p)?.distance ?? near.distance;
      const closing = (previous - near.distance) / dt;
      // Camera jumps are not flybys.
      const doppler = Math.abs(closing) < 40 ? 343 / (343 - closing) : 1;
      const voice = this.loop(p, 'slipstream', 0.6 * near.amount, 1.22 * doppler, near.cutoff, near.pan);
      if (voice) voice.distance = near.distance;
      if (near.distance < 30) {
        const cloth = near.amount * smoothstep(30, 9, near.distance);
        this.loop(wing, 'ripstop', 0.55 * cloth, 1.04 * doppler, near.cutoff, near.pan);
      }
    }
    for (const [key, voice] of this.loops) {
      if (voice.active) {
        voice.active = false;
        continue;
      }
      voice.level.gain.setTargetAtTime(0, time, 0.04);
      voice.source.stop(time + 0.22);
      this.loops.delete(key);
    }
  }
}
