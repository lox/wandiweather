import assert from 'node:assert/strict';
import test from 'node:test';
import { LiftGuide } from '../../internal/valley/web/js/guidance.js';
import { Thermals } from '../../internal/valley/web/js/thermals.js';
import { Explorer } from '../../internal/valley/web/js/explore.js';
import { FlightSound } from '../../internal/valley/web/js/flight-sound.js';
import { Paraglider } from '../../internal/valley/web/js/paraglider.js';
import { START, TOUR, view } from '../../internal/valley/web/js/places.js';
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
  for (const input of ['left', 'back', 'full brake', 'stick', 'exit']) {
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
    else if (input === 'full brake') e.held = new Set(['fast', 'back']);
    else e.held.add(input);
    advance(e, 0.5, { ...air, thermals });
    assert.ok(!e.guide?.following);
    if (input === 'stick') assert.ok(e.pilot.bank > 0, 'drag takes over');
    if (input === 'back') assert.ok(e.pilot.speed > 9 && e.pilot.speed < 10);
    if (input === 'full brake') assert.ok(e.pilot.speed < 9);
    if (input === 'exit') assert.ok(!e.guide);
  }
});

// Walk and sprint at eye height before deploying. Running with an open
// wing uses the actual slope, not the assisted Glide button's rise.
function key(e, code, down = true, repeat = false) {
  e.key({ code, repeat, target: { closest: () => false }, preventDefault() {} }, down);
}

function runUp(slope, wind = 0) {
  const e = visitor(1.7);
  e.velocity.fill(0);
  e.viewer.dem.at = (x, z, gradient) => {
    if (gradient) gradient[0] = -slope;
    return 400 - (x - 491) * slope;
  };
  key(e, 'ShiftLeft');
  key(e, 'KeyW');
  advance(e, 0.3);
  key(e, 'Space');
  e.weather = { ...air, wind: [wind, 0] };
  return e;
}

test('the running launch works with toolbar focus while dialogs and plain Space keep their keys', () => {
  const e = visitor(1.7);
  const space = (dialog = false) => {
    const target = { closest: selector => selector === 'button, a' || (dialog && selector === 'dialog[open]') };
    let prevented = false;
    e.key({ code: 'Space', target, preventDefault() { prevented = true; } }, true);
    return prevented;
  };
  assert.equal(space(), false);
  assert.equal(e.mode, 'walk');
  key(e, 'ShiftLeft');
  key(e, 'KeyW');
  assert.equal(space(true), false);
  assert.equal(e.mode, 'walk');
  assert.equal(space(), true);
  assert.ok(e.pilot?.running);
});

test('running Space raises the canopy while feet stay on the hill, then glides from the slope', () => {
  const e = runUp(0.34);
  assert.equal(e.mode, 'glide');
  const p = e.pilot;
  assert.ok(p.running && !e.launch);
  advance(e, 0.7);
  assert.ok(p.inflation > 0 && p.inflation < 1);
  assert.equal(p.height, 0);
  assert.ok(p.y < 400 && p.x > 496);
  assert.equal(e.viewer.tracked.visible, true);
  key(e, 'KeyW', true, true);
  advance(e, 4);
  assert.equal(p.running, false);
  assert.equal(p.inflation, 1);
  assert.ok(p.height > 3 && p.y < 400);
  assert.ok(p.speed > 9 && p.speed <= 10, 'held run keys must not apply speed bar');
  key(e, 'KeyW', false);
  key(e, 'KeyW');
  advance(e, 1);
  assert.ok(p.speed > 12, 'Shift is still held when pressing W again after launch');
  key(e, 'ShiftLeft', false);
  advance(e, 2);
  assert.ok(Math.abs(p.speed - 12) < 0.1, 'releasing Shift returns to half bar');
});

test('Shift changes the strength of held Glide controls without a second keypress', () => {
  const e = visitor(500);
  e.startGlide();
  key(e, 'KeyA');
  advance(e, 8);
  assert.ok(e.pilot.bank < 0 && e.pilot.spiral === 0);
  key(e, 'ShiftRight');
  advance(e, 8);
  assert.ok(e.pilot.spiral > 0.9);
  key(e, 'KeyA', false);
  key(e, 'ShiftRight', false);
  key(e, 'ArrowDown');
  advance(e, 4);
  assert.ok(Math.abs(e.pilot.speed - 9.2) < 0.1);
  key(e, 'ShiftLeft');
  advance(e, 4);
  assert.ok(e.pilot.stall > 0.95 && e.pilot.speed < 2 && e.pilot.climb < -7);
  key(e, 'ShiftLeft', false);
  advance(e, 5);
  assert.equal(e.pilot.stall, 0);
  assert.ok(Math.abs(e.pilot.speed - 9.2) < 0.1, 'still holding light brake');
});

