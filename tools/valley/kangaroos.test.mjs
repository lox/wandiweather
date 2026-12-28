import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { gunzipSync } from 'node:zlib';
import { decodeHeights, decodePlanes } from '../../internal/valley/web/js/decode.js';
import { HeightGrid } from '../../internal/valley/web/js/dem.js';
import { Habitat, PADDOCKS } from '../../internal/valley/web/js/habitat.js';
import { findPaddocks } from '../../internal/valley/web/js/paddocks.js';
import { Kangaroos } from '../../internal/valley/web/js/kangaroos.js';
import { nearLine, worldLine } from '../../internal/valley/web/js/ribbons.js';

const model = file => readFileSync(new URL('../../internal/valley/web/model/' + file, import.meta.url));
const { terrain: { core }, cover, features } = JSON.parse(model('manifest.json'));
const dem = new HeightGrid(core, decodeHeights(gunzipSync(model(core.file)), core));
const dawn = { sun: { altitude: 5 }, month: 1, weather: { rain: 0, gust: 4, speed: 2 } };

function paddock(trees = []) {
  const eye = { x: 75, z: -309, y: dem.at(75, -309) + 1.4 };
  const roos = new Kangaroos({ dem, camera: { position: eye }, trees: {
    around(x, z, range, visit) { for (const tree of trees) visit(tree); },
  } });
  const step = (dt, env = dawn) => {
    const pieces = [];
    roos.update(dt, env, {
      oval: (...args) => pieces.push(args),
      loft(rings) {
        for (let i = 1; i < rings.length; i++) {
          const [p, width, height] = rings[i];
          pieces.push([rings[i - 1][0], p, Math.hypot(...width), Math.hypot(...height)]);
        }
      },
    });
    return pieces;
  };
  return { eye, roos, step };
}

test('mob ranges stay on mapped pasture with trees nearby, clear of roads, fences, buildings and water', () => {
  const map = JSON.parse(gunzipSync(model(features)));
  const { roads, bridges, creeks, ponds, fences, buildings } = map;
  const obstacle = nearLine([...roads, ...bridges, ...creeks, ...ponds, ...fences].map(({ p, w = 0 }) => [worldLine(p), w / 20]), 38);
  const { cell, width, height, x0, y1 } = cover;
  const [surface, , canopy] = decodePlanes(gunzipSync(model(cover.file)), width, height, 3);
  const sites = () => findPaddocks({ kind: surface, share: canopy }, cover, map, dem);
  const extra = sites();
  assert.deepEqual(sites(), extra, 'revisiting the valley finds the same mobs');
  const viewer = { dem, current: { water: { index: [] } }, roofs: [], verandas: [], footprints: [] };
  viewer.habitat = new Habitat(viewer, null, [], extra);
  const homes = new Set(new Kangaroos(viewer).animals.map(a => a.home));
  assert.ok(homes.size > PADDOCKS.length, 'find mobs beyond the handpicked clearings');
  assert.deepEqual([...homes].slice(0, PADDOCKS.length).map(h => [h.x, h.z]), PADDOCKS);
  for (const a of homes) for (const b of homes) {
    if (a !== b) assert.ok(Math.hypot(a.x - b.x, a.z - b.z) > 380, 'only one mob within the 190 m simulation radius');
  }
  for (const { x, z } of homes) {
    assert.equal(obstacle(x, z), null);
    assert.ok(!buildings.some(b => b.r.some(([u, v, w, h]) => Math.hypot(u / 10 - x, v / 10 + z) < 60 + Math.hypot(w, h) / 20)));
    let shelter = false;
    for (let i = -60; i <= 60; i += cell) for (let j = -60; j <= 60; j += cell) {
      const k = Math.floor((z + j + y1) / cell) * width + Math.floor((x + i - x0) / cell);
      const d = Math.hypot(i, j);
      if (d < 37) {
        assert.equal(cover.classes[surface[k]], 'grass');
        assert.ok(canopy[k] <= 1);
      }
      if (d <= 60 && canopy[k] > 3) shelter = true;
    }
    assert.ok(shelter);
  }
});

