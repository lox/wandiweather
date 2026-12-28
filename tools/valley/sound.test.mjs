import assert from 'node:assert/strict';
import test from 'node:test';
import { readdirSync } from 'node:fs';
import { Birds } from '../../internal/valley/web/js/birds.js';
import { clips, crossfade, ValleySound } from '../../internal/valley/web/js/sound.js';

test('each sound in the mix has an independently served recording', () => {
  const actual = readdirSync(new URL('../../internal/valley/web/audio/', import.meta.url)).filter(p => p.endsWith('.mp3'));
  assert.deepEqual(clips.map(k => k + '.mp3').sort(), actual.sort());
  for (const clip of ['slipstream', 'ripstop', 'webbing', 'billow', 'paddock', 'shingle', 'boardwalk', 'splashdown', 'settle']) {
    assert.ok(clips.includes(clip), clip);
  }
});

test('the end of each channel meets the next sample in its own head, inside the decoder padding', () => {
  const tracks = [1, -1].map(sign => Float32Array.from({ length: 1000 }, (_, i) => i * sign));
  const b = { numberOfChannels: 2, sampleRate: 100, length: 1000, getChannelData: i => tracks[i] };
  const { start, end } = crossfade(b);
  assert.ok(start > 0.1 && start < 3 && end > 8 && end < 10);
  for (const t of tracks) {
    const a = Math.round(start * b.sampleRate), bEnd = Math.round(end * b.sampleRate);
    assert.ok(Math.abs(t[a] - t[bEnd - 1]) <= 1.01);
    assert.equal(Math.abs(t[500]), 500);
  }
});

test('visiting, changing levels, hiding and rendering while muted make no audio context or requests', () => {
  const sound = new ValleySound({});
  sound.setLevel('weather', 0.4);
  sound.update(100, {});
  sound.visibility(true);
  sound.visibility(false);
  sound.disable();
  assert.equal(sound.enabled, false);
});

test('cancelling during browser resume cannot start a stale mixer or fetch sounds', async () => {
  let finish, closed = 0;
  class Pending {
    resume() { return new Promise(resolve => { finish = resolve; }); }
    close() { closed++; return Promise.resolve(); }
  }
  const sound = new ValleySound({}, Pending);
  const starting = sound.enable();
  assert.equal(sound.enabled, true);
  sound.disable();
  finish();
  await starting;
  assert.equal(closed, 1);
  assert.equal(sound.enabled, false);
});

// Supply just the output channels by default. Playback tests add the voice nodes.
function loadingSound(t, stalls) {
  class Context {
    resume() {}
    close() { return Promise.resolve(); }
    createDynamicsCompressor() { return { threshold: {}, knee: {}, ratio: {}, connect() {} }; }
    createGain() { return { gain: { setTargetAtTime(value) { this.value = value; } }, connect() {} }; }
    decodeAudioData() {
      return { length: 1000, sampleRate: 100, numberOfChannels: 1, getChannelData: () => new Float32Array(1000) };
    }
  }
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const signals = [];
  t.mock.method(globalThis, 'fetch', async (name, { signal }) => {
    signals.push(signal);
    if (stalls(name)) return new Promise((_, reject) => {
      signal.addEventListener('abort', () => reject(signal.reason), { once: true });
    });
    return { ok: true, arrayBuffer() { return new ArrayBuffer(0); } };
  });
  const audio = Object.fromEntries(clips.map(name => [name + '.mp3', name]));
  const viewer = { manifest: { audio }, current: { water: { index: [] } }, roofs: [], verandas: [], footprints: [] };
  return { sound: new ValleySound(viewer, Context), signals };
}

test('all clips load without AbortSignal.any and the deadline is cleared on success', async t => {
  t.mock.method(AbortSignal, 'any', () => { throw new TypeError('AbortSignal.any is unavailable'); });
  const { sound, signals } = loadingSound(t, () => false);
  await sound.enable();
  assert.equal(signals.length, clips.length);
  assert.equal(sound.session.mix.recordings.size, clips.length);
  for (const species of ['sulphur', 'ganggang', 'galah', 'yellowtail']) {
    const clip = sound.session.mix.recordings.get(species);
    assert.equal(typeof clip?.bill, 'function', species);
    assert.ok(!clip.loop);
  }
  t.mock.timers.tick(30000);
  assert.ok(signals.every(signal => !signal.aborted));
  sound.disable();
});

