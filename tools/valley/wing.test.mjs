import assert from 'node:assert/strict';
import test from 'node:test';
import { MATERIAL } from '../../internal/valley/web/js/solid.js';
import { poseWing, wing } from '../../internal/valley/web/js/wing.js';

test('the chase camera sees an arched, metre-scale wing centred over the harness', () => {
  // A flipped or scaled model can put the pilot underground, or the wing
  // outside the frame. Inspect the actual triangles in seat coordinates.
  const { geometry } = wing();
  const p = geometry.getAttribute('position');
  const crown = [], tips = [[], []], feet = [];
  for (const i of geometry.index.array) {
    const x = p.getX(i), y = p.getY(i), z = p.getZ(i);
    assert.ok(Number.isFinite(x + y + z));
    if (Math.abs(x) < 0.4 && y > 5) crown.push(y);
    if (Math.abs(x) > 5.3) tips[Number(x > 0)].push(y);
    if (y < -0.35) feet.push(z);
  }
  assert.ok(Math.max(...crown) > 6.5 && Math.max(...crown) < 7.5);
  for (const side of tips) assert.ok(Math.max(...side) > 4 && Math.max(...side) < 5.5);
  assert.ok(feet.length && feet.every(z => z < 0), 'legs extend forward');
});

test('the canopy rises from behind the pilot and settles on the uphill ground at touchdown', () => {
  const mesh = wing();
  const { uFoil } = mesh.material.uniforms;
  const pilot = { x: 0, z: 0, heading: 0, standing: 1, explorer: { viewer: { dem: { at: (x, z) => 400 + z * 0.2 } } } };
  const crown = () => mesh.position.clone().set(0, 6.9, 0).applyMatrix4(uFoil.value);
  let previous = -1;
  for (const inflation of [0, 0.2, 0.5, 0.75, 1]) {
    poseWing(mesh, { ...pilot, inflation });
    const { y, z } = crown();
    const clearance = y + 0.92 - z * 0.2;
    assert.ok(clearance > previous);
    if (inflation === 0) assert.ok(z > 5 && clearance > 0 && clearance < 1);
    previous = clearance;
  }
  assert.deepEqual(crown().toArray(), [0, 6.9, 0]);
  poseWing(mesh, { ...pilot, inflation: 0 });
  assert.ok(crown().z > 5);
  poseWing(mesh, {});
  assert.deepEqual(crown().toArray(), [0, 6.9, 0]);
});

test('the pilot runs on alternate legs and lowers both feet on approach', () => {
  const mesh = wing();
  const { uLegs } = mesh.material.uniforms;
  poseWing(mesh, { standing: 1, running: true, stride: 0.75 });
  const [left, right] = uLegs.value;
  assert.ok(Math.abs(left.w - right.w) > 0.6);
  poseWing(mesh, { standing: 1 });
  assert.ok(left.equals(right));
  assert.ok(-0.38 + left.z < -0.8 && Math.abs(-0.57 + left.w) < 0.12);
  poseWing(mesh, {});
  assert.equal(left.lengthSq(), 0);
});

test('bank and pitch turn the canopy about its crown independently of the suspended pilot', () => {
  const mesh = wing();
  const { uFoil, uHarness } = mesh.material.uniforms;
  const p = { heading: 1.25, bank: 0.44, pitch: 0.08, swing: 0.18, surge: 0.12, bodyRoll: 0.1, bodyPitch: 0.17 };
  const at = (x, y, z) => mesh.position.clone().set(x, y, z);
  const frame = (pitch, roll) => {
    mesh.rotation.set(pitch, -p.heading, -roll, 'YXZ');
    mesh.updateMatrix();
    return mesh.matrix.clone();
  };
  poseWing(mesh, p);
  const suspension = frame(-p.surge, p.swing);
  const canopy = suspension.clone().multiply(uFoil.value);
  const pilot = suspension.clone().multiply(uHarness.value);
  const crown = at(0, 6.9, 0);
  assert.ok(crown.clone().applyMatrix4(canopy).distanceTo(crown.applyMatrix4(suspension)) < 1e-9);
  const wantFoil = frame(p.pitch, p.bank), wantPilot = frame(p.bodyPitch, p.bodyRoll);
  for (const axis of [at(1, 0, 0), at(0, 0, -1)]) {
    assert.ok(axis.clone().transformDirection(canopy).distanceTo(axis.clone().transformDirection(wantFoil)) < 1e-9);
    assert.ok(axis.clone().transformDirection(pilot).distanceTo(axis.clone().transformDirection(wantPilot)) < 1e-9);
  }
  poseWing(mesh, {});
  assert.ok(uHarness.value.equals(uHarness.value.clone().identity()));
  assert.ok(uFoil.value.equals(uFoil.value.clone().identity()));
});

