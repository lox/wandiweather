import assert from 'node:assert/strict';
import test from 'node:test';
import { gzipSync } from 'node:zlib';
import { Ephemeris } from '../../internal/valley/web/js/ephemeris.js';
import { Sky } from '../../internal/valley/web/js/sky.js';

const noon = Date.UTC(2026, 0, 1, 1);

function scene() {
  const gpu = {
    draws: 0, reads: 0,
    setRenderTarget() {},
    render() { this.draws++; },
    async readRenderTargetPixelsAsync() { this.reads++; },
  };
  const sky = new Sky(gpu, new Ephemeris(-36.7, 147));
  const update = async (elapsed, cameraHeight = 400, mie = 2) => {
    sky.update(noon + elapsed, { cameraHeight, mie, live: true });
    await sky.ready;
  };
  return { gpu, sky, update };
}

test('a live clock moves both discs every frame but reads the sky only four times a second', async () => {
  const { gpu, sky, update } = scene();
  await update(0);
  const draws = gpu.draws;
  for (let i = 1; i < 60; i++) await update(i * 1000 / 60);
  assert.equal(gpu.reads, 4);
  assert.equal(gpu.draws, draws + 3);
  const time = noon + 59 * 1000 / 60;
  assert.deepEqual(sky.uniforms.uSunDir.value.toArray(), sky.ephemeris.sun(time).dir);
  assert.deepEqual(sky.uniforms.uMoonDir.value.toArray(), sky.ephemeris.moon(time).dir);
});

test('live sky changes accumulate against the last draw and a change in the atmosphere refreshes it', async () => {
  const { gpu, update } = scene();
  await update(0, 400, 2.004);
  await update(20, 400.25, 2.0045);
  assert.equal(gpu.reads, 1);
  await update(40, 400.5, 2.0045);
  assert.equal(gpu.reads, 2);
  await update(60, 400.5, 2.0055); // crosses into the next haze table
  assert.equal(gpu.reads, 3);
  await update(-3600000, 400.5, 2.0055);
  assert.equal(gpu.reads, 4);
});

test('star points leave the draw list by day and return after dark', async t => {
  const { sky, update } = scene();
  globalThis.createImageBitmap = async () => ({});
  t.after(() => { delete globalThis.createImageBitmap; });
  const stars = gzipSync(new Uint8Array(8)).toString('base64');
  await sky.load({ 'milkyway.webp': 'data:,', 'moon.webp': 'data:,', 'stars.bin.gz': `data:application/gzip;base64,${stars}` });
  const points = sky.group.children.find(child => child.isPoints);
  await update(0);
  assert.equal(points.visible, false);
  await update(12 * 3600000);
  assert.equal(points.visible, true);
  await update(0);
  assert.equal(points.visible, false);
});
