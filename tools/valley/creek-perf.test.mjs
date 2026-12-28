import assert from 'node:assert/strict';
import test from 'node:test';
import { FORM } from '../../internal/valley/web/js/forest.js';
import { Roots } from '../../internal/valley/web/js/roots.js';
import { waterMesh } from '../../internal/valley/web/js/water.js';

function creek() {
  const data = [], index = [];
  for (let z = -96; z <= 96; z += 8) {
    const i = data.length / 7;
    for (const sign of [1, -1]) data.push(sign * 4, 20, z, sign * 4, z, 3.2, 1.8);
    if (i) index.push(i - 2, i - 1, i, i - 1, i + 1, i);
  }
  return { data: Float32Array.from(data), index: Uint32Array.from(index), bar: new Float32Array(data.length / 7).fill(-1) };
}

test('a walk keeps overlapping roots without resampling their terrain or shifting the wet wood', () => {
  const water = creek();
  const plants = [-32, 0, 9, 18, 51].map(z => ({
    form: FORM.tallGum, shape: 0, x: 4, y: 20.12, z, height: 24, wide: 1, hash: 0.57, turn: 0.2,
  }));
  const trees = {
    shapes: [{ height: 24, trunk: 0.24, bark: 0 }],
    around(x, z, radius, each) { for (const t of plants) if (Math.abs(z - t.z) < radius) each(t); },
  };
  let samples = 0;
  const dem = { at() { samples++; return 20.12; } };
  const walk = new Roots(trees, dem, {});
  function draw(roots, z) {
    samples = 0;
    roots.select({ x: 3, z, segments: [] }, water);
    const { instanceCount, attributes: { start } } = roots.mesh.geometry;
    return {
      samples, limbs: start.data.array.slice(0, instanceCount * start.data.stride),
      mask: roots.shared.uRoots.value.image.data, wood: roots.bank.segments,
    };
  }
  draw(walk, 0);
  const next = draw(walk, 12);
  const cold = draw(new Roots(trees, dem, {}), 12);
  assert.ok(cold.wood.length > 0);
  assert.deepEqual(next.limbs, cold.limbs);
  assert.deepEqual(next.mask, cold.mask);
  assert.deepEqual(next.wood, cold.wood);
  assert.ok(next.samples < cold.samples / 2, 'only the incoming tree needs its ground sampled');
});

test('a moving wave window updates only the changed index spans and reuses equal windows', () => {
  const water = creek();
  const river = waterMesh(water, {}, {}, {});
  const far = river.geometry.index;
  river.refine([12, 18]);
  const fine = river.children[0].geometry.attributes.pointA.data;
  const versions = [far.version, fine.version];
  river.refine([12, 18]);
  assert.deepEqual([far.version, fine.version], versions);
  far.clearUpdateRanges(); // previous draw completed
  river.refine([18, 24]);
  const updated = new Set(far.updateRanges.flatMap(({ start, count }) => Array.from({ length: count }, (_, i) => start + i)));
  assert.deepEqual(updated, new Set([12, 13, 14, 15, 16, 17, 24, 25, 26, 27, 28, 29]));
  river.refine([]);
  assert.deepEqual(far.array, water.index);
});
