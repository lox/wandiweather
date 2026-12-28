import assert from 'node:assert/strict';
import test from 'node:test';
import { drawHead } from '../../internal/valley/web/js/roo-head.js';

function model(pose = {}, close = true, point = (f, h, w) => [f, h, w]) {
  const skins = [], details = [], points = [];
  let vertices = 0;
  const batch = {
    loft(rings, sides = 12) {
      vertices += rings.length * sides + 2;
      skins.push(rings);
      for (const [centre, width, height, , , , { cup = 0, tints } = {}] of rings) {
        if (tints) {
          assert.equal(tints.length, sides);
          for (const tint of tints) {
            assert.ok(Number.isInteger(tint) && tint >= 0 && tint <= 0xffffff);
          }
        }
        for (let j = 0; j < sides; j++) {
          const t = j * 2 * Math.PI / sides;
          points.push(centre.map((v, k) => v + width[k] * Math.cos(t) + height[k] * (Math.sin(t) + cup * Math.cos(t) ** 2)));
        }
      }
    },
    oval(start, end, width, height, tint) {
      assert.ok(width > 0 && height > 0);
      assert.notDeepEqual(start, end);
      details.push([start, end, width, height, tint]);
      points.push(start, end);
    },
  };
  drawHead({ phase: 0, alert: 1, gaze: 0, running: 0, watch: 0, fur: 0x83786b, ...pose },
    batch, point, 0, 0, 0, close);
  assert.ok(points.every(p => p.every(Number.isFinite)));
  const tip = points.reduce((best, p) => p[0] > best[0] ? p : best);
  return { skins, details, points, vertices, tip };
}

test('the nose dips to the pasture and the chin chews independently of the skull', () => {
  const up = model();
  assert.ok(up.tip[0] > 0.16 && up.tip[1] < 0);
  const bite = model({ alert: 0, bite: 1, chew: 0 });
  const height = Math.min(...bite.points.map(p => p[1]));
  assert.ok(height < -0.17 && height > -0.21);
  const chewing = model({ alert: 0, bite: 1, chew: 1 });
  assert.deepEqual(bite.tip, chewing.tip);
  assert.notDeepEqual(bite.skins, chewing.skins);
});

test('ears listen independently and fold back for a bound', () => {
  const tips = pose => {
    const { points } = model(pose);
    return [-1, 1].map(side => points.filter(p => p[2] * side > 0).reduce((a, b) => a[1] > b[1] ? a : b));
  };
  const rest = tips({ seed: 0.3 });
  const watch = tips({ seed: 0.3, watch: 1 });
  const run = tips({ seed: 0.3, running: 1 });
  for (let i = 0; i < 2; i++) {
    assert.ok(rest[i][1] > 0.16);
    assert.ok(run[i][0] < rest[i][0] - 0.035);
    assert.notDeepEqual(rest[i], watch[i]);
  }
  assert.ok(Math.abs(rest[0][2] + rest[1][2]) > 0.001);
});

test('a smaller head follows its own pivot, including eyelashes and muzzle details', () => {
  const pose = { gaze: 0.61, phase: 2.3, chew: 0.82, seed: 0.85 };
  const point = (f, h, w) => [2 + w * 0.42, 1 + h * 0.42, -3 - f * 0.42];
  const full = model(pose);
  const small = model(pose, true, point);
  full.points.forEach((p, i) => {
    const expected = point(...p);
    assert.ok(Math.hypot(...small.points[i].map((v, j) => v - expected[j])) < 1e-8);
  });
  full.details.forEach((d, i) => {
    for (const j of [2, 3]) assert.ok(Math.abs(small.details[i][j] - d[j] * 0.42) < 1e-8);
  });
});

test('near and distant heads fit a mob in the shared batch', () => {
  const near = model(), far = model({}, false);
  assert.ok(near.vertices < 820 && near.details.length < 42);
  assert.ok(far.vertices < near.vertices / 2 && far.details.length < near.details.length / 2);
});

test('cheeks blend into the skull and each ear has a continuous scooped inner surface', () => {
  const { skins } = model();
  const ears = skins.filter(rows => rows.some(row => row[6]?.cup > 1));
  assert.equal(ears.length, 2);
  const marked = skins.filter(rows => rows.some(row => row[6]?.tints));
  assert.ok(marked.length > ears.length);
});

test('an attentive grey has splayed ears and the eyes sit well inside its broad cheeks', () => {
  const { points, details } = model({ watch: 1, seed: 0.46 });
  const width = row => Math.max(...row.map(p => p[2])) - Math.min(...row.map(p => p[2]));
  const cheeks = width(points.filter(p => p[1] < 0.02));
  const ears = width(points.filter(p => p[1] > 0.12));
  assert.ok(cheeks > 0.17);
  assert.ok(ears > 1.38 * cheeks);
  const glints = details.filter(d => d[4] === 0xe4e4db);
  assert.equal(glints.length, 2);
  const eyes = width(glints.map(d => d[0]));
  assert.ok(eyes > 0.5 * cheeks && eyes < 0.73 * cheeks);
});

test('a darker centre streak blends into the pale brows above the eyes', () => {
  const { skins } = model();
  const brow = skins[0].filter(r => r[6]?.tints);
  assert.ok(brow.some(r => r[6].tints[6] < r[6].tints[4] && r[6].tints[6] < r[6].tints[8]));
});
