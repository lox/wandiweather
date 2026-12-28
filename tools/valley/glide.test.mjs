import assert from 'node:assert/strict';
import test from 'node:test';
import { LiftGuide } from '../../internal/valley/web/js/guidance.js';
import { Thermals } from '../../internal/valley/web/js/thermals.js';
import { Explorer } from '../../internal/valley/web/js/explore.js';
import { FlightSound } from '../../internal/valley/web/js/flight-sound.js';
import { Paraglider } from '../../internal/valley/web/js/paraglider.js';
import { THREE } from '../../internal/valley/web/js/gpu.js';

const air = { wind: [0, 0], heap: 0, wet: 0, base: 1500 };

function visitor(height = 87) {
  const camera = new THREE.PerspectiveCamera(56, 1.5);
  camera.position.set(491, 400 + height, 1121);
  const viewer = {
    camera, scene: new THREE.Scene(), post: {}, yaw: Math.PI / 2, pitch: -0.1,
    dem: { at: () => 400 }, ground: { paint: { lift: () => 0 } }, clearance: height,
    trees: { top: () => -Infinity, around() {} }, footprints: [], decks: [],
  };
  return Object.assign(Object.create(Explorer.prototype), {
    viewer, mode: height > 4 ? 'fly' : 'walk', calm: { matches: false },
    turn: [0, 0], velocity: [10, 0, 4], held: new Set(), pointers: new Map(),
    stride: 0, dispatchEvent() {},
  });
}

function advance(e, seconds, weather = air) {
  for (let i = 0; i < seconds * 30; i++) {
    e.update(1 / 30, weather);
    e.viewer.clearance = e.viewer.camera.position.y - 400;
  }
}

test('Glide takes over here, facing the same way, and follows changing valley wind', () => {
  const e = visitor();
  e.tour([{ x: 0, z: 0 }]);
  e.startGlide();
  assert.equal(e.mode, 'glide');
  assert.equal(e.stops, null);
  const p = e.pilot;
  assert.deepEqual([p.x, p.y, p.z, p.heading], [491, 487, 1121, Math.PI / 2]);
  advance(e, 2);
  assert.ok(Math.abs(p.x - 511) < 0.01);
  assert.equal(p.z, 1121);
  advance(e, 2, { ...air, wind: [0, 3] });
  assert.ok(Math.abs(p.z - 1127) < 0.01);
  assert.ok(e.viewer.tracked.visible);
  e.switchView();
  advance(e, 1);
  assert.equal(e.viewer.tracked.visible, false);
  assert.equal(e.viewer.camera.position.x, p.x);
  e.switchView();
  advance(e, 1);
  e.takeOff();
  assert.equal(e.mode, 'fly');
  assert.deepEqual(e.viewer.camera.position.toArray(), [p.x, p.y, p.z]);
  assert.equal(e.viewer.roll, 0);
  assert.equal(e.viewer.tracked.visible, false);
  advance(e, 2);
  assert.deepEqual(e.viewer.camera.position.toArray(), [p.x, p.y, p.z]);
});

test('walking beside a tree does not block another pilot flying above it', () => {
  const e = visitor(1.7);
  const tree = { x: 491, z: 1121, height: 8 };
  e.viewer.trees = { top: () => 400 + tree.height, around: (x, z, r, visit) => visit(tree) };
  e.velocity.fill(0);
  advance(e, 1 / 30);
  assert.notEqual(e.viewer.camera.position.x, tree.x, 'the trunk still blocks the walker');

  for (const mode of ['walk', 'fly', 'glide']) {
    e.mode = mode;
    const p = new Paraglider(e, { x: tree.x, y: 421, z: tree.z + 1, heading: 0 });
    p.fly(0.1, 0, 0, air);
    assert.equal(p.result, null, mode);
  }
});

test('Glide from a flat path rises smoothly over the canopy, then Walk descends under the pilot', () => {
  const e = visitor(1.7);
  e.viewer.trees.top = () => 432;
  e.startGlide();
  assert.equal(e.mode, 'glide');
  advance(e, 0.2);
  assert.ok(e.viewer.camera.position.y > 401.7 && e.viewer.camera.position.y < 420);
  advance(e, 3);
  assert.equal(e.mode, 'glide');
  const { x, y, z } = e.pilot;
  assert.ok(x > 491 && z === 1121 && y > 432);
  e.land();
  advance(e, 5);
  assert.equal(e.mode, 'walk');
  assert.deepEqual(e.viewer.camera.position.toArray(), [x, 401.7, z]);
  assert.equal(e.viewer.tracked.visible, false);
});

test('launch steps follow the starting surface even when the first frame completes the ascent', () => {
  for (const reduced of [false, true]) {
    const e = visitor(1.7);
    e.calm.matches = reduced;
    e.viewer.current = { water: { data: [], index: [] } };
    const clips = new Map([['billow', {}], ['paddock', {}]]);
    const mix = new FlightSound({ currentTime: 0 }, null, clips);
    const cues = [];
    mix.shot = name => cues.push(name);
    mix.loop = () => {};
    e.startGlide();
    // The scene advances before the mixer gets its first sample.
    advance(e, 0.1);
    if (reduced) assert.ok(e.pilot.height > 40);
    mix.update(e.viewer, e, []);
    mix.update(e.viewer, e, []);
    assert.deepEqual(cues, ['billow', 'paddock', 'paddock']);
  }
});

