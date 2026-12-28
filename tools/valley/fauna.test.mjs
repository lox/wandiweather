import assert from 'node:assert/strict';
import test from 'node:test';
import { THREE } from '../../internal/valley/web/js/gpu.js';
import { FaunaBatch } from '../../internal/valley/web/js/fauna.js';

test('small details and leaves reuse two draws, with finite bases at vertical limbs and no stale poses', () => {
  const scene = new THREE.Scene();
  const batch = new FaunaBatch(scene, {});
  const [body, feather] = scene.children;
  assert.equal(scene.children.length, 4);
  assert.equal(batch.pelt.visible, false);
  assert.equal(batch.skin.mesh.visible, false);
  const g = body.geometry;
  const buffer = g.attributes.start.data;
  const a = [-32, 351, 60], b = [-32, 352, 60], c = [-31, 351, 60];
  for (let i = 0; i < 80; i++) {
    batch.oval(a, b, 0.1, 0.11, 0x403020);
    batch.tri(a, b, c, 0x402010);
  }
  batch.oval(a, a, 0.12, 0.11, 0x123456);
  batch.flush();
  assert.equal(g.instanceCount, 80);
  assert.equal(feather.geometry.instanceCount, 80);
  assert.ok(buffer.array.every(Number.isFinite));
  assert.deepEqual(Array.from(buffer.array.subarray(0, 3)), a);
  assert.equal(buffer.updateRanges[0].count, 80 * buffer.stride);
  assert.ok(g.index.array.every(i => i < g.attributes.position.count));
  assert.ok(g.index.count <= 480);
  batch.oval(c, b, 0.1, 0.11, 0x403020);
  batch.flush();
  assert.equal(g.attributes.start.data, buffer);
  assert.equal(g.instanceCount, 1);
  assert.equal(feather.visible, false);
  batch.flush();
  assert.equal(body.visible, false);
});

test('wildlife works with audio off, leaves no geometry high above the paddock or when toggled off', async () => {
  const { Wildlife } = await import('../../internal/valley/web/js/wildlife.js');
  const viewer = { scene: new THREE.Scene(), dem: { at: () => 10 }, trees: { tiles: [], around() {} },
    camera: { position: { x: 75, y: 11.7, z: -309 } }, time: Date.UTC(2026, 11, 27), clearance: 1.7,
    habitat: { posts: () => [], reaches: () => [], cover: () => 1 } };
  const w = new Wildlife(viewer, {});
  const draw = (wildlife = true) => {
    w.update(0.016, { altitude: 5 }, { wildlife, rain: 0, gust: 3, wind: [0, 0], speed: 0, temp: 19 }, true);
    return viewer.scene.children.some(mesh => mesh.visible);
  };
  assert.ok(draw());
  assert.equal(draw(false), false);
  assert.ok(draw());
  viewer.camera.position.y = 300;
  assert.equal(draw(), false);
});

test('degenerate toes at the edge of the map are skipped at WebGL precision', () => {
  const scene = new THREE.Scene();
  const batch = new FaunaBatch(scene, {});
  batch.oval([5, 311, 8400], [5, 311, 8400.0001], 0.001, 0.001, 0xffffff);
  batch.flush();
  assert.equal(scene.children[0].visible, false);
});

test('curved sections form a single closed skin with smooth normals and no stale shadow indices', () => {
  const scene = new THREE.Scene();
  const batch = new FaunaBatch(scene, {});
  const ring = (z, size) => [[-4000, 321, z], [size, 0, 0], [0, size * 0.7, 0], 0x665544, 0xdac9af];
  batch.surface = 2;
  batch.loft([ring(0, 0.1), ring(0.1, 0.13), ring(0.2, 0.11)], 12);
  batch.flush();
  const { geometry: g } = batch.skin.mesh;
  const { position, normal, coat } = g.attributes;
  const indices = g.index.array.subarray(0, g.drawRange.count);
  const edges = new Map();
  assert.ok(indices.length >= 12 * 2 * 6);
  for (let i = 0; i < indices.length; i++) {
    const a = indices[i], b = indices[i % 3 === 2 ? i - 2 : i + 1];
    const edge = Math.min(a, b) + '-' + Math.max(a, b);
    edges.set(edge, (edges.get(edge) || 0) + 1);
    assert.ok(Math.abs(Math.hypot(normal.getX(a), normal.getY(a), normal.getZ(a)) - 1) < 1e-5);
    assert.ok(Math.abs(position.getX(a) + 4000) < 0.14);
  }
  assert.ok([...edges.values()].every(n => n === 2));
  assert.ok(coat.getX(9) > coat.getX(3), 'lighter underside');
  assert.ok(normal.getX(12) > 0.9);
  batch.flush();
  assert.equal(batch.skin.mesh.visible, false);
  assert.equal(g.drawRange.count, 0);
  assert.equal(batch.kangarooCount, 0);
});

