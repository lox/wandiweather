import assert from 'node:assert/strict';
import test from 'node:test';
import { THREE, vec3 } from '../../internal/valley/web/js/gpu.js';
import { banks } from '../../internal/valley/web/js/ribbons.js';
import { Stones } from '../../internal/valley/web/js/stones.js';
import { buildStructures } from '../../internal/valley/web/js/structures.js';

// Start with a straight channel on level ground. The bed profile alone
// decides where the dry bar trades banks.
function pebbles(width, restrict = false) {
  const features = {
    creeks: [{ w: width * 10, p: [0, 0, 0, -4800], z: [100, 0] }],
    roads: [], bridges: [], ponds: [], buildings: [], fences: [], orchards: [], power: [],
  };
  const bank = banks(features, [], { at: () => 10.5 });
  const ground = (x, z) => restrict ? { ...bank(x, z), road: z < 120 ? 0 : Infinity, yard: z >= 360 } : bank(x, z);
  features.landmarks = { ground, made: new Set(), solids: [], footprints: [], roofs: [], decks: [], stones: [], lamps: [] };
  const fine = [];
  for (const { stones } of buildStructures(features, {}).tiles) {
    for (let i = 0; i < stones.length; i += 6) {
      const [x, y, z, radius, water] = stones.subarray(i, i + 6);
      if (radius >= 0.05) continue;
      assert.ok(Math.abs(x) < width / 2, 'inside the surveyed bank');
      assert.ok(y > water + radius * 0.4, 'above the current');
      const bed = ground(x, z).y;
      assert.ok(y < bed && y + radius > bed, 'embedded in the gravel');
      fine.push([x, z]);
    }
  }
  // Removing the first visible rock can change the order tiles are built.
  return fine.sort(([x, z], [u, v]) => z - v || x - u);
}

test('small pebbles fill pockets on exposed bars, clear of roads, yards and the current', () => {
  for (const width of [3.2, 7, 16]) {
    const all = pebbles(width);
    for (const side of [-1, 1]) {
      const same = all.filter(([x]) => Math.sign(x) === side);
      assert.ok(same.some(([x, z]) => same.filter(([u, v]) => Math.hypot(x - u, z - v) < 0.5).length >= 4),
        'a handful of pebbles together on each bank');
    }
    assert.deepEqual(pebbles(width, true), all.filter(([, z]) => z >= 120 && z < 360));
  }
  assert.deepEqual(pebbles(1.5), []);
});

test('close gravel disappears at flying height while large stones remain', () => {
  const tiles = [{ key: [128, -128], stones: new Float32Array([0, 0, -8, 0.036, -0.1, 0.2, 0, 0, -42, 0.037, -0.2, 0.4, 0, 0, -43, 0.55, 0, 0.1]) }];
  const stones = new Stones(tiles, {});
  const view = new THREE.Frustum().setFromProjectionMatrix(new THREE.PerspectiveCamera(90, 1, 0.1, 1000).projectionMatrix);
  const drawn = (height) => {
    stones.select(vec3(0, height, 0), height, view, 640);
    return stones.group.children.reduce((n, mesh) => n + (mesh.visible ? mesh.geometry.instanceCount : 0), 0);
  };
  assert.equal(drawn(0), 2);
  assert.equal(drawn(32), 1);
});
