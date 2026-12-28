import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { gunzipSync } from 'node:zlib';
import { decodeHeights, decodePlanes } from '../../internal/valley/web/js/decode.js';
import { HeightGrid } from '../../internal/valley/web/js/dem.js';
import { Ephemeris } from '../../internal/valley/web/js/ephemeris.js';
import { LiftGuide } from '../../internal/valley/web/js/guidance.js';
import { PLACES, START } from '../../internal/valley/web/js/places.js';
import { Explorer } from '../../internal/valley/web/js/explore.js';
import { lift, Paraglider } from '../../internal/valley/web/js/paraglider.js';
import { Thermals } from '../../internal/valley/web/js/thermals.js';

const still = { wind: [0, 0], heap: 0, wet: 0, base: 1500 };

function pilot({ x = 0, z = 0, heading = 0, height = 6 } = {}, dem = { at: () => 300 }) {
  return new Paraglider({
    viewer: { dem, trees: { top: () => -Infinity } },
    floor: (x, z) => dem.at(x, z),
    bump() {},
  }, { x, y: dem.at(x, z) + height, z, heading });
}

function fly(p, seconds, { turn = 0, bar = 0, air = still, hz = 60 } = {}) {
  for (let i = 0; i < seconds * hz; i++) p.fly(1 / hz, turn, bar, air);
}

const model = name => readFileSync(new URL('../../internal/valley/web/model/' + name, import.meta.url));
const { terrain: { core }, cover } = JSON.parse(model('manifest.json'));
const dem = new HeightGrid(core, decodeHeights(gunzipSync(model(core.file)), core));

function mystic() {
  return pilot({ x: -1260, z: -2403.2, heading: -2.8 * Math.PI / 180 }, dem);
}

test('a glide starts at the supplied feet and carries on in the direction of travel', () => {
  const heading = Math.PI / 2;
  const p = pilot({ x: 722, z: 115, height: 65, heading });
  assert.deepEqual([p.x, p.y, p.z, p.height, p.heading], [722, 365, 115, 65, heading]);
  fly(p, 1);
  assert.ok(Math.abs(p.x - 732) < 0.001);
  assert.equal(p.z, 115);
  assert.equal(p.result, null);
});

test('leaving Mystic hands-off clears the slope and loses altitude over the valley', () => {
  const p = mystic();
  const launch = p.y;
  assert.ok(launch > 780 && launch < 800);
  assert.equal(p.height, 6);
  fly(p, 20);
  assert.ok(p.z < -2590 && p.height > 30 && p.y < launch);
  assert.equal(p.result, null);
});

test('trim is 36 km/h through the air and a west wind drifts the pilot east without turning', () => {
  const p = pilot();
  const { x, y, z } = p;
  fly(p, 2, { air: { ...still, wind: [3, 0] } });
  assert.ok(Math.abs(p.x - x - 6) < 0.001);
  assert.ok(Math.abs(p.z - z + 20) < 0.001);
  assert.ok(y - p.y > 2 && y - p.y < 3);
  assert.equal(p.heading, 0);
  fly(p, 2, { air: { ...still, wind: [-3, 0] } });
  assert.ok(Math.abs(p.x - x) < 0.001, 'the wind can change during a glide');
});

test('rising air stays distinct from the extra sink in a bank or under brakes', () => {
  const p = pilot({ height: 95 });
  const air = { ...still, thermals: { lift: () => 2.5 } };
  fly(p, 1, { air });
  const straight = p.climb;
  assert.equal(p.lift, 2.5);
  fly(p, 2, { air, turn: 1, bar: -1 });
  assert.equal(p.lift, 2.5);
  assert.ok(p.climb < straight - 1);
  fly(p, 1);
  assert.equal(p.lift, 0);
});

test('the descent from Mystic reaches the same valley floor at low frame rates', () => {
  const descent = hz => {
    const p = mystic();
    const options = { hz, air: { ...still, wind: [0, 5 / 3.6] } };
    // Fly out past the trees, bank right, then brake on the long final leg.
    fly(p, 15, options);
    fly(p, 1.1, { ...options, turn: 1 });
    fly(p, 107.9, options);
    fly(p, 146, { ...options, bar: -1 });
    assert.equal(p.result, null);
    fly(p, 30, { ...options, bar: -1 });
    assert.equal(p.result, 'landed');
    assert.ok(Math.hypot(p.x + 192, p.z + 3860) < 10);
    return p;
  };
  const slow = descent(10), fast = descent(60);
  assert.ok(Math.hypot(slow.x - fast.x, slow.z - fast.z) < 1);
});

