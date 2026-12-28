import assert from 'node:assert/strict';
import test from 'node:test';
import { THREE, vec3 } from '../../internal/valley/web/js/gpu.js';
import { banks, creekLevel } from '../../internal/valley/web/js/ribbons.js';
import { stoneWaterline, Stones } from '../../internal/valley/web/js/stones.js';
import { buildStructures } from '../../internal/valley/web/js/structures.js';

test('water follows the seeded rock around both the high and low sides', () => {
  // East, south, west, north on a quarter-turned unit boulder. Allow for
  // the triangular faces between samples of the smooth deformed sphere.
  for (const [height, edge] of [
    [-0.27, [0.748, 0.841, 0.813, 1.036]],
    [0, [0.659, 0.846, 0.868, 1.153]],
    [0.27, [0.482, 0.707, 0.769, 1.137]],
  ]) {
    const line = stoneWaterline(1, height, 0.25);
    assert.ok(line instanceof Float32Array && line.length === 32);
    assert.ok(line.every((r) => r > 0 && r <= 1.36));
    edge.forEach((r, i) => assert.ok(Math.abs(line[8 * i] - r) < 0.038));
    assert.deepEqual(stoneWaterline(0.5, height / 2, 0.25), line.map((r) => r / 2));
  }
  assert.notDeepEqual(stoneWaterline(1, 0, 0.25), stoneWaterline(1, 0, 0.6));
  assert.equal(stoneWaterline(0.2, 0.24, 0.25), null);
  assert.equal(stoneWaterline(0.2, -0.24, 0.25), null);
});

// Straight surveyed creek running south. Hold the valley floor just above
// the water so the changing banks come entirely from the channel profile.
function reach(half, step = 8, fall = 0) {
  const p = [0, 0], heights = [100];
  for (let z = step; z <= 480; z += step) {
    p.push(0, -10 * step);
    heights.push(-10 * step * fall);
  }
  const features = {
    creeks: [{ w: half * 20, p, z: heights }],
    roads: [], bridges: [], ponds: [], buildings: [], fences: [], orchards: [], power: [],
  };
  const ground = banks(features, [], { at: (x, z) => 10.5 - z * fall });
  features.landmarks = { ground, made: new Set(), solids: [], footprints: [], roofs: [], decks: [], stones: [], lamps: [] };
  const rocks = [];
  for (const { stones } of buildStructures(features, {}).tiles) {
    for (let i = 0; i < stones.length; i += 6) {
      const [x, y, z, radius, level, seed] = stones.subarray(i, i + 6);
      const bed = ground(x, z).y;
      assert.ok(y <= bed && y + radius > bed, 'centres stay embedded in the bed');
      assert.ok(seed >= 0 && seed < 1);
      rocks.push({ x, y, z, radius, depth: level - bed, level });
    }
  }
  return rocks;
}

test('shallow riffles mix submerged cobbles and exposed boulders inside the channel', () => {
  for (const half of [1.6, 3.5, 8]) {
    const rocks = reach(half);
    assert.ok(rocks.length < 480 * 4, 'avoid filling the whole bed with geometry');
    const wet = rocks.filter((r) => r.depth > 0.03);
    assert.ok(wet.length > 0.35 * rocks.length);
    assert.ok(wet.some((r) => r.radius < 0.15 && r.y + r.radius < r.level));
    const channel = wet.filter((r) => Math.abs(r.x) < half * 0.7);
    assert.ok(channel.some((r) => r.radius > 0.42 && r.y + 0.6 * r.radius > r.level));
    assert.ok(channel.every((r) => r.radius < half * 0.42), 'leave a way past even in narrow creeks');
  }
});

test('stones gather in broken runs with stretches of clear water between them', () => {
  const rocks = reach(3.5);
  const bins = Array(48).fill(0);
  for (const r of rocks) if (Math.abs(r.x) < 1.75) bins[Math.floor(r.z / 10)]++;
  assert.ok(bins.filter((n) => n >= 5).length > 3);
  assert.ok(bins.filter((n) => n === 0).length > 5);
  assert.deepEqual(rocks, reach(3.5, 40), 'survey vertex spacing must not dictate the riffles');
  assert.deepEqual(reach(0.75), [], 'dry gullies have no water or riffles');
});

test('each cobble in a steep riffle carries the water level where it lies', () => {
  for (const { z, level } of reach(3.5, 8, 0.125)) {
    assert.ok(Math.abs(level - (10 - z * 0.125 + creekLevel(3.5))) < 0.001);
  }
});

test('only the nearest sun map draws stone shadows, including stones behind the camera', () => {
  const tile = (x, z, u, v) => ({ key: [x, z], stones: new Float32Array([u, 0, v, 1, 0, 0.3]) });
  const stones = new Stones([
    tile(-128, -128, -1, -12), tile(128, -128, 1, -12),
    tile(-128, 128, -1, 12), tile(128, 128, 27, 12), // last casts over the map edge
    tile(384, 128, 300, 12),
  ], {});
  const camera = new THREE.PerspectiveCamera(90, 1, 0.1, 1000);
  const view = new THREE.Frustum().setFromProjectionMatrix(camera.projectionMatrix);
  const light = { k: 0, radius: 26, right: vec3(1, 0, 0), up: vec3(0, 0, 1), a: 0, b: 0 };
  const { casters } = stones;
  stones.select(camera.position, 0, view, 500);
  assert.equal(stones.group.children.filter((m) => m.visible).length, 2);
  stones.cast(light);
  assert.ok(casters.visible);
  assert.equal(casters.geometry.instanceCount, 4);
  assert.equal(casters.geometry.attributes.position, stones.group.children[0].geometry.attributes.position);
  const buffer = casters.geometry.attributes.stone.data;
  const version = buffer.version;
  assert.deepEqual(Array.from(buffer.array.slice(0, 24)).filter((_, i) => i % 6 === 2), [-12, -12, 12, 12]);
  stones.select(camera.position, 500, view, 500);
  stones.cast({ k: 1 });
  assert.ok(!casters.visible);
  assert.equal(buffer.version, version);
  stones.cast({ ...light, a: -10 });
  assert.equal(casters.geometry.instanceCount, 3);
  assert.equal(casters.geometry.attributes.stone.data, buffer);
  stones.cast({ ...light, a: 500 });
  assert.ok(!casters.visible);
});
