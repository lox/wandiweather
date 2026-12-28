import assert from 'node:assert/strict';
import test from 'node:test';
import { Terrain } from '../../internal/valley/web/js/terrain.js';

function terrainWithHeight(at) {
  return Object.assign(Object.create(Terrain.prototype), { bounds: new Map(), dem: { at } });
}

test('travelling between fine terrain levels keeps each patch’s own height bounds', () => {
  const terrain = terrainWithHeight((x, z) => (x + z) / 4);
  // These two patches shared a cache key when the address assumed 32 m cells.
  const first = terrain.heightRange(512, 768, 8, -2);
  assert.equal(first[1], 371);
  assert.equal(terrain.heightRange(1040, 1536, 16, -1)[1], 701);
  assert.equal(terrain.heightRange(512, 768, 8, -2), first);
});

test('a deep creek cut remains inside the culling bounds as terrain subdivides', () => {
  const terrain = terrainWithHeight(() => 300);
  for (const level of [0, -1, -2]) {
    const [bottom] = terrain.heightRange(0, 0, 32 * 2 ** level, level);
    assert.ok(bottom <= 293, `creek bed culled at level ${level}`);
  }
});
