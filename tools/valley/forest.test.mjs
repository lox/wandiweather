import assert from 'node:assert/strict';
import test from 'node:test';
import { gzipSync } from 'node:zlib';
import { FORM, PACK, unpackForest } from '../../internal/valley/web/js/forest.js';
import { banks } from '../../internal/valley/web/js/ribbons.js';

// A kilometre of creek, with a tree tile boundary between the banks.
const x = PACK.x0 + 512, z = PACK.z0;
const line = (w, dx = 0) => ({ w, p: [(x + dx) * 10, -z * 10, 0, -10000], z: [3000, 0] });
const survey = (trees) => {
  const counts = new Uint32Array(16);
  const data = new Uint8Array(64 + trees.length * 4);
  trees.sort((a, b) => a.tile - b.tile).forEach((tree, i) => {
    counts[tree.tile]++;
    data[64 + i] = Math.floor(tree.x - PACK.x0) % 256;
    data[64 + trees.length + i] = Math.floor(tree.z - PACK.z0) % 256;
    data[64 + 2 * trees.length + i] = 80;
    data[64 + 3 * trees.length + i] = FORM.openGum;
  });
  data.set(new Uint8Array(counts.buffer));
  return gzipSync(data);
};

async function forest(t, { kind = 1, trees = [], plants = [], yards = [], ...changes } = {}) {
  const features = { creeks: [line(70)], bridges: [], roads: [], buildings: [], fences: [], power: [], orchards: [], kinds: ['path'], ...changes };
  features.landmarks = { plants, footprints: [], ground: banks(features, yards, { at: () => 302 }) };
  const cover = { width: 103, kind: new Uint8Array(103 * 103).fill(kind) };
  // The visitor stands in the empty tile, so the creek's comes last and brings the raster.
  const manifest = { trees: { cols: 2, rows: 1 }, files: { 'trees/0-0.bin.gz': '/creek', 'trees/0-1.bin.gz': '/east' } };
  const served = { '/creek': survey(trees), '/east': survey([]) };
  t.mock.method(globalThis, 'fetch', async (address) => new Response(served[address], { status: served[address] ? 200 : 404 }));
  const gums = [];
  await unpackForest({ manifest, features, cover, from: [x + 1024, z] }, ({ data, starts, tall, raster }) => {
    for (let tile = 0; tile < 16; tile++) {
      for (let i = starts[tile]; i < starts[tile] + tall[tile]; i++) {
        const [px, pz, py, bits] = data.subarray(i * 4, i * 4 + 4);
        if (((bits >> 8) & 15) !== FORM.tallGum) continue;
        const u = px / PACK.xs + PACK.x0, v = pz / PACK.zs + PACK.z0;
        assert.ok(Math.abs(py / PACK.ys + PACK.y0 - features.landmarks.ground(u, v).y) <= 0.011);
        assert.ok(raster[Math.floor((v - z) / 4) * 2560 + Math.floor((u - PACK.x0) / 4)] > 0);
        gums.push({ x: u, z: v, height: (bits & 255) / 4, tile });
      }
    }
  });
  return gums;
}

test('tall creek gums grow in broken stands on both banks, with varied crowns above the channel', async (t) => {
  const gums = await forest(t);
  assert.ok(gums.length > 25 && gums.length < 160);
  assert.deepEqual(gums, await forest(t));
  assert.ok(new Set(gums.map((g) => g.height)).size > 10);
  for (const side of [-1, 1]) {
    const bank = gums.filter((g) => Math.sign(g.x - x) === side).sort((a, b) => a.z - b.z);
    assert.ok(bank.some((g, i) => i && g.z - bank[i - 1].z > 35));
    for (const [i, g] of bank.entries()) {
      assert.ok(Math.abs(g.x - x) >= 4 && Math.abs(g.x - x) < 7);
      assert.ok(g.height >= 14 && g.height <= 30);
      if (i) assert.ok(Math.hypot(g.x - bank[i - 1].x, g.z - bank[i - 1].z) >= 5);
    }
  }
});

test('surveyed and hand-planted trees take precedence over creek planting', async (t) => {
  const gums = await forest(t);
  const trees = gums.filter((_, i) => i % 2);
  const plants = gums.filter((_, i) => !(i % 2)).map((g) => [g.x, g.z, 18, FORM.openGum, 5, true]);
  assert.deepEqual(await forest(t, { trees, plants }), []);
});

test('leave dry gullies, gardens, crops, buildings, roads, bridges and yards clear', async (t) => {
  for (const kind of [2, 3, 4, 7, 13, 14]) assert.deepEqual(await forest(t, { kind }), []);
  assert.deepEqual(await forest(t, { creeks: [line(15)] }), []);
  const roads = [line(48, 6), line(48, -6)];
  assert.deepEqual(await forest(t, { roads }), []);
  assert.deepEqual(await forest(t, { bridges: roads }), []);
  assert.deepEqual(await forest(t, { power: roads }), []);
  const fences = [4, 5, 6, 7].flatMap((d) => [line(0, d), line(0, -d)]);
  assert.deepEqual(await forest(t, { fences }), []);
  const buildings = [{ r: [[x * 10, -(z + 500) * 10, 220, 10200, 0]] }];
  assert.deepEqual(await forest(t, { buildings }), []);
  const yards = [{ ring: [x - 10, z, x + 10, z, x + 10, z + 1000, x - 10, z + 1000], soft: 1 }];
  assert.deepEqual(await forest(t, { yards }), []);
});
