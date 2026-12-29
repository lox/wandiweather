import assert from 'node:assert/strict';
import test from 'node:test';
import { THREE, vec3 } from '../../internal/valley/web/js/gpu.js';
import { NearShadows } from '../../internal/valley/web/js/shadows.js';
import { wing, placeWing } from '../../internal/valley/web/js/wing.js';

function fixture(reversed = false) {
  const draws = [];
  const near = new NearShadows({
    initRenderTarget() {}, setRenderTarget() {}, clear() {},
    render(scene) { draws.push(scene.children[0]); },
  }, 2048, reversed);
  const mesh = wing();
  placeWing(mesh, { x: -180, y: 405, height: 5, z: -3900, standing: 0, surge: 0, heading: 0, swing: 0, leftBrake: 0.8 });
  return { near, draws, subject: { mesh, span: 20, height: 5 } };
}

for (const reversed of [false, true]) {
  test(`the airborne wing and a downslope receiver share a sun ray (reversed depth ${reversed})`, () => {
    const { near, draws, subject } = fixture(reversed);
    const sun = vec3(0.6, 0.8, 0);
    near.moving.update(subject, sun);
    assert.equal(draws.length, 1);
    const caster = draws[0];
    assert.equal(caster.geometry.index, subject.mesh.geometry.index);
    assert.ok(caster.geometry.boundingSphere, 'sorting cannot read vertices released after upload');
    assert.equal(caster.material.uniforms.uBrakes.value.x, 0.8);
    assert.ok(caster.matrixWorld.equals(subject.mesh.matrixWorld));
    const { uMovingMatrix, uMovingDepth } = near.moving.shared;
    assert.equal(uMovingDepth.value.compareFunction, reversed ? THREE.GreaterEqualCompare : THREE.LessEqualCompare);
    assert.notEqual(uMovingDepth.value, near.rt.depthTexture);
    const above = subject.mesh.position.clone().applyMatrix4(uMovingMatrix.value);
    // 12 m down a 3:4 ray lands 9 m west, even if the field falls away.
    const below = subject.mesh.position.clone().add(vec3(-9, -12, 0)).applyMatrix4(uMovingMatrix.value);
    assert.ok(Math.abs(above.x - below.x) + Math.abs(above.y - below.y) < 1e-9);
    assert.ok(above.z > 0 && above.z < below.z && below.z < 1);
    assert.ok(Math.abs(above.x - 0.5) < 0.005 && Math.abs(above.y - 0.5) < 0.005);
  });
}

test('a cloud deck, sunset, leaving Glide and high flight cannot leave an old shadow on the field', () => {
  const { near, draws, subject } = fixture();
  const overhead = vec3(0, 1, 0);
  const draw = (object, sun, height) => {
    near.moving.update(object && { ...object, height }, sun);
    return near.moving.shared.uMovingStrength.value;
  };
  const low = draw(subject, overhead, 1);
  const high = draw(subject, overhead, 85);
  assert.ok(low > high && high > 0);
  assert.equal(draw(subject, overhead, 200), 0);
  assert.equal(draw(subject, null, 1), 0);
  assert.equal(draw(subject, vec3(1, -0.01, 0), 1), 0);
  assert.equal(draw(null, overhead, 1), 0);
  assert.equal(draws.length, 2);
});

test('the full wing keeps casting in first person without moving the wildlife shadow', () => {
  const { near, draws, subject } = fixture();
  const sun = vec3(0, 1, 0);
  const { mesh } = subject;
  near.moving.update(subject, sun);
  const depth = near.moving.shared.uMovingDepth.value;
  const mob = near.mob.shared;
  const original = mob.uMobMatrix.value.clone();
  mesh.visible = false;
  mesh.geometry.setDrawRange(0, 0);
  mesh.position.x += 30;
  mesh.updateMatrixWorld();
  near.moving.update(subject, sun);
  assert.equal(near.moving.shared.uMovingDepth.value, depth);
  assert.notEqual(mob.uMobDepth.value, depth);
  assert.ok(mob.uMobMatrix.value.equals(original));
  assert.ok(draws[1].matrixWorld.equals(mesh.matrixWorld));
  assert.ok(draws[1].geometry.drawRange.count >= mesh.geometry.index.count);
  assert.equal(mesh.geometry.drawRange.count, 0);
});
