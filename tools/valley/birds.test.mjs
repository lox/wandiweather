import assert from 'node:assert/strict';
import test from 'node:test';
import { Birds } from '../../internal/valley/web/js/birds.js';

const fair = { weather: { wind: [0, 0], speed: 0, gust: 0, rain: 0, temp: 24 }, sun: { altitude: 26 }, month: 2, seconds: 0, reduced: false, reaches: [] };
function field() {
  const eye = { x: 10, y: 1.6, z: 10 };
  const posts = [{ x: 19, y: 1.25, z: 15 }, { x: -13, y: 1.25, z: 12 }, { x: 40, y: 1.25, z: 8 }];
  const habitat = { cover: () => 1, posts(x, z, r) { return posts.filter(p => Math.hypot(x - p.x, z - p.z) <= r); } };
  const visitor = { camera: { position: eye }, dem: { at: () => 0 }, decks: [], trees: { tiles: [], around() {} } };
  const birds = new Birds(visitor, habitat);
  const tick = (env = fair, dt = 0.05) => birds.update(dt, env);
  return { visitor, eye, birds, tick, posts };
}

test('a magpie leaves its timber post when approached, climbs, folds its wings and forages', () => {
  const { birds, eye, tick, posts } = field();
  tick();
  const b = birds.singer('magpie');
  assert.ok(b && posts.some(p => p.x === b.x && p.y === b.y && p.z === b.z));
  eye.x = b.x + 0.8;
  eye.z = b.z - 1;
  let high = 0, open = 0, closed = false, feeding = false;
  for (let i = 0; i < 1000; i++) {
    const { x, y, z } = b;
    tick();
    assert.ok(Math.hypot(x - b.x, y - b.y, z - b.z) < 1, 'continuous flight');
    high = Math.max(high, b.y);
    open = Math.max(open, b.spread);
    if (open > 0.9 && b.spread === 0) closed = true;
    if (b.peck > 0.5 && b.y === 0) feeding = true;
  }
  assert.ok(high > 1.7 && open > 0.95 && closed && feeding);
});

test('a live perch uses the same turn, crown width and limb height as the tree, even with a reused tree object', () => {
  const { birds, visitor, tick, eye } = field();
  visitor.trees.shapes = [{ height: 20, perches: [[1, 8, 0, 0.05]] }];
  visitor.trees.around = (x, z, r, visit) => {
    const tree = { x: 14, z: 15, y: 0, height: 10, turn: Math.PI / 2, wide: 1.8, hash: 0.5, shape: 0 };
    if (Math.hypot(x - 14, z - 15) <= r) visit(tree);
    tree.z = 800;
  };
  tick();
  const b = birds.singer('kookaburra') || birds.singer('currawong');
  assert.equal(b.x, 14);
  assert.equal(b.z, 16.8);
  assert.ok(b.y > 4 && b.y < 4.06);
  eye.x += 25;
  tick();
  assert.equal(birds.singer(b.species), b);
  tick({ ...fair, sun: { altitude: -15 } });
  assert.equal(birds.singer(b.species), undefined);
});

test('swallows follow connected water, banking at the end of each low pass', () => {
  const { birds, tick } = field();
  const reaches = Array.from({ length: 9 }, (_, k) => ({
    ax: 12, ay: 0.4 - k * 0.1, az: -26 + 8 * k, dx: 0, dy: -0.1, dz: 8, length: 8, half: 3,
  }));
  let low = Infinity, high = 0, turn = 0, north = 0, south = 0;
  for (let i = 0; i < 300; i++) {
    tick({ ...fair, reaches, seconds: i * 0.05 });
    assert.equal(birds.swallows.length, 2);
    for (const b of birds.swallows) {
      const h = b.y - (0.4 - (b.z + 26) / 80);
      assert.ok(h > 0.17 && Math.abs(b.x - 12) < 3);
      low = Math.min(low, h);
      high = Math.max(high, h);
      north = Math.max(north, Math.cos(b.heading));
      south = Math.min(south, Math.cos(b.heading));
      turn = Math.max(turn, Math.abs(b.bank));
    }
  }
  assert.ok(low < 0.6 && high > 1.4 && north > 0.9 && south < -0.9 && turn > 0.5);
  for (const env of [{ reduced: true }, { month: 7 }, { weather: { ...fair.weather, rain: 8 } }]) {
    tick({ ...fair, reaches, ...env });
    assert.equal(birds.swallows.length, 0);
  }
});