test('the same slope launches into a headwind and stays grounded with a tailwind', () => {
  const up = runUp(0.21, -3), down = runUp(0.21, 3);
  advance(up, 3, up.weather);
  advance(down, 3, down.weather);
  assert.ok(up.pilot.height > 1 && !up.pilot.running);
  assert.ok(down.pilot.running && !down.pilot.height);
  advance(down, 5, down.weather);
  assert.equal(down.mode, 'walk');
  assert.equal(down.pilot, null);
});

test('flat ground, a blocked run or cancelling never gives a free launch', () => {
  for (const stop of ['flat', 'tree', 'building', 'cancel']) {
    const e = runUp(0);
    if (stop === 'tree') e.viewer.trees.top = x => x > 500 ? 412 : -Infinity;
    if (stop === 'building') e.bump = point => { if (point.x > 500) point.x = 500; };
    if (stop === 'cancel') key(e, 'KeyS');
    advance(e, stop === 'flat' ? 8 : 2.8);
    assert.equal(e.mode, 'walk', stop);
    assert.equal(e.viewer.camera.position.y, 401.7);
    if (stop !== 'flat') assert.ok(e.viewer.camera.position.x <= 500);
    key(e, 'Space', true, true);
    assert.equal(e.mode, 'walk');
    key(e, 'Space', false);
    key(e, 'Space');
    assert.equal(e.mode, 'fly', 'ordinary Space still rises in Fly');
  }
});

test('touchdown extends the legs, runs out and gathers the wing before Walk', () => {
  const e = visitor(5);
  e.startGlide();
  advance(e, 4);
  const p = e.pilot;
  assert.ok(p.standing > 0.8 && e.viewer.tracked.visible);
  advance(e, 0.65);
  assert.ok(p.running && p.result === 'landed');
  const x = p.x;
  advance(e, 0.7);
  assert.ok(p.x > x && p.x < x + 5 && p.inflation < 1);
  advance(e, 1);
  assert.equal(e.mode, 'walk');
  assert.deepEqual(e.viewer.camera.position.toArray(), [p.x, 401.7, p.z]);
});

test('the chase camera sees the runout and hands off without flying through the pilot', () => {
  for (const hz of [10, 15, 60]) {
    for (const calm of [false, true]) {
      const e = visitor(5);
      const { viewer } = e;
      const { camera, post } = viewer;
      camera.aspect = hz === 15 ? 320 / 568 : 1.5;
      viewer.canvas = { clientHeight: 568, style: {} };
      e.calm.matches = calm;
      e.startGlide();
      const p = e.pilot;
      advance(e, 4);
      const back = p.x - camera.position.x;
      let cuts = 0;
      for (let i = 0; i < 3 * hz && e.pilot; i++) {
        const wasBehind = viewer.tracked.visible;
        post.reset = false;
        e.update(1 / hz, air);
        const behind = viewer.tracked.visible;
        const opacity = Number(viewer.canvas.style.opacity || 1);
        if (calm) assert.equal(opacity, 1);
        if (behind) assert.ok(Math.abs(p.x - camera.position.x - back) < 1e-6);
        else assert.equal(camera.position.x, p.x);
        if (wasBehind && !behind) {
          cuts++;
          assert.ok(p.runTime > 1 && post.reset, 'change views after the wing settles');
          if (!calm) assert.ok(opacity < 0.15, 'mask the cut even on a slow frame');
          else assert.equal(e.mode, 'walk', 'reduced motion keeps the chase shot until Walk');
        }
      }
      assert.equal(cuts, 1);
      assert.equal(e.mode, 'walk');
      assert.ok(!viewer.canvas.style.opacity);
      assert.deepEqual(camera.position.toArray(), [p.x, p.y + 1.7, p.z]);
      assert.equal(viewer.yaw, p.heading);
      assert.equal(viewer.pitch, -0.14);
    }
  }
});