test('a grazing patch needs nearby shelter and a clear run for every flanker', () => {
  // One 70 m clearing centred at (6000, 6000), surrounded by forest.
  const meta = { x0: 5935, y1: -5935, cell: 10, width: 13, height: 13 };
  const kind = new Uint8Array(169).fill(8), share = new Uint8Array(169);
  for (let row = 3; row <= 9; row++) kind.fill(1, row * 13 + 3, row * 13 + 10);
  const empty = { roads: [], bridges: [], creeks: [], fences: [], buildings: [], ponds: [] };
  const sites = (features, slope = 0) => findPaddocks({ kind, share }, meta, { ...empty, ...features },
    { at(x, z, gradient) { gradient[0] = slope; gradient[1] = 0; return 0; } });
  assert.deepEqual(sites(), [], 'no cover to run towards');
  share[6 * 13 + 11] = 10;
  assert.deepEqual(sites(), [[6000, 6000]]);
  assert.deepEqual(sites({}, 0.6), [], 'keep to gentle ground');
  // A diagonal fence clips the corner, outside the line taken by the leader.
  assert.deepEqual(sites({ fences: [{ p: [60100, -60350, 250, 250] }] }), []);
  assert.deepEqual(sites({ creeks: [{ p: [60400, -59400, 0, -1200], w: 160 }] }), [], 'include the width of the water');
  assert.deepEqual(sites({ buildings: [{ r: [[60500, -60000, 100, 100, 0]] }] }), []);
  assert.deepEqual(sites({ ponds: [{ p: [59000, -59000, 2000, 0, 0, -2000, -2000, 0] }] }), [], 'exclude the pond interior');
});

test('the same mob grazes around twilight, moves independently and stays still with reduced motion', () => {
  const { eye, step } = paddock();
  const still = { ...dawn, reduced: true };
  const parts = step(0, still);
  assert.ok(parts.length >= 75);
  assert.deepEqual(step(0.1, still), parts);
  assert.deepEqual(paddock().step(0, still), parts);
  assert.notDeepEqual(step(0.1), parts);
  for (const p of parts) {
    assert.ok(p.slice(0, 2).flat().every(Number.isFinite));
    assert.ok(p[2] > 0 && p[3] > 0 && Math.hypot(...p[0].map((v, i) => v - p[1][i])) > 0);
  }
  for (const change of [{ sun: { altitude: 65 } }, { sun: { altitude: -16 } }, { weather: { rain: 7 } }]) {
    assert.equal(step(0.1, { ...dawn, ...change }).length, 0);
  }
  eye.y += 300;
  assert.equal(step(0.1).length, 0);
});

test('a close approach starts a staggered retreat towards cover, with airborne and grounded phases', () => {
  const { eye, roos, step } = paddock([{ x: 89, z: -251, height: 16 }, { x: 75, z: -284, height: 5 }]);
  const first = roos.animals[0];
  const mob = roos.animals.filter(a => a.home === first.home);
  const travelled = new Map();
  for (let i = 0; i < 240; i++) step(1 / 60);
  assert.equal(first.z, -295, 'a distant observer can watch them feed');
  eye.z = -299;
  let peak = 0, staggered = false;
  for (let i = 0; i < 360; i++) {
    const { x, z } = first;
    step(1 / 60);
    if (first.run?.time > 0.25) {
      const speed = Math.hypot(first.x - x, first.z - z) * 60;
      assert.ok(speed > 5 && speed < 8, 'the body keeps travelling while the feet touch down');
    }
    for (const a of mob) {
      const height = a.y - dem.at(a.x, a.z);
      peak = Math.max(peak, height);
      assert.ok(height >= -0.02 && height < 0.55);
      assert.ok(Math.abs(a.reach) < 0.45, 'hind feet stay within reach of the hips');
      assert.ok(Math.hypot(a.x - 75, a.z + 284) > 1);
      if (!travelled.has(a) && height > 0.06) travelled.set(a, i);
    }
    if (travelled.size && travelled.size < mob.length) staggered = true;
  }
  assert.ok(staggered && peak > 0.15);
  for (const a of mob) {
    assert.ok(a.z > -282 && a.x > 75, 'head away from the walker and towards the gum');
    assert.ok(Math.hypot(a.x - a.home.x, a.z - a.home.z) < 33);
    assert.equal(a.y, dem.at(a.x, a.z));
  }
});

