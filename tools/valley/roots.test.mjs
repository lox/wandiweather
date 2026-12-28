import assert from 'node:assert/strict';
import test from 'node:test';
import { FORM } from '../../internal/valley/web/js/forest.js';
import { Current, CURRENT_REACH } from '../../internal/valley/web/js/current.js';
import { Roots } from '../../internal/valley/web/js/roots.js';

const gum = { form: FORM.tallGum, shape: 0, x: 4, y: 20.12, z: 0, height: 24, wide: 1, hash: 0.57, turn: 0.2 };
const dry = { data: [], index: [] };
const bank = { x: 3, z: 0, segments: [] };

function grove(plants, at = () => 20.12) {
  return new Roots({
    shapes: [{ height: 24, trunk: 0.24, bark: 0 }],
    around(x, z, reach, each) {
      for (const t of plants) if (Math.hypot(t.x - x, t.z - z) < reach) each(t);
    },
  }, { at }, {});
}

function limbs(roots) {
  const { instanceCount, attributes: { start, end } } = roots.mesh.geometry;
  const ring = (a, i) => [a.getX(i), a.getY(i), a.getZ(i), a.getW(i)];
  return Array.from({ length: instanceCount }, (_, i) => [ring(start, i), ring(end, i)]);
}

test('gum roots attach, fork, follow a slope, and bury their tips in the ground', () => {
  const at = (x, z) => gum.y + (x - gum.x) * 0.25 - z * 0.5;
  const roots = grove([gum], at);
  roots.select(bank, dry);
  const spans = limbs(roots);
  assert.ok(spans.length >= 25);
  const byStart = new Map();
  for (const [a, b] of spans) {
    assert.ok([...a, ...b].every(Number.isFinite));
    assert.ok(a[3] > 0 && b[3] >= 0);
    const key = a.slice(0, 3).join();
    byStart.set(key, (byStart.get(key) ?? 0) + 1);
  }
  assert.ok([...byStart.values()].some(n => n > 1), 'a smaller root leaves the same joint');
  const tips = spans.map(([, b]) => b).filter(b => !byStart.has(b.slice(0, 3).join()));
  assert.ok(tips.length >= 6);
  for (const [x, y, z, r] of tips) assert.ok(y + r < at(x, z));
  assert.ok(spans.filter(([[x, y, z]]) => Math.hypot(x - gum.x, z) < 0.24 && y > gum.y).length >= 4);
  assert.deepEqual(roots.bank.segments, []);
  roots.select({ x: 10, z: 1, segments: [] }, dry);
  assert.deepEqual(limbs(roots), spans, 'moving the patch cannot reseed a tree');
});

function creek() {
  const water = { data: [], index: [0, 1, 2, 1, 3, 2], bar: [-1, -1, -1, -1] };
  for (const z of [-12, 12]) for (const sign of [1, -1]) water.data.push(4 * sign, 20, z, 4 * sign, z, 3.2, 1.8);
  return water;
}

test('changing the water at the same bank invalidates cached roots', () => {
  const roots = grove([gum]);
  roots.select(bank, creek());
  assert.ok(roots.bank.segments.length > 0);
  roots.select(bank, dry);
  assert.deepEqual(roots.bank.segments, []);
  const fresh = grove([gum]);
  fresh.select(bank, dry);
  assert.deepEqual(limbs(roots), limbs(fresh));
});

test('only the exposed wood across water interrupts the flow, alongside existing timber', () => {
  const water = creek();
  const roots = grove([gum]);
  const timber = [-1, 5, 0.1, 20, 1, 5, 0.08, 20];
  roots.select({ ...bank, segments: timber }, water);
  const wood = roots.bank.segments;
  assert.equal(timber.length, 8);
  assert.deepEqual(wood.slice(0, 8), timber);
  assert.ok(wood.length > 8 && wood.length % 8 === 0);
  for (let i = 8; i < wood.length; i += 4) {
    assert.ok(Math.abs(wood[i]) < 3.2);
    assert.ok(wood[i + 2] > 0 && wood[i + 2] < 0.24);
    assert.equal(wood[i + 3], 20);
  }
  const current = new Current(water, []);
  current.update({ ...roots.bank, segments: wood.slice(8) });
  assert.ok(current.shared.uCurrent.value.image.data.some((v, i) => i % 4 === 2 && v > 0));
});

