// A small set of continuous stereo beds and occasional calls fixed in the
// landscape. Web Audio interpolates between updates on its own clock.
import { frame } from './frame.js';
import { Habitat } from './habitat.js';
import { clamp } from './maths.js';
import { acousticFrame, callPoint, chorus, gustAt, obstruction, relative, runningWater } from './soundscape.js';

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
export const clips = [...Object.keys(beds), 'magpie', 'currawong', 'kookaburra', 'frog', 'thunder'];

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

function settle(param, value, time, decay = 0.075) {
  param.setTargetAtTime(value, time, decay);
}

function gain(context, destination, value) {
  const node = context.createGain();
  node.gain.value = value;
  node.connect(destination);
  return node;
}

function voice(ctx, destination, clip, rate) {
  const source = ctx.createBufferSource();
  source.buffer = clip.buffer;
  source.playbackRate.value = rate;
  const filter = ctx.createBiquadFilter();
  filter.type = 'lowpass';
  filter.Q.value = -3;
  const level = gain(ctx, destination, 0);
  // Only individual calls need binaural head filtering. The broad sounds
  // use a much cheaper equal-power pan and keep their stereo width.
  const pan = clip.loop ? ctx.createStereoPanner() : ctx.createPanner();
  source.connect(filter).connect(pan).connect(level);
  if (clip.loop) {
    const { start, end } = clip.loop;
    source.loop = true;
    source.loopStart = start;
    source.loopEnd = end;
    source.start(0, start + Math.random() * (end - start));
  } else {
    pan.panningModel = 'HRTF';
    pan.rolloffFactor = 0; // attenuation follows the habitat and distance below
    source.start();
  }
  return { source, filter, level, pan };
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
    for (const key of ['water', 'weather', 'wildlife']) this.channels[key] = gain(ctx, volume, levels[key]);
  }

  async load(name, url, signal) {
    if (!url) throw Error('Missing audio address for ' + name);
    const response = await fetch(url, { signal });
    if (!response.ok) throw Error('Failed to fetch ' + name + ' (' + response.status + ')');
    const buffer = await this.ctx.decodeAudioData(await response.arrayBuffer());
    this.recordings.set(name, { buffer, loop: beds[name] && crossfade(buffer) });
  }

  sample(viewer, weather, habitat, time) {
    const eye = viewer.camera.position, drift = frame.uGusts.value;
    const near = habitat.sample(eye.x, eye.y, eye.z);
    const breeze = gustAt(eye.x - drift.x, eye.z - drift.y, weather);
    const sun = viewer.sky.ephemeris.sun(viewer.time);
    const month = new Date(viewer.time + 10 * 3600000).getUTCMonth() + 1;
    const levels = acousticFrame({ clearance: viewer.clearance, sun, month, breeze, seconds: time }, weather, near);
    const calls = this.calls(time, levels, this.recordings);
    for (const [name, clip] of this.recordings) {
      const [group, centre, focus] = beds[name] || [name === 'thunder' ? 'weather' : 'wildlife'];
      const level = levels[name];
      let v = this.playing.get(name);
      // A dry day costs no rain voices. Give silent tails time to fade out.
      if (!v && (clip.loop ? level > 0.001 : calls.includes(name))) {
        v = voice(this.ctx, this.channels[group], clip, 0.97 + 0.06 * Math.random());
        this.playing.set(name, v);
        if (!clip.loop) {
          v.point = callPoint(name, viewer, near, weather.wind);
          v.source.onended = () => this.playing.delete(name);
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

  update(now, viewer, weather, habitat) {
    if (now < this.nextTurn || this.ctx.state !== 'running') return;
    this.nextTurn = now + 32;
    const time = this.ctx.currentTime;
    if (now >= this.nextSample) {
      this.sample(viewer, weather, habitat, time);
      this.nextSample = now + 180;
    }
    for (const [name, v] of this.playing) {
      if (!v.point) {
        const side = -Math.cos(viewer.yaw) * weather.wind[0] - Math.sin(viewer.yaw) * weather.wind[1];
        settle(v.pan.pan, v.focus * side / Math.max(weather.speed, 1), time);
        settle(v.filter.frequency, v.cutoff, time);
        continue;
      }
      const { right, front, up } = relative(viewer, v.point);
      if (beds[name]) {
        const d = Math.hypot(right, front, up, 2.5);
        settle(v.pan.pan, v.focus * right / d, time);
        settle(v.filter.frequency, v.cutoff * (1 + 0.54 * Math.min(0, front / d)), time);
      } else {
        settle(v.pan.positionX, right, time, 0.035);
        settle(v.pan.positionY, up, time, 0.035);
        settle(v.pan.positionZ, -front, time, 0.035);
        settle(v.filter.frequency, v.cutoff, time);
      }
    }
  }
}

export class ValleySound {
  constructor(viewer, Context = globalThis.AudioContext) {
    this.viewer = viewer;
    this.Context = Context;
    this.levels = { volume: 0.72, water: 0.85, weather: 0.8, wildlife: 0.7 };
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
      this.habitat ??= new Habitat(this.viewer);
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

  update(now, weather) {
    const s = this.session;
    if (!s?.mix) return;
    try {
      s.mix.update(now, this.viewer, weather, this.habitat);
    } catch (error) {
      this.fail(s, error); // an audio error must never stop the drawing loop
    }
  }
}