test('one download deadline cancels stalled clips and keeps the rest of the mix', async t => {
  const warn = t.mock.method(console, 'warn', () => {});
  const { sound, signals } = loadingSound(t, name => name === 'roof');
  sound.onStatus = t.mock.fn();
  const started = sound.enable();
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(sound.session.mix.recordings.size, clips.length - 1);
  t.mock.timers.tick(30000);
  assert.ok(signals.every(signal => signal.aborted));
  await started;
  assert.equal(sound.enabled, true);
  assert.equal(sound.session.mix.recordings.size, clips.length - 1);
  assert.equal(sound.onStatus.mock.callCount(), 1);
  assert.equal(warn.mock.callCount(), 1);
  sound.disable();
});

test('timing out every recording fails startup, but an explicit mute cancels it quietly', async t => {
  const { sound, signals } = loadingSound(t, () => true);
  const started = sound.enable();
  await Promise.resolve();
  t.mock.timers.tick(30000);
  assert.ok(signals.every(signal => signal.aborted));
  await assert.rejects(started, { name: 'TimeoutError' });
  assert.equal(sound.enabled, false);
  const retry = sound.enable();
  await Promise.resolve();
  sound.disable();
  assert.ok(signals.every(signal => signal.aborted));
  await retry;
  assert.equal(sound.enabled, false);
});

test('an audio permission failure closes the context and allows a fresh attempt', async () => {
  let closed = 0;
  class Denied {
    async resume() { throw Error('Playback denied'); }
    async close() { closed++; }
  }
  const sound = new ValleySound({}, Denied);
  for (let i = 0; i < 2; i++) {
    await assert.rejects(sound.enable(), /Playback denied/);
    assert.equal(sound.enabled, false);
  }
  assert.equal(closed, 2);
});

test('resetting a perch mid-call transfers the same audio and bill timing to the new bird', async t => {
  const { sound } = loadingSound(t, () => false);
  await sound.enable();
  const { ctx, mix } = sound.session;
  const param = () => ({ setTargetAtTime(value) { this.value = value; } });
  const connect = next => next;
  Object.assign(ctx, {
    state: 'running',
    createBufferSource: () => ({ connect, playbackRate: param(), start() {} }),
    createBiquadFilter: () => ({ connect, frequency: param(), Q: {} }),
    createPanner: () => ({ connect, positionX: param(), positionY: param(), positionZ: param() }),
  });
  const old = { species: 'ganggang', distance: 2, x: 1, y: 2, z: 3, call: 0 };
  const fresh = { ...old, x: 2 };
  const roost = (...cockatoos) => Object.assign(new Birds({}, {}), { active: true, cockatoos });
  const wildlife = { birds: roost(old) };
  const viewer = { wildlife, camera: { position: { x: 0, y: 0, z: 0 } }, clearance: 2, yaw: 0, pitch: 0,
    sky: { ephemeris: { sun: () => ({ altitude: 10, azimuth: 90 }) } } };
  const quiet = { gain: 0, distance: 1 };
  const habitat = { sample: () => ({ canopy: quiet, pool: quiet, roof: quiet, riffle: quiet }) };
  const tick = ms => {
    ctx.currentTime = ms / 1000;
    mix.update(ms, viewer, { rain: 0, speed: 0, gust: 0 }, habitat);
  };
  mix.recordings = new Map([[old.species, { buffer: {}, bill: seconds => 0.1 + seconds }]]);
  mix.calls = () => [old.species];
  tick(0);
  const v = mix.playing.get(old.species);
  assert.equal(old.call, 0.1);
  wildlife.birds = roost();
  tick(40);
  assert.equal(old.call, 0, 'the original singer stops even while the perch is loading');
  wildlife.birds.cockatoos = [fresh];
  tick(80);
  assert.equal(v.point, fresh);
  assert.equal(v.pan.positionX.value, fresh.x);
  assert.equal(fresh.call, 0.1 + 0.08 * v.source.playbackRate.value);
  wildlife.birds.cockatoos = [old, fresh];
  tick(120);
  assert.equal(v.point, fresh, 'walking past another singer cannot move a call');
  // A late tree tile can replace a whole roost within the same Birds instance.
  wildlife.birds.cockatoos = [old];
  tick(160);
  assert.equal(fresh.call, 0);
  assert.equal(v.point, old);
  assert.equal(v.pan.positionX.value, old.x);
  assert.equal(old.call, 0.1 + 0.16 * v.source.playbackRate.value);
  wildlife.birds.cockatoos = [];
  tick(200);
  assert.equal(old.call, 0);
  assert.equal(v.level.gain.value, 0, 'fade the recording when the roost empties');
  wildlife.birds.cockatoos = [fresh];
  tick(400);
  assert.ok(fresh.call > 0 && v.level.gain.value > 0);
  v.source.onended();
  assert.equal(fresh.call, 0);
  sound.disable();
});
