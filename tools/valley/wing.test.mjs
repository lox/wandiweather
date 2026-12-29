import assert from 'node:assert/strict';
import test from 'node:test';
import { MATERIAL } from '../../internal/valley/web/js/solid.js';
import { STEP_LENGTH } from '../../internal/valley/web/js/paraglider.js';
import { placeWing, poseWing, wing } from '../../internal/valley/web/js/wing.js';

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

// Transform the sole through the ankle and hip just as the vertex shader does.
function sole(mesh, i) {
  const { uLegs, uBootTilt, uHarness } = mesh.material.uniforms;
  const leg = uLegs.value[i], tilt = uBootTilt.value.getComponent(i);
  return mesh.position.clone().set(i ? 0.108 : -0.108,
    leg.z - 0.38 - 0.085 * Math.cos(tilt), leg.w - 0.57 - 0.085 * Math.sin(tilt))
    .applyMatrix4(uHarness.value).applyMatrix4(mesh.matrixWorld);
}

test('the pilot bends at the knees and stumbles forward without sinking through the ground', () => {
  const mesh = wing();
  const p = { x: 0, y: 0, z: 0, heading: 0, standing: 1, running: true, groundSpeed: 0, swing: 0.2, surge: -0.4,
    result: 'landed', touchdown: { slope: [0, 0] } };
  const { uHarness, uLegs } = mesh.material.uniforms;
  const pose = (compression, stumble, inflation) => {
    placeWing(mesh, { ...p, compression, stumble, inflation });
    for (let i = 0; i < 2; i++) {
      assert.ok(Math.abs(sole(mesh, i).y) < 0.002);
      const { x, y, z, w } = uLegs.value[i];
      assert.ok(Math.abs(Math.hypot(0.03 + x, -0.43 + y) - Math.hypot(0.03, 0.43)) < 1e-6);
      assert.ok(Math.abs(Math.hypot(-0.41 + z - x, -0.14 + w - y) - Math.hypot(0.41, 0.14)) < 1e-6);
    }
    return mesh.position.clone().set(0, 0.7, 0).applyMatrix4(uHarness.value).applyMatrix4(mesh.matrixWorld);
  };
  const soft = pose(0.1, 0, 1);
  const hard = pose(1, 0, 1);
  const stumble = pose(0.7, 1, 0.86);
  assert.ok(soft.y > hard.y + 0.15);
  assert.ok(stumble.z < hard.z - 0.2, 'the pilot pitches forward as the wing settles');
  assert.ok(pose(0, 0, 0).y > soft.y, 'recover to standing');
});

test('each boot plants for the first part of its step on a sloping landing field', () => {
  const mesh = wing();
  const slope = [0.09, -0.18];
  const p = { x: 0, heading: 0, standing: 1, running: true, groundSpeed: 7, swing: 0, surge: 0,
    result: 'landed', touchdown: { slope }, inflation: 0.6 };
  for (let step = 0; step < 3; step++) {
    let planted;
    for (const travel of [0, 0.2, 0.4]) {
      const stride = step * STEP_LENGTH + travel, z = -stride / Math.hypot(1, slope[1]);
      placeWing(mesh, { ...p, y: z * slope[1], z, stride, compression: 1 - 2 * travel, stumble: travel });
      const foot = sole(mesh, step % 2);
      planted ??= foot;
      assert.ok(foot.distanceTo(planted) < 0.001, 'the support foot stays planted as the body crosses it');
      assert.ok(Math.abs(foot.y - slope[0] * foot.x - slope[1] * foot.z) < 0.002);
    }
  }
});

// The shape targets are baked once for both the sail and the upper
// ends of its lines. The same blend applies to each in the shader.
function rib(mesh, shape, s, t) {
  const { uv, tint } = mesh.geometry.attributes;
  const vertices = [];
  for (let i = 0; i < uv.count; i++) {
    if (tint.array[4 * i + 3] !== MATERIAL.cloth) continue;
    if (Math.abs(uv.getX(i) - s) > 1e-6 || Math.abs(uv.getY(i) - t) > 1e-6) continue;
    vertices.push(mesh.position.clone().fromBufferAttribute(shape, i));
  }
  assert.ok(vertices.length);
  return vertices;
}

function brakeAttached(mesh, shape, side) {
  const { position, tint } = mesh.geometry.attributes;
  const knot = target => rib(mesh, target, side * 13 / 18, 1)[0];
  const end = knot(position), moved = knot(shape);
  let attached = 0;
  const point = mesh.position.clone();
  for (let i = 0; i < position.count; i++) {
    if (tint.array[4 * i + 3] === MATERIAL.cloth || point.fromBufferAttribute(position, i).distanceTo(end) > 0.012) continue;
    assert.ok(point.fromBufferAttribute(shape, i).distanceTo(moved) < 0.012);
    attached++;
  }
  assert.ok(attached > 0);
}