test('pilot view rises to walking height without a chase shot or a fade', () => {
  const e = visitor(5);
  const { viewer } = e;
  viewer.canvas = { style: {} };
  e.startGlide();
  e.switchView();
  const p = e.pilot;
  advance(e, 4);
  for (let i = 0; i < 90 && e.pilot; i++) {
    const pitch = viewer.pitch;
    advance(e, 1 / 30);
    assert.equal(viewer.camera.position.x, p.x);
    assert.ok(!viewer.tracked.visible && !viewer.canvas.style.opacity);
    assert.ok(Math.abs(viewer.pitch - pitch) < 0.02);
  }
  assert.equal(e.mode, 'walk');
  assert.deepEqual(viewer.camera.position.toArray(), [p.x, p.y + 1.7, p.z]);
});

test('a practice retry during the handoff clears the fade and opens on the full approach view', () => {
  for (const action of ['retry', 'switch', 'exit']) {
    const e = visitor(5);
    const { viewer } = e;
    const style = {};
    viewer.canvas = { style };
    e.startGlide();
    advance(e, 5.7);
    assert.ok(style.opacity && Number(style.opacity) < 0.5);
    if (action === 'retry') {
      e.pilot = new Paraglider(e, { x: 491, y: 410, z: 1121, heading: Math.PI / 2 });
      e.glideView.open(true);
      advance(e, 1 / 30);
      assert.ok(viewer.tracked.visible && Math.abs(e.pilot.x - viewer.camera.position.x - 19) < 1e-6);
    } else if (action === 'switch') e.switchView();
    else e.takeOff();
    assert.ok(!style.opacity);
  }
});

test('only the moving pilot view dips with the knees at a hard touchdown', () => {
  for (const calm of [false, true]) {
    const e = visitor(8);
    e.calm.matches = calm;
    e.startGlide();
    e.switchView();
    key(e, 'ShiftLeft');
    key(e, 'KeyS');
    const p = e.pilot;
    advance(e, 2.3);
    assert.ok(p.compression > 0.5 && p.stumble > 0);
    const eye = e.viewer.camera.position.y - p.y;
    if (calm) assert.ok(Math.abs(eye - 1.7) < 1e-6);
    else assert.ok(eye > 1.35 && eye < 1.6);
    advance(e, 1.5);
    assert.equal(e.mode, 'walk');
    assert.equal(e.viewer.camera.position.y, p.y + 1.7);
  }
});

function overLedge(drop = 20) {
  const e = visitor(1.7);
  e.velocity.fill(0);
  e.viewer.dem.at = x => x > 495 ? 400 - drop : 400;
  key(e, 'ShiftLeft');
  key(e, 'KeyW');
  advance(e, 0.6);
  assert.ok(e.fall > 0);
  return e;
}

test('a late Space press carries the sprint and fall while the wing inflates', () => {
  const e = overLedge();
  const eye = e.viewer.camera.position.y;
  const forward = e.velocity[0];
  key(e, 'Space');
  assert.equal(e.mode, 'glide');
  assert.ok(!e.launch && !e.pilot.running);
  assert.ok(Math.abs(e.pilot.y - (eye - 1.7)) < 0.001);
  assert.equal(e.pilot.inflation, 0);
  advance(e, 0.3);
  assert.ok(e.pilot.inflation > 0 && e.pilot.inflation < 1);
  assert.ok(e.pilot.climb < 0 && Math.abs(e.pilot.speed - forward) < 0.01);
  advance(e, 0.7);
  assert.equal(e.pilot.inflation, 1);
  assert.ok(e.pilot.height > 15 && e.pilot.y < eye);
});

test('a late launch cannot bypass a tailwind or a short drop', () => {
  const e = overLedge();
  key(e, 'Space');
  const tailwind = { ...air, wind: [8, 0] };
  advance(e, 1, tailwind);
  assert.ok(e.pilot.speed < 3 && e.pilot.inflation === 0);
  assert.ok(e.pilot.height < 15 && e.pilot.climb < -9);
  advance(e, 1.5, tailwind);
  assert.equal(e.mode, 'walk');
  assert.ok(Math.abs(e.viewer.camera.position.y - 381.7) < 0.03);

  const short = overLedge(2);
  key(short, 'Space');
  advance(short, 1);
  assert.equal(short.mode, 'walk');
  assert.ok(Math.abs(short.viewer.camera.position.y - 399.7) < 0.03);
});