test('a tree line behind the observer cannot lure the mob towards them', () => {
  const { eye, roos, step } = paddock([{ x: 75, z: -332, height: 15 }]);
  eye.z = -299;
  for (let i = 0; i < 180; i++) step(1 / 60);
  assert.ok(roos.animals[0].z > -295);
});

test('a walker catches a grazing animal’s attention, then the mob relaxes at different times', () => {
  const { eye, step, roos } = paddock();
  const mob = roos.mobs[0], first = mob[0];
  const grazing = first.heading;
  eye.z = -303;
  for (let i = 0; i < 60; i++) step(1 / 60);
  assert.ok(first.alert > 0.85);
  assert.ok(Math.abs(first.heading) < Math.abs(grazing) - 0.2, 'the chest turns towards the visitor');
  let feeding = false, sentinel = false;
  for (let i = 0; i < 240; i++) {
    step(1 / 20);
    if (first.alert < 0.15) feeding = true;
    if (mob.some(a => a.alert > 0.7) && mob.some(a => a.alert < 0.15)) sentinel = true;
  }
  assert.ok(feeding && sentinel);
});

test('a grazing animal reaches the grass on either slope without burying its forepaws', () => {
  for (const slope of [-0.09, 0.09]) {
    const ground = x => (x - 75) * slope;
    const roos = new Kangaroos({ dem: { at: ground }, camera: { position: { x: 75, y: 2, z: -309 } } });
    const a = roos.animals[0];
    a.heading = Math.PI / 2;
    a.phase = 4;
    a.alert = 0;
    let low = Infinity;
    roos.update(0, { ...dawn, reduced: true }, {
      loft(rings) {
        for (const [p] of rings) this.oval(p, p);
      },
      oval(p, q) {
        for (const [x, y, z] of [p, q]) {
          if (x > 75.45 && x < 75.8 && Math.abs(z + 295) < 0.25) low = Math.min(low, y - ground(x));
        }
      },
    });
    assert.ok(low > -0.005 && low < 0.04, `forepaws ${low} m above grass`);
  }
});

test('the dark tail tip flows through the heavy rump into the shoulders, with long forearms and a narrower throat', () => {
  const { roos } = paddock();
  const buck = roos.mobs[0][0];
  roos.mobs = [[buck]];
  Object.assign(buck, { heading: 0, gaze: 0, scale: 1, alert: 1 });
  for (const alert of [1, 0.5, 0]) {
    buck.alert = alert;
    const shapes = [];
    let ovals = 0, vertices = 0;
    roos.update(0, { ...dawn, reduced: true }, {
      oval() { ovals++; },
      loft(rings, sides = 12) {
        vertices += sides * rings.length + 2;
        shapes.push(rings);
      },
    });
    const back = shapes.find(r => r[0][0][2] > buck.z + 1 && r.at(-1)[0][2] < buck.z - 0.1);
    assert.ok(back && back.length >= 16, 'one surface from tail to neck');
    const radius = back.map(r => Math.hypot(...r[1]));
    assert.ok(radius[0] < 0.035 && Math.max(...radius) > 0.14 && radius.at(-1) < 0.105);
    assert.ok(vertices < 3000 && ovals <= 75, 'an entire mob fits the shared buffers');
    const crown = Math.max(...shapes.flat().map(([p]) => p[1] - buck.y));
    if (alert === 1) {
      assert.ok(crown > 1.48 && crown < 1.95, 'alert silhouette');
      const claws = shapes.filter(r => r.at(-1)[3] < 0x453d39 && r.at(-1)[0][1] - buck.y > 0.45 &&
        r.at(-1)[0][1] - buck.y < 0.83 && r.at(-1)[0][2] < buck.z - 0.12);
      assert.ok(claws.length >= 2 && claws.every(r => Math.abs(r.at(-1)[0][0] - buck.x) < 0.1));
    } else if (!alert) assert.ok(crown < 0.94, 'feeding silhouette');
  }
});