test('each brake pulls its own hand, line and trailing edge together while banked', () => {
  const mesh = wing();
  const { position, uv, tint } = mesh.geometry.attributes;
  const { uBrakes, uFoil, uHarness } = mesh.material.uniforms;
  for (const side of [-1, 1]) {
    const p = { swing: 0.21, bank: 0.43, pitch: -0.1, weight: side, leftBrake: Number(side < 0), rightBrake: Number(side > 0) };
    poseWing(mesh, p);
    const { x: left, y: right } = uBrakes.value;
    assert.deepEqual([left, right], [p.leftBrake, p.rightBrake]);
    assert.ok(side * uHarness.value.elements[12] > 0.1);
    const pull = i => left * uv.getZ(i) + right * uv.getW(i);
    let hand = 0, line = 0, edge = 0;
    for (let i = 0; i < position.count; i++) {
      if (position.getY(i) < 0 || uv.getZ(i) < 0) continue;
      const otherSide = side * position.getX(i) < -2;
      const cloth = tint.array[4 * i + 3] === MATERIAL.cloth;
      if (otherSide || (cloth && uv.getY(i) <= 0.63)) assert.equal(pull(i), 0);
      if (cloth && uv.getY(i) === 1 && Math.abs(uv.getX(i) - side * 13 / 18) < 1e-6) edge = pull(i);
      if (!cloth && position.getY(i) > 4) line = Math.max(line, pull(i));
      if (position.getY(i) < 1) hand = Math.max(hand, pull(i));
    }
    assert.ok(hand > 0.35 && edge > 0.35);
    assert.equal(line, edge);
    assert.ok(uFoil.value.elements[5] > 0.8, 'brake travel follows the tilted canopy');
  }
  poseWing(mesh, { inflation: 0.5, leftBrake: 1, rightBrake: 1, weight: 1 });
  assert.equal(uBrakes.value.lengthSq(), 0);
  assert.equal(uHarness.value.elements[12], 0);
});

test('the thigh and shin retain their lengths through a stride and the transition to the seat', () => {
  const mesh = wing();
  const { uLegs } = mesh.material.uniforms;
  for (let i = 0; i <= 36; i++) {
    for (const standing of [1, 0.75, 0.5, 0.25, 0]) {
      poseWing(mesh, { standing, running: true, stride: i * 0.1 });
      for (const leg of uLegs.value) {
        const ky = 0.03 + leg.x, kz = -0.43 + leg.y;
        const ay = -0.38 + leg.z, az = -0.57 + leg.w;
        assert.ok(Math.abs(Math.hypot(ky, kz) - Math.hypot(0.03, 0.43)) < 1e-6);
        assert.ok(Math.abs(Math.hypot(ay - ky, az - kz) - Math.hypot(0.41, 0.14)) < 1e-6);
        assert.ok(ky * az - kz * ay < 0, 'knee bends forward');
        assert.ok(ay >= -0.84, 'sole stays above the ground');
      }
    }
  }
});

test('the returning foot lifts slightly and both boots settle when the run ends', () => {
  const mesh = wing();
  const { uLegs } = mesh.material.uniforms;
  poseWing(mesh, { running: true, standing: 1, stride: 0, groundSpeed: 7.5 });
  const [left, right] = uLegs.value;
  const lift = Math.abs(left.z - right.z);
  assert.ok(lift > 0.08 && lift < 0.18);
  poseWing(mesh, { running: true, standing: 1, stride: 0.7, groundSpeed: 0 });
  assert.ok(left.equals(right));
});
