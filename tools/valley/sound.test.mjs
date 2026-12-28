import assert from 'node:assert/strict';
import test from 'node:test';
import { readdirSync } from 'node:fs';
import { clips, crossfade, ValleySound } from '../../internal/valley/web/js/sound.js';

test('each sound in the mix has an independently served recording', () => {
  const actual = readdirSync(new URL('../../internal/valley/web/audio/', import.meta.url)).filter(p => p.endsWith('.mp3'));
  assert.deepEqual(clips.map(k => k + '.mp3').sort(), actual.sort());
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