test('stall softens the cells, curls both tips and brings the brake cords with them', () => {
  const mesh = wing();
  const { position, stalled } = mesh.geometry.attributes;
  poseWing(mesh, { stall: 0.48 });
  assert.equal(mesh.material.uniforms.uStall.value, 0.48);
  const thickness = shape => {
    const cells = rib(mesh, shape, 0, 0.25);
    return cells[0].distanceTo(cells[1]);
  };
  assert.ok(thickness(stalled) < thickness(position) * 0.3);
  for (const side of [-1, 1]) {
    const tip = shape => rib(mesh, shape, side, 0)[0];
    assert.ok(Math.abs(tip(stalled).x) < Math.abs(tip(position).x) - 0.8);
    assert.ok(tip(stalled).z < tip(position).z - 1);
    brakeAttached(mesh, stalled, side);
  }
  poseWing(mesh, { stall: 1, inflation: 0.4 });
  assert.equal(mesh.material.uniforms.uStall.value, 0);
  poseWing(mesh, {});
  assert.equal(mesh.material.uniforms.uStall.value, 0);
});

test('a stalled wing curls both tips on the backswing and billows as it surges forward', () => {
  const mesh = wing();
  const { position, stalled, tucked } = mesh.geometry.attributes;
  const { uStall, uFolds } = mesh.material.uniforms;
  const width = surgeRate => {
    poseWing(mesh, { stall: 0.9, surgeRate });
    assert.equal(uFolds.value.x, uFolds.value.y);
    const tip = shape => rib(mesh, shape, 1, 0)[0].x;
    return tip(position) * (1 - uStall.value - uFolds.value.x) + tip(stalled) * uStall.value + tip(tucked) * uFolds.value.x;
  };
  const resting = width(0);
  assert.ok(width(-0.65) < resting - 0.8);
  assert.ok(width(0.65) > resting + 0.35);
  assert.equal(width(0), resting, 'the bend follows the swing without a separate motion clock');
  for (const p of [{ stall: 0 }, { stall: 1, inflation: 0.5 }]) {
    poseWing(mesh, { ...p, surgeRate: -0.65 });
    assert.equal(uStall.value + uFolds.value.lengthSq(), 0);
  }
});

test('the folded canopy settles gradually while the pilot runs out a landing', () => {
  const mesh = wing();
  const { uStall, uFolds, uBrakes } = mesh.material.uniforms;
  const pilot = { result: 'landed', stall: 0.6, frontFold: 0.3, rightFold: 0.1, leftBrake: 1, rightBrake: 1 };
  for (const inflation of [1, 0.999, 0.6, 0]) {
    poseWing(mesh, { ...pilot, inflation });
    assert.equal(uStall.value, 0.6 * inflation);
    assert.deepEqual(uFolds.value.toArray(), [0, 0.1 * inflation, 0.3 * inflation]);
    assert.equal(uBrakes.value.x, inflation);
  }
});

test('each wingtip folds underneath its own side while the centre stays pressurised', () => {
  const mesh = wing();
  const { position, tucked } = mesh.geometry.attributes;
  const { uFolds } = mesh.material.uniforms;
  for (const side of [-1, 1]) {
    poseWing(mesh, { [side < 0 ? 'leftFold' : 'rightFold']: 0.87 });
    assert.deepEqual(uFolds.value.toArray(), side < 0 ? [0.87, 0, 0] : [0, 0.87, 0]);
    const shoulder = rib(mesh, tucked, side * 0.5, 0)[0];
    const tip = rib(mesh, tucked, side, 0)[0];
    assert.ok(side * tip.x > 0 && side * (shoulder.x - tip.x) > 1);
    assert.ok(shoulder.y - tip.y > 2, 'tip hangs below the crease');
    assert.deepEqual(rib(mesh, tucked, side * 0.25, 0.25), rib(mesh, position, side * 0.25, 0.25));
    brakeAttached(mesh, tucked, side);
  }
  poseWing(mesh, { leftFold: 1, inflation: 0.5 });
  assert.equal(uFolds.value.lengthSq(), 0);
  poseWing(mesh, {});
  assert.equal(uFolds.value.lengthSq(), 0);
});

test('a frontal collapse rolls the nose under both sides without losing the rear span', () => {
  const mesh = wing();
  const { position, frontal } = mesh.geometry.attributes;
  const { uFolds } = mesh.material.uniforms;
  poseWing(mesh, { frontFold: 0.75, leftFold: 0.2 });
  assert.deepEqual(uFolds.value.toArray(), [0.2, 0, 0.75]);
  for (const s of [-0.5, 0, 0.5]) {
    const nose = rib(mesh, frontal, s, 0)[0];
    const shoulder = rib(mesh, frontal, s, 0.25)[0];
    const edge = rib(mesh, frontal, s, 1)[0];
    assert.ok(nose.y < edge.y - 0.8 && nose.z > shoulder.z, 'the nose turns down and back');
    assert.ok(edge.distanceTo(rib(mesh, position, s, 1)[0]) < 0.6);
    const face = point => point.y - 0.4 * point.z;
    for (let i = 0; i <= 10; i++) {
      // As the nose passes under the trailing edge from the chase
      // camera, there must still be a visible arc between them.
      const projected = [0, 0.25, 0.5625, 1].map(t => {
        const rest = rib(mesh, position, s, t)[0];
        return face(rest.lerp(rib(mesh, frontal, s, t)[0], i / 10));
      });
      assert.ok(Math.max(...projected) - Math.min(...projected) > 0.25);
    }
  }
  for (const side of [-1, 1]) brakeAttached(mesh, frontal, side);
  poseWing(mesh, { frontFold: 1, inflation: 0.5 });
  assert.equal(uFolds.value.lengthSq(), 0);
});
