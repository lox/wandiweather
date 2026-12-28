import assert from 'node:assert/strict';
import test from 'node:test';
import { creekBanks, RUNNER_MAX } from '../../internal/valley/web/js/creekbank.js';
import { THREE } from '../../internal/valley/web/js/gpu.js';
import { smoothstep } from '../../internal/valley/web/js/maths.js';
import { Meadow } from '../../internal/valley/web/js/meadow.js';
import { creekDrift } from '../../internal/valley/web/js/ribbons.js';

function creekWithBars(step, bend) {
  const data = [], index = [], bar = [];
  for (let z = 0; z <= 160; z += step) {
    const i = data.length / 7;
    for (const x of [3.8, -3.8]) {
      data.push(x, 42, z, x, z, 3, 0.5);
      bar.push(bend(z));
    }
    if (z) index.push(i - 2, i - 1, i, i - 1, i + 1, i);
  }
  return { data, index, bar };
}

test('low runners grow in pockets under taller shrubs and leave the gravel bar open', () => {
  const creek = creekWithBars(8, () => 1.65);
  const roots = (reach) => {
    const { plants } = creekBanks(creek, 0, 80, reach);
    return Array.from({ length: plants.length / 8 }, (_, i) => plants.slice(i * 8, i * 8 + 8));
  };
  const all = roots(100), shoots = all.filter((p) => p[6] <= RUNNER_MAX);
  assert.ok(shoots.length > 20 && shoots.length < all.length / 4);
  for (const [x, , z] of shoots) {
    assert.ok(x < -3 || x > 4.2);
    assert.ok(all.some(([u, , v, , , , size]) => size > 0.7 && Math.hypot(u - x, v - z) < 0.4));
  }
  assert.deepEqual(roots(35), all.filter(([x, , z]) => Math.hypot(x, z - 80) <= 35));
});

test('the flood line applies to each shoot on a short bend where the gravel changes sides', () => {
  const bend = (z) => 1.65 - 3.3 * Math.abs((z / 2) % 2 - 1);
  const { plants } = creekBanks(creekWithBars(2, bend), 0, 80, 100);
  for (let i = 0; i < plants.length; i += 8) {
    const x = plants[i], z = plants[i + 2], side = Math.sign(x);
    const gravel = side * (bend(z) + creekDrift(side * 3, z));
    assert.ok(Math.abs(x) - 3 >= 1.21 * smoothstep(0.15, 0.62, gravel));
  }
});

test('logs and their shelf fungi use a single sparse mesh that scales back with detail and altitude', () => {
  const meadow = new Meadow({});
  const select = (height) => meadow.select(height, 500, new THREE.Matrix4(), 720);
  select(1.7);
  const { mesh } = meadow.logs;
  const { index, attributes, instanceCount } = mesh.geometry;
  const p = attributes.position;
  assert.ok(mesh.visible && instanceCount > 0 && instanceCount * p.count < 60000);
  const pieces = new Set();
  for (let i = 0; i < index.count; i += 3) {
    const piece = p.getZ(index.getX(i));
    pieces.add(piece);
    // Edges between pieces would stretch across the frame when a cap is culled.
    assert.equal(piece, p.getZ(index.getX(i + 1)));
    assert.equal(piece, p.getZ(index.getX(i + 2)));
  }
  assert.ok(pieces.size >= 3);
  meadow.setDetail(0.5);
  select(1.7);
  assert.ok(mesh.geometry.instanceCount > 0 && mesh.geometry.instanceCount < instanceCount);
  select(30);
  assert.equal(mesh.visible, false);
});
