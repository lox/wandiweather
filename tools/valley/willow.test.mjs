import assert from 'node:assert/strict';
import test from 'node:test';
import { gzipSync } from 'node:zlib';
import { FORM, PACK, unpackForest } from '../../internal/valley/web/js/forest.js';
import { growTrees } from '../../internal/valley/web/js/grow.js';
import { banks } from '../../internal/valley/web/js/ribbons.js';

// Three parallel stands of identical surveyed trees. Only the first faces
// the running channel. Keep one distant and one beside a dry gully.
async function stand(t, { kind = 10, form = FORM.broadleaf, level = 360 } = {}) {
  const creek = (x, w) => ({ p: [(PACK.x0 + x) * 10, -PACK.z0 * 10, 0, -2560], z: [level * 10, 0], w });
  const features = { creeks: [creek(40, 70), creek(190, 8)], bridges: [], roads: [], buildings: [], power: [], fences: [], orchards: [] };
  features.landmarks = { plants: [], footprints: [], ground: banks(features, [], { at: () => level + 1 }) };
  const trees = [45, 90, 192].flatMap(x => Array.from({ length: 30 }, (_, i) => [x, 8 + i * 8, 48, form | (7 << 4)]));
  const tile = new Uint8Array(64 + 4 * trees.length);
  tile[0] = trees.length;
  for (let i = 0; i < 4; i++) tile.set(trees.map(tree => tree[i]), 64 + i * trees.length);
  const manifest = { trees: { cols: 1, rows: 1 }, files: { 'trees/0-0.bin.gz': '/stand' } };
  t.mock.method(globalThis, 'fetch', async () => new Response(gzipSync(tile)));
  const cover = { width: 103, kind: new Uint8Array(103 * 103).fill(kind) };
  const found = [];
  await unpackForest({ manifest, features, cover, from: [0, 0] }, ({ data }) => {
    for (let i = 0; i < data.length; i += 4) {
      const bits = data[i + 3];
      if ((bits >> 8 & 15) === FORM.willow) found.push({ x: data[i] / PACK.xs, z: data[i + 1] / PACK.zs, h: bits & 255, ratio: bits >> 12 });
    }
  });
  return found;
}

test('some lowland waterside broadleaf crowns weep, keeping the surveyed height and spread', async (t) => {
  const trees = await stand(t);
  assert.ok(trees.length && trees.length < 15);
  assert.deepEqual(trees, await stand(t));
  for (const tree of trees) {
    assert.ok(tree.x >= 45 && tree.x <= 46);
    assert.equal(tree.h, 48);
    assert.equal(tree.ratio, 7);
  }
  assert.deepEqual(await stand(t, { form: FORM.tallGum }), []);
  assert.deepEqual(await stand(t, { kind: 2 }), []); // gardens
  assert.deepEqual(await stand(t, { level: 850 }), []);
});

test('both tree meshes carry downward sprays below the outer branches, clear of the ground', () => {
  const shapes = growTrees();
  assert.ok(shapes.length <= 32, 'tree picture atlas capacity');
  const tree = shapes.find(s => s.form === FORM.willow);
  assert.ok(tree);
  for (const { position, bend, coord } of tree.lods) {
    let low = 0;
    for (let i = 0; i < bend.length / 4; i++) {
      if (bend[4 * i + 2] < 128) continue;
      const [x, y, z] = position.subarray(3 * i, 3 * i + 3);
      assert.ok(y > 0);
      if (Math.hypot(x, z) > tree.radius / 2 && y < tree.height / 4 && coord[3 * i + 1] === 1) {
        assert.ok(bend[4 * i + 1] > 180, 'the hanging tip moves in wind');
        low++;
      }
    }
    assert.ok(low > 20, 'the skirt of the crown disappears');
  }
});
