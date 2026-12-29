import assert from 'node:assert/strict';
import test from 'node:test';
import { THREE } from '../../internal/valley/web/js/gpu.js';
import { acousticFrame, callPoint, chorus, gustAt, relative, runningWater, obstruction } from '../../internal/valley/web/js/soundscape.js';

const source = (gain, distance = 4) => ({ x: 4, y: 0, z: 0, gain, distance });
const bank = { canopy: source(0.8), roof: source(0), riffle: source(0.8), pool: source(0.5), sheltered: false };
const weather = { rain: 0, wet: 0, temp: 29, wind: [0, -2], speed: 2, gust: 6 };
const day = { altitude: 58, azimuth: 340 };
const scene = { clearance: 2, sun: day, month: 12, breeze: 3, seconds: 2 };
const mix = (s, w, h) => acousticFrame({ ...scene, ...s }, { ...weather, ...w }, { ...bank, ...h });

test('the ear turns with the camera, including pitch and the rear hemisphere', () => {
  const viewer = { camera: { position: { x: 31, y: 8, z: 2 } }, yaw: 0, pitch: 0 };
  const point = { x: 41, y: 8, z: 2 };
  assert.equal(relative(viewer, point).right, 10);
  viewer.yaw = Math.PI;
  assert.equal(relative(viewer, point).right, -10);
  viewer.yaw = -Math.PI / 2;
  assert.equal(relative(viewer, point).front, -10);
  viewer.yaw = Math.PI / 2;
  viewer.pitch = -Math.PI / 2;
  assert.equal(relative(viewer, point).up, 10);
});

test('the listener banks with the pilot camera in a turn', () => {
  const camera = new THREE.PerspectiveCamera();
  const viewer = { camera, yaw: 1.3, pitch: -0.24, roll: -0.36 };
  camera.position.set(70, 60, -10);
  camera.rotation.set(viewer.pitch, -viewer.yaw, viewer.roll, 'YXZ');
  const point = new THREE.Vector3(15, 22, -50);
  const { right, up, front } = relative(viewer, point);
  assert.ok(camera.worldToLocal(point).distanceTo(new THREE.Vector3(right, up, -front)) < 1e-9);
});

test('gusts follow the moving shader field and respect calm weather', () => {
  assert.equal(gustAt(0, 0, weather), 1.1);
  assert.equal(gustAt(75, -40, { speed: 0, gust: 0 }), 0);
  const speeds = Array.from({ length: 100 }, (_, i) => gustAt(i * 4, -51, weather));
  assert.ok(Math.max(...speeds) > 5.8 && Math.min(...speeds) >= 1.1);
  assert.ok(mix({ breeze: 6 }).leaves > mix({ breeze: 1 }).leaves);
  assert.equal(mix({}, {}, { canopy: source(0) }).leaves, 0);
});

test('the stream sound moves continuously across a bend as the louder bank changes', () => {
  const at = gain => runningWater({ pool: { ...source(gain), x: -3 }, riffle: source(0.5) });
  assert.ok(Math.abs(at(0.499).x - at(0.501).x) < 0.01);
  assert.equal(at(0).x, 4);
  assert.equal(runningWater({ pool: source(0), riffle: source(0) }).gain, 0);
});

test('a spur muffles distant water but the uncut terrain never hides the creek from its bank', () => {
  const eye = { x: 0, y: 301.7, z: 0 };
  const pool = { x: 64, y: 297, z: 0 };
  const ridge = { at: x => 300 + 8 * Math.exp(-(((x - 32) / 9) ** 2)) };
  assert.equal(obstruction({ at: () => 300 }, eye, pool), 0);
  assert.equal(obstruction(ridge, eye, pool), 1);
  assert.equal(obstruction(ridge, { ...eye, y: 335 }, pool), 0);
  assert.equal(obstruction(ridge, eye, { ...pool, x: 5 }), 0);
});

test('rain follows the surface. A dry roof shelters the walker without a false storm', () => {
  const roof = { roof: source(1), sheltered: true };
  const rain = { rain: 8 };
  const street = mix({}, rain), verandah = mix({}, rain, roof);
  assert.ok(street.rain > verandah.rain && verandah.roof > street.roof);
  assert.ok(street.drops > 0 && street.rain > 0);
  assert.equal(mix({}, rain, { pool: source(0), riffle: source(0) }).drops, 0);
  assert.equal(mix({}, {}, roof).roof, 0);
  assert.equal(mix({}, { rain: 50 }).thunder, 0);
  assert.ok(mix({}, { storm: true }).thunder > 0);
  assert.ok(street.rush > 0 && street.pool > 0);
  assert.equal(mix({}, {}, { riffle: source(0) }).rush, 0);
});

test('summer canopy, winter, a wet night and a high flight have different wildlife', () => {
  const summer = mix(), winter = mix({ month: 7 });
  const night = { sun: { altitude: -15, azimuth: 205 } };
  const after = mix(night, { wet: 1 });
  assert.ok(summer.cicada > 0 && summer.magpie > 0);
  assert.equal(winter.cicada, 0);
  assert.equal(mix({}, { temp: 9 }).cicada, 0);
  assert.equal(summer.crickets, 0);
  assert.ok(after.frog > 0 && after.crickets > 0);
  assert.equal(after.magpie + after.kookaburra + after.currawong + after.cicada, 0);
  assert.equal(mix(night, { wet: 1 }, { pool: source(0), riffle: source(0) }).frog, 0);
  assert.ok(mix({ sun: { altitude: 4, azimuth: 100 } }).magpie > summer.magpie);
  for (const frame of [mix({ clearance: 140 }), mix({ ...night, clearance: 140 })]) {
    assert.equal(frame.frog + frame.cicada + frame.magpie + frame.kookaburra + frame.currawong + frame.crickets, 0);
    assert.ok(frame.wind > 0);
  }
});

