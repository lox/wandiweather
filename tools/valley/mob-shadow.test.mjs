import assert from 'node:assert/strict';
import test from 'node:test';
import { FaunaBatch } from '../../internal/valley/web/js/fauna.js';
import { Air } from '../../internal/valley/web/js/air.js';
import { THREE, vec3 } from '../../internal/valley/web/js/gpu.js';
import { Meadow } from '../../internal/valley/web/js/meadow.js';
import { NearShadows, noClouds } from '../../internal/valley/web/js/shadows.js';

function setup(reversed = false) {
  const draws = [];
  const near = new NearShadows({
    initRenderTarget() {},
    setRenderTarget(target) { this.target = target; },
    clear(colour, depth) { assert.ok(!colour && depth); },
    render(scene) { draws.push({ target: this.target, mesh: scene.children[0] }); },
  }, 2048, reversed);
  const geometry = new THREE.BufferGeometry();
  const vertices = new THREE.InterleavedBuffer(new Float32Array(6 * 8), 8);
  geometry.setAttribute('position', new THREE.InterleavedBufferAttribute(vertices, 3, 0));
  geometry.setIndex(new THREE.BufferAttribute(new Uint32Array([0, 1, 2, 3, 4, 5]), 1));
  geometry.setDrawRange(0, 6);
  const mob = [vec3(72, 303, -296), vec3(78, 304, -293)];
  const wildlife = { batch: { skin: { mesh: { geometry } }, kangarooCount: 3 }, kangaroos: { mobs: [mob] } };
  const eye = vec3(75, 305, -300);
  const sun = vec3(0.7, 0.13, 0.6).normalize();
  const update = () => near.mob.update(wildlife, eye, sun);
  return { near, draws, wildlife, mob, geometry, eye, sun, update };
}

test('empty, distant and unlit paddocks do not draw a shadow or leave the last pose behind', () => {
  const { near, draws, wildlife, eye, sun, update } = setup();
  const { uMobDepth, uMobStrength } = near.mob.shared;
  assert.equal(uMobDepth.value, near.rt.depthTexture, 'a valid comparison sampler before the first encounter');
  eye.y += 100;
  update();
  eye.y -= 100;
  sun.y *= -1;
  update();
  sun.y *= -1;
  assert.equal(draws.length, 0);
  update();
  assert.equal(uMobStrength.value, 1);
  wildlife.batch.kangarooCount = 0;
  update();
  assert.equal(draws.length, 1);
  assert.equal(uMobStrength.value, 0);
});

test('only the kangaroo index prefix casts, reusing the animated vertex data and keeping static cascades intact', () => {
  const { near, draws, geometry, update } = setup();
  near.cascades[0].centre.set(21, 22, 23);
  update();
  update();
  assert.equal(draws.length, 2);
  const { mesh, target } = draws[0];
  assert.equal(draws[1].target, target);
  assert.notEqual(target, near.rt);
  assert.equal(mesh.geometry.index, geometry.index);
  assert.equal(mesh.geometry.attributes.position, geometry.attributes.position);
  assert.equal(mesh.geometry.drawRange.count, 3);
  assert.equal(geometry.drawRange.count, 6, 'leave the birds visible in the main scene');
  assert.equal(near.cascades[0].centre.x, 21);
});

test('both grass detail levels send their direct light to the same shadow pass as the terrain', () => {
  const { near, update } = setup();
  const air = new Air({ render() {}, setRenderTarget() {} }, {
    near, sky: { uniforms: {} }, ridges: {}, floor: { data: new Uint16Array(1), size: 1 }, shared: noClouds(),
    ground: { paint: { shared: {} }, terrain: { demUniforms: {} } },
  });
  const meadow = new Meadow({});
  update();
  assert.equal(air.compose.uniforms.uMobDepth.value, near.mob.rt.depthTexture);
  assert.equal(air.compose.uniforms.uMobStrength.value, 1);
  assert.equal(air.compose.uniforms.uMovingDepth, near.moving.shared.uMovingDepth);
  assert.match(air.compose.fragmentShader, /max\(moving, mobShade/);
  for (const { mesh } of [meadow.blades, meadow.sward]) {
    // Preserve the direct share in alpha, without shading the grass twice.
    assert.match(mesh.material.fragmentShader, /o = lit\(/);
    assert.doesNotMatch(mesh.material.fragmentShader, /mobShade/);
  }
});

test('the projection follows a mob, holds steady for small movements and covers long evening shadows in either depth mode', () => {
  for (const reversed of [true, false]) {
    const { near, mob, sun, draws, update } = setup(reversed);
    update();
    const { uMobMatrix, uMobDepth } = near.mob.shared;
    const matrix = uMobMatrix.value.clone();
    assert.equal(uMobDepth.value.compareFunction, reversed ? THREE.GreaterEqualCompare : THREE.LessEqualCompare);
    assert.equal(draws[0].mesh.material.uniforms.uToLight.value, uMobMatrix.value);
    for (const p of mob) {
      const head = p.clone().applyMatrix4(matrix);
      const ground = p.clone().addScaledVector(sun, -28).applyMatrix4(matrix);
      assert.ok(head.toArray().every(n => n > 0 && n < 1));
      assert.ok(Math.hypot(head.x - ground.x, head.y - ground.y) < 1e-6);
      assert.ok(ground.z > head.z && ground.z < 1);
      p.x += 0.00001;
    }
    update();
    assert.equal(uMobMatrix.value.elements[12], matrix.elements[12]);
    for (const p of mob) p.x += 20;
    update();
    assert.notEqual(uMobMatrix.value.elements[12], matrix.elements[12]);
  }
});

test('the skin and outer fur receive the same live shadow map without a second depth pass', () => {
  const { near, update, draws } = setup();
  const batch = new FaunaBatch(new THREE.Scene(), near.mob.shared);
  update();
  for (const mesh of [batch.skin.mesh, batch.pelt]) {
    assert.equal(mesh.material.uniforms.uMobDepth.value, draws[0].target.depthTexture);
    assert.match(mesh.material.fragmentShader, /mobShade\(vWorld/);
  }
  assert.equal(draws.length, 1);
});