test('guard hairs use the same skin and only the nearby kangaroo indices, never birds or distant mobs', async () => {
  const { Wildlife } = await import('../../internal/valley/web/js/wildlife.js');
  const viewer = { scene: new THREE.Scene(), dem: { at: () => 10 }, trees: { tiles: [], around() {} },
    camera: { position: { x: 75, y: 11.5, z: -305 } }, time: Date.UTC(2026, 11, 27), clearance: 1.5,
    habitat: { posts: () => [], reaches: () => [], cover: () => 1 } };
  const w = new Wildlife(viewer, {});
  const update = (wildlife = true) => w.update(0.016, { altitude: 5 }, { wildlife, rain: 0, gust: 3, wind: [0, 0], speed: 0, temp: 19 }, true);
  update();
  const { skin, pelt, kangarooCount } = w.batch;
  assert.ok(kangarooCount > 0 && pelt.visible);
  assert.equal(pelt.geometry.drawRange.count, kangarooCount);
  assert.equal(pelt.geometry.index, skin.mesh.geometry.index);
  assert.equal(pelt.geometry.attributes.position.data, skin.mesh.geometry.attributes.position.data);
  update(false);
  assert.ok(!pelt.visible && !w.batch.kangarooCount);
  viewer.camera.position.z -= 50;
  update();
  assert.ok(!pelt.visible && w.batch.kangarooCount);
});

test('a cupped section can turn up the edges and paint markings without a second overlapping skin', () => {
  const batch = new FaunaBatch(new THREE.Scene(), {});
  const ring = z => [[0, 0, z], [1, 0, 0], [0, 1, 0], 0x555555, 0x888888, 1,
    { cup: 0.6, tints: [0xffffff] }];
  batch.loft([ring(0), ring(1)], 8);
  const { position, coat } = batch.skin.mesh.geometry.attributes;
  assert.ok(Math.abs(position.getY(0) - 0.6) < 1e-6);
  assert.equal(position.getY(2), 1);
  assert.equal(position.getY(6), -1);
  assert.equal(coat.getX(0), 1);
  assert.ok(coat.getX(4) < 0.2);
});

test('grass parts only around the nearby mob and releases as the feet and tail leave it', async () => {
  const { Wildlife } = await import('../../internal/valley/web/js/wildlife.js');
  const { Meadow } = await import('../../internal/valley/web/js/meadow.js');
  const viewer = { scene: new THREE.Scene(), dem: { at: () => 10 }, trees: { tiles: [], around() {} },
    camera: { position: { x: 75, y: 11.5, z: -305 } }, time: Date.UTC(2026, 11, 27), clearance: 1.5,
    habitat: { posts: () => [], reaches: () => [], cover: () => 1 } };
  const w = new Wildlife(viewer, {});
  const meadow = new Meadow(w.grazing);
  const update = (wildlife = true) => w.update(0, { altitude: -1 },
    { wildlife, rain: 0, gust: 3, wind: [0, 0], speed: 0, temp: 19 }, true);
  update();
  const { uGrazerCount, uGrazers } = meadow.blades.uniforms;
  assert.equal(uGrazerCount.value, w.kangaroos.mobs[0].length);
  assert.equal(meadow.tufts.uniforms.uGrazers, uGrazers);
  assert.ok(uGrazers.value.every(Number.isFinite));
  const a = w.kangaroos.animals[0];
  const load = () => [5, 7, 9, 11].map(i => uGrazers.value[i]);
  assert.deepEqual(load(), [1, 1, 0, 0], 'standing on feet and tail');
  Object.assign(a, { alert: 0, bite: 1, brace: 1, footLift: 0.1 });
  update();
  assert.deepEqual(load().slice(0, 3), [0, 1, 1], 'weight on tail and forepaws');
  Object.assign(a, { brace: 0, footLift: 0 });
  update();
  assert.ok(load()[3] > 0.8, 'muzzle parts the grass');
  Object.assign(a, { alert: 1, running: 1, hop: 0.8 });
  update();
  assert.deepEqual(load(), [0, 0, 0, 0]);
  update(false);
  assert.equal(uGrazerCount.value, 0);
  w.reset();
  viewer.camera.position.z -= 50;
  update();
  assert.equal(uGrazerCount.value, 0);
});