test('calls leave gaps, rotate species and only schedule available sounds', () => {
  const next = chorus(() => 0.25);
  const level = mix();
  const ready = new Set(['currawong','magpie']);
  assert.deepEqual(next(0, level, ready), []);
  const first = next(5, level, ready);
  assert.equal(first.length, 1);
  assert.ok(ready.has(first[0]));
  assert.deepEqual(next(6, level, ready), []);
  const other = next(42, level, ready);
  assert.ok(ready.has(other[0]) && other[0] !== first[0]);
  assert.deepEqual(next(83, level, new Set()), []);
  assert.deepEqual(next(90, { ...level, thunder: 1 }, new Set(['thunder'])), []);
  assert.deepEqual(next(100, { ...level, thunder: 1 }, new Set(['thunder'])), ['thunder']);
});

test('a bird perches in a nearby crown and stays there as the eye and tree iterator move', () => {
  const eye = { x: 0, y: 300, z: 0 };
  const tree = { x: 16, y: 301, z: 2, height: 20 };
  const trees = { around(x, z, radius, visit) {
    visit(tree);
    Object.assign(tree, { x: 0, height: 1 });
    visit(tree);
  } };
  const point = callPoint('magpie', { camera: { position: eye }, trees }, bank, [0, 0], () => 0);
  eye.x = 56;
  assert.equal(point.x, 16);
  assert.equal(point.z, 2);
  assert.ok(point.y > 311 && point.y < 321);
});

test('a moving bird keeps its call, and the bill closes in the gaps between notes', async () => {
  const { billMotion } = await import('../../internal/valley/web/js/soundscape.js');
  const bird = { x: 3, y: 5, z: -2 };
  const viewer = { wildlife: { birds: { singer: name => name === 'kookaburra' ? bird : undefined } } };
  const point = callPoint('kookaburra', viewer, bank, [0, 0]);
  bird.z += 0.4;
  assert.equal(point.z, -1.6);
  const samples = new Float32Array(4000);
  samples.fill(0.3, 1000, 2000);
  const bill = billMotion({ sampleRate: 4000, getChannelData: () => samples });
  assert.equal(bill(0), 0);
  assert.ok(bill(0.4) > 0.8);
  assert.equal(bill(0.8), 0);
  assert.equal(bill(1.1), 0);
});

test('the chorus favours the nearest visible singer whose recording is ready', () => {
  const flock = {
    singer: species => ({ species, distance: { magpie: 30, currawong: 4, kookaburra: 2 }[species] }),
  };
  for (const [ready, expected] of [
    [['magpie', 'currawong', 'kookaburra'], 'kookaburra'],
    [['magpie', 'currawong'], 'currawong'],
    [['magpie'], 'magpie'],
  ]) {
    const next = chorus(() => 0);
    const recordings = new Set(ready);
    next(0, mix(), recordings, flock);
    assert.deepEqual(next(5, mix(), recordings, flock), [expected]);
  }
});

test('a close cockatoo leads the chorus, but an absent one never calls from a random branch', () => {
  for (const species of ['sulphur', 'ganggang', 'galah', 'yellowtail']) {
    const next = chorus(() => 0.75);
    const ready = new Set(['magpie', species]);
    const flock = { singer: name => ({ species: name, distance: name === species ? 6 : 14 }) };
    next(0, mix(), ready, flock);
    assert.deepEqual(next(6, mix(), ready, flock), [species]);
    flock.singer = () => undefined;
    assert.deepEqual(next(50, mix(), ready, flock), ['magpie']);
    ready.delete('magpie');
    assert.deepEqual(next(100, mix(), ready, flock), []);
    assert.deepEqual(next(150, mix(), ready), []);
  }
});

test('one takeoff call interrupts the wait, even if several cockatoos lift together', () => {
  const next = chorus(() => 0);
  const ready = new Set(['sulphur', 'galah']);
  const flock = { singer: name => name === flock.takeoff?.species ? flock.takeoff : undefined };
  flock.takeoff = { species: 'sulphur', distance: 4 };
  assert.deepEqual(next(0, mix(), ready, flock), ['sulphur']);
  assert.deepEqual(next(0.2, mix(), ready, flock), []);
  flock.takeoff = { species: 'galah', distance: 5 };
  assert.deepEqual(next(1, mix(), ready, flock), []);
  flock.takeoff = null;
  assert.deepEqual(next(4, mix(), ready, flock), []);
  flock.takeoff = { species: 'galah', distance: 6 };
  assert.deepEqual(next(8, mix(), ready, flock), ['galah']);
});

test('takeoff calls respect muted wildlife, sleeping birds, storms and missing recordings', () => {
  const takeoff = { species: 'ganggang', distance: 6 };
  const flock = { takeoff, singer: () => takeoff };
  const ready = new Set(['ganggang']);
  for (const frame of [{ ...mix(), ganggang: 0 }, mix({ sun: { altitude: -8 } }), mix({}, { storm: true }), mix({ clearance: 140 })]) {
    assert.deepEqual(chorus()(0, frame, ready, flock), []);
  }
  assert.deepEqual(chorus()(0, mix(), new Set(), flock), []);
});