test('a startled gum bird takes a different branch in its own territory, never a feeding spot', () => {
  const { birds, visitor, tick, eye } = field();
  visitor.trees.shapes = [{ height: 10, perches: [[1, 3, 0, 0.05]] }];
  visitor.trees.around = (x, z, r, visit) => {
    for (const a of [14, 23]) if (Math.hypot(x - a, z - 15) <= r) {
      visit({ x: a, z: 15, y: 0, height: 10, turn: 0, wide: 1, hash: 0.5, shape: 0 });
    }
  };
  tick();
  const b = birds.singer('kookaburra') || birds.singer('currawong');
  eye.x = b.x;
  eye.z = b.z;
  eye.y = b.y;
  for (let i = 0; i < 65; i++) tick();
  assert.equal(b.x, 24);
  assert.equal(b.y, 3.05);
  assert.ok(b.site.tree);
});

test('a swallow banks continuously around a 45 degree bend at 60 fps', () => {
  const { birds, tick } = field();
  const reaches = [];
  let ax = 10, az = -10;
  for (let i = 0; i < 8; i++) {
    const dx = i < 4 ? 0 : 3.5, dz = i < 4 ? 5 : 3.5;
    reaches.push({ ax, ay: 0, az, dx, dy: 0, dz, length: Math.hypot(dx, dz), half: 3 });
    ax += dx;
    az += dz;
  }
  let last;
  for (let i = 0; i < 1100; i++) {
    tick({ ...fair, reaches, seconds: i / 60 }, 1 / 60);
    const b = birds.swallows[0];
    if (last) {
      assert.ok(Math.hypot(b.x - last.x, b.y - last.y, b.z - last.z) < 0.21);
      assert.ok(Math.abs(b.bank - last.bank) < 0.3);
    }
    last = { ...b };
  }
});

test('kookaburras scan calmly and keep their head steadier through a call', () => {
  const { birds, tick } = field();
  tick();
  const b = birds.singer('magpie');
  // Start at rest, without carrying the magpie's last head angle.
  Object.assign(b, { species: 'kookaburra', turn: 0, other: null });
  const turns = [];
  for (let i = 0; i < 240; i++) {
    const before = b.turn;
    b.call = i >= 120 ? 1 : 0;
    tick();
    turns.push(b.turn);
    if (i) assert.ok(Math.abs(b.turn - before) < 0.14);
  }
  assert.ok(Math.max(...turns) > 0.18 && Math.min(...turns) < -0.18);
  assert.ok(turns.every(t => Math.abs(t) < 0.34));
  assert.ok(turns.slice(150).every(t => Math.abs(t) < 0.13));
});

test('both sets of claws follow the slope of a rotated gum branch', async () => {
  const { drawBird } = await import('../../internal/valley/web/js/plumage.js');
  const { visitor, tick, birds } = field();
  visitor.trees.shapes = [{ height: 10, perches: [[1, 3, 0, 0.05, 1, 0.35, 0]] }];
  visitor.trees.around = (x, z, r, visit) => {
    if (Math.hypot(x - 14, z - 15) < r) visit({ x: 14, y: 0, z: 15, turn: Math.PI / 2, height: 10, wide: 1, shape: 0, hash: 0 });
  };
  tick();
  const b = birds.singer('kookaburra') || birds.singer('currawong');
  const toes = [];
  drawBird({ loft() {}, tri() {}, oval(a, p, w, h, tint) { if (tint === 0x231f1e) toes.push(p); } },
    { ...b, species: 'kookaburra', heading: 0.1, distance: 4 });
  assert.equal(toes.length, 4);
  for (const [, h, z] of toes) {
    const bark = b.site.y + (z - b.site.z) * 0.35;
    assert.ok(h < bark && h > bark - 0.012);
  }
});

