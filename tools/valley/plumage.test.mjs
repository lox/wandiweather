import assert from 'node:assert/strict';
import test from 'node:test';
import { drawBird } from '../../internal/valley/web/js/plumage.js';

function model(species, pose = {}) {
  const points = [], skins = [];
  let ovals = 0, triangles = 0, vertices = 0;
  drawBird({
    loft(rings, sides = 12) {
      skins.push(rings);
      vertices += rings.length * sides + 2;
      for (const [origin, across, up, colour, under = colour, ao = 1] of rings) {
        assert.ok(Number.isInteger(colour) && Number.isInteger(under) && ao > 0 && ao <= 1);
        assert.ok(Math.hypot(...across) > 0 && Math.hypot(...up) > 0);
        for (let j = 0; j < sides; j++) {
          const a = j / sides * 2 * Math.PI;
          points.push(origin.map((v, i) => v + across[i] * Math.cos(a) + up[i] * Math.sin(a)));
        }
      }
    },
    oval(a, b, width, height) {
      assert.ok(width > 0 && height > 0);
      assert.notDeepEqual(new Float32Array(a), new Float32Array(b));
      points.push(a, b);
      ovals++;
    },
    tri(a, b, c) { points.push(a, b, c); triangles++; },
  }, { x: 0, y: 0, z: 0, species, ...pose });
  assert.ok(points.every(p => p.every(Number.isFinite)));
  const width = 2 * Math.max(...points.map(([x]) => x));
  const bill = points.reduce((best, p) => p[2] < best[2] ? p : best);
  const tip = side => points.reduce((best, p) => side * (p[0] - best[0]) > 0 ? p : best);
  return { width, points, skins, bill, left: tip(-1), right: tip(1), ovals, triangles, vertices };
}

test('species keep their span, wing stroke and handedness through a bank', () => {
  for (const [species, span] of Object.entries({ magpie: 0.80, currawong: 0.88, kookaburra: 0.68, rosella: 0.49, swallow: 0.30 })) {
    const folded = model(species);
    const rising = model(species, { spread: 0.5 });
    const glide = model(species, { spread: 1 });
    assert.ok(folded.width < span / 4 && folded.width < rising.width && rising.width < glide.width);
    assert.ok(Math.abs(glide.width - span) < 0.04 * span);
    const bank = model(species, { spread: 1, bank: 0.5 });
    assert.ok(bank.left[1] > bank.right[1] + span * 0.35);
    const up = model(species, { spread: 1, stroke: 1 });
    const down = model(species, { spread: 1, stroke: -1 });
    assert.ok(up.right[1] > glide.right[1] && down.right[1] < glide.right[1]);
    const far = model(species, { spread: 1, distance: 60 });
    assert.ok(far.points.length < glide.points.length / 2);
    assert.ok(Math.abs(far.width - glide.width) < span * 0.04);
  }
});

test('a foraging magpie reaches the ground and lifts its bill when calling', () => {
  const { bill, points } = model('magpie');
  assert.ok(bill[1] > 0.15 && points.some(p => p[1] < 0.005));
  const peck = model('magpie', { peck: 1 });
  assert.ok(peck.bill[1] >= 0 && peck.bill[1] < 0.005);
  const singing = model('magpie', { turn: 0.5, call: 1 });
  assert.ok(singing.bill[0] > 0.02 && singing.bill[1] > bill[1]);
});

test('a perched kookaburra carries its tail clear of the branch and its bill beyond the chest even looking aside', () => {
  for (const side of [-1, 1]) {
    const { points, bill } = model('kookaburra', { turn: side * 0.77, tail: -1 });
    const tips = points.filter(p => p[2] > 0.19);
    assert.ok(tips.length && tips.every(p => p[1] > 0.01));
    assert.ok(bill[2] < -0.16);
  }
});

test('the close-up birds fit the shared batch as they unfold', () => {
  for (const species of ['magpie', 'currawong', 'kookaburra', 'swallow', 'rosella']) {
    for (const spread of [0, 0.5, 1]) {
      const { ovals, triangles, vertices } = model(species, { spread });
      assert.ok(ovals <= 60 && triangles <= 100, species);
      assert.ok(vertices > 0 && vertices <= 1600, species);
      assert.ok(model(species, { spread, distance: 60 }).vertices <= 400, species);
      for (const [distance, limit, sheets] of [[14, 800, 36], [32, 400, 24]]) {
        const mesh = model(species, { spread, distance, scale: 1.05 });
        assert.ok(mesh.vertices <= limit && mesh.ovals <= 8 && mesh.triangles <= sheets, species);
      }
    }
  }
});

test('tucking the feet keeps distinct endpoints at WebGL precision near the valley edge', () => {
  for (let i = 0; i <= 40; i++) {
    model('swallow', { x: 4232, y: 312, z: -6110, spread: i / 40, heading: i * 0.4 });
  }
});

