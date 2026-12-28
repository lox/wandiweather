import assert from 'node:assert/strict';
import test from 'node:test';
import { PACK } from '../../internal/valley/web/js/forest.js';
import { THREE } from '../../internal/valley/web/js/gpu.js';
import { Trees } from '../../internal/valley/web/js/trees.js';

test('opaque limbs draw once between the leaf mask and lighting, including after a batch grows', () => {
  // Pine branches alternate with sprays. Loose bark can use the entire
  // low half of the bend byte without becoming a leaf.
  const bend = new Uint8Array(12 * 4);
  for (const [i, value] of [0, 128, 127, 214].entries()) {
    for (let j = 0; j < 3; j++) bend[(3 * i + j) * 4 + 2] = value;
  }
  const lod = {
    attributes: { bend: new THREE.BufferAttribute(bend, 4, true) },
    index: new THREE.BufferAttribute(new Uint16Array([0, 1, 2, 3, 5, 4, 6, 8, 7, 9, 10, 11]), 1),
  };
  const trees = new Trees();
  trees.shapes = [{ height: 12, radius: 3, lods: [lod, lod] }];
  trees.forms = [{ first: 0, full: 1, slim: 0, below: 0 }];
  trees.materials({ uShell: { value: new THREE.Vector2(3900, 4800) } });
  const count = 81;
  const data = new Uint16Array(count * 4);
  for (let i = 0; i < count; i++) data.set([(i % 9) * PACK.xs, 4 * Math.floor(i / 9), 0, 48], i * 4);
  trees.addBlock({ x0: PACK.x0, z0: PACK.z0, data, starts: new Uint32Array(17).fill(count, 1), tall: [count] });

  const drawn = ({ geometry: { drawRange, index } }) => [...index.array.slice(drawRange.start, drawRange.start + drawRange.count)];
  for (const distance of [2, 60, 2]) {
    trees.select({ x: PACK.x0 - distance, y: PACK.y0 + 6, z: PACK.z0 }, { intersectsBox: () => true, intersectsSphere: () => true });
    const passes = [];
    trees.group.traverseVisible((mesh) => { if (mesh.geometry?.attributes.bend) passes.push(mesh); });
    passes.sort((a, b) => a.renderOrder - b.renderOrder);
    const [mask, wood, light] = passes;
    assert.deepEqual(drawn(mask), [3, 5, 4, 9, 10, 11]);
    assert.deepEqual(drawn(wood), [0, 1, 2, 6, 8, 7]);
    assert.deepEqual(drawn(light), drawn(mask));
    assert.ok(mask.renderOrder < wood.renderOrder && wood.renderOrder < light.renderOrder && light.renderOrder < 0);
    assert.ok(mask.material.depthWrite && !mask.material.colorWrite);
    assert.ok(wood.material.depthWrite && wood.material.colorWrite && wood.material.depthFunc === THREE.LessEqualDepth);
    assert.ok(!light.material.depthWrite && light.material.depthFunc === THREE.EqualDepth);
    assert.equal(mask.material.vertexShader, light.material.vertexShader);
    assert.equal(mask.material.fragmentShader, light.material.fragmentShader);
    for (const pass of passes) {
      assert.equal(pass.geometry.instanceCount, count);
      assert.equal(pass.geometry.attributes.place, mask.geometry.attributes.place);
      assert.ok(pass.geometry.attributes.place.count >= count);
    }
  }
});