test('a magpie walks in short turning bouts, stopping to feed without stepping off its patch', () => {
  const { birds, tick } = field();
  tick();
  const b = birds.singer('magpie');
  const { x, z } = b.other;
  birds.habitat.cover = (u, v) => Math.hypot(u - x, v - z) < 0.6 ? 1 : 0;
  Object.assign(b, { site: b.other, other: null, time: 0 });
  let walking = false, feeding = false, turned = false;
  const initial = b.heading;
  for (let i = 0; i < 400; i++) {
    const u = b.site.x, v = b.site.z;
    tick();
    assert.equal(birds.habitat.cover(b.x, b.z), 1);
    assert.equal(b.y, 0);
    const step = Math.hypot(b.x - u, b.z - v);
    assert.ok(step < 0.04);
    walking ||= step > 0.006 && Math.abs(b.step) > 0.4;
    feeding ||= !step && b.peck > 0.8;
    turned ||= Math.abs(b.heading - initial) > 0.5;
  }
  assert.ok(walking && feeding && turned);
});

test('a resident lands through a shower and stays put in wind until the weather clears', () => {
  const { birds, tick, eye } = field();
  tick();
  const b = birds.singer('magpie');
  eye.x = b.x;
  eye.z = b.z;
  for (let i = 0; i < 15; i++) tick();
  assert.ok(b.spread > 0);
  const wet = { ...fair, weather: { ...fair.weather, rain: 3 } };
  tick(wet);
  assert.ok(b.spread > 0, 'finish the approach');
  for (let i = 0; i < 50; i++) tick(wet);
  assert.ok(b.site.grass && !b.flight);
  eye.x = b.x;
  eye.z = b.z;
  for (let i = 0; i < 400; i++) {
    tick(i < 200 ? wet : { ...fair, weather: { ...fair.weather, speed: 12, gust: 15 } });
    assert.ok(birds.active && !b.flight);
  }
  for (let i = 0; i < 15; i++) tick();
  assert.ok(b.flight);
  tick({ ...fair, weather: { ...fair.weather, gust: 21 }, reduced: true });
  assert.ok(birds.active && !birds.singer('magpie'));
  assert.ok(!b.flight && !b.spread && !b.stroke && !b.bank && !b.pitch);
  assert.deepEqual([b.x, b.y, b.z], [b.site.x, b.site.y, b.site.z]);
});

test('rosellas arrive in small groups and keep separate branches from the other residents', () => {
  const { birds, visitor, tick, eye } = field();
  visitor.trees.shapes = [{ height: 12, perches: [[1, 3, 0, 0.05], [-1, 4, 0, 0.05]] }];
  visitor.trees.around = (x, z, r, visit) => {
    for (const u of [5, 10, 15, 20, 25]) if (Math.hypot(x - u, z - 47) < r) {
      visit({ x: u, y: 0, z: 47, height: 12, turn: 0, wide: 1, hash: 0.5, shape: 0 });
    }
  };
  eye.z = 41;
  tick();
  const group = birds.flock.filter(b => b.species === 'rosella');
  assert.ok(group.length >= 2 && group.length <= 4);
  const perches = birds.flock.flatMap(b => [b.site, b.other]).filter(p => p?.tree);
  for (const [i, p] of perches.entries()) {
    assert.ok(perches.slice(i + 1).every(q => Math.hypot(p.x - q.x, p.y - q.y, p.z - q.z) > 0.45));
  }
  const b = group[0];
  b.wait = 0;
  let beats = 0, air = 0, staggered = false, together = false;
  for (let i = 0; i < 280; i++) {
    const last = b.stroke;
    tick(fair, 0.01);
    staggered ||= b.spread > 0 && group[1].spread === 0;
    together ||= group.every(p => p.spread > 0);
    if (b.spread > 0.9) {
      air += 0.01;
      if (b.stroke > 0 && last <= 0) beats++;
    }
    if (air && !b.flight) break;
  }
  assert.ok(staggered && together, 'companions lift off just behind the first bird');
  assert.ok(air > 0.4 && beats / air > 6, 'rapid beats distinguish rosellas from magpies');
});