test('Walk outside the surveyed ground leaves the pilot hovering in place', () => {
  const e = visitor(12);
  e.viewer.camera.position.x = 12000;
  e.startGlide();
  advance(e, 1);
  const { x, y, z } = e.pilot;
  e.land();
  advance(e, 15);
  assert.equal(e.mode, 'fly');
  assert.deepEqual(e.viewer.camera.position.toArray(), [x, y, z]);
  e.held.add('down');
  advance(e, 4);
  assert.equal(e.mode, 'fly');
  assert.deepEqual(e.viewer.camera.position.toArray(), [x, 401.7, z]);
});

test('touching down keeps your landing spot and releases the steering controls', () => {
  const e = visitor(9);
  e.startGlide();
  const p = e.pilot;
  e.held.add('right');
  advance(e, 12);
  assert.equal(e.mode, 'walk');
  assert.equal(e.pilot, null);
  assert.equal(e.viewer.roll, 0);
  assert.equal(e.held.size, 0);
  assert.deepEqual(e.viewer.camera.position.toArray(), [p.x, 401.7, p.z]);
  assert.equal(e.viewer.tracked.visible, false);
});

test('places, tours and saved views can take over mid-glide without restoring an old location', () => {
  const e = visitor();
  e.startGlide();
  advance(e, 2);
  e.goTo({ x: 8, z: -10, height: 2, bearing: 0 });
  advance(e, 8);
  assert.equal(e.mode, 'walk');
  assert.equal(e.pilot, null);
  e.startGlide();
  e.tour([{ x: 45, z: 150, height: 80, stay: 10 }]);
  advance(e, 6);
  assert.equal(e.mode, 'fly');
  assert.ok(e.viewer.camera.position.distanceTo(new THREE.Vector3(45, 480, 150)) < 1e-6);
  e.startGlide();
  advance(e, 1);
  e.viewer.stand = (x, z, h) => e.viewer.camera.position.set(x, 400 + h, z);
  e.jump([82, -23, 31, 0, 0], 'fly');
  advance(e, 1);
  assert.deepEqual(e.viewer.camera.position.toArray(), [82, 431, -23]);
});

test('the chase view reserves the banking wing and pilot for labels on narrow screens', () => {
  const e = visitor();
  const { camera } = e.viewer;
  e.viewer.canvas = { clientWidth: 320, clientHeight: 568 };
  camera.aspect = 320 / 568;
  camera.updateProjectionMatrix();
  e.startGlide();
  advance(e, 2);
  camera.rotation.set(e.viewer.pitch, -e.viewer.yaw, 0, 'YXZ');
  camera.updateMatrixWorld();
  const [left, top, right, bottom] = e.glideView.labelBox();
  assert.ok(left < 70 && right > 250 && top > 115);
  assert.ok(bottom < 350, 'leave space below the pilot for the movement controls');
  e.switchView();
  advance(e, 1);
  assert.equal(e.glideView.labelBox(), null);
});

test('updraft hints stay visible in both Glide cameras and clear on leaving Glide', () => {
  const e = visitor();
  e.viewer.dem.at = (x, z, slope) => {
    if (slope) slope[0] = 0.8;
    return 400;
  };
  const windy = { ...air, wind: [4, 0], thermals: { lift: () => 0, sources: [], sites: [{ x: 700, y: 400, z: 980, dx: 0.8, dz: 0 }] } };
  e.startGlide();
  advance(e, 1, windy);
  const wisps = e.glideView.updrafts.mesh;
  assert.ok(e.viewer.scene.children.includes(wisps) && wisps.visible);
  e.switchView();
  advance(e, 1, windy);
  assert.ok(!e.viewer.tracked.visible && wisps.visible);
  e.takeOff();
  assert.equal(wisps.visible, false);
  e.startGlide();
  advance(e, 1, air);
  assert.equal(wisps.visible, false);
});

test('only Glide draws the thermal core, even while the same air stays active in Fly and Walk', () => {
  const e = visitor();
  const thermals = Object.assign(Object.create(Thermals.prototype), {
    sources: [{ x: 491, y: 400, z: 700, strength: 4 }], sites: [], wind: air.wind, base: air.base,
  });
  const weather = { ...air, thermals };
  const visible = () => {
    const layers = [];
    e.viewer.scene.traverseVisible(m => { if (m.geometry?.attributes.core) layers.push(m); });
    return layers.length;
  };
  for (const mode of ['fly', 'walk']) {
    e.startGlide();
    advance(e, 1, weather);
    assert.equal(visible(), 2);
    e.switchView();
    advance(e, 1, weather);
    assert.equal(visible(), 2);
    if (mode === 'fly') e.takeOff();
    else e.land();
    assert.equal(visible(), 0);
    advance(e, 5, weather);
    assert.equal(e.mode, mode);
    assert.equal(visible(), 0);
  }
});

test('steering, brakes and leaving Glide immediately release practice guidance', () => {
  for (const input of ['left', 'back', 'stick', 'exit']) {
    const e = visitor(200);
    e.startGlide();
    const source = { x: 491, y: 400, z: 700, strength: 4 };
    const thermals = Object.assign(Object.create(Thermals.prototype), {
      sources: [source], sites: [], wind: air.wind, base: air.base,
    });
    e.guide = new LiftGuide();
    advance(e, 0.2, { ...air, thermals });
    e.guide.following = true;
    advance(e, 0.2, { ...air, thermals });
    assert.ok(e.pilot.bank < 0);
    if (input === 'exit') e.takeOff();
    else if (input === 'stick') e.stick = { x: 0.5, y: 0 };
    else e.held.add(input);
    advance(e, 0.5, { ...air, thermals });
    assert.ok(!e.guide?.following);
    if (input === 'stick') assert.ok(e.pilot.bank > 0, 'drag takes over');
    if (input === 'back') assert.ok(e.pilot.speed < 9);
    if (input === 'exit') assert.ok(!e.guide);
  }
});