test('temporal tracking follows the fabric through inflation and banking', () => {
  const e = runUp(0.34);
  const { tracked } = e.viewer;
  const { mesh } = e.glideView;
  const check = () => {
    const cloth = mesh.matrixWorld.clone().multiply(mesh.material.uniforms.uFoil.value);
    assert.ok(tracked.visible && tracked.matrixWorld.equals(cloth));
  };
  advance(e, 0.7);
  check();
  advance(e, 3);
  key(e, 'KeyD');
  advance(e, 0.4);
  check();
  e.switchView();
  advance(e, 0.1);
  assert.ok(!tracked.visible);
});

test('a quick tap of S between frames still cancels the launch run', () => {
  const e = runUp(0.34);
  advance(e, 0.2);
  key(e, 'KeyS');
  key(e, 'KeyS', false);
  advance(e, 0.1);
  assert.equal(e.mode, 'walk');
  assert.equal(e.pilot, null);
});

test('liftoff preserves the last stride and eases it away before sitting down', () => {
  const e = runUp(0.34);
  const p = e.pilot;
  for (let i = 0; i < 180 && p.running; i++) advance(e, 1 / 30);
  assert.ok(!p.running && Math.abs(p.gait - 0.9) < 1e-6, 'one frame of the last stride has elapsed');
  advance(e, 0.1);
  assert.ok(p.gait > 0 && p.gait < 1);
  advance(e, 0.4);
  assert.equal(p.gait, 0);
});

test('the chase view follows a slip across north while the pilot still faces the wing heading', () => {
  const e = visitor();
  e.startGlide();
  advance(e, 2);
  const { pilot: p, glideView, viewer } = e;
  p.heading = Math.PI * 2 - 0.1;
  p.course = 0.2;
  const follow = calm => glideView.follow(p, 1 / 30, calm, air);
  follow(false);
  assert.ok(viewer.yaw > p.heading && viewer.yaw < Math.PI * 2 + p.course);
  assert.ok(viewer.camera.position.x < p.x, 'chase camera trails the new course');
  follow(true);
  assert.equal(viewer.yaw, p.heading);
  e.switchView();
  follow(false);
  assert.equal(viewer.yaw, p.heading);
  assert.equal(viewer.camera.position.x, p.x);
});

test('the stall drop leaves the chase camera behind and dips the pilot view unless motion is reduced', () => {
  for (const firstPerson of [false, true]) {
    const e = visitor(200);
    e.startGlide();
    if (firstPerson) e.switchView();
    advance(e, 2);
    const { viewer, pilot, glideView } = e;
    const offset = () => viewer.camera.position.y - pilot.y;
    const height = offset(), pitch = viewer.pitch;
    key(e, 'ShiftLeft');
    key(e, 'KeyS');
    advance(e, 2);
    if (firstPerson) assert.equal(offset(), height, 'stay seated');
    else assert.ok(offset() > height + 1.5, 'fall away from the camera');
    assert.ok(viewer.pitch < pitch - 0.05, 'look down into the drop');
    glideView.follow(pilot, 1 / 30, true, air);
    assert.ok(Math.abs(offset() - height) < 1e-6 && Math.abs(viewer.pitch - pitch) < 1e-6);
    advance(e, 4);
    assert.ok(Math.abs(offset() - height) < 0.1, 'follow the steady descent again');
  }
});

test('touching down in the first drop settles the chase camera without a jump', () => {
  const e = visitor(8);
  e.startGlide();
  key(e, 'ShiftLeft');
  key(e, 'KeyS');
  advance(e, 1.8);
  const { camera } = e.viewer;
  for (let i = 0; i < 20 && !e.pilot.result; i++) {
    const before = camera.position.y;
    advance(e, 1 / 30);
    assert.ok(Math.abs(camera.position.y - before) < 0.8);
  }
  assert.equal(e.pilot.result, 'landed');
  advance(e, 2);
  assert.equal(e.mode, 'walk');
});

