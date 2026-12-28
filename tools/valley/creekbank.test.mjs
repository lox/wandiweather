import assert from 'node:assert/strict';
import test from 'node:test';
import { THREE } from '../../internal/valley/web/js/gpu.js';
import { Meadow } from '../../internal/valley/web/js/meadow.js';
import { creekBanks } from '../../internal/valley/web/js/creekbank.js';
import { creekBed, creekLevel } from '../../internal/valley/web/js/ribbons.js';

function water() {
  const data = [], index = [];
  for (const start of [0, 180]) {
    const first = data.length / 7;
    for (const z of [start, start + 8]) {
      for (const sign of [1, -1]) data.push(sign * 3.8, 42, z, sign * 3.8, z, 3, 0.5);
    }
    index.push(first, first + 1, first + 2, first + 1, first + 3, first + 2);
  }
  for (const x of [0, 1, 2]) data.push(x, 42, 4, 0, 0, 1, -1);
  index.push(8, 9, 10);
  return { data: new Float32Array(data), index: new Uint32Array(index) };
}

function longCreek(bend) {
  const data = [], index = [], bar = [];
  for (let z = 0; z <= 640; z += 8) {
    const first = data.length / 7;
    for (const sign of [1, -1]) {
      data.push(sign * 3.8, 42, z, sign * 3.8, z, 3, 0.5);
      bar.push(bend);
    }
    if (z) index.push(first - 2, first - 1, first, first - 1, first + 1, first);
  }
  return { data: new Float32Array(data), index: new Uint32Array(index), bar: new Float32Array(bar) };
}

test('a long creek has substantial clearings opposite dense thickets on either bank', () => {
  const { plants } = creekBanks(longCreek(0), 0, 320, 400);
  const left = new Uint16Array(40), right = new Uint16Array(40);
  for (let i = 0; i < plants.length; i += 8) {
    const bank = plants[i] > 0 ? left : right;
    bank[Math.floor(plants[i + 2] / 16)]++;
  }
  // Fewer than one root per two metres, with at least three per metre opposite.
  assert.ok(left.some((n, i) => n < 8 && right[i] >= 48));
  assert.ok(right.some((n, i) => n < 8 && left[i] >= 48));
});

test('on a tight bend the bar stays open and the opposite bank grows right to the edge', () => {
  for (const bend of [1.65, -1.65]) {
    const { plants } = creekBanks(longCreek(bend), 0, 320, 400);
    let open = 0, wooded = 0, behind = 0;
    for (let i = 0; i < plants.length; i += 8) {
      const x = plants[i];
      if (Math.abs(x) > 4.2) {
        if (x * bend > 0) behind++;
        continue;
      }
      if (x * bend > 0) open++;
      else wooded++;
    }
    assert.ok(wooded > 640);
    assert.ok(open < 0.1 * wooded);
    assert.ok(behind > 320, 'shrub pockets remain behind the open gravel');
  }
});

test('roots follow both dry edges, facing the water, leaving gaps between creeks and ignoring ponds', () => {
  const { plants } = creekBanks(water(), 0, 0, 45);
  const sides = new Set();
  for (let i = 0; i < plants.length; i += 8) {
    const [x, y, z, seed, nx, nz] = plants.slice(i, i + 6);
    assert.ok(Math.abs(x) > 3 && Math.abs(x) < 6);
    assert.equal(y, 42);
    assert.ok(z >= 0 && z <= 8);
    assert.ok(seed >= 0 && seed < 1);
    assert.equal(nx, -Math.sign(x));
    assert.ok(nz === 0);
    sides.add(Math.sign(x));
  }
  assert.equal(sides.size, 2);
  assert.deepEqual(creekBanks(water(), 0, 90, 45), { plants: [], limbs: [], obstacles: [] });
});

test('wet tips of fallen trunks and both ends of immersed sticks anchor water disturbances', () => {
  const { limbs, obstacles } = creekBanks(longCreek(0), 0, 320, 400);
  let wet = 0, sticks = 0, trunks = 0;
  for (let i = 0; i < limbs.length; i += 8) {
    const [x, level, z, , tipX, tipZ, radius, immersed] = limbs.slice(i, i + 8);
    if (immersed < 0) continue;
    assert.ok(Math.abs(tipX) < 3 && radius > 0);
    assert.equal(level, 42);
    assert.deepEqual(obstacles.slice(wet, wet + 4), [tipX, tipZ, radius * 0.42, level]);
    wet += 4;
    if (immersed) {
      assert.ok(Math.abs(x) < 3);
      assert.deepEqual(obstacles.slice(wet, wet + 4), [x, z, radius, level]);
      wet += 4;
      sticks++;
    } else if (radius > 0.12 && Math.abs(x - tipX) > 4) trunks++;
  }
  assert.ok(sticks > 0 && trunks > 0);
  assert.equal(wet, obstacles.length);
});