test('a nearby kookaburra uses the shared hair draw for down, leaving the bill and toes bare', () => {
  const batch = new FaunaBatch(new THREE.Scene(), {});
  const ring = z => [[0, 0, z], [0.05, 0, 0], [0, 0.06, 0], 0xeeddbc];
  batch.surface = 1;
  batch.loft([ring(0), ring(0.02)], 8);
  const start = batch.skin.count;
  const breast = [ring(0.02), ring(0.04), ring(0.06)];
  breast[0][6] = { feathers: true };
  batch.loft(breast, 12);
  const count = batch.skin.count - start;
  batch.loft([ring(0.06), ring(0.08)], 8);
  batch.flush();
  assert.equal(batch.pelt.visible, true);
  assert.deepEqual(batch.pelt.geometry.drawRange, { start, count });
  assert.equal(batch.kangarooCount, 0);
  batch.flush();
  assert.equal(batch.pelt.visible, false);
});

test('the perch lens follows a nearby kookaburra and releases when hidden or out of sight', async () => {
  const { Wildlife } = await import('../../internal/valley/web/js/wildlife.js');
  const camera = new THREE.PerspectiveCamera(7, 1, 0.1, 100);
  const w = new Wildlife({ scene: new THREE.Scene(), camera, dem: { at: () => 0 } }, {});
  const bird = { x: 0, y: -0.13, z: -3.4, scale: 1, distance: 3.4, species: 'kookaburra' };
  w.birds.active = true;
  w.birds.flock = [bird];
  assert.equal(w.focus('kookaburra'), 3.4);
  assert.equal(w.focus(null), 0);
  bird.x = 0.9;
  assert.equal(w.focus('kookaburra'), 0);
  bird.x = 0;
  w.birds.active = false;
  assert.equal(w.focus('kookaburra'), 0);
});

test('combed feathers follow the head while the breast falls and the face stays clear', async () => {
  const { drawBird } = await import('../../internal/valley/web/js/plumage.js');
  const batch = new FaunaBatch(new THREE.Scene(), {});
  batch.surface = 1;
  const plumage = turn => {
    drawBird(batch, { species: 'kookaburra', x: 0, y: 0, z: 0, turn, distance: 4 });
    const { sweep, position, coat } = batch.skin.mesh.geometry.attributes;
    const patches = [];
    for (let i = 0; i < batch.skin.used; i++) {
      if (coat.getW(i) !== 3) continue;
      patches.push({ h: position.getY(i), x: sweep.getX(i), y: sweep.getY(i), z: sweep.getZ(i) });
    }
    batch.flush();
    return patches;
  };
  const first = plumage(0), second = plumage(Math.PI / 2);
  assert.ok(first.some(p => p.h < 0.15 && p.y < -0.003));
  const crown = first.findIndex(p => p.h > 0.24 && p.z > 0.005);
  assert.ok(crown > 0);
  assert.ok(Math.abs(first[crown].z + second[crown].x) < 0.00001);
  assert.ok(first.filter(p => p.h > 0.208 && p.h < 0.22).every(p => Math.hypot(p.x, p.y, p.z) < 0.002));
});