// Inspect the rendered contact points independently of the gait controller.
function pose(changes) {
  const roos = new Kangaroos({ dem: { at: () => 0 }, camera: { position: { x: 75, y: 1, z: -305 } } });
  const a = roos.animals[0];
  roos.mobs = [[a]];
  Object.assign(a, { alert: 0, heading: 0, gaze: 0, phase: 0, scale: 1 }, changes);
  const shapes = [];
  roos.update(0, { ...dawn, reduced: true }, {
    oval() {},
    loft(rings) {
      shapes.push(rings.map(([[x, h, z], w, d]) => ({
        f: a.z - z, h, w: x - a.x, r: Math.hypot(...w), df: -d[2], dh: d[1],
      })));
    },
  });
  return shapes;
}

test('a feeding step takes weight on the hands and tail as both feet swing through', () => {
  function contacts(changes) {
    const shapes = pose(changes);
    const tips = shapes.map(r => r.at(-1));
    const hands = tips.filter(p => p.f > 0.48 && p.h < 0.16 && Math.abs(p.w) > 0.09);
    const feet = tips.filter(p => p.f > 0.15 && p.f < 0.43 && p.h < 0.16);
    assert.equal(hands.length, 2);
    assert.equal(feet.length, 2);
    return { hands, feet, tail: shapes[0][0], rump: Math.max(...shapes[0].map(p => p.h)) };
  }
  const rest = contacts({});
  const reach = contacts({ tailReach: 0.13, handReach: 0.13, handLift: 0.05, tailLift: 0.04 });
  const braced = contacts({ brace: 1, footLift: 0.105 });
  assert.deepEqual(rest.feet, reach.feet);
  for (let i = 0; i < 2; i++) {
    assert.ok(reach.hands[i].h > 0.05 && reach.hands[i].f > rest.hands[i].f + 0.12);
    assert.ok(braced.hands[i].h < 0.025 && braced.feet[i].h > 0.1);
  }
  assert.ok(reach.tail.h > rest.tail.h + 0.03 && reach.tail.f > rest.tail.f + 0.12);
  assert.ok(braced.tail.h < 0.05 && braced.rump > rest.rump + 0.03);
});

test('the neck swings around the hip without shortening the torso halfway up', () => {
  for (const alert of [0, 0.25, 0.5, 0.75, 1]) {
    const back = pose({ alert })[0];
    const top = back.at(-1);
    const hip = back.find(p => p.r > 0.165);
    assert.ok(Math.hypot(top.f - hip.f, top.h - 0.6) > 0.635, 'neck stays clear of the pelvis at ' + alert);
  }
});

test('some mobs have one pouch joey, visible on watch and tucked away for a bound', () => {
  const mothers = paddock().roos.mobs.map(mob => mob.filter(a => a.joey));
  assert.equal(mothers[0].length, 1);
  assert.ok(mothers.some(m => m.length === 0) && mothers.every(m => m.length <= 1));
  const heads = changes => {
    const shapes = pose({ alert: 1, ...changes });
    const hip = shapes[0].find(p => p.r > 0.165);
    return shapes.filter(r => r.some(p =>
      p.h > 0.54 && p.h < 0.95 && p.f - hip.f > 0.46 && Math.abs(p.w) < 0.1) && r[0].r < 0.015);
  };
  assert.equal(heads({ joey: false }).length, 0);
  assert.ok(heads({ joey: true }).length > 0);
  for (const changes of [{ alert: 0 }, { running: 1 }]) {
    const count = joey => pose({ ...changes, joey }).length;
    assert.ok(count(true) <= count(false) + 1, 'no exposed face while tucked away');
  }
});

