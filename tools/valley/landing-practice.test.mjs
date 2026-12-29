import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { gunzipSync } from 'node:zlib';
import { decodeHeights } from '../../internal/valley/web/js/decode.js';
import { HeightGrid } from '../../internal/valley/web/js/dem.js';
import { Ephemeris } from '../../internal/valley/web/js/ephemeris.js';
import { Explorer } from '../../internal/valley/web/js/explore.js';
import { frame } from '../../internal/valley/web/js/frame.js';
import { THREE } from '../../internal/valley/web/js/gpu.js';
import { LandingPractice } from '../../internal/valley/web/js/landing-practice.js';
import { Viewer } from '../../internal/valley/web/js/viewer.js';

const model = name => readFileSync(new URL('../../internal/valley/web/model/' + name, import.meta.url));
const { terrain: { core }, origin } = JSON.parse(model('manifest.json'));
const dem = new HeightGrid(core, decodeHeights(gunzipSync(model(core.file)), core));

function lesson() {
  const viewer = Object.assign(Object.create(Viewer.prototype), {
    camera: new THREE.PerspectiveCamera(56, 1.5), scene: new THREE.Scene(), post: {}, pace: 1,
    sky: { ephemeris: new Ephemeris(origin.lat, origin.lon) }, dem,
    trees: { top: () => -Infinity, around() {} }, ground: { paint: { lift: () => 0 } },
    footprints: [], decks: [], air: {
      cloud: { uCloudDrift: { value: new THREE.Vector2() } }, mistDrift: { value: new THREE.Vector3() },
      setWeather() {},
    }, rain: { set() {} },
  });
  const e = Object.assign(Object.create(Explorer.prototype), {
    viewer, mode: 'fly', calm: { matches: false }, held: new Set(), pointers: new Map(),
    velocity: [3, 1, 4], turn: [0, 0], dispatchEvent() {},
  });
  frame.uGusts.value.set(57, -812);
  const landing = new LandingPractice(e);
  landing.start();
  return { e, landing };
}

function fly(landing, frames, hz = 60) {
  for (let i = 0; i < frames; i++) landing.advance(1 / hz);
}

test('Try again restores the exact wing, approach and moving gust field, even after a different input and frame rate', () => {
  const { e, landing } = lesson();
  const sample = () => {
    const { x, y, z, course, forwardSpeed, climb, surge, bank, wind, centreAir } = e.pilot;
    return { x, y, z, course, forwardSpeed, climb, surge, bank, wind, centreAir, gusts: landing.gusts.toArray() };
  };
  const initial = sample();
  fly(landing, 60, 15);
  const reference = sample();
  assert.notDeepEqual(reference.gusts, initial.gusts);
  const previous = e.pilot;
  e.held.add('fast');
  e.held.add('back');
  landing.advance(0.021);
  fly(landing, 120);
  assert.ok(previous.stall > 0.3);
  e.stick = { x: 1, y: 0 };
  e.pointers.set(1, {});
  e.viewer.setWeather({ ...landing.weather, wind: [0, -10], speed: 10 });
  landing.start();
  assert.notEqual(e.pilot, previous);
  assert.deepEqual(sample(), initial);
  assert.ok(!e.held.size && !e.pointers.size && !e.stick && !e.launch && !e.guide);
  assert.equal(e.pilot.stall, 0);
  assert.equal(e.pilot.inflation, 1);
  fly(landing, 480, 120);
  assert.deepEqual(sample(), reference);
  landing.close();
  assert.deepEqual(frame.uGusts.value.toArray(), [57, -812]);
});

test('identical flares give identical contacts after walking, and changing the flare changes the debrief', () => {
  const { e, landing } = lesson();
  const attempt = (hz, seconds) => {
    landing.start();
    fly(landing, seconds * hz, hz);
    if (seconds === 9) assert.match(landing.cue().action, /flare/i);
    e.held.add('fast');
    e.held.add('back');
    fly(landing, 6 * hz, hz);
    assert.equal(e.mode, 'walk');
    assert.ok(landing.pilot.touchdown);
    assert.equal(landing.pilot.climb, 0);
    return { hit: landing.pilot.touchdown, cue: landing.cue() };
  };
  const good = attempt(60, 9);
  assert.deepEqual(attempt(30, 9), good);
  const early = attempt(60, 7);
  assert.ok(early.hit.impact > good.hit.impact + 1);
  assert.notEqual(early.cue.action, good.cue.action);
  assert.ok(early.cue.detail.includes(early.hit.impact.toFixed(1)));
});

