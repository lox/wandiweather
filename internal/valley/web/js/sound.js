// A small set of continuous stereo beds and occasional calls fixed in the
// landscape. Web Audio interpolates between updates on its own clock.
import { frame } from './frame.js';
import { FlightSound, flightClips, flightLoops } from './flight-sound.js';
import { gain, locate, settle, voice } from './sound-voice.js';
import { clamp } from './maths.js';
import { acousticFrame, billMotion, birdClips, callPoint, chorus, gustAt, obstruction, relative, runningWater } from './soundscape.js';

// Group, acoustic centre, horizontal focus. Diffuse wind and rain keep
// their original stereo image. Water gets narrower as it recedes.
const beds = {
  pool: ['water', 'pool', 0.94],
  riffle: ['water', 'riffle', 0.82],
  rush: ['water', 'riffle', 0.67],
  wind: ['weather', null, 0.23],
  leaves: ['weather', 'canopy', 0.64],
  rain: ['weather', 'canopy', 0.2],
  roof: ['weather', 'roof', 0.72],
  drops: ['weather', 'pool', 0.92],
  cicada: ['wildlife', 'canopy', 0.81],
  crickets: ['wildlife', null, 0],
};
const valleyClips = [...Object.keys(beds), ...birdClips, 'frog', 'thunder'];
export const clips = [...valleyClips, ...flightClips];

// Trim decoder padding, then fold the beginning into the tail at equal
// power. The loop jumps to the first sample after the overlap.
export function crossfade(buffer) {
  const rate = buffer.sampleRate;
  const pad = Math.round(0.08 * rate), end = buffer.length - pad;
  const count = Math.min(Math.round(1.25 * rate), Math.floor(buffer.length / 4));
  if (end <= pad + 2 * count || count < 2) throw Error('Recording too short to loop');
  const tracks = Array.from({ length: buffer.numberOfChannels }, (_, c) => buffer.getChannelData(c));
  for (let i = 0; i < count; i++) {
    const angle = i / (count - 1) * Math.PI / 2;
    const a = Math.cos(angle), b = Math.sin(angle);
    for (const data of tracks) data[end - count + i] = a * data[end - count + i] + b * data[pad + i];
  }
  return { start: (pad + count) / rate, end: end / rate };
}

// Loading a tree tile can replace the roost mid-phrase. Stay with the
// original bird while it's present, even if another bird moves closer.
function followCall(v, flock, time) {
  if (!flock.hasSinger(v.point)) {
    v.point.call = 0;
    const bird = flock.singer(v.point.species);
    if (!bird) {
      settle(v.level.gain, 0, time, 0.045);
      return false;
    }
    v.point = bird;
  }
  v.point.call = v.bill((time - v.started) * v.source.playbackRate.value);
  return true;
}

class Mix {
  constructor(ctx, levels) {
    this.ctx = ctx;
    this.recordings = new Map();
    this.playing = new Map();
    this.calls = chorus();
    this.nextSample = this.nextTurn = 0;
    const limiter = ctx.createDynamicsCompressor();
    limiter.threshold.value = -9;
    limiter.knee.value = 5;
    limiter.ratio.value = 8;
    limiter.connect(ctx.destination);
    const volume = gain(ctx, limiter, levels.volume);
    this.channels = { volume };
    for (const key of ['water', 'weather', 'wildlife', 'flight']) this.channels[key] = gain(ctx, volume, levels[key]);
    this.flight = new FlightSound(ctx, this.channels.flight, this.recordings);
  }

  async load(name, url, signal) {
    if (!url) throw Error('Missing audio address for ' + name);
    const response = await fetch(url, { signal });
    if (!response.ok) throw Error('Failed to fetch ' + name + ' (' + response.status + ')');
    const buffer = await this.ctx.decodeAudioData(await response.arrayBuffer());
    this.recordings.set(name, { buffer, loop: (beds[name] || flightLoops.includes(name)) && crossfade(buffer),
      bill: birdClips.includes(name) ? billMotion(buffer) : null });
  }