test('the heel rolls ahead of the toes and the forearms retain depth in flight', () => {
  const walk = pose({ brace: 1, footLift: 0.08 });
  const feet = walk.filter(r => r.at(-1).f > 0.17 && r.at(-1).f < 0.29 && r.at(-1).h < 0.15);
  assert.equal(feet.length, 2);
  assert.ok(feet.every(r => r[1].h - r.at(-1).h > 0.047));
  const leap = pose({ alert: 1, running: 1, hop: 0.95 });
  const arms = leap.filter(r => r.at(-1).f > 0.45 && r.at(-1).h > 0.28 && r.at(-1).h < 0.6);
  assert.equal(arms.length, 2);
  for (const arm of arms) {
    // The broadest bit of forearm should still be round when horizontal.
    const ring = arm.find(r => r.f > 0.518 && r.r > 0.036);
    assert.ok(ring && ring.dh > 0.027);
  }
});

test('the forearms keep a bend and a stable reach as the hands take weight', () => {
  for (const alert of [0.25, 0.5, 0.75]) {
    const front = pose({ alert }).filter(r => r.at(-1).f > 0.2 && r.at(-1).h < 0.68 && Math.abs(r.at(-1).w) > 0.045 && r[0].h > 0.51 && r.length > 12);
    assert.equal(front.length, 2);
    for (const arm of front) {
      const drop = arm[0].h - arm.at(-1).h;
      assert.ok(drop < 0.585, 'shoulder to claw drop of ' + drop);
    }
  }
});

test('a relaxed lookout settles its weight back over its tail while its feet stay planted', () => {
  const stance = alert => {
    const shapes = pose({ alert });
    const back = shapes[0];
    const hip = back.find(p => p.r > 0.165);
    const legs = shapes.filter(r => r[0].h > 0.6 && r.at(-1).h < 0.05 && r.at(-1).f < 0);
    assert.equal(legs.length, 2);
    return { hip, legs, neck: back.at(-1) };
  };
  const watch = stance(1), feeding = stance(0);
  assert.ok(watch.neck.f - watch.hip.f > 0.51);
  for (const [i, leg] of watch.legs.entries()) {
    const heel = leg.at(-1), knee = leg.find(p => p.h < 0.4);
    assert.ok(Math.abs(heel.f - feeding.legs[i].at(-1).f) < 1e-6);
    assert.ok(Math.abs(knee.f - heel.f) < 0.105);
  }
});

test('the haunch rounds up into the flank and the fingers separate below the palm', () => {
  const { roos } = paddock(), a = roos.animals[0];
  roos.mobs = [[a]];
  Object.assign(a, { heading: 0, scale: 1, phase: 0, alert: 1 });
  const tips = [];
  roos.update(0, { ...dawn, reduced: true }, {
    loft() {},
    oval(p, q) {
      if (q[1] < a.y + 0.7 && q[1] > a.y + 0.46 && p[1] - q[1] > 0.01 &&
          a.z - q[2] > 0.13 && Math.abs(q[0] - a.x) < 0.1) tips.push(q);
    },
  });
  for (const sign of [-1, 1]) {
    const hand = tips.filter(q => sign * (q[0] - a.x) > 0);
    assert.ok(hand.length >= 5);
    assert.ok(Math.max(...hand.map(q => q[0])) - Math.min(...hand.map(q => q[0])) > 0.042);
  }
  const thighs = pose({ alert: 1 }).filter(r => r[0].h > 0.6 && r.at(-1).f < 0 && r.at(-1).h < 0.05);
  assert.equal(thighs.length, 2);
  for (const thigh of thighs) {
    assert.ok(thigh.some(p => p.h > 0.68 && Math.abs(p.w) + p.r > 0.2));
  }
});

test('the upright back rises smoothly over the pelvis without a step at the tail root', () => {
  for (const joey of [false, true]) {
    const [back] = pose({ alert: 1, joey });
    const top = back.filter(p => p.r > 0.14).map(p => [p.f + p.df, p.h + p.dh]);
    for (let i = 1; i < top.length; i++) {
      const rise = top[i][1] - top[i - 1][1];
      assert.ok(rise > 0.013, 'the rump flattens or folds back by the tail');
    }
  }
});