test('a trunk at the lip of a cut bank leaves a finite wake even on its first ring', () => {
  const roots = grove([{ ...gum, x: 3.3 }]);
  roots.select(bank, creek());
  assert.ok(roots.bank.segments.length > 0 && roots.bank.segments.every(Number.isFinite));
});

test('the wood stays at its waterline throughout the whitewater fade', () => {
  const roots = grove([gum]), water = creek();
  roots.select(bank, water);
  const current = new Current(water, []);
  current.update(roots.bank);
  assert.ok(current.shared.uImpact.value.image.data.some(v => v > 0));
  const { attributes: { fade }, instanceCount } = roots.mesh.geometry;
  assert.ok(instanceCount > 0);
  assert.equal(roots.caster.geometry, roots.mesh.geometry);
  // At 19 m the impact is still ~39%. Keep entire rings, including both
  // sides of a fork, in place through the last visible metre of current.
  for (const [i, span] of limbs(roots).entries()) {
    for (const [x, y, z] of span) {
      const eye = Math.hypot(x - bank.x, y - (20 + 19), z - bank.z);
      assert.ok(eye < fade.getX(i) && fade.getX(i) > CURRENT_REACH);
      assert.ok(fade.getX(i) < fade.getY(i) && fade.getY(i) < 30);
    }
  }
  roots.select({ ...bank, x: 40 }, water);
  assert.equal(roots.mesh.geometry.instanceCount, instanceCount, 'include bank trees before the next patch move');
  roots.select({ ...bank, x: 40 }, dry);
  assert.equal(roots.mesh.geometry.instanceCount, 0, 'keep the smaller inland patch');
});

test('drifts build up against some roots and leave room for plants between others', () => {
  const roots = grove([gum]);
  roots.select(bank, dry);
  const { data, width } = roots.shared.uRoots.value.image;
  function sample(x, z) {
    const i = Math.floor(width * (0.5 + (x - bank.x) / 64));
    const j = Math.floor(width * (0.5 + (z - bank.z) / 64));
    return data[(j * width + i) * 2];
  }
  const ring = Array.from({ length: 16 }, (_, i) => sample(gum.x + Math.cos(i * Math.PI / 8) * 1.4, gum.z + Math.sin(i * Math.PI / 8) * 1.4));
  assert.ok(Math.max(...ring) - Math.min(...ring) > 80);
  assert.ok(sample(gum.x, gum.z) >= 245);
});

test('nearby forest blocks invalidate the roots and litter once, and flying clears both', () => {
  const plants = [];
  const roots = grove(plants);
  roots.select(bank, dry);
  assert.equal(roots.mesh.visible, false);
  plants.push(gum, { ...gum, form: FORM.shrub });
  roots.addBlock({ x0: 1024, z0: 0 });
  assert.equal(roots.select(bank, dry), false);
  roots.addBlock({ x0: 0, z0: 0 });
  assert.equal(roots.select(bank, dry), true);
  const { uRoots, uRootGrid } = roots.shared;
  assert.ok(uRoots.value.image.data.some(v => v > 0));
  assert.equal(roots.select(bank, dry), false);
  assert.equal(roots.mesh.visible, true);
  roots.cast({ k: 0 });
  assert.equal(roots.caster.visible, true);
  roots.cast({ k: 1 });
  assert.equal(roots.caster.visible, false);
  roots.select(null, dry);
  assert.equal(roots.bank, null);
  assert.equal(roots.mesh.visible, false);
  assert.equal(uRootGrid.value.z, 0);
  roots.cast({ k: 0 });
  assert.equal(roots.caster.visible, false);
  roots.select({ x: 90, z: 90, segments: [] }, dry);
  assert.equal(roots.mesh.visible, false);
  assert.equal(uRootGrid.value.z, 0);
});