test('the wing banks into turns, levels on release and flies the same arc at low frame rates', () => {
  const arc = (hz, turn) => {
    const p = pilot({ height: 106 });
    fly(p, 2, { hz, turn });
    assert.ok(p.bank * turn > 0.25 && p.heading * turn > 0.4);
    fly(p, 3, { hz });
    assert.ok(Math.abs(p.bank) < 0.01);
    return p;
  };
  const right = arc(60, 1), left = arc(60, -1), slow = arc(10, 1);
  assert.ok(right.x > left.x && Math.abs(right.z - left.z) < 0.01);
  assert.ok(Math.hypot(right.x - slow.x, right.z - slow.z) < 1);
});

test('speed bar stretches a leg and sustained braking shortens it', () => {
  const run = bar => {
    const p = pilot({ height: 106 });
    fly(p, 10, { bar });
    return p;
  };
  const brake = run(-1), trim = run(0), fast = run(1);
  assert.ok(brake.z > trim.z && trim.z > fast.z);
  assert.ok(brake.y < trim.y && fast.y < trim.y);
});

test('a wind blowing up a slope can sustain flight, the same wind blowing down it cannot', () => {
  const climb = wind => {
    const p = pilot({ height: 46 }, { at(x, z, slope) {
      if (slope) slope[0] = 0.5;
      return 400 + 0.5 * x;
    } });
    fly(p, 2, { air: { ...still, wind } });
    return p.climb;
  };
  assert.ok(climb([6, 0]) > 0);
  assert.ok(climb([-6, 0]) < 0);
});

function valleyAir() {
  const [kind, , canopy] = decodePlanes(gunzipSync(model(cover.file)), cover.width, cover.height, 3);
  const map = new Uint8Array(kind.length * 4);
  for (let i = 0; i < kind.length; i++) {
    map[i * 4] = kind[i];
    map[i * 4 + 2] = canopy[i] * 17;
  }
  return new Thermals(dem, cover, map);
}

test('mapped thermals sustain a pilot across the valley and respond to weather and cloud base', () => {
  const thermals = valleyAir();
  const air = { ...still, heap: 1, base: 1757, thermals };
  const update = (weather, time) => thermals.update(1, weather, [0, 1, 0], { cloudSun: () => 1 }, time);
  update(air, 0);
  const cores = thermals.sources.filter(s => thermals.lift(s.x, s.y + 200, s.z) > 1.5);
  assert.ok(cores.some(s => s.z > 5000));
  assert.ok(cores.some(s => s.z < -5000));
  const { x, z } = cores.find(s => Math.hypot(s.x + 1260, s.z + 2403) < 1200);
  const p = pilot({ x, z, height: 200 }, dem);
  const rising = lift(p, [0, 0], air);
  p.fly(1 / 60, 0, 0, air);
  assert.ok(p.climb > 0 && Math.abs(p.climb - (rising - 1.1)) < 0.001);
  for (const weather of [{ ...air, base: p.y }, { ...air, heap: 0 }, { ...air, wet: 1 }]) {
    update(weather, 1000);
    fly(p, 1, { air: weather });
    assert.ok(p.climb < 0);
    update(air, 0);
  }
});

test('touchdown anywhere stops the wing at ground level', () => {
  for (const spot of [{ x: -165, z: -3880 }, { x: 712, z: 3210 }]) {
    const p = pilot({ ...spot, height: 1 });
    fly(p, 2);
    assert.equal(p.result, 'landed');
    assert.equal(p.y, 300);
    assert.equal(p.height, 0);
    const { x, z } = p;
    fly(p, 5, { turn: 1 });
    assert.deepEqual([p.x, p.z], [x, z]);
  }
});

test('crossing the edge stops at the limit and a new glide can face back into the valley', () => {
  const p = pilot({ z: -23999.8 });
  fly(p, 1, { hz: 10 });
  assert.equal(p.result, 'boundary');
  assert.equal(p.z, -24000);
  const back = pilot({ z: p.z, heading: Math.PI });
  fly(back, 1);
  assert.equal(back.result, null);
  assert.ok(back.z > -24000);
});

test('a tree or wall ends the flight before the pilot can pass through it', () => {
  const p = pilot();
  p.explorer.viewer.trees.top = () => 312;
  fly(p, 1);
  assert.equal(p.result, 'trees');
  const q = pilot();
  q.explorer.bump = point => { point.x += 0.5; };
  fly(q, 1);
  assert.equal(q.result, 'building');
});