test('the whole bird rotates and scales about its feet', () => {
  const pose = { turn: -0.45, step: 0.4, tail: -0.6, call: 0.75, pitch: 0.12 };
  const { points } = model('kookaburra', pose);
  const moved = model('kookaburra', { ...pose, x: 5, y: 7, z: -2, heading: Math.PI / 2, scale: 0.8 });
  points.forEach(([x, y, z], i) => {
    const [a, b, c] = moved.points[i];
    assert.ok(Math.hypot(a - 5 + 0.8 * z, b - 7 - 0.8 * y, c + 2 - 0.8 * x) < 1e-7);
  });
});

test('a laughing kookaburra has a high swept crown, full bib and distinctly hinged lower bill', () => {
  const { bill, points, skins } = model('kookaburra');
  assert.ok(Math.max(...points.map(p => p[1])) > bill[1] + 0.058);
  assert.ok(points.some(([x, h, z]) => h > 0.095 && h < 0.15 && z < -0.099));
  const jaw = skins.find(rows => rows[0][3] === 0xd6af80);
  const call = model('kookaburra', { call: 1 });
  const open = call.skins.find(rows => rows[0][3] === 0xd6af80);
  assert.ok(jaw && open);
  assert.ok(Math.abs(bill[1] - jaw.at(-1)[0][1]) < 0.003);
  // The lower tip projects farther forward as the upper bill rises.
  const upper = call.skins.find(rows => rows[0][3] === 0x433b3c);
  assert.ok(upper.at(-1)[0][1] > open.at(-1)[0][1] + 0.024);
  assert.ok(skins.filter(rows => rows[0][6]?.feathers).length >= 2);
});

test('a perched kookaburra has a rounded breast, a smooth throat and claws wrapped below the branch', () => {
  const { points, skins } = model('kookaburra');
  for (const side of [-1, 1]) {
    const claws = points.filter(([x, h]) => h < -0.004 && side * x > 0);
    assert.equal(claws.length, 2);
  }
  const bib = skins[0].map(([c, , h]) => c.map((v, i) => v - h[i]));
  assert.ok(bib.some(p => p[1] > 0.11 && p[1] < 0.14 && p[2] < -0.12));
  const angles = bib.slice(1).map((p, i) => Math.atan2(p[1] - bib[i][1], bib[i][2] - p[2]));
  for (let i = 1; i < angles.length; i++) assert.ok(Math.abs(angles[i] - angles[i - 1]) < 0.42);
});

test('every swept crown tip stays near the head as it turns', () => {
  for (const turn of [0, -0.68, 0.91]) {
    const { points, skins } = model('kookaburra', { turn });
    const crown = skins[1];
    const eyeHeight = crown[5][0][1];
    for (const p of points.filter(p => p[1] > eyeHeight + 0.012)) {
      // Horizontal skull rings have the same radius in the head frame
      // regardless of the bird's gaze. Find the closest ring in height.
      const [c, side, back] = crown.reduce((a, b) =>
        Math.abs(a[0][1] - p[1]) < Math.abs(b[0][1] - p[1]) ? a : b);
      const radius = v => ((p[0] - c[0]) * v[0] + (p[2] - c[2]) * v[2]) / Math.hypot(...v);
      const gap = Math.hypot(Math.max(0, Math.abs(radius(side)) - Math.hypot(...side)),
        Math.max(0, Math.abs(radius(back)) - Math.hypot(...back)), p[1] - c[1]);
      assert.ok(gap < 0.012, 'detached or spiky crown tip');
    }
  }
});

test('short cheek feathers soften the dark eye stripe without covering the iris', () => {
  const { skins } = model('kookaburra');
  const stripes = skins.filter(r => r.some(row => row[3] === 0x251b19));
  assert.equal(stripes.length, 2);
  for (const rows of stripes) {
    assert.ok(rows[0][6]?.feathers);
    for (const row of rows) assert.ok(Math.hypot(...row[6].sweep) < 0.004);
  }
});

test('crimson rosellas have blue cheeks, a hooked pale beak and long blue tail', () => {
  const { skins, points, vertices } = model('rosella');
  assert.ok(vertices <= 1600);
  const cheeks = skins.filter(rows => rows[0][3] === 0x397cd4);
  assert.equal(cheeks.length, 2);
  assert.ok(cheeks[0][1][0][0] * cheeks[1][1][0][0] < 0);
  const hook = skins.find(rows => rows[0][3] === 0xe3dace);
  assert.ok(hook.at(-1)[0][1] < hook[1][0][1] - 0.012);
  assert.ok(points.some(p => p[2] > 0.18));
  assert.ok(points.every(p => p[1] > -0.01));
  const span = model('rosella', { spread: 1 }).width;
  assert.ok(span > 0.45 && span < 0.53);
  assert.ok(model('rosella', { distance: 50 }).vertices <= 400);
});
