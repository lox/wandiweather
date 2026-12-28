import assert from 'node:assert/strict';
import test from 'node:test';
import { creekBanks, bankHabitat, RUNNER_MAX } from '../../internal/valley/web/js/creekbank.js';
import { BRAMBLE, FERN, TUSSOCK, bramble } from '../../internal/valley/web/js/leaves.js';
import { THREE } from '../../internal/valley/web/js/gpu.js';
import { Meadow } from '../../internal/valley/web/js/meadow.js';
import { sedge } from '../../internal/valley/web/js/sedge.js';
import { random } from '../../internal/valley/web/js/grow.js';

// Opposite banks on a straight reach, with independent tree cover on either
// side. Rotating a camera or crossing a cell must not move the rooted plants.
function site(east, west, rise = 0, boundary = 0) {
  const grid = { width: 6, height: 42, x0: boundary - 30, y1: 10, cell: 10 };
  const pixels = new Uint8Array(4 * grid.width * grid.height);
  for (let i = 0; i < pixels.length; i += 4) {
    const [kind, shade] = i / 4 % grid.width < 3 ? west : east;
    pixels.set([kind, 18, shade, 255], i);
  }
  const sample = bankHabitat({ at: (x) => 385 + Math.abs(x) * rise }, grid, pixels);
  pixels.fill(0); // the renderer releases the source texture after upload
  return sample;
}

function stream(half, bend = 0) {
  const data = [], index = [], bar = [];
  for (let z = 0; z <= 400; z += 8) {
    const first = data.length / 7;
    for (const x of [half + 0.8, -half - 0.8]) {
      data.push(x, 385, z, x, z, half, 0.6);
      bar.push(bend);
    }
    if (first) index.push(first - 2, first - 1, first, first - 1, first + 1, first);
  }
  return { data, index, bar };
}

function roots(water, cover, reach = 220) {
  const { plants } = creekBanks(water, 0, 200, reach, cover);
  return Array.from({ length: plants.length / 8 }, (_, i) => plants.slice(8 * i, 8 * i + 8));
}

const scrub = [10, 93], pasture = [1, 0], forest = [9, 225];
const thickets = (r) => r.filter((p) => p[7] === BRAMBLE);
const fringe = (r) => r.filter((p) => p[7] === TUSSOCK);
test('the same bend carries low grass on open ground and thickets back up the opposite bank', () => {
  for (const half of [1.6, 3.5, 8]) {
    const water = stream(half), habitat = site(pasture, scrub, 0.18);
    const all = roots(water, habitat);
    const open = all.filter(([x]) => x > 0), wooded = all.filter(([x]) => x < 0);
    assert.ok(fringe(open).length > 20);
    assert.ok(thickets(wooded).length > thickets(open).length + 30);
    assert.ok(thickets(wooded).some(([x]) => x < -half - 4));
    assert.ok(!thickets(open).some(([x]) => x > half + 3));
    assert.deepEqual(roots(water, habitat, 38), all.filter(([x, , z]) => Math.hypot(x, z - 200) <= 38));
  }
});

test('a garden behind a grassy strip excludes only roots inside the garden', () => {
  // Water ends at x = 3.5 m. The sample at x = 6.5 m falls in the garden.
  const water = stream(3.5), garden = 5;
  const strip = roots(water).filter(([x]) => x > 0 && x < garden);
  assert.ok(strip.some((p) => p[6] <= RUNNER_MAX));
  assert.ok(strip.some((p) => p[6] > RUNNER_MAX));
  const mixed = roots(water, site([2, 0], pasture, 0, garden));
  assert.deepEqual(mixed.filter(([x]) => x > 0), strip);
});

test('shaded tributaries favour ferns and leave open bars and cleared land bare', () => {
  const water = stream(1.6, -1.65);
  const shade = roots(water, site(forest, forest, 0.46));
  assert.ok(shade.filter((p) => p[7] === FERN).length > 40);
  assert.ok(!shade.some(([x]) => x < 0 && x > -2.8));
  assert.equal(thickets(shade).length, 0);
  for (const kind of [2, 3, 4, 14]) assert.equal(roots(water, site([kind, 0], [kind, 0])).length, 0);
  const plain = creekBanks(water, 0, 200, 60);
  const mixed = creekBanks(water, 0, 200, 60, site(forest, scrub));
  assert.deepEqual(mixed.segments, plain.segments);
  assert.deepEqual(mixed.limbs, plain.limbs);
});

test('leaflets meet in threes and fives on the cane, with larger terminal leaflets', () => {
  const sprays = new Map();
  bramble({ rnd: random(231), twig() {}, leaf(x, y, a, len) {
    // Individual leaflets must not span a fifth of a metre-wide shoot.
    assert.ok(len < 64, 'oversized leaflet on a 512 pixel spray');
    const key = [x, y].join(',');
    if (!sprays.has(key)) sprays.set(key, []);
    sprays.get(key).push(len);
  } });
  assert.deepEqual(new Set([...sprays.values()].map((s) => s.length)), new Set([3, 5]));
  assert.ok(sprays.size >= 28, 'lateral shoots fill the spaces along the cane');
  for (const fan of sprays.values()) assert.equal(Math.max(...fan), fan[(fan.length - 1) / 2]);
});

test('sedge blades reach up from a tight base, with old pale tips below the new growth', () => {
  const { position, normal, blade, index } = sedge();
  assert.ok(index.length / 3 <= 400 && index.every((i) => i >= 0 && i < position.length / 3));
  let straw = 0, green = 0;
  for (let i = 0; i < position.length / 3; i++) {
    const [x, y, z] = position.slice(i * 3, i * 3 + 3);
    const [t, age] = blade.slice(i * 3, i * 3 + 3);
    assert.ok(Math.abs(Math.hypot(...normal.slice(i * 3, i * 3 + 3)) - 1) < 1e-5);
    if (t === 0) assert.ok(y < 0 && Math.hypot(x, z) < 0.17);
    if (t === 1 && age > 0.6 && y < 0.32) straw++;
    if (t === 1 && age < 0.25 && y > 0.46) green++;
  }
  assert.ok(straw >= 5 && green >= 5);
});

test('only close sedges need individual blades, with fewer at low detail and none at altitude', () => {
  const meadow = new Meadow({}, stream(3.5), undefined, undefined, site(pasture, scrub));
  const eye = meadow.plants.uniforms.uCamera.value;
  const select = (h) => meadow.select(h, 500, new THREE.Matrix4(), 720);
  eye.set(3, 386, 200);
  select(2);
  const { mesh } = meadow.sedges;
  const count = mesh.geometry.instanceCount;
  assert.ok(mesh.visible && count > 0 && count < meadow.plants.mesh.geometry.instanceCount);
  meadow.cast({ k: 0 });
  assert.ok(meadow.casters.children.some((m) => m.visible && m.geometry === mesh.geometry));
  meadow.setDetail(0.35);
  select(2);
  assert.ok(mesh.geometry.instanceCount < count);
  select(35);
  assert.ok(!mesh.visible);
  eye.set(0, 0, 0);
});
