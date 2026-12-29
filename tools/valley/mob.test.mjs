import assert from 'node:assert/strict';
import test from 'node:test';
import { Kangaroos } from '../../internal/valley/web/js/kangaroos.js';

function paddock(at = () => 0) {
  const eye = { x: 75, y: 1.4, z: -305 };
  const roos = new Kangaroos({ camera: { position: eye }, dem: { at }, trees: { around() {} } });
  const batch = { oval() {}, loft() {} };
  const env = { sun: { altitude: 4 }, weather: { rain: 0, gust: 2 } };
  const tick = (dt, reduced = false) => roos.update(dt, { ...env, reduced }, batch);
  return { eye, tick, mobs: roos.mobs, group: roos.mobs[0] };
}

test('the greys have a lookout, feeding companions and independent glances at the paddock preview', () => {
  const { tick, group: [buck, ...others] } = paddock();
  const directions = new Set();
  for (let i = 0; i < 80; i++) {
    tick(0.05);
    assert.ok(buck.alert > 0.9);
    assert.ok(others.every(a => a.alert < 0.25));
    assert.ok(Math.abs(Math.sin(buck.heading)) > 0.8, 'a clear side profile');
    directions.add(Math.round(buck.gaze * 10));
  }
  assert.ok(directions.size >= 3, 'the lookout turns its head while its feet stay planted');
  let changed = false;
  for (let i = 0; i < 180; i++) {
    tick(0.05);
    if (buck.alert < 0.15 && others.some(a => a.alert > 0.85)) changed = true;
  }
  assert.ok(changed, 'the big animal returns to grazing');
});

test('the mob loads its hind legs before springing away and fans out into separate lanes', () => {
  const { tick, group, eye } = paddock();
  eye.z = -299;
  const launch = new Map();
  const headings = new Set(), speeds = new Set();
  let crouch = 0, grounded = 0;
  const leader = group[0];
  let planted;
  for (let i = 0; i < 600; i++) {
    tick(0.01);
    if (leader.x === leader.home.x && leader.z === leader.home.z) crouch = Math.max(crouch, leader.compress);
    for (const a of group) {
      if (a.y > 0 && !launch.has(a)) launch.set(a, i);
      if (i === 150) {
        headings.add(Math.round(a.heading * 100));
        speeds.add(Math.round(a.run.step / a.run.period * 10));
      }
    }
    if (leader.y === 0 && leader.running > 0.7) {
      // Project the feet from the model's local forward axis back into the field.
      const x = leader.x + Math.sin(leader.heading) * leader.reach * leader.scale;
      const z = leader.z - Math.cos(leader.heading) * leader.reach * leader.scale;
      if (planted) {
        assert.ok(Math.hypot(x - planted.x, z - planted.z) < 0.001);
        grounded++;
      }
      planted = { x, z };
    } else planted = null;
  }
  assert.ok(crouch > 0.6 && grounded > 20);
  assert.ok(launch.size === group.length && Math.max(...launch.values()) - Math.min(...launch.values()) > 18);
  assert.ok(headings.size > 1 && speeds.size > 1);
  assert.ok(group.every(a => !a.run && !a.hop && !a.compress && !a.running && !a.reach));
});

test('the aerial arc follows gravity over uneven ground and is independent of frame rate', () => {
  const field = (x, z) => 0.15 * Math.sin(z + 295);
  const fast = paddock(field), slow = paddock(field);
  fast.eye.z = slow.eye.z = -299;
  const a = fast.group[0], b = slow.group[0];
  let height = [];
  let checked = 0;
  for (let i = 1; i <= 600; i++) {
    fast.tick(1 / 120);
    if (i % 5 === 0) {
      slow.tick(1 / 24);
      assert.ok(Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z) < 0.001);
    }
    if (a.hop > 0.2) {
      height.push(a.y);
      if (height.length === 3) {
        const [u, v, w] = height;
        assert.ok(Math.abs((u + w - 2 * v) * 120 ** 2 + 9.81) < 0.001);
        checked++;
        height.shift();
      }
    } else height = [];
  }
  assert.ok(checked > 120);
});