test('in a tight spiral the chase view looks down and keeps the banked canopy on a phone', () => {
  const e = visitor();
  const { viewer } = e;
  const { camera } = viewer;
  viewer.canvas = { clientWidth: 320, clientHeight: 568 };
  camera.aspect = 320 / 568;
  camera.updateProjectionMatrix();
  e.startGlide();
  advance(e, 2);
  const straight = viewer.pitch;
  for (const side of [1, -1]) {
    Object.assign(e.pilot, { bank: side * 1.05, swing: side * 1.05, pitch: -0.2, spiral: 1 });
    e.glideView.follow(e.pilot, 1 / 30, false, air);
    camera.rotation.set(viewer.pitch, -viewer.yaw, viewer.roll, 'YXZ');
    camera.updateMatrixWorld();
    assert.ok(viewer.pitch < straight - 0.1);
    // The canopy rolls out before the suspended pilot catches up.
    for (const bank of [1.05, 0.1]) {
      e.pilot.bank = side * bank;
      e.glideView.follow(e.pilot, 1 / 30, false, air);
      camera.updateMatrixWorld();
      const [left, , right] = e.glideView.labelBox();
      const { position } = e.glideView.mesh.geometry.attributes;
      for (let i = 0; i < position.count; i++) {
        if (position.getY(i) < 4) continue;
        const screen = new THREE.Vector3().fromBufferAttribute(position, i).applyMatrix4(viewer.tracked.matrixWorld).project(camera);
        assert.ok(Math.abs(screen.x) < 0.99 && Math.abs(screen.y) < 1, 'wing stays in frame');
        const x = (1 + screen.x) * 160;
        assert.ok(left <= x && x <= right, 'labels stay clear of the fabric');
      }
    }
    e.glideView.follow(e.pilot, 1 / 30, true, air);
    assert.equal(viewer.pitch, straight);
  }
});

test('Tour leaves the opening view immediately', () => {
  const explorer = visitor(START.height);
  const { position } = explorer.viewer.camera;
  position.set(START.x, 400 + START.height, -START.north);
  const stops = TOUR.map(view);
  explorer.viewer.yaw = stops[0].bearing;
  explorer.viewer.pitch = stops[0].tilt;
  explorer.tour(stops);
  advance(explorer, 0.5);
  assert.ok(Math.hypot(position.x - START.x, position.z + START.north) > 1, 'already flying towards the valley');
  advance(explorer, stops[1].seconds);
  assert.equal(position.x, stops[1].x);
  assert.equal(position.z, stops[1].z);
});

test('Tour continues from the current stop and loops back through the visible stops', () => {
  const explorer = visitor(1.7);
  const [valley, bridge, pub] = TOUR.slice(1, 4).map(view);
  const { position } = explorer.viewer.camera;
  position.set(bridge.x + 2, 401.7, bridge.z); // a few steps from the stop, facing another way
  explorer.calm.matches = true;
  explorer.tour([valley, bridge, pub]);
  advance(explorer, 1 / 30);
  assert.equal(position.x, pub.x);
  advance(explorer, pub.stay + 0.1);
  assert.equal(position.x, valley.x);
  advance(explorer, valley.stay + 0.1);
  assert.equal(position.x, bridge.x);
});

test('Tour can restart above a stop raised to clear the orchard trees', () => {
  const explorer = visitor();
  const stops = TOUR.map(view);
  const { position } = explorer.viewer.camera;
  explorer.viewer.trees.top = () => 405;
  explorer.calm.matches = true;
  explorer.goTo(stops[4]);
  advance(explorer, 1 / 30);
  assert.ok(Math.abs(position.y - 410) < 1e-6, 'the camera clears the treetops by five metres');
  position.y += 8;
  explorer.tour(stops);
  advance(explorer, 1 / 30);
  assert.equal(position.x, stops[5].x);
  assert.equal(position.z, stops[5].z);
});

test('Tour still visits the first viewpoint when starting far below it', () => {
  const explorer = visitor(1.7);
  const { position } = explorer.viewer.camera;
  position.set(START.x, 401.7, -START.north);
  explorer.tour(TOUR.map(view));
  advance(explorer, TOUR[0].seconds + 0.1);
  assert.deepEqual(position.toArray(), [START.x, 400 + START.height, -START.north]);
});

test('the Tour reaches the bridge without losing the camera on the last approach frame', () => {
  const explorer = visitor(70);
  explorer.tour([{ x: -112, z: -630, height: 1.8, seconds: 8 }]);
  for (let i = 0; i < 8 * 60; i++) explorer.update(1 / 60, air);
  const eye = explorer.viewer.camera.position;
  assert.ok(Math.abs(eye.y - 401.8) < 1e-6, 'the eye stays 1.8 m above level ground');
  assert.equal(eye.x, -112);
  assert.equal(eye.z, -630);
});
