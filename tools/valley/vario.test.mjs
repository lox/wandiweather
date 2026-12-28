import assert from 'node:assert/strict';
import test from 'node:test';
import { Vario } from '../../internal/valley/web/js/vario.js';

class Audio {
  state = 'suspended';
  currentTime = 0;
  tones = [];

  async resume() { this.state = 'running'; }

  createOscillator() {
    const tone = {
      frequency: {},
      connect(node) { return node; },
      start(time) { this.startTime = time; },
      stop(time = 0) { this.stopTime = time; },
    };
    this.tones.push(tone);
    return tone;
  }

  createGain() {
    return { connect() {}, gain: { setValueAtTime() {}, linearRampToValueAtTime() {} } };
  }
}

test('the variometer stays silent before user activation and during an ordinary glide', async () => {
  const v = new Vario();
  v.update(2);
  v.silence();
  assert.equal(v.audio, undefined);
  await assert.rejects(v.enable(null), /Web Audio/);
  await v.enable(Audio);
  for (const climb of [-1.1, -2.1, 0, 0.02, NaN]) v.update(climb);
  v.audio.state = 'suspended';
  v.update(2);
  assert.equal(v.audio.tones.length, 0);
});

test('stronger lift shortens the interval and raises the pitch without queuing missed beeps', async () => {
  const v = new Vario();
  await v.enable(Audio);
  const { tones } = v.audio;
  v.update(0.4);
  v.audio.currentTime = 0.25;
  v.update(0.4);
  assert.equal(tones.length, 1);
  v.update(2.5);
  assert.equal(tones.length, 2);
  assert.ok(tones[1].frequency.value > tones[0].frequency.value);
  assert.ok(tones[0].stopTime < tones[1].startTime);
  v.audio.currentTime = 15;
  v.update(2.5);
  v.update(2.5);
  assert.equal(tones.length, 3);
  assert.equal(tones[2].startTime, 15);
});

test('deep sink sounds low, and muting cuts the pulse without requiring another gesture', async () => {
  const v = new Vario();
  await v.enable(Audio);
  v.update(-3);
  const { tones } = v.audio;
  assert.ok(tones[0].frequency.value < 250);
  assert.ok(tones[0].stopTime > 0.1);
  v.silence();
  v.silence();
  assert.ok(tones[0].stopTime < 0.02);
  v.update(1);
  assert.equal(tones.length, 2);
  assert.ok(tones[1].frequency.value > 400);
});

test('crossing from sink into lift immediately replaces the low pulse', async () => {
  const v = new Vario();
  await v.enable(Audio);
  v.update(-3);
  v.audio.currentTime = 0.08;
  v.update(2);
  const { tones } = v.audio;
  assert.equal(tones.length, 2);
  assert.ok(tones[0].stopTime <= tones[1].startTime);
});