test('a staggered start keeps companions clear of one another along the escape route', () => {
  const { eye, tick, mobs } = paddock();
  for (const mob of mobs) {
    const { x, z } = mob[0].home;
    eye.x = x;
    eye.z = z - 4;
    for (let frame = 0; frame < 60; frame++) {
      tick(0.1);
      for (let i = 0; i < mob.length; i++) for (let j = i + 1; j < mob.length; j++) {
        const a = mob[i], b = mob[j];
        assert.ok(Math.hypot(a.x - b.x, a.z - b.z) > 1, `animals overlap in paddock at ${x}, ${z}`);
      }
    }
  }
});

test('stopping at the tree line does not replay a startle from the near end of the paddock', () => {
  const { eye, tick, group: [buck] } = paddock();
  eye.z = -303;
  tick(0.1);
  eye.z = -299;
  tick(0.1);
  const heading = buck.run.heading;
  for (let i = 0; i < 80; i++) tick(0.1);
  assert.ok(Math.abs(heading - buck.heading) < 0.01);
  assert.equal(buck.watch, 0);
});

test('a feeding step plants the hands and tail before bringing both hind feet through', () => {
  const { tick, group } = paddock();
  const a = group[1], start = { x: a.x, z: a.z };
  let arms = 0, loaded = 0, hands, tail, heels, pull = 0, chew = 0;
  const at = offset => [
    a.x + Math.sin(a.heading) * offset * a.scale, a.z - Math.cos(a.heading) * offset * a.scale,
  ];
  const fixed = (from, to) => assert.ok(Math.hypot(from[0] - to[0], from[1] - to[1]) < 0.001);
  for (let i = 0; i < 240; i++) {
    tick(1 / 60);
    if (a.handLift > 0.02 && a.tailLift > 0.01) {
      arms++;
      assert.equal(a.footLift, 0);
      if (heels) fixed(heels, at(a.reach));
      heels = at(a.reach);
    }
    if (a.footLift > 0.01) {
      loaded++;
      assert.ok(arms > 0 && a.brace > 0.8);
      assert.equal(a.handLift + a.tailLift, 0);
      if (hands) {
        fixed(hands, at(a.handReach));
        fixed(tail, at(a.tailReach));
      }
      hands = at(a.handReach);
      tail = at(a.tailReach);
    }
    if (a.bite > 0.8) pull++;
    if (a.chew > 0.65 && a.bite < 0.25) chew++;
  }
  assert.ok(arms >= 5 && loaded >= 10 && pull && chew);
  const progress = Math.hypot(a.x - start.x, a.z - start.z);
  assert.ok(progress > 0.15 && progress < 0.4);
  assert.ok(group.every(b => b.seed > 0 && b.seed < 1));
  assert.equal(new Set(group.map(b => b.seed)).size, group.length);
});

test('grazing pauses with reduced motion and the animal gets its feet down before fleeing', () => {
  const { tick, eye, group } = paddock();
  const a = group[1];
  for (let i = 0; i < 240 && !(a.footLift > 0.05); i++) tick(1 / 60);
  assert.ok(a.footLift > 0.05);
  const frozen = structuredClone(a);
  for (let i = 0; i < 20; i++) tick(0.1, true);
  assert.deepEqual(a, frozen);
  eye.z = -299;
  for (let i = 0; i < 36 && !a.run; i++) {
    const { x, z } = a;
    tick(1 / 60);
    assert.ok(Math.hypot(x - a.x, z - a.z) < 0.05, 'no jump back to the start of the step');
  }
  assert.ok(a.run);
  assert.equal(a.footLift + a.handLift + a.tailLift + a.brace, 0);
});

test('an undisturbed mob crops nearby pasture slowly without drifting out of the clearing', () => {
  const { tick, group } = paddock();
  const origins = group.map(({ x, z }) => ({ x, z }));
  for (let i = 0; i < 1200; i++) {
    tick(0.1);
    for (const [j, a] of group.entries()) {
      assert.ok(Math.hypot(a.x - origins[j].x, a.z - origins[j].z) < 1.6);
      for (const b of group.slice(j + 1)) assert.ok(Math.hypot(a.x - b.x, a.z - b.z) > 1.9);
    }
  }
  assert.ok(group.every((a, j) => Math.hypot(a.x - origins[j].x, a.z - origins[j].z) > 0.3));
});
