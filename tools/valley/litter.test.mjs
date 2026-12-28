import assert from 'node:assert/strict';
import test from 'node:test';
import { THREE, uniform, vec3 } from '../../internal/valley/web/js/gpu.js';
import { Litter } from '../../internal/valley/web/js/litter.js';
import { Terrain } from '../../internal/valley/web/js/terrain.js';

function scene() {
  const camera = new THREE.PerspectiveCamera(75, 1, 0.1, 1000);
  const eye = vec3(-0.01, 301.7, 0.01);
  const terrain = Object.create(Terrain.prototype);
  terrain.dem = { at: (x, z) => 300 + x / 2 - z / 4 };
  terrain.heightRange = () => [0, 1000];
  terrain.mesh({});
  const litter = new Litter({ uCamera: uniform(eye) }, terrain);
  const geometry = litter.group.geometry;
  function tiles(width = 1536, clearance = 1.7) {
    camera.aspect = width / 768;
    camera.updateProjectionMatrix();
    terrain.select(eye, clearance, { intersectsBox: () => true });
    litter.select(clearance, 500, camera.projectionMatrix, width);
    const { tile } = geometry.attributes;
    const count = geometry.instanceCount / tile.meshPerAttribute;
    assert.ok(Number.isInteger(count) && count <= tile.count);
    const cells = new Set();
    for (let i = 0; i < count; i++) cells.add([tile.getX(i), tile.getY(i)].join(','));
    assert.equal(cells.size, count);
    return cells;
  }
  return { litter, eye, tiles, terrain, geometry };
}

test('litter stays on the same metre tiles across zero, viewport and detail changes', () => {
  const { litter, eye, tiles } = scene();
  const full = tiles();
  assert.ok(full.has('0,-3') && full.has('-1,-3') && !full.has('0,4'));
  eye.set(0.01, 301.7, -0.01);
  const moved = tiles();
  assert.ok(moved.has('0,-3') && moved.has('-1,-3'));
  const narrow = tiles(375);
  assert.ok(narrow.size < moved.size && narrow.has('0,-3'));
  litter.setDetail(0.4);
  const reduced = tiles();
  assert.ok(reduced.size < moved.size && reduced.has('0,-3'));
  litter.setDetail(1);
  assert.deepEqual(tiles(), moved);
});

test('the low plants keep complete two-by-two groups under culling, each blade rooted at a single point', () => {
  const { geometry, tiles, litter } = scene();
  const { tile, position } = geometry.attributes;
  assert.equal(Math.sqrt(tile.meshPerAttribute) % 2, 0);
  // The basal ring narrows to a stem before the blade opens up.
  assert.deepEqual([...new Set(Array.from({ length: position.count }, (_, i) => position.getY(i)))].slice(0, 3), [0, Math.fround(0.09), Math.fround(0.3)]);
  for (const detail of [1, 0.4]) {
    litter.setDetail(detail);
    const cells = tiles(450);
    assert.ok(cells.size > 0);
    assert.equal(geometry.instanceCount, cells.size * tile.meshPerAttribute);
  }
});

test('leaves, bark and twigs share one folded mesh, with no submissions or uploads in flight', () => {
  const { litter, tiles, eye, geometry } = scene();
  tiles();
  assert.ok(litter.group.isMesh && litter.group.visible && geometry.isInstancedBufferGeometry);
  assert.ok(geometry.instanceCount > 0);
  const { position, tile } = geometry.attributes;
  assert.ok(position.count <= 24 && Math.max(...geometry.index.array) < position.count);
  assert.deepEqual(new Set(Array.from({ length: position.count }, (_, i) => position.getX(i))), new Set([-1, 0, 1]));
  const floor = litter.group.material.uniforms.uFloor.value;
  const version = tile.version, gridVersion = floor.version;
  eye.x += 100;
  assert.equal(tiles(1536, 30).size, 0);
  assert.equal(litter.group.visible, false);
  assert.equal(tile.version, version);
  assert.equal(floor.version, gridVersion);
  assert.ok(tiles().size > 0 && litter.group.visible);
  assert.ok(floor.version > gridVersion);
});

test('heights are cached across steps, with quarter-metre sampling beside a creek', () => {
  const { terrain, eye, tiles, litter, geometry } = scene();
  tiles();
  const { tile } = geometry.attributes;
  assert.equal(tile.getZ(0), 1);
  const { uFloor, uOrigin } = litter.group.material.uniforms;
  const version = uFloor.value.version;
  eye.x += 0.5;
  const creek = [];
  for (const z of [-3, 3]) for (const x of [-1, 1]) creek.push(x, 0, z, 0, 0, 0, 1);
  terrain.setCreeks({ data: creek, index: [0, 1, 2, 1, 3, 2] });
  tiles();
  assert.equal(uFloor.value.version, version);
  assert.equal(tile.getZ(0), 0.25);
  const { data, width } = uFloor.value.image;
  const { x, y } = uOrigin.value;
  for (const [a, b] of [[0.25, -2], [-1.75, 0.75], [0, 0]]) {
    assert.equal(data[(a - x) * 4 + (b - y) * 4 * width], terrain.dem.at(a, b));
  }
});

test('litter crossing a creek patch can sample the grid and stitched edges on either side', () => {
  const { terrain, eye, tiles, litter } = scene();
  const data = [];
  for (const z of [6, 8]) for (const x of [6, 8]) data.push(x, 0, z, 0, 0, 0, 1);
  terrain.setCreeks({ data, index: [0, 1, 2, 1, 3, 2] });
  for (const edge of [0, 16, 32]) {
    const step = edge === 32 ? 0.5 : 0.25;
    const inside = edge === 0 ? 1 : -1;
    for (const side of [-1, 1]) {
      eye.set(edge + side * 0.1, 301.7, edge + side * 0.1);
      tiles();
      const grids = litter.group.material.uniforms.uPatches.value;
      const at = (x, z) => grids[4 + Math.floor(x / 8) - Math.floor(eye.x / 8) + 3 * (Math.floor(z / 8) - Math.floor(eye.z / 8))];
      const near = edge + inside * 0.1, far = edge - inside * 0.1;
      assert.deepEqual(at(near, near).toArray(), [step, edge, edge]);
      assert.equal(at(near, far).x, step * 2);
      assert.equal(at(far, near).x, step * 2);
    }
  }
});
