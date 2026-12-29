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

async function forest(t, { kind = 1, trees = [], plants = [], yards = [], cover, from = [x + 1024, z], ...changes } = {}) {
  const features = { creeks: [line(70)], bridges: [], roads: [], buildings: [], fences: [], power: [], orchards: [], kinds: ['path'], ...changes };
  features.landmarks = { plants, footprints: [], ground: banks(features, yards, { at: () => 302 }) };
  cover ??= { width: 103, kind: new Uint8Array(103 * 103).fill(kind) };
  // The visitor stands in the empty tile, so the creek's comes last and brings the raster.
  const manifest = { trees: { cols: 2, rows: 1 }, files: { 'trees/0-0.bin.gz': '/creek', 'trees/0-1.bin.gz': '/east' } };
  const served = { '/creek': survey(trees), '/east': survey([]) };
  t.mock.method(globalThis, 'fetch', async (address) => new Response(served[address], { status: served[address] ? 200 : 404 }));
  const visible = [];
  await unpackForest({ manifest, features, cover, from }, ({ x0, z0, data, starts, tall, raster }) => {
    for (let tile = 0; tile < 16; tile++) {
      for (let i = starts[tile]; i < starts[tile] + tall[tile]; i++) {
        const [px, pz, py, bits] = data.subarray(i * 4, i * 4 + 4);
        const form = (bits >> 8) & 15;
        if (form === FORM.openGum) continue; // survey and landmark fixtures
        const u = px / PACK.xs + PACK.x0, v = pz / PACK.zs + PACK.z0;
        assert.ok(Math.abs(py / PACK.ys + PACK.y0 - features.landmarks.ground(u, v).y) <= 0.011);
        if (form === FORM.tallGum) assert.ok(raster[Math.floor((v - z) / 4) * 2560 + Math.floor((u - PACK.x0) / 4)] > 0);
        assert.ok(u >= x0 && u < x0 + 1024 && v >= z0 && v < z0 + 1024);
        assert.equal(tile, Math.floor((u - x0) / 256) + 4 * Math.floor((v - z0) / 256));
        visible.push({ x: u, z: v, height: (bits & 255) / 4, tile, form });
      }
    }
  });
  return visible;
}

// Two kilometres of plantation ending at a harvested strip, crossing eight tree tiles.
function margin(outside = 6, inside = 7) {
  const width = 204;
  const kind = new Uint8Array(width * 100).fill(inside);
  kind.fill(outside, width * 51);
  return { width, kind };
}

test('regrowth tapers into the clearing in broken groups, independent of block arrival order', async t => {
  const options = { cover: margin(), creeks: [] };
  const first = await forest(t, options);
  const reversed = await forest(t, { ...options, from: [PACK.x0, z] });
  const byPlace = (a, b) => a.x - b.x || a.z - b.z;
  assert.deepEqual(first.sort(byPlace), reversed.sort(byPlace));
  assert.ok(first.length > 30 && first.length < 204 * 2, 'keep the fringe sparse enough for distant tree cards');
  assert.ok(first.some((p, i) => i && p.x - first[i - 1].x > 35));
  assert.ok(first.some(p => p.form === FORM.youngPine));
  assert.ok(first.some(p => p.form === FORM.shrub));
  assert.ok(first.every(p => p.height < 7 && p.z > z + 510 && p.z < z + 520));
  assert.ok(first.some(p => p.x < PACK.x0 + 1024) && first.some(p => p.x > PACK.x0 + 1024));
  assert.equal(new Set(first.map(p => [p.x, p.z].join())).size, first.length);
  const averageHeight = trees => trees.reduce((sum, p) => sum + p.height, 0) / trees.length;
  const inner = first.filter(p => p.z < z + 513), outer = first.filter(p => p.z > z + 517);
  assert.ok(averageHeight(inner) > averageHeight(outer) + 1, 'smaller regrowth farther into the clearing');
});

test('edge plants leave room for surveyed and hand-planted trees and each other', async t => {
  const options = { cover: margin(), creeks: [] };
  const edge = await forest(t, options);
  const trees = edge.filter(p => p.x < PACK.x0 + 1024);
  const plants = edge.filter(p => p.x >= PACK.x0 + 1024).map(p => [p.x, p.z, 8, FORM.openGum, 5, true]);
  assert.deepEqual(await forest(t, { ...options, trees, plants }), []);
  for (const [i, p] of edge.entries()) {
    assert.ok(edge.slice(0, i).every(q => Math.hypot(p.x - q.x, p.z - q.z) >= 2));
  }
});

test('saplings respect the wider clearance of tall trees, including across unloaded blocks', async t => {
  const options = { cover: margin(), creeks: [] };
  const edge = await forest(t, options);
  const border = PACK.x0 + 1024;
  const pine = edge.find(p => p.form === FORM.youngPine && p.x > PACK.x0 + 12 && p.x < border - 12);
  assert.ok(pine);
  const gumX = pine.x + 4;
  const plants = [[gumX, pine.z, 19, FORM.openGum, 5, true]];
  const planted = await forest(t, { ...options, plants });
  assert.ok(planted.every(p => Math.hypot(p.x - gumX, p.z - pine.z) >= 6));
  assert.ok(edge.every(p => Math.abs(p.x - border) > 6));
  assert.ok(edge.some((p, i) => edge.slice(0, i).some(q => Math.hypot(p.x - q.x, p.z - q.z) < 6)));
});

test('dense stands still leave room for regrowth in the first harvested cell', async t => {
  const plants = Array.from({ length: 510 }, (_, i) => [PACK.x0 + 4 * i, z + 509.5, 19, FORM.openGum, 5, true]);
  const edge = await forest(t, { cover: margin(), creeks: [], plants });
  assert.ok(edge.some(p => p.form === FORM.youngPine && p.z > z + 517));
  assert.ok(edge.every(p => p.z >= z + 516 && p.z < z + 520));
});

test('forest margins respect land use, roads, water and the outside of the cover map', async t => {
  const grow = cover => forest(t, { cover, creeks: [] });
  for (const land of [2, 3, 4, 5, 7, 8, 9, 10, 11, 13, 14]) assert.deepEqual(await grow(margin(land)), []);
  const scrub = await grow(margin(12, 9));
  assert.ok(scrub.some(p => p.form === FORM.wattle));
  assert.ok(scrub.every(p => p.form !== FORM.youngPine));
  const grass = await grow(margin(1, 8));
  assert.ok(grass.length > 0 && grass.length < scrub.length);
  assert.ok(grass.every(p => p.form === FORM.shrub && p.z < z + 513));
  // Centre the five-metre power easement on the full ten-metre cover cell.
  const across = { p: [PACK.x0 * 10, -(z + 515) * 10, 20400, 0], z: [3000, 0], w: 140 };
  assert.deepEqual(await forest(t, { cover: margin(), roads: [across], creeks: [] }), []);
  assert.deepEqual(await forest(t, { cover: margin(), creeks: [across] }), []);
  assert.deepEqual(await forest(t, { cover: margin(), creeks: [], power: [across] }), []);
  const yard = { ring: [PACK.x0, z + 510, PACK.x0 + 2040, z + 510, PACK.x0 + 2040, z + 520, PACK.x0, z + 520], soft: 1 };
  assert.deepEqual(await forest(t, { cover: margin(), creeks: [], yards: [yard] }), []);
  const bounds = margin(2, 2);
  for (let i = 0; i < bounds.kind.length; i += bounds.width) {
    bounds.kind[i] = 6;
    bounds.kind[i + bounds.width - 1] = 7;
  }
  assert.deepEqual(await grow(bounds), []);
});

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
