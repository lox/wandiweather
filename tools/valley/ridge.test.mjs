import assert from 'node:assert/strict';
import test from 'node:test';
import { HeightGrid } from '../../internal/valley/web/js/dem.js';
import { Terrain } from '../../internal/valley/web/js/terrain.js';
import { Trees } from '../../internal/valley/web/js/trees.js';
import { Viewer } from '../../internal/valley/web/js/viewer.js';
import { THREE } from '../../internal/valley/web/js/gpu.js';
import { frame } from '../../internal/valley/web/js/frame.js';
import { PACK } from '../../internal/valley/web/js/forest.js';

function valley(height) {
  const n = 800;
  const coef = Float32Array.from({ length: n * n }, (_, i) => height((i % n - n / 2) * 10 + 5, (Math.floor(i / n) - n / 2) * 10 + 5));
  const core = HeightGrid.wrap({ x0: -4000, x1: 4000, z0: -4000, z1: 4000, width: n, height: n, cell: 10 }, coef);
  return Object.assign(Object.create(Terrain.prototype), { dem: { core } });
}

const eye = { x: 0, z: 0, y: 450 };

test('a ridge can hide the entire distant stand, but never a summit, saddle or a nearer stand', () => {
  for (const [dx, dz] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
    const ridge = (x, z) => Math.abs(x * dx + z * dz - 1536) < 120 ? 610 : 390;
    const land = valley(ridge);
    const hidden = (terrain, d = 3100, top = 625) => terrain.hides(eye, 60, dx * d, dz * d, 160, top);
    assert.ok(hidden(land));
    assert.ok(!hidden(land, 900));
    assert.ok(!hidden(land, 3100, 900));
    assert.ok(!hidden(valley((x, z) => Math.abs(x * dz + z * dx - 64) < 28 ? 390 : ridge(x, z))));
  }
});

test('culling leaves room for the nearest edge of a tile, cuts in the ground and the blended map border', () => {
  const slope = valley(x => x > 1100 && x < 1330 ? 560 : 390);
  assert.ok(slope.hides(eye, 60, 2460, 0, 20, 649));
  assert.ok(!slope.hides(eye, 60, 2460, 0, 300, 649));
  assert.ok(!slope.hides(eye, 60, 2460, 0, 100, 670));
  const near = valley(x => x > 200 && x < 930 ? 600 : 390);
  assert.ok(!near.hides(eye, 60, 2380, 0, 120, 590));
  const border = valley(x => x > 3720 ? 720 : 390);
  assert.ok(!border.hides(eye, 60, 4500, 0, 120, 590));
});

test('looking downhill checks the far edge of the stand and the full width of a diagonal view', () => {
  const hidden = (height, saddle = false) => {
    const terrain = valley((x, z) => x > 1490 && x < 1580 && !(saddle && z > 1170 && z < 1250) ? height : 250);
    return terrain.hides({ x: 0, y: 600, z: 0 }, 350, 3000, 1800, 300, 300);
  };
  assert.ok(!hidden(455));
  assert.ok(hidden(470));
  assert.ok(!hidden(470, true));
});

test('an incomplete elevation section cannot prove that a stand is hidden', () => {
  const land = valley((x, z) => x === 1535 && z === 5 ? NaN : Math.abs(x - 1536) < 120 ? 610 : 390);
  assert.ok(!land.hides(eye, 60, 3100, 0, 160, 625));
});

test('a stronger steady wind can move a crown into view even when the reported gust has not changed', () => {
  const winds = [];
  const viewer = Object.assign(Object.create(Viewer.prototype), {
    camera: new THREE.PerspectiveCamera(), viewProj: new THREE.Matrix4(), size: { y: 800 },
    lightLamps() {}, terrain: { select() {} }, built: { select() {} }, stones: { select() {} },
    meadow: { select() {} }, roots: { select() {} }, current: { update() {} },
    trees: { select(eye, frustum, terrain, clearance, wind) { winds.push(wind); } },
  });
  const wind = frame.uWind.value, saved = wind.clone();
  try {
    wind.set(1, 0, 2, 5);
    viewer.selectScene();
    viewer.selectScene();
    wind.z = 20;
    viewer.selectScene();
    assert.equal(winds.length, 2);
    assert.ok(winds[1] >= wind.z * 0.55);
  } finally {
    wind.copy(saved);
  }
});

test('trees reappear above a ridge, and hidden stands remain available to cast shadows', () => {
  const terrain = valley(x => x > 1370 && x < 1730 ? 610 : 390);
  const trees = new Trees();
  trees.shapes = [{ radius: 3, high: 0.6, wide: 3.8 }];
  trees.forms = [{ first: 0, full: 1, slim: 0 }];
  trees.shell = { y: 4800 };
  trees.near = [];
  trees.cardRange = { value: { y: 140 } };
  trees.ranges = [{ value: { w: 40, z: 30 } }];
  const data = Uint16Array.of((3060 - PACK.x0) * PACK.xs, -PACK.z0 * PACK.zs, (465 - PACK.y0) * PACK.ys, 120 + (6 << 12));
  trees.addBlock({ x0: 3000, z0: -128, starts: new Uint32Array(17).fill(1, 1), data, tall: [1] });
  const visible = y => {
    trees.select({ ...eye, y }, { intersectsBox: () => true }, terrain, y - 390);
    return trees.group.children.some(m => m.visible);
  };
  assert.ok(visible(930));
  assert.ok(!visible(450));
  assert.ok(visible(930));
  assert.equal(trees.top(3060, 0, 10), 495);
  assert.ok(!visible(450));
  trees.cast({ k: 3, radius: 1250, right: { x: 1, y: 0, z: 0 }, up: { x: 0, y: 0, z: 1 }, a: 3000, b: 0 });
  assert.ok(trees.casters.children.some(m => m.visible));
});