  sample(viewer, weather, habitat, time) {
    const eye = viewer.camera.position, drift = frame.uGusts.value;
    const near = habitat.sample(eye.x, eye.y, eye.z);
    const breeze = gustAt(eye.x - drift.x, eye.z - drift.y, weather);
    const sun = viewer.sky.ephemeris.sun(viewer.time);
    const month = new Date(viewer.time + 10 * 3600000).getUTCMonth() + 1;
    const levels = acousticFrame({ clearance: viewer.clearance, sun, month, breeze, seconds: time }, weather, near);
    if (weather.wildlife === false) for (const name of [...birdClips, 'frog']) levels[name] = 0;
    const calls = this.calls(time, levels, this.recordings, viewer.wildlife.birds);
    for (const name of valleyClips) {
      const clip = this.recordings.get(name);
      if (!clip) continue;
      const [group, centre, focus] = beds[name] || [name === 'thunder' ? 'weather' : 'wildlife'];
      const level = group === 'wildlife' && weather.wildlife === false ? 0 : levels[name];
      let v = this.playing.get(name);
      // A dry day costs no rain voices. Give silent tails time to fade out.
      if (!v && (clip.loop ? level > 0.001 : calls.includes(name))) {
        v = voice(this.ctx, this.channels[group], clip, 0.97 + 0.06 * Math.random());
        this.playing.set(name, v);
        if (!clip.loop) {
          v.point = callPoint(name, viewer, near, weather.wind);
          if (clip.bill && v.point.species) {
            v.bill = clip.bill;
            v.started = time;
          }
          v.source.onended = () => {
            if (v.bill) v.point.call = 0;
            this.playing.delete(name);
          };
        }
      }
      if (!v) continue;
      if (clip.loop) {
        if (level > 0.001) v.last = time;
        else if (time - v.last > 1.5) {
          v.source.stop();
          this.playing.delete(name);
          continue;
        }
        v.point = name === 'riffle' ? runningWater(near) : near[centre];
        v.focus = focus;
        // Unequal lengths, phases and small pitch changes keep the layers
        // from lining up. The leaf rustle swells with the same passing gust.
        const rate = name === 'leaves' ? 0.86 + 0.26 * clamp(breeze / 9)
          : 1 + 0.025 * Math.sin(time * (0.17 + clip.buffer.duration * 0.013));
        settle(v.source.playbackRate, rate, time, 0.6);
      }
      const outside = near.sheltered && name !== 'roof';
      const distance = v.point ? Math.hypot(v.point.x - eye.x, v.point.y - eye.y, v.point.z - eye.z) : 0;
      const far = name === 'thunder' ? 420 : name === 'frog' ? 15 : 36;
      const falloff = clip.loop ? 1 : 1 / (1 + (distance / far) ** 2);
      const blocked = v.point && group !== 'weather' ? obstruction(viewer.dem, eye, v.point) : 0;
      const cutoff = outside ? 2700 : name === 'thunder' ? 1700 : 16500 / (1 + 0.034 * distance);
      v.cutoff = cutoff / (1 + 5 * blocked);
      const amount = level * falloff * (outside ? 0.76 : 1) * (1 - 0.65 * blocked);
      settle(v.level.gain, amount, time, clip.loop ? 0.19 : 0.045);
    }
  }