test('paragliding takes steering from keys or a drag without starting a double-tap journey', () => {
  const explorer = Object.assign(Object.create(Explorer.prototype), {
    mode: 'glide', held: new Set(['turnRight', 'ahead']), pointers: new Map(),
    surface: { setPointerCapture() {}, focus() {} },
    visit() { assert.fail('double-tap moved the camera'); },
    dispatchEvent() {},
  });
  assert.deepEqual(explorer.controls(), { ahead: 1, aside: 1 });
  explorer.held.clear();
  const event = { pointerType: 'mouse', pointerId: 1, clientX: 400, clientY: 100, timeStamp: 100 };
  explorer.pointerdown(event);
  explorer.pointermove({ ...event, clientX: 330 });
  assert.deepEqual(explorer.controls(), { ahead: 0, aside: -1 });
  explorer.pointercancel({ ...event, type: 'pointercancel' });
  assert.deepEqual(explorer.controls(), { ahead: 0, aside: 0 });
  for (const timeStamp of [200, 300]) {
    explorer.pointerdown({ ...event, timeStamp });
    explorer.pointerup({ ...event, timeStamp });
  }
  explorer.mode = 'walk';
  explorer.held.add('turnLeft');
  assert.equal(explorer.controls().aside, 0, 'on foot arrow keys turn without strafing');
});

function practiceAir() {
  const thermals = valleyAir();
  const air = { ...still, heap: 1, wind: [0, 5 / 3.6], base: 1757, thermals };
  const { lat, lon } = JSON.parse(model('manifest.json')).origin;
  const ms = Date.parse('2026-12-27T14:00:00+11:00');
  thermals.update(0, air, new Ephemeris(lat, lon).sun(ms).dir, { cloudSun: () => 1 }, ms);
  return air;
}

test('the short practice approach gains height by hand when turning at the prompt', () => {
  const air = practiceAir();
  const p = pilot({ x: -1456, z: -2640, height: 160, heading: 325 * Math.PI / 180 }, dem);
  const guide = new LiftGuide();
  const start = p.y;
  let turnAt = null;
  for (let i = 0; i < 350; i++) {
    assert.equal(guide.update(p, air, 0.1), 0);
    if (guide.circling) turnAt ??= i / 10;
    p.fly(0.1, turnAt == null ? 0 : 1, 0, air);
  }
  assert.ok(turnAt > 5 && turnAt < 15);
  assert.ok(p.y > start + 35 && p.climb > 0);
});

test('practice can find, enter and circle mapped lift from Mystic and the valley opening view', () => {
  const air = practiceAir();
  for (const place of [PLACES.find(p => p.name === 'Mystic launch'), START]) {
    const p = pilot({ x: place.x, z: -place.north, height: Math.max(45, place.height), heading: place.bearing * Math.PI / 180 }, dem);
    const guide = new LiftGuide();
    const launch = p.y;
    assert.equal(guide.update(p, air, 0), 0, 'manual until requested');
    assert.ok(guide.source);
    if (place !== START) {
      assert.ok(guide.error < 0 && guide.distance > 400 && guide.distance < 540, 'lift is left of launch');
    }
    guide.following = true;
    let first = null;
    for (let i = 0; i < 1500; i++) {
      const before = p.y;
      const turn = guide.update(p, air, 0.1);
      assert.equal(p.y, before, 'only the wing physics can change altitude');
      assert.ok(Math.abs(turn) <= 1);
      p.fly(0.1, turn, 0, air);
      assert.equal(p.result, null);
      if (p.climb > 0) first ??= i / 10;
    }
    assert.ok(first != null && first < 100);
    assert.ok(guide.circling && guide.following && guide.distance < 60);
    assert.ok(p.y > launch + 50, 'gained height over launch');
  }
});

test('practice ignores lift behind a ridge and releases the controls when the core dies', () => {
  const terrain = { at: x => x > 120 && x < 200 ? 600 : 300 };
  const p = pilot({ height: 200 }, terrain);
  const s = { x: 0, y: 300, z: -450, strength: 3 };
  const blocked = { ...s, x: 300, z: 0, strength: 5 };
  const thermals = Object.assign(Object.create(Thermals.prototype), {
    wind: [2, 0], base: 1400, sources: [s, blocked],
  });
  const air = { thermals, wind: thermals.wind };
  const guide = new LiftGuide();
  guide.update(p, air, 0);
  assert.equal(guide.source, s);
  assert.ok(guide.error < 0, 'allow for crosswind on the way to the tilted core');
  guide.following = true;
  s.strength = 0.4;
  assert.equal(guide.update(p, air, 0.1), 0);
  assert.ok(!guide.source && !guide.following && !guide.circling);
  thermals.sources = [{ ...s, y: 480, strength: 5 }];
  guide.update(p, air, 1);
  assert.ok(!guide.source, 'too low to reach the sunlit slope');
  thermals.sources = [{ ...s, strength: 4 }];
  thermals.base = p.y;
  guide.update(p, air, 1);
  assert.ok(!guide.source, 'no invitation to circle into cloud');
});
