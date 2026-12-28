import assert from 'node:assert/strict';
import test from 'node:test';
import { gustAt as listenerGust } from '../../internal/valley/web/js/soundscape.js';
import { gustAt, windAt, wake } from '../../internal/valley/web/js/wind.js';

const air = { wind: [4, 0], speed: 4, gust: 7, gusts: { x: 0, y: 0 } };

test('at windsock height the moving gusts match the shader at positive and negative lattice points', () => {
  const step = 1 / 0.022;
  assert.deepEqual(windAt(0, 0, 5, air), [2.2, 0]);
  assert.deepEqual(windAt(-step, step, 5, air), [7, 0]);
  const moved = { ...air, gusts: { x: step, y: -step } };
  assert.deepEqual(windAt(0, 0, 5, moved), [7, 0]);
  assert.ok(windAt(0, 0, 1, moved)[0] < 7);
  const aloft = windAt(0, 0, 500, moved)[0];
  assert.ok(aloft > 4 && aloft < 6);
  assert.deepEqual(windAt(0, 0, 5, { ...air, wind: [0, 0], speed: 0, gust: 0 }), [0, 0]);
});

test('audio and flight share the interpolated gust before height attenuation', () => {
  const gusts = { x: 21.5, y: -39.25 };
  const x = 47, z = 16;
  const breeze = listenerGust(x - gusts.x, z - gusts.y, air);
  assert.equal(listenerGust, gustAt);
  assert.ok(Math.abs(breeze - 3.03711658) < 1e-8);
  assert.equal(windAt(x, z, 5, { ...air, gusts })[0], breeze);
  assert.equal(windAt(x, z, 0, { ...air, gusts })[0], breeze * 0.55);
});

test('a ridge sheds an uneven wake downwind, fading out above it', () => {
  const dem = { at: x => x < 0 ? 370 : 300 };
  const behind = wake(15, 325, 0, dem, air);
  assert.notEqual(behind, 0);
  assert.notEqual(wake(15, 325, 0, dem, { ...air, gusts: { x: 22, y: 13 } }), behind);
  assert.equal(wake(15, 325, 0, dem, { ...air, wind: [-4, 0] }), 0);
  assert.equal(wake(15, 600, 0, dem, air), 0);
  assert.equal(wake(15, 325, 0, dem, { ...air, speed: 0, wind: [0, 0] }), 0);
});