test('coaching distinguishes a spent flare from a late pull and shows the actual flare height', () => {
  const { e, landing } = lesson();
  const flareAt = seconds => {
    landing.start();
    fly(landing, Math.round(seconds * 60));
    const height = e.pilot.height;
    e.stick = { x: 0, y: 1 };
    fly(landing, 180);
    const { detail, action } = landing.cue();
    assert.ok(detail.includes(height.toFixed(1) + ' m'));
    return action;
  };
  assert.match(flareAt(8.8), /early/i);
  assert.match(flareAt(9.1), /soft/i);
  assert.match(flareAt(9.45), /sooner/i);
  landing.start();
  fly(landing, 9 * 60);
  e.stick = { x: 0, y: 1 };
  fly(landing, 60);
  e.stick = null;
  fly(landing, 120);
  assert.match(landing.cue().action, /hold/i);
  landing.start();
  fly(landing, 680);
  assert.match(landing.cue().action, /try a flare/i);
});

test('the two longer approaches can reach the windsock paddock using the practice cues', () => {
  const { e, landing } = lesson();
  for (const stage of [1, 2]) {
    landing.start(stage);
    const p = e.pilot;
    for (let i = 0; i < 2600 && !p.result; i++) {
      const { error = 0 } = landing.cue();
      e.stick = { x: Math.max(-0.6, Math.min(0.6, error * 1.6)), y: p.height < 0.45 ? 1 : 0 };
      landing.advance(0.1);
    }
    assert.equal(p.result, 'landed');
    assert.ok(Math.hypot(p.x + 173, p.z + 3904) < 20);
    assert.match(landing.cue().action, /soft/i);
  }
});

test('the contact frame ends at the impact point before the first running stride', () => {
  const { e, landing } = lesson();
  const p = e.pilot;
  for (let i = 0; i < 700 && !p.result; i++) landing.advance(1 / 60);
  assert.equal(p.result, 'landed');
  assert.equal(p.stride, 0);
  assert.equal(p.x, p.touchdown.x);
  assert.equal(p.z, p.touchdown.z);
  landing.advance(1 / 60);
  assert.ok(p.stride > 0);
});

test('a retry keeps the selected landing lesson and clears stale launch and pilot state', () => {
  const { e, landing } = lesson();
  for (const stage of [1, 2, 0]) {
    landing.start(stage);
    const { x, y, z, heading } = e.pilot;
    assert.equal(Math.round(e.pilot.height), [10, 80, 250][stage]);
    fly(landing, 90);
    e.launch = { elapsed: 1 };
    landing.start();
    assert.deepEqual([e.pilot.x, e.pilot.y, e.pilot.z, e.pilot.heading], [x, y, z, heading]);
    assert.ok(!e.pilot.result && !e.launch && !e.pilot.touchdown);
  }
});

test('retrying in flight, during runout or after Walk keeps the summer sky until departure', () => {
  const { e, landing } = lesson();
  let previous = e.mode;
  const exits = [];
  e.dispatchEvent = ({ type }) => {
    if (type !== 'mode') return;
    if (!landing.keepsWeather(previous)) exits.push(e.mode);
    previous = e.mode;
  };
  fly(landing, 90);
  landing.start();
  fly(landing, 600);
  assert.equal(landing.pilot.result, 'landed');
  assert.equal(e.mode, 'glide');
  landing.start();
  fly(landing, 720);
  assert.equal(e.mode, 'walk');
  landing.start(1);
  assert.deepEqual(exits, []);
  e.takeOff();
  assert.deepEqual(exits, ['fly']);
});