  update(now, viewer, weather, habitat, explorer, pilots) {
    if (now < this.nextTurn || this.ctx.state !== 'running') return;
    this.nextTurn = now + 32;
    const time = this.ctx.currentTime;
    this.flight.update(viewer, explorer, pilots);
    if (now >= this.nextSample) {
      this.sample(viewer, weather, habitat, time);
      this.nextSample = now + 180;
    }
    for (const [name, v] of this.playing) {
      if (v.bill && !followCall(v, viewer.wildlife.birds, time)) continue;
      if (!v.point) {
        const side = -Math.cos(viewer.yaw) * weather.wind[0] - Math.sin(viewer.yaw) * weather.wind[1];
        settle(v.pan.pan, v.focus * side / Math.max(weather.speed, 1), time);
        settle(v.filter.frequency, v.cutoff, time);
        continue;
      }
      const offset = relative(viewer, v.point);
      if (beds[name]) {
        const { right, front, up } = offset;
        const d = Math.hypot(right, front, up, 2.5);
        settle(v.pan.pan, v.focus * right / d, time);
        settle(v.filter.frequency, v.cutoff * (1 + 0.54 * Math.min(0, front / d)), time);
      } else {
        locate(v.pan, offset, time);
        settle(v.filter.frequency, v.cutoff, time);
      }
    }
  }
}

export class ValleySound {
  constructor(viewer, Context = globalThis.AudioContext) {
    this.viewer = viewer;
    this.Context = Context;
    this.levels = { volume: 0.72, water: 0.85, weather: 0.8, wildlife: 0.7, flight: 0.8 };
  }

  get enabled() { return !!this.session; }

  setLevel(name, value) {
    this.levels[name] = value;
    const mix = this.session?.mix;
    if (mix) settle(mix.channels[name].gain, value, mix.ctx.currentTime, 0.025);
  }

  async enable() {
    if (this.enabled) return;
    // Create and resume inside the user gesture, before any network work.
    const ctx = new this.Context();
    const session = this.session = { ctx, controller: new AbortController() };
    const { signal } = session.controller;
    let deadline;
    try {
      await ctx.resume();
      if (signal.aborted) return;
      const mix = session.mix = new Mix(ctx, this.levels);
      const files = this.viewer.manifest.audio;
      // Time out only outstanding downloads. A mute retires the entire session,
      // whereas a deadline leaves the clips that made it through playing.
      deadline = setTimeout(() => {
        session.controller.abort(new DOMException('Valley sound downloads timed out', 'TimeoutError'));
      }, 30000);
      const results = await Promise.allSettled(clips.map(name => mix.load(name, files[name + '.mp3'], signal)));
      if (this.session !== session) return;
      const missing = results.filter(r => r.status === 'rejected');
      if (missing.length === clips.length) throw missing[0].reason;
      if (missing.length) {
        console.warn('Some valley sounds could not load', missing.map(r => r.reason));
        this.onStatus?.('Some recordings couldn’t load. Turn sound off and on to retry.');
      }
    } catch (error) {
      if (this.session !== session) return;
      this.disable();
      throw error;
    } finally {
      clearTimeout(deadline);
    }
  }

  disable() {
    const s = this.session;
    if (!s) return;
    this.session = null;
    s.controller.abort();
    if (s.mix) for (const v of s.mix.playing.values()) if (v.bill) v.point.call = 0;
    const close = () => s.ctx.close().catch(error => console.warn('Could not close valley audio', error));
    if (s.mix && s.ctx.state === 'running') {
      settle(s.mix.channels.volume.gain, 0, s.ctx.currentTime, 0.009);
      setTimeout(close, 70);
    } else close();
  }

  visibility(hidden) {
    const s = this.session;
    if (s) (hidden ? s.ctx.suspend() : s.ctx.resume()).catch(error => this.fail(s, error));
  }

  fail(s, error) {
    if (s !== this.session) return;
    console.warn('Valley audio stopped', error);
    this.disable();
    this.onError?.('Sound stopped. Switch off and on to retry.');
  }

  update(now, weather, explorer, pilots) {
    const s = this.session;
    if (!s?.mix) return;
    try {
      s.mix.update(now, this.viewer, weather, this.viewer.habitat, this.levels.flight > 0 ? explorer : null, pilots);
    } catch (error) {
      this.fail(s, error); // an audio error must never stop the drawing loop
    }
  }
}
