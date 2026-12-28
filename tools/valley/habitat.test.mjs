import assert from 'node:assert/strict';
import test from 'node:test';
import { Habitat } from '../../internal/valley/web/js/habitat.js';
import { buildStructures } from '../../internal/valley/web/js/structures.js';

function site() {
  return {
    current: { water: { data: [], index: [] } },
    ground: { canopy: { image: { data: null, width: 2560, height: 4480 } } }, // released after GPU upload
    trees: { around() {}, shapes: [{ radius: 3 }] },
    dem: { at: () => 20 }, footprints: [], roofs: [], verandas: [],
  };
}

// The viewer passes pairs of banks and two triangles per reach.
function creek(viewer, half, points) {
  const { data, index } = viewer.current.water;
  for (const [j, [x, z, speed]] of points.entries()) {
    const i = data.length / 7;
    if (j) index.push(i - 2, i - 1, i, i - 1, i + 1, i);
    for (const d of [half + 0.8, -half - 0.8]) data.push(x + d, 20, z, d, 0, half, speed);
  }
}

test('fast water carries beyond the bank, but ponds and high flyovers stay quiet', () => {
  const viewer = site();
  creek(viewer, 6, [[0, -96, 2], [0, 96, 2]]);
  creek(viewer, 6, [[300, -96, -1], [300, 96, -1]]);
  const habitat = new Habitat(viewer);
  const near = habitat.sample(6, 22, 0), far = habitat.sample(-60, 22, 0);
  assert.ok(near.riffle.gain > near.pool.gain);
  assert.ok(near.riffle.gain <= 1 && near.riffle.gain > far.riffle.gain && far.riffle.gain > 0.05);
  assert.ok(Math.abs(near.riffle.x) < 1e-6 && Math.abs(far.riffle.x) < 1e-6);
  assert.ok(Math.abs(far.riffle.y - 20) < 1e-6);
  for (const s of [habitat.sample(300, 22, 0), habitat.sample(6, 200, 0)]) {
    assert.equal(s.riffle.gain, 0);
    assert.equal(s.riffle.distance, Infinity);
    assert.equal(s.pool.gain, 0);
  }
});

test('a bend gives pools and riffles distinct bearings without jumping at reach or grid boundaries', () => {
  const viewer = site();
  creek(viewer, 3, [[-56, 0, 0.3], [-8, 0, 0.3], [0, 0, 1], [0, 8, 2], [0, 56, 2]]);
  const habitat = new Habitat(viewer);
  const west = habitat.sample(-0.001, 21.5, -0.001), east = habitat.sample(0.001, 21.5, 0.001);
  assert.ok(west.pool.x < west.riffle.x - 1 && west.riffle.z > west.pool.z + 1);
  for (const k of ['riffle', 'pool']) {
    assert.ok(Math.hypot(east[k].x - west[k].x, east[k].z - west[k].z) < 0.01);
    assert.ok(Math.abs(west[k].gain - east[k].gain) < 0.001);
  }
  const upstream = habitat.sample(-24, 22, -3);
  assert.ok(upstream.pool.gain > upstream.riffle.gain);
});

test('the same water on a finer survey stays equally loud, and a broad creek carries further', () => {
  function gain(step, width) {
    const viewer = site();
    creek(viewer, width, Array.from({ length: 1 + 128 / step }, (_, i) => [0, i * step - 64, 1.6]));
    return new Habitat(viewer).sample(35, 22, 7).riffle.gain;
  }
  assert.ok(Math.abs(gain(8, 4) - gain(1, 4)) < 0.001);
  assert.ok(gain(8, 8) > gain(8, 1.5));
});

test('rustling follows the loaded canopy, fading in open ground and above the crowns', () => {
  const viewer = site(), habitat = new Habitat(viewer);
  const x = 0, z = 0;
  assert.equal(habitat.sample(x, 22, z).canopy.gain, 0);
  viewer.trees.around = (x0, z0, r, each) => {
    for (let i = 4; i < 70; i += 8) for (let j = -24; j <= 24; j += 8) {
      if (Math.abs(x0 - i) <= r && Math.abs(z0 - j) <= r) each({ x: i, z: j, y: 20, height: 18, wide: 1, shape: 0 });
    }
  };
  const { canopy } = habitat.sample(x, 22, z);
  assert.ok(canopy.gain > 0.1 && canopy.gain < habitat.sample(x + 32, 22, z).canopy.gain);
  assert.ok(canopy.x > x && canopy.y > 22 && canopy.y <= 38.01);
  assert.equal(habitat.sample(x - 48, 22, z).canopy.gain, 0);
  assert.equal(habitat.sample(x, 160, z).canopy.gain, 0);
});

