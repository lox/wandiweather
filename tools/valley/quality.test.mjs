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

test('Auto can reach Full at a steady 48 Hz and still notices missed refreshes', (t) => {
  const { quality, viewer, frames } = scene(t);
  quality.start();
  const tick = 1000 / 48;
  frames(48 * 30, 20.8, 20.9, 20.8);
  assert.equal(viewer.scale, 1);
  frames(40, tick, tick, 2 * tick);
  assert.ok(viewer.scale < 1);
  frames(48 * 12, tick);
  assert.equal(viewer.scale, 1);
});

test('Auto recovers after moving from a 60 Hz display to a steady 48 Hz display', (t) => {
  const { quality, viewer, frames } = scene(t);
  quality.start();
  frames(60 * 10, 1000 / 60);
  assert.equal(viewer.scale, 1);
  frames(48 * 30, 20.8, 20.9, 20.8);
  assert.equal(viewer.scale, 1);
  frames(48 * 10, 1000 / 48, 1000 / 48, 2000 / 48);
  assert.equal(viewer.scale, 0.5);
});

test('a switch to 48 Hz still recovers when timestamps are rounded to milliseconds', (t) => {
  const { viewer, frames } = load(t, 20);
  frames(60 * 10, 1000 / 60);
  for (let i = 1; i <= 48 * 30; i++) {
    frames(1, Math.round(i * 1000 / 48) - Math.round((i - 1) * 1000 / 48));
  }
  assert.equal(viewer.scale, 1);
});

for (const [refresh, delivered] of [[90, 45], [120, 40]]) {
  test(`Auto detects missed refreshes at ${delivered} FPS on a ${refresh} Hz screen`, (t) => {
    const { viewer, frames } = load(t, 20, refresh);
    frames(60 * 10, 1000 / 60);
    frames(delivered * 30, 1000 / delivered);
    assert.equal(viewer.scale, 0.5);
  });
}

test('a move to a steady 50 Hz screen also allows an upgrade from Medium', (t) => {
  const { viewer, frames } = load(t, 20);
  frames(50 * 30, 20);
  assert.equal(viewer.scale, 1);
});

function load(t, intervals, hz = 60, missed = Infinity) {
  const state = scene(t);
  const callbacks = [];
  const original = Object.getOwnPropertyDescriptor(globalThis, 'requestAnimationFrame');
  globalThis.requestAnimationFrame = (fn) => callbacks.push(fn);
  t.after(() => {
    if (original) Object.defineProperty(globalThis, 'requestAnimationFrame', original);
    else delete globalThis.requestAnimationFrame;
  });
  state.quality.measureRefresh();
  for (let i = 0; callbacks.length && i <= intervals; i++) callbacks.shift()((i + Number(i >= missed)) * 1000 / hz);
  state.quality.start();
  // A pending measurement must not pick up the first rendered frame.
  callbacks.shift()?.(1000);
  return state;
}

test('one missed refresh during a short load cannot hide missed frames while drawing', (t) => {
  const { viewer, frames } = load(t, 5, 60, 3);
  frames(30 * 30, 1000 / 30);
  assert.equal(viewer.scale, 0.5);
});

test('Auto keeps the refresh estimate when drawing starts one interval before sampling finishes', (t) => {
  const { viewer, frames } = load(t, 19);
  frames(30 * 30, 1000 / 30);
  assert.equal(viewer.scale, 0.5);
});

test('Auto remembers the browser cadence when every other refresh is missed from the first draw', (t) => {
  const { viewer, frames } = load(t, 20);
  frames(40, 1000 / 30);
  assert.equal(viewer.scale, 0.5);
  frames(60 * 12, 1000 / 60);
  assert.equal(viewer.scale, 1);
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
