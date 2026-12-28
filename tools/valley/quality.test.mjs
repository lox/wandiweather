import assert from 'node:assert/strict';
import test from 'node:test';
import { Quality } from '../../internal/valley/web/js/quality.js';

function scene(t, choice = 'auto') {
  const viewer = {
    trees: { setDetail() {} }, meadow: { setDetail() {} }, air: {},
    setScale(scale, resolve = 1) { this.scale = scale; this.resolve = resolve; },
    render() { assert.fail('choosing detail must not block on rendering extra frames'); },
    renderer: { getContext() { assert.fail('choosing detail must not wait for GPU readback'); } },
  };
  const original = Object.getOwnPropertyDescriptor(globalThis, 'document');
  globalThis.document = { hidden: false };
  t.after(() => {
    if (original) Object.defineProperty(globalThis, 'document', original);
    else delete globalThis.document;
  });
  const quality = new Quality(viewer);
  quality.choice = choice;
  const frames = (n, ...times) => {
    for (let i = 0; i < n; i++) quality.watch(times[i % times.length] / 1000);
  };
  return { quality, viewer, frames };
}

test('Auto notices a slow pan even if most frames arrive on time', (t) => {
  const { quality, viewer, frames } = scene(t);
  quality.set(2);
  // Two quick frames then one long frame. Average 30 FPS, median 16 ms.
  frames(27, 16, 16, 68);
  assert.ok(viewer.scale < 0.85, 'step down within the first second');
});

test('Auto ignores a single hitch and hidden time, then recovers after a slow leg', (t) => {
  const { quality, viewer, frames } = scene(t);
  quality.set(2);
  document.hidden = true;
  frames(120, 90);
  document.hidden = false;
  frames(35, 16);
  frames(1, 100);
  frames(25, 16);
  assert.equal(viewer.scale, 0.85);
  frames(36, 35);
  assert.ok(viewer.scale < 0.85);
  frames(900, 1000 / 60);
  assert.ok(viewer.scale >= 0.85, 'a demanding leg must not permanently cap the rest of the tour');
});

test('choosing Auto samples real frames without synchronous draws or readbacks', (t) => {
  const { quality, viewer, frames } = scene(t);
  quality.start();
  const initial = viewer.scale;
  frames(300, 1000 / 60);
  assert.ok(viewer.scale > initial);
});

test('Auto reduces the cost of post-processing only below High', (t) => {
  const { quality, viewer } = scene(t);
  for (const tier of [3, 2, 1, 0]) {
    quality.set(tier);
    assert.equal(viewer.resolve < 1, tier < 2);
    assert.ok(viewer.resolve >= viewer.scale);
  }
  quality.choice = '0';
  quality.start();
  assert.equal(viewer.resolve, 1);
});

test('manual High stays fixed through both slow and fast frames', (t) => {
  const { quality, viewer, frames } = scene(t, '2');
  quality.start();
  frames(240, 38);
  frames(600, 8);
  assert.equal(viewer.scale, 0.85);
});