test('rain follows rotated building footprints and the actual pitch of open shelter roofs', () => {
  const viewer = site();
  viewer.footprints.push(0, 0, 8, 2, Math.PI / 2, 25);
  viewer.roofs.push(100, 24, -4, 108, 28, -4, 108, 28, 4, 100, 24, 4);
  viewer.roofs.push(-130, 24, 0, -120, 24, 0, -130, 24, 10, -130, 24, 10);
  const habitat = new Habitat(viewer);
  assert.equal(habitat.sample(0, 22, 7).sheltered, true);
  const beside = habitat.sample(7, 22, 0);
  assert.equal(beside.sheltered, false);
  assert.ok(beside.roof.x < 2.01 && beside.roof.gain > 0);
  assert.equal(habitat.sample(103, 25, 0).sheltered, true);
  assert.equal(habitat.sample(103, 26, 0).sheltered, false);
  assert.equal(habitat.sample(101, 25, 0).sheltered, false);
  assert.equal(habitat.sample(99, 22, 0).sheltered, false);
  assert.equal(habitat.sample(104, 90, 0).roof.gain, 0);
  assert.equal(habitat.sample(-127, 22, 3).sheltered, true);
  assert.equal(habitat.sample(-127, 22, 8).sheltered, false);
});

test('an ordinary house shelters its veranda right up to the rendered eave', () => {
  const viewer = site();
  const structures = buildStructures({
    buildings: [{ r: [[10, 0, 120, 80, 0]], d: 0, h: 40, l: 80, f: Math.PI / 2, n: -1, c: 'house' }],
    creeks: [], roads: [], bridges: [], ponds: [], fences: [], orchards: [], power: [],
    landmarks: { made: new Set(), solids: [], footprints: [], roofs: [], decks: [], stones: [], lamps: [] },
  }, viewer.dem);
  const { position } = structures.solids[0];
  const edge = Math.min(...position.filter((_, i) => i % 3 === 2));
  assert.ok(edge < -5.8, 'the veranda extends past the front wall at z = -4');
  assert.equal(structures.roofs.length, 0, 'landmark label occlusion is unchanged');
  const habitat = new Habitat({ ...viewer, ...structures });
  assert.equal(habitat.sample(1, 22, 0).sheltered, true);
  assert.equal(habitat.sample(1, 22, edge + 0.02).sheltered, true);
  assert.equal(habitat.sample(1, 22, edge - 0.02).sheltered, false);
  assert.equal(habitat.sample(1, 22.65, edge + 0.02).sheltered, false);
  assert.equal(habitat.sample(1, 22.65, -4.6).sheltered, true);
});

test('wildlife keeps the cover classes, wooden post tops and connected water after GPU upload', () => {
  const viewer = site();
  viewer.manifest = { cover: { x0: -10, y1: 20, cell: 10, width: 2, height: 2 } };
  const map = Uint8Array.of(8, 0, 0, 0, 1, 0, 0, 0, 10, 0, 0, 0, 13, 0, 0, 0);
  const posts = Float32Array.of(-2, 20, 4, 0.125, 0, 21, 4, 1.115, 9, 15, 8, 0.125);
  creek(viewer, 4, [[0, -16, 0.8], [0, -6, 1.2], [0, 2, 1.1]]);
  viewer.current.water.bar = [-1, -1, 0.4, 0.4, 0.7, 0.7];
  const habitat = new Habitat(viewer, map, [{ posts }]);
  map.fill(0);
  posts.fill(0);
  assert.equal(habitat.cover(-10, -20), 8);
  assert.equal(habitat.cover(2, -15), 1);
  assert.equal(habitat.cover(10, -15), 0);
  assert.equal(habitat.cover(-0.5, -5), 10);
  assert.equal(habitat.cover(0, 0), 0);
  assert.deepEqual(habitat.posts(0, 4, 5), [{ x: -2, y: 21.25, z: 4 }]);
  const [a, b] = habitat.reaches(0, -5);
  assert.equal(a.bend, -1);
  assert.equal(a.endBend, b.bend);
  assert.equal(b.endBend, 0.7);
  assert.deepEqual(habitat.reaches(1000, 0), []);
});
