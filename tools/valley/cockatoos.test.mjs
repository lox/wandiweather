import assert from 'node:assert/strict';
import test from 'node:test';
import { drawCockatoo } from '../../internal/valley/web/js/cockatoos.js';

const spans = { sulphur: 1.02, ganggang: 0.76, galah: 0.76, yellowtail: 1.14 };

function model(species, pose = {}) {
  const points = [], skins = [], colours = new Set();
  let ovals = 0, sheets = 0, vertices = 0;
  drawCockatoo({
    loft(rows, sides) {
      skins.push(rows);
      vertices += rows.length * sides + 2;
      for (const [centre, lateral, vertical, upper, lower, , detail] of rows) {
        colours.add(upper).add(lower);
        if (rows[0][6]?.feathers) assert.ok(detail.sweep.every(Number.isFinite));
        for (let j = 0; j < sides; j++) {
          const angle = Math.PI * 2 * j / sides;
          points.push(centre.map((v, i) => v + lateral[i] * Math.cos(angle) + vertical[i] * Math.sin(angle)));
        }
      }
    },
    oval(a, b, width, height, colour) {
      assert.ok(width > 0 && height > 0);
      assert.notDeepEqual(new Float32Array(a), new Float32Array(b));
      points.push(a, b);
      colours.add(colour);
      ovals++;
    },
    tri(a, b, c, colour) { points.push(a, b, c); colours.add(colour); sheets++; },
  }, { species, x: 0, y: 0, z: 0, ...pose });
  assert.ok(points.every(p => p.every(Number.isFinite)));
  assert.ok([...colours].every(Number.isInteger));
  const tip = (axis, sign) => points.reduce((best, p) => sign * (p[axis] - best[axis]) > 0 ? p : best);
  const left = tip(0, -1), right = tip(0, 1);
  return { skins, points, colours, ovals, sheets, vertices, left, right, span: right[0] - left[0],
    top: tip(1, 1)[1], bill: tip(2, -1), tail: tip(2, 1) };
}

test('crests rise above the crown and turn with the head, feet stay on the branch', () => {
  for (const species of Object.keys(spans)) {
    const perched = model(species);
    const alert = model(species, { crest: 1, turn: 0.52, call: 0.5 });
    assert.ok(alert.top > perched.top + (species === 'sulphur' ? 0.06 : 0.014), species);
    assert.ok(alert.bill[0] > 0.016 && alert.bill[1] > perched.bill[1]);
    assert.ok(perched.skins.filter(rows => rows[0][6]?.feathers).length >= 2);
    for (const side of [-1, 1]) {
      const claws = alert.points.filter(([x, y]) => side * x > 0 && y < -0.002);
      assert.ok(claws.some(p => p[2] < 0) && claws.some(p => p[2] > 0));
    }
  }
});

test('gang-gangs have different head colours and black cockatoos keep their long tail panels in flight', () => {
  const red = c => (c >> 16) > 160 && ((c >> 8) & 255) < 72;
  assert.ok([...model('ganggang').colours].some(red));
  assert.ok(![...model('ganggang', { female: true }).colours].some(red));
  for (const distance of [0, 32, 100]) {
    const pose = { spread: 1, distance };
    const black = model('yellowtail', pose);
    assert.ok(black.tail[2] > model('sulphur', pose).tail[2] + 0.1);
    assert.ok(black.skins.some(rows => rows.some(([p, , , c]) =>
      p[2] > 0.2 && (c >> 16) > 180 && (c & 255) < 150)));
  }
});

test('wing tips bank, flap and keep their span as a flock recedes', () => {
  for (const [species, span] of Object.entries(spans)) {
    const pose = { spread: 1 };
    const bank = model(species, { ...pose, bank: 0.6 });
    assert.ok(bank.left[1] > bank.right[1] + 0.45 * span);
    const up = model(species, { ...pose, stroke: 1 });
    const down = model(species, { ...pose, stroke: -1 });
    assert.ok(up.right[1] > down.right[1] + 0.45 * span);
    for (const distance of [0, 15, 23, 55, 150]) {
      for (const spread of [0, 0.5, 1]) {
        const bird = model(species, { distance, spread, crest: 1 });
        if (spread === 1) assert.ok(Math.abs(bird.span - span) < 0.03 * span);
        if (spread === 0) assert.ok(bird.span < span * 0.2);
        assert.ok(bird.vertices <= (distance >= 55 ? 140 : distance >= 23 ? 300 : 1850));
        assert.ok(bird.sheets <= (distance >= 23 ? 16 : 90));
        assert.ok(bird.ovals <= (distance >= 23 ? 10 : 60));
      }
    }
  }
});

test('the curved bill grazes the ground without burying the face, even on smaller galahs', () => {
  for (const species of Object.keys(spans)) {
    const { points } = model(species, { peck: 1, turn: 0.48 });
    const face = points.filter(p => p[2] < -0.095);
    const tip = Math.min(...face.map(p => p[1]));
    assert.ok(tip >= 0 && tip < 0.003, species + ' height ' + tip);
  }
});

test('folded flight feathers rest against the tail instead of pointing down at the feet', () => {
  for (const species of Object.keys(spans)) {
    const { points, tail } = model(species);
    const tips = points.filter(([x, , z]) => Math.abs(x) < 0.02 && z > 0.12 && z < tail[2] * 0.8);
    assert.ok(tips.length && tips.every(p => p[1] > 0.018), species);
  }
});

test('thirty sulphurs overhead fit the shared 1024 flight feather and leaf sheets', () => {
  const bird = model('sulphur', { distance: 15, spread: 1 });
  assert.ok(30 * bird.sheets <= 1024);
});

test('feet release the branch slope as the bird takes off', () => {
  const site = { slope: [0.3, -0.4] };
  const bare = model('galah'), perched = model('galah', { site });
  assert.ok(bare.points.some((p, i) => p[1] < 0 && p[1] !== perched.points[i][1]));
  const rising = model('galah', { spread: 0.5 });
  const leaving = model('galah', { spread: 0.5, site });
  assert.ok(rising.points.every((p, i) => p[1] === leaving.points[i][1]));
});

test('the catchlight disappears behind the eyelid without shifting the hooked bill', () => {
  for (const species of Object.keys(spans)) {
    const open = model(species), blink = model(species, { blink: 1 });
    assert.ok(open.colours.has(0xf4faff) && !blink.colours.has(0xf4faff));
    assert.deepEqual(blink.bill, open.bill);
  }
});
