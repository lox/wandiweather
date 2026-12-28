import assert from 'node:assert/strict';
import test from 'node:test';
import { THREE } from '../../internal/valley/web/js/gpu.js';
import { Meadow } from '../../internal/valley/web/js/meadow.js';

function scene(cover) {
  const meadow = new Meadow({}, null, null, cover);
  const camera = new THREE.PerspectiveCamera(62, 1, 0.15, 260000);
  const view = new THREE.Matrix4();
  function look(yaw, clearance = 1.7) {
    camera.rotation.y = yaw;
    camera.updateMatrixWorld();
    view.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
    meadow.select(clearance, 750, view, 900);
  }
  return { meadow, look };
}

// Decode the submitted instances, including any partial strip at the end.
function cells({ mesh, uniforms }) {
  const { instanceCount, attributes: { stripStart } } = mesh.geometry;
  const count = uniforms.uCount.value;
  const result = new Set();
  let last = -1;
  for (let i = 0; i < instanceCount; i++) {
    const stride = stripStart.meshPerAttribute;
    const id = stripStart.getX(Math.floor(i / stride)) + i % stride;
    assert.ok(id > last && id < count * count, 'cells stay in draw order and within the grid');
    last = id;
    result.add(id);
  }
  return result;
}

test('a square view skips most of the fern and twig grids and keeps the ground ahead', () => {
  const { meadow, look } = scene();
  look(0);
  for (const layer of [meadow.ferns, meadow.wood]) {
    const ids = cells(layer);
    const n = layer.uniforms.uCount.value;
    // The horizontal field covers 62° of the 360° around us. Allow a
    // third of the square grid for jitter, whole strips and growth at our feet.
    assert.ok(ids.size < n * n / 3);
    const centre = (n >> 1) * (n + 1);
    for (let z = 0; z <= n * 0.4; z++) {
      for (let x = -Math.floor(z / 2); x <= z / 2; x++) assert.ok(ids.has(centre - z * n + x));
    }
  }
});

test('long logs keep their wider margin even when their centre is off screen', () => {
  const { meadow, look } = scene();
  look(Math.PI);
  const n = meadow.logs.uniforms.uCount.value;
  const centre = (n >> 1) * (n + 1);
  // Three cells east and one south can put a log at (11, 9) relative
  // to the eye, inside the log shader's margin but outside the grass one.
  assert.ok(cells(meadow.logs).has(centre + n + 3));
});

test('walking straight reuses the strips, turning in flight and changing detail refresh them', (t) => {
  const { meadow, look } = scene();
  look(0);
  const { stripStart } = meadow.close.mesh.geometry.attributes;
  const version = stripStart.version;
  const first = cells(meadow.close);
  const eye = meadow.close.uniforms.uCamera.value;
  const start = eye.clone();
  t.after(() => eye.copy(start));
  eye.set(12, 300, -21);
  look(0);
  assert.equal(stripStart.version, version);
  look(Math.PI, 50);
  look(Math.PI);
  assert.notDeepEqual(cells(meadow.close), first);
  meadow.setDetail(0.35);
  look(Math.PI);
  assert.ok(cells(meadow.close).size < first.size);
  meadow.setDetail(1);
  look(0);
  assert.deepEqual(cells(meadow.close), first);
});

// The field is open to the west, wooded to the east.
function boundary(t) {
  const width = 32, height = 24, map = new Uint8Array(width * height * 4);
  for (let i = 0; i < width * height; i++) map[4 * i] = i % width < width / 2 ? 3 : 10;
  const state = scene({ x0: -160, y1: 120, cell: 10, width, height, map });
  map.fill(0); // the original ground texture is released after upload
  const eye = state.meadow.ferns.uniforms.uCamera.value;
  const start = eye.clone();
  t.after(() => eye.copy(start));
  return { ...state, eye };
}

test('leaving the woods on a straight flight skips forest draws and uploads but keeps grass', (t) => {
  const { meadow, look, eye } = boundary(t);
  const layers = [meadow.ferns, meadow.wood, meadow.logs];
  const versions = () => layers.map(layer => layer.mesh.geometry.attributes.stripStart.version);
  eye.set(80, 1.7, 0);
  look(0);
  const before = layers.map(cells);
  assert.ok(before.every(ids => ids.size > 0));
  const uploads = versions();
  eye.x = -80;
  look(0);
  assert.ok(layers.every(layer => !layer.mesh.visible));
  assert.deepEqual(versions(), uploads);
  assert.ok(meadow.blades.mesh.visible && cells(meadow.blades).size > 0);
  eye.x = 80;
  look(0);
  assert.deepEqual(layers.map(cells), before);
});

test('the edge of a wood clips only empty strips and allows for the scattered twig sample', (t) => {
  const { meadow, look, eye } = boundary(t);
  eye.set(80, 1.7, 0);
  look(0);
  const full = cells(meadow.ferns);
  eye.x = 0;
  look(0);
  const edge = cells(meadow.ferns);
  assert.ok(edge.size > 0 && edge.size < full.size * 0.8);
  for (const id of edge) assert.ok(full.has(id));
  // Six 75 cm twig cells west of the boundary, the 4.5 m shift of the
  // cover sample can still reach the woods. The fern sample stays put.
  const n = meadow.wood.uniforms.uCount.value;
  assert.ok(cells(meadow.wood).has((n >> 1) * (n + 1) - 16 * n - 6));
});