test('driftwood collects on exposed bars without disturbing the water', () => {
  for (const bend of [-1.65, 1.65]) {
    const { limbs, obstacles } = creekBanks(longCreek(bend), 0, 320, 400);
    const aboveWater = (x, z) => creekBed({ half: 3, across: x, bend }, x, z) - creekLevel(3);
    const debris = [];
    let contacts = 0;
    for (let i = 0; i < limbs.length; i += 8) {
      const [x, , z, , tipX, tipZ, , kind] = limbs.slice(i, i + 8);
      if (kind >= 0) {
        contacts += kind ? 2 : 1;
        continue;
      }
      const len = Math.hypot(tipX - x, tipZ - z);
      assert.ok(len >= 0.2 && len <= 1);
      assert.ok(x * bend > 0 && aboveWater(x, z) > 0 && aboveWater(tipX, tipZ) > 0);
      debris.push([x, z]);
    }
    assert.ok(debris.length > 0);
    assert.ok(debris.some(([x, z]) => debris.filter(([u, v]) => Math.hypot(u - x, v - z) < 1).length >= 3));
    assert.equal(obstacles.length, contacts * 4);
    for (let i = 0; i < obstacles.length; i += 4) assert.ok(aboveWater(obstacles[i], obstacles[i + 1]) < 0);
  }
});

test('a snag follows the water level at both ends of a sloping reach', () => {
  const water = longCreek(0);
  for (let i = 0; i < water.data.length; i += 7) water.data[i + 1] -= 0.025 * water.data[i + 2];
  const { obstacles } = creekBanks(water, 0, 320, 200);
  assert.ok(obstacles.length > 0);
  for (let i = 0; i < obstacles.length; i += 4) {
    assert.ok(Math.abs(obstacles[i + 3] - (42 - 0.025 * obstacles[i + 1])) < 0.0001);
  }
});

test('the creek carries no stale wakes after leaving the visible wood behind', () => {
  const meadow = new Meadow({}, longCreek(0));
  const select = (h) => meadow.select(h, 500, new THREE.Matrix4(), 720);
  const eye = meadow.plants.uniforms.uCamera.value;
  eye.set(0, 42, 320);
  select(2);
  const wet = meadow.bankEye.obstacles;
  assert.ok(wet.length > 0);
  select(31);
  assert.equal(meadow.bankEye, null);
  select(2);
  assert.deepEqual(meadow.bankEye.obstacles, wet);
  eye.set(600, 42, 320);
  select(2);
  assert.equal(meadow.bankEye.obstacles.length, 0);
  eye.set(0, 0, 0);
});

test('moving the eye over a reach leaves its vegetation in place', () => {
  assert.deepEqual(creekBanks(water(), 0, 0, 45), creekBanks(water(), -6, 12, 45));
  const upstream = creekBanks(water(), 0, 0, 45);
  const downstream = creekBanks(water(), 0, 180, 45);
  assert.deepEqual(creekBanks(water(), 0, 90, 140).plants, [...upstream.plants, ...downstream.plants]);
});

test('the upload window cuts across long reaches without moving the retained plants', () => {
  const full = creekBanks(water(), 0, 0, 45).plants;
  const close = creekBanks(water(), 0, 0, 7).plants;
  const inside = [];
  for (let i = 0; i < full.length; i += 8) {
    if (Math.hypot(full[i], full[i + 2]) <= 7) inside.push(...full.slice(i, i + 8));
  }
  assert.ok(inside.length > 0 && inside.length < full.length);
  assert.deepEqual(close, inside);
});

test('only nearby banks draw, and turning in place reuses their instance data', () => {
  const meadow = new Meadow({}, water());
  const view = new THREE.Matrix4();
  meadow.select(1.8, 500, view, 720);
  const { mesh } = meadow.plants;
  assert.ok(mesh.visible);
  assert.equal(mesh.geometry.instanceCount, creekBanks(water(), 0, 0, 45).plants.length / 8);
  const buffer = mesh.geometry.attributes.root.data;
  const version = buffer.version;
  meadow.select(1.8, 500, view.makeRotationY(2), 720);
  assert.equal(mesh.geometry.attributes.root.data.version, version);
  meadow.select(100, 500, view, 720);
  assert.ok(!mesh.visible);
});

test('only nearby creek vegetation casts into the first shadow map', () => {
  const meadow = new Meadow({}, water());
  const view = new THREE.Matrix4();
  const eye = meadow.plants.uniforms.uCamera.value;
  eye.set(0, 42, 0);
  meadow.select(2, 800, view, 1000);
  meadow.cast({ k: 0 });
  assert.ok(meadow.casters.visible);
  assert.equal(meadow.casters.children[0].geometry, meadow.plants.mesh.geometry);
  meadow.cast({ k: 1 });
  assert.equal(meadow.casters.visible, false);
  eye.x = 300;
  meadow.select(2, 800, view, 1000);
  meadow.cast({ k: 0 });
  assert.equal(meadow.casters.visible, false);
  eye.set(0, 0, 0);
});

test('ascending past the bank plants invalidates their shadows, and descending restores them', () => {
  const meadow = new Meadow({}, water());
  const view = new THREE.Matrix4();
  const select = (height) => meadow.select(height, 500, view, 720);
  const eye = meadow.plants.uniforms.uCamera.value;
  eye.set(0, 42, 0);
  assert.equal(select(29), true);
  assert.equal(select(29), false);
  assert.equal(select(31), true);
  assert.equal(select(31), false);
  assert.equal(select(29), true);
  meadow.setDetail(0.5);
  assert.equal(select(29), true);
  eye.set(0, 0, 0);
});
