import assert from 'node:assert/strict';
import test from 'node:test';
import { FORM, WOOD } from '../../internal/valley/web/js/forest.js';
import { growTrees, random } from '../../internal/valley/web/js/grow.js';
import { gum } from '../../internal/valley/web/js/leaves.js';

const shapes = growTrees();
const gums = shapes.filter(({ form }) => [FORM.dryGum, FORM.tallGum, FORM.openGum, FORM.snowGum].includes(form));

function crown({ position, bend }) {
  let foot = Infinity, top = 0, radius = 0;
  for (let i = 0; i < position.length / 3; i++) {
    if (bend[4 * i + 2] < 128) continue;
    foot = Math.min(foot, position[3 * i + 1]);
    top = Math.max(top, position[3 * i + 1]);
    radius = Math.max(radius, Math.hypot(position[3 * i], position[3 * i + 2]));
  }
  return { foot, top, radius };
}

test('pine variants fit the existing tree texture and mesh budgets', () => {
  assert.ok(shapes.length <= 32, 'fit the existing eight rows of four pictures');
  for (const { form, lods } of shapes) {
    if (form !== FORM.pine && form !== FORM.youngPine) continue;
    assert.ok(lods[0].index.length / 3 <= 2600, 'at most 2600 triangles up close');
    assert.ok(lods[1].index.length / 3 <= 600, 'at most 600 triangles in the simpler mesh');
  }
});

test('both pine ages have distinct crown skirts that survive the switch to simpler meshes', () => {
  for (const age of [FORM.pine, FORM.youngPine]) {
    const skirts = [];
    for (const { lods, height, radius } of shapes.filter(s => s.form === age)) {
      const [near, far] = lods.map(crown);
      for (const c of [near, far]) {
        assert.ok(c.top >= 0.95 * height && c.top <= 1.06 * height);
        assert.ok(c.radius < 1.4 * radius);
      }
      assert.ok(Math.abs(near.foot - far.foot) < 0.06 * height);
      skirts.push(near.foot / height);
    }
    assert.ok(Math.max(...skirts) - Math.min(...skirts) >= 0.1, 'vary the bare trunk by at least a tenth of the tree');
  }
});

test('painted gum sprays carry each blade on a connected twig', () => {
  const branches = [], leaves = [];
  gum({
    rnd: random(501),
    twig: (line) => branches.push(line),
    leaf: (x, y) => leaves.push([x, y]),
  }, { count: 470, length: 74, width: 6.6, sweep: 32 });
  const distance = ([x, y], [a, b]) => Math.hypot(x - a, y - b);
  const touches = (p, line) => line.some((a, i) => i && Math.abs(distance(a, p) + distance(line[i - 1], p) - distance(a, line[i - 1])) < 1e-6);
  for (const [i, line] of branches.entries()) {
    if (i) assert.ok(branches.slice(0, i).some((parent) => touches(line[0], parent)));
  }
  assert.ok(leaves.length > 400);
  for (const p of leaves) assert.ok(branches.some((branch) => touches(p, branch)));
});

test('gum butts flare unevenly about the surveyed origin and match the radius used to grow roots', () => {
  for (const { trunk, bark, form, lods } of gums) {
    assert.equal(bark, form === FORM.dryGum ? 1 : 0);
    for (const { position, bend, coord } of lods) {
      const radii = [];
      for (let i = 0; i < position.length; i += 3) {
        if (position[i + 1] !== 0) continue;
        assert.equal(coord[i + 2], bark);
        const r = Math.hypot(position[i], position[i + 2]);
        radii.push(r);
        assert.ok(Math.abs(r - WOOD * bend[i / 3 * 4 + 1] / 255) <= WOOD / 510);
        assert.equal(bend[i / 3 * 4], 0);
      }
      assert.ok(radii.length >= 5);
      assert.ok(Math.min(...radii) > trunk && Math.max(...radii) < 1.8 * trunk);
      assert.ok(Math.max(...radii) - Math.min(...radii) > 0.1 * trunk);
    }
  }
});

test('some gums have snapped limbs, capped at the same place in both meshes', () => {
  let broken = 0;
  for (const { lods } of gums) {
    const [near, far] = lods.map(({ position, bend, index }) => {
      const ends = [];
      for (let i = 0; i < bend.length; i += 4) {
        if (bend[i + 2] >= 128 || bend[i + 3] !== 255) continue;
        const centre = i / 4;
        assert.ok(index.filter((v) => v === centre).length >= 4);
        ends.push(position.slice(centre * 3, centre * 3 + 3));
      }
      return ends;
    });
    assert.deepEqual(near, far);
    if (near.length) broken++;
  }
  assert.ok(broken > 0 && broken < gums.length);
});

test('smooth gums shed loose ribbons only in the near mesh, free ends move as wood and never become leaves', () => {
  for (const { bark, lods } of gums) {
    for (const [level, { bend, coord, position }] of lods.entries()) {
      let loose = 0;
      for (let i = 0; i < bend.length; i += 4) {
        if (bend[i + 2] === 0 || bend[i + 2] >= 128) continue;
        assert.equal(coord[i / 4 * 3 + 2], 1); // weathered, fibrous outer bark
        assert.ok(position[i / 4 * 3 + 1] > 0);
        assert.ok(bend[i + 1] > 0); // radius for the same scaling as the parent stem
        loose++;
      }
      assert.equal(loose > 0, bark === 0 && level === 0);
    }
  }
});

test('fine gum sprays flutter from the tips and stay pinned at their stems', () => {
  for (const { lods: [{ coord, bend }] } of gums) {
    let tips = 0, stems = 0;
    for (let i = 0; i < bend.length; i += 4) {
      const uv = i / 4 * 3;
      if (bend[i + 2] < 128 || coord[uv + 2] >= 2) continue;
      if (coord[uv + 1] === 1) {
        assert.ok(bend[i + 1] > 180);
        tips++;
      } else {
        assert.ok(bend[i + 1] < 60);
        stems++;
      }
    }
    assert.ok(tips > 0 && tips === stems);
  }
});

test('gum perches sit on substantial limbs shared by the near and distant trees', () => {
  let count = 0;
  for (const { lods, perches } of gums) {
    if (!perches.length) continue;
    count++;
    for (const [x, y, z, r, dx, dy, dz] of perches) {
      assert.ok(Math.hypot(dx, dz) > 0 && Number.isFinite(dy));
      assert.ok(y > 1 && r > 0.012 && Math.hypot(x, z) > 0.3);
      for (const { position: p, bend } of lods) {
        let nearest = Infinity;
        for (let i = 0; i < p.length; i += 3) {
          if (bend[i / 3 * 4 + 2] >= 128) continue;
          nearest = Math.min(nearest, Math.hypot(p[i] - x, p[i + 1] - y, p[i + 2] - z));
        }
        assert.ok(nearest < 0.65, 'perch lost its branch');
      }
    }
  }
  assert.ok(count > gums.length / 3);
});

test('near perches round the elbow before the straight section supporting the bird', () => {
  let rounded = 0;
  for (const { lods: [near] } of gums) {
    // Broken timber fades to exposed wood along the length of the snag.
    // Count distinct rings from the snapped end back to the joint.
    const rings = new Set();
    for (let i = 0; i < near.bend.length; i += 4) {
      const phase = near.bend[i + 3];
      if (near.bend[i + 2] >= 128) continue;
      if (phase === 255) {
        if (rings.size > 1) {
          assert.ok(rings.size >= 5);
          rounded++;
        }
        rings.clear();
      } else if (phase) rings.add(phase);
    }
  }
  assert.ok(rounded > 0);
});
