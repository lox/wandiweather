import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { gunzipSync } from 'node:zlib';
import { decodeHeights, decodePlanes } from '../../internal/valley/web/js/decode.js';
import { HeightGrid } from '../../internal/valley/web/js/dem.js';
import { Ephemeris } from '../../internal/valley/web/js/ephemeris.js';
import { headingError, LiftGuide } from '../../internal/valley/web/js/guidance.js';
import { PLACES, START } from '../../internal/valley/web/js/places.js';
import { Explorer } from '../../internal/valley/web/js/explore.js';
import { lift, Paraglider } from '../../internal/valley/web/js/paraglider.js';
import { practiceWeather } from '../../internal/valley/web/js/weather.js';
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
    fly(p, 1.2, { ...options, turn: 0.915 });
    // Keep flying the final leg on deep brake. Holding full travel for
    // the whole approach would stall the wing well short of the field.
    fly(p, 48, options);
    fly(p, 210, { ...options, bar: -0.8 });
    assert.equal(p.result, null);
    assert.equal(p.stall, 0);
    fly(p, 30, { ...options, bar: -0.8 });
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

test('touchdown measures contact velocity across the slope before the pilot runs', () => {
  // The pilot is crabbing. Wind adds 3 m/s east, while the wing carries
  // the pilot north at 4 m/s and the harness drops at 2 m/s.
  for (const slope of [-0.5, 0, 0.5, 3]) {
    const p = pilot({ height: 0, heading: 0.4 }, { at: x => 300 + slope * x });
    Object.assign(p, { course: 0, forwardSpeed: 4, wind: [3, 0], climb: -2 });
    p.contact(300);
    const hit = p.touchdown;
    const impact = (2 + 3 * slope) / Math.hypot(1, slope);
    assert.ok(Math.abs(hit.impact - impact) < 1e-8);
    assert.ok(Math.abs(hit.groundSpeed ** 2 + impact ** 2 - 29) < 1e-8);
    p.runOut(0.1);
    assert.equal(p.climb, 0);
    assert.equal(hit.speed, 4);
    assert.deepEqual([hit.x, hit.y, hit.z], [0, 300, 0]);
    assert.ok(Math.abs(p.touchdown.impact - impact) < 1e-8);
    assert.ok(Math.abs(p.x / -p.z - (3 - 2 * slope) / (4 * (1 + slope ** 2))) < 1e-8);
    assert.ok(Math.abs(p.stride - Math.hypot(p.x, p.y - 300, p.z)) < 1e-8);
  }
});

test('the landing slope follows the bridge deck and the painted ground under it', () => {
  const p = pilot({ height: 0 });
  const { explorer } = p;
  explorer.floor = Explorer.prototype.floor;
  explorer.viewer.decks = [-4, 304, 0, 4, 306, 0, 1];
  explorer.viewer.ground = { paint: { lift: (x, z) => 0.3 * z } };
  for (const y of [305, 300]) {
    const flight = new Paraglider(explorer, { x: 0, y, z: 1.15, heading: 0 });
    const ground = explorer.floor(0, flight.z, y);
    flight.y = ground;
    flight.wind = [2, 0];
    flight.climb = -4;
    flight.contact(ground);
    const expected = y === 305 ? 4.5 / Math.hypot(1, 0.25) : 1 / Math.hypot(1, 0.3);
    assert.ok(Math.abs(flight.touchdown.impact - expected) < 1e-8);
  }
});

test('runout follows the actual ground track, including backwards travel, and stops at obstacles', () => {
  for (const hz of [15, 60, 120]) {
    for (const forwardSpeed of [-2, 0, 8, 12]) {
      const p = pilot({ height: 0 });
      Object.assign(p, { forwardSpeed, wind: [0, 0], climb: -1 });
      p.contact(300);
      for (let i = 0; i < 2 * hz; i++) p.runOut(1 / hz);
      assert.equal(p.groundSpeed, 0);
      assert.equal(p.touchdown.groundSpeed, Math.abs(forwardSpeed));
      assert.ok(Math.abs(p.stride - Math.abs(p.z)) < 1e-8);
      const duration = Math.min(1, Math.abs(forwardSpeed) / 10);
      assert.ok(Math.abs(p.z + 0.5 * forwardSpeed * duration) < 1e-8);
    }
  }
  const blocked = pilot({ height: 0 });
  blocked.contact(300);
  blocked.explorer.viewer.trees.top = () => 304;
  blocked.runOut(0.1);
  assert.equal(blocked.groundSpeed, 0);
  assert.equal(blocked.stride, 0);
});

test('a harder landing compresses the pilot more, then produces a temporary stumble', () => {
  const soft = pilot({ height: 0.48 }), hard = pilot({ height: 3.9 });
  for (const p of [soft, hard]) {
    fly(p, 5, { bar: -1 });
    assert.equal(p.result, 'landed');
    p.runOut(0.1);
  }
  assert.ok(soft.compression > 0 && soft.compression < hard.compression && hard.compression <= 1);
  for (const p of [soft, hard]) p.runOut(0.15);
  assert.equal(soft.stumble, 0);
  assert.ok(hard.stumble > 0 && hard.stumble <= 1);
  for (let i = 0; i < 80; i++) hard.runOut(1 / 60);
  assert.deepEqual([hard.compression, hard.stumble], [0, 0]);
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
  assert.deepEqual(explorer.controls(), { ahead: 0.5, aside: 0.6 });
  explorer.held.add('fast');
  assert.deepEqual(explorer.controls(), { ahead: 1, aside: 1 });
  explorer.held.clear();
  const event = { pointerType: 'mouse', pointerId: 1, clientX: 400, clientY: 100, timeStamp: 100 };
  explorer.pointerdown(event);
  explorer.pointermove({ ...event, clientX: 372, clientY: 114 });
  assert.deepEqual(explorer.controls(), { ahead: -0.25, aside: -0.5 });
  explorer.held.add('fast');
  assert.deepEqual(explorer.controls(), { ahead: -0.25, aside: -0.5 });
  explorer.held.clear();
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
  const keyboard = Object.assign(Object.create(Explorer.prototype), { mode: 'glide', held: new Set(['right']) });
  const gentleRight = keyboard.controls().aside;
  let turnAt = null;
  for (let i = 0; i < 350; i++) {
    assert.equal(guide.update(p, air, 0.1), 0);
    if (guide.circling) turnAt ??= i / 10;
    p.fly(0.1, turnAt == null ? 0 : gentleRight, 0, air);
  }
  assert.ok(turnAt > 5 && turnAt < 15);
  assert.ok(p.y > start + 35 && p.climb > 0);
});

test('Follow lift can turn back to a thermal without winding into a spiral', () => {
  const air = practiceAir();
  const p = pilot({ x: -1456, z: -2640, height: 160, heading: 145 * Math.PI / 180 }, dem);
  const guide = new LiftGuide();
  guide.update(p, air, 0);
  assert.ok(Math.abs(guide.error) > Math.PI * 0.9);
  guide.following = true;
  for (let i = 0; i < 350; i++) {
    p.fly(0.1, guide.update(p, air, 0.1), 0, air);
    assert.equal(p.spiral, 0);
  }
  assert.ok(guide.circling && p.climb > 0);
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

test('the Mystic run lifts off the mapped slope without a jump at 15 and 60 FPS', () => {
  const { x, north, bearing } = PLACES.find(s => s.name === 'Mystic launch');
  for (const hz of [15, 60]) {
    const p = pilot({ x, z: -north, heading: bearing * Math.PI / 180, height: 1.7 }, dem);
    p.startRun(11);
    const y = p.y;
    for (let i = 0; i < 6 * hz && p.running && !p.result; i++) p.run(1 / hz, 0, still);
    assert.equal(p.result, null);
    assert.ok(!p.running && p.stride > 20 && p.stride < 30);
    assert.ok(p.y < y && p.height > 0 && p.height < 0.1, 'one frame clear of the slope, without a jump');
    // Account for the transition from running speed before checking
    // five seconds of clear flight. There is no free boost to trim.
    const takeoff = { y: p.y, speed: p.speed };
    fly(p, 2, { hz });
    assert.ok(p.height > 0 && p.speed > takeoff.speed && p.speed < 10);
    assert.ok(takeoff.y - p.y > (p.speed ** 2 - takeoff.speed ** 2) / (2 * 9.81));
    fly(p, 5, { hz });
    assert.ok(p.height > 15 && p.y < y);
    assert.equal(p.result, null);
  }
});

test('a tailwind at Mystic keeps the pilot running when the first glide would hit the slope', () => {
  const site = PLACES.find(p => p.name === 'Mystic launch');
  const heading = site.bearing * Math.PI / 180;
  // About half a second of sprinting before pressing Space.
  const x = site.x + 4.4 * Math.sin(heading), z = -site.north - 4.4 * Math.cos(heading);
  const air = { ...still, wind: [0, -1.5] };
  for (const hz of [15, 60]) {
    const p = pilot({ x, z, heading, height: 1.7 }, dem);
    p.startRun(11);
    for (let i = 0; i < 6.1 * hz && p.running && !p.result; i++) p.run(1 / hz, 0, air);
    assert.equal(p.inflation, 1);
    assert.ok(p.speed >= 6);
    assert.equal(p.result, 'aborted', 'no separation into the downdraft before the run ends');
    assert.equal(p.height, 0);
  }
});

test('launches in either Mystic crosswind stay clear of the slope after takeoff', () => {
  const site = PLACES.find(p => p.name === 'Mystic launch');
  const bearing = site.bearing * Math.PI / 180;
  for (const east of [-8, 7]) {
    const air = { ...still, wind: [east, 3.1] };
    for (const hz of [15, 30, 60]) {
      for (const distance of [0, 1, 4.4]) {
        const x = site.x + distance * Math.sin(bearing), z = -site.north - distance * Math.cos(bearing);
        const p = pilot({ x, z, heading: 0, height: 1.7 }, dem);
        p.startRun(0);
        for (let i = 0; i <= 6 * hz && p.running && !p.result; i++) p.run(1 / hz, 0, air);
        const run = 'east ' + east + ', ' + hz + ' FPS, starting ' + distance + ' m down the slope';
        assert.ok(!p.running && p.height > 0, run);
        const clearance = p.height;
        fly(p, 4, { hz, air });
        assert.equal(p.result, null, run);
        assert.ok(p.height > clearance, run);
      }
    }
  }
});

test('a shallow first frame at Mystic can grow into sustained clearance', () => {
  const { x, north } = PLACES.find(p => p.name === 'Mystic launch');
  const air = { ...still, wind: [-8, -0.9] };
  const p = pilot({ x, z: -north, heading: 0, height: 1.7 }, dem);
  p.startRun(0);
  for (let i = 0; i < 91 && p.running && !p.result; i++) p.run(1 / 15, 0, air);
  assert.equal(p.result, null);
  assert.ok(!p.running && p.height > 0);
  fly(p, 5, { hz: 15, air });
  assert.ok(p.height > 10 && !p.result);
});

test('the last downhill stride before the run expires can launch between frames', () => {
  const hill = { at: x => 300 - 0.6 * Math.max(0, x - 44.7) };
  for (const hz of [15, 60]) {
    const p = pilot({ heading: Math.PI / 2 }, hill);
    p.startRun(7.5);
    for (let i = 0; i <= 6 * hz && p.running && !p.result; i++) p.run(1 / hz, 0, still);
    assert.equal(p.result, null);
    assert.ok(!p.running && p.stride > 44.5 && p.stride < 45);
    fly(p, 2, { hz });
    assert.ok(p.height > 6 && !p.result);
  }
});

test('takeoff commits the same frame of steering and speed input as free flight', () => {
  const hill = { at: x => 300 - x * 0.6 };
  const p = pilot({ heading: Math.PI / 2 }, hill);
  p.startRun(7.5);
  p.inflation = 1;
  p.forwardSpeed = 7.5;
  const trial = pilot({ heading: Math.PI / 2, height: 0 }, hill);
  trial.departing = true;
  trial.forwardSpeed = p.forwardSpeed;
  trial.fly(1 / 15, 0.6, -0.2, still);
  p.run(1 / 15, 0.6, still, -0.2);
  for (const key of ['x', 'z', 'y', 'speed', 'heading', 'bank', 'leftBrake', 'rightBrake']) {
    assert.equal(p[key], trial[key], key);
  }
});

test('a sustained two-handed pull stalls the canopy, then the pilot swings through recovery', () => {
  for (const hz of [15, 30, 59.94, 120]) {
    const p = pilot({ height: 300 });
    fly(p, 0.8, { hz, bar: -1 });
    assert.equal(p.stall, 0, 'a short flare should still fly');
    fly(p, 1, { hz, bar: -1 });
    assert.ok(p.stall > 0 && p.stall < 1, 'the wing softens progressively');
    fly(p, 3, { hz, bar: -1 });
    assert.ok(p.stall > 0.97 && p.speed < 2 && p.climb < -6 && p.climb > -11);
    assert.ok(p.surge < -0.25, 'the canopy hangs behind the seat');
    const y = p.y;
    fly(p, 1.6, { hz });
    assert.ok(p.surge > 0.1 && p.speed > 7 && p.y < y - 5, 'the dive costs altitude');
    fly(p, 10, { hz });
    assert.equal(p.stall, 0);
    assert.ok(Math.abs(p.surge) < 0.02 && Math.abs(p.climb + 1.1) < 0.02);
    assert.equal(p.result, null);
  }
});

test('light braking, sustained deep drag and a hard turn each stay on the flying side of stall', () => {
  for (const input of [{ bar: -0.2 }, { bar: -0.8 }, { turn: 1 }, { turn: -1, bar: -0.2 }]) {
    const p = pilot({ height: 400 });
    fly(p, 9, input);
    assert.equal(p.stall, 0);
  }
});

test('a stalled wing drifts with the airmass and cannot carve a tight turn', () => {
  const p = pilot({ height: 300 });
  const air = { ...still, wind: [4, 0] };
  fly(p, 6, { air, bar: -1 });
  const x = p.x;
  fly(p, 2, { air, turn: 1, bar: -1 });
  assert.ok(Math.abs(p.heading) < 0.1);
  assert.ok(Math.abs(p.x - x - 8) < 0.2);
  assert.ok(p.speed < 2 && p.stall > 0.97);
});

test('a sudden loss of support under one tip folds that side and turns the wing towards it', () => {
  for (const hz of [15, 60, 120]) {
    for (const side of [-1, 1]) {
      const p = pilot({ height: 300 });
      const air = { ...still, thermals: { lift: x => side * x > 2 ? -4 : 0 } };
      fly(p, 1, { hz });
      fly(p, 0.2, { hz, air });
      const [fold, flying] = side < 0 ? [p.leftFold, p.rightFold] : [p.rightFold, p.leftFold];
      assert.ok(fold > 0.65 && fold <= 1 && flying === 0);
      assert.ok(p.bank * side > 0.2 && p.heading * side > 0.03);
      assert.ok(p.climb < -3 && p.speed < 10);
      assert.equal(p.leftBrake + p.rightBrake, 0);
      fly(p, 5, { hz });
      assert.equal(p.leftFold + p.rightFold, 0);
      assert.ok(p.heading * side > 0.2 && Math.abs(p.bank) < 0.01);
      assert.ok(Math.abs(p.speed - 10) < 0.02);
    }
  }
});

test('a weaker gust crossing the wing can fold the opposite tip before the first refills', () => {
  const gust = (side, loss) => ({ ...still, thermals: { lift: x => side * x > 2 ? -loss : 0 } });
  for (const hz of [10, 15, 60, 120]) {
    for (const side of [-1, 1]) {
      const p = pilot({ height: 300 });
      fly(p, 1, { hz });
      fly(p, 0.2, { hz, air: gust(side, 4.4) });
      assert.ok(side * p.tipFold > 0.8);
      fly(p, 0.2, { hz, air: gust(-side, 3.15) });
      assert.ok(side * p.tipFold < -0.15 && side * p.bank < 0, 'the new loss reverses the roll');
    }
  }
});

test('speed bar makes the wing more sensitive to unloading, while steady shear stays flyable', () => {
  const air = { ...still, thermals: { lift: x => x < -2 ? -2.3 : 0 } };
  const encounter = (bar, initial) => {
    const p = pilot({ height: 250 });
    fly(p, 2, { bar, air: initial });
    fly(p, 0.2, { bar, air });
    return p.leftFold;
  };
  assert.ok(encounter(1, still) > encounter(0, still) + 0.3);
  assert.equal(encounter(1, air), 0, 'a steady gradient at entry needs no collapse');
  const p = pilot({ height: 300 });
  fly(p, 8, { turn: 1, bar: 1, air: { ...still, wind: [9, 3] } });
  assert.equal(p.leftFold + p.rightFold, 0, 'turning through a steady wind is not a gust');
});

test('a broad drop in airflow folds the nose, checks forward speed and costs height without a turn', () => {
  for (const hz of [15, 30, 59.94, 120]) {
    const p = pilot({ height: 300 });
    fly(p, 2, { hz });
    const y = p.y;
    const air = { ...still, thermals: { lift: () => -6 } };
    fly(p, 0.2, { hz, air });
    assert.ok(p.frontFold > 0.7 && p.frontFold <= 1);
    assert.equal(p.leftFold + p.rightFold, 0);
    assert.ok(p.speed < 8 && p.climb < -6 && p.surge < 0);
    fly(p, 0.5, { hz });
    assert.ok(p.speed < 7 && p.surge < -0.1);
    fly(p, 2, { hz });
    assert.ok(p.surge > 0.04 && p.y < y - 6);
    fly(p, 7, { hz });
    assert.equal(p.frontFold, 0);
    assert.equal(p.heading, 0);
    assert.ok(Math.abs(p.speed - 10) < 0.01 && Math.abs(p.climb + 1.1) < 0.01);
  }
});

test('a sharp lull folds an accelerated wing sooner, while smooth changes and first samples stay open', () => {
  const encounter = (bar, gradual) => {
    const p = pilot({ height: 300 });
    const air = { ...still, wind: [0, 7] };
    fly(p, 3, { air, bar });
    assert.equal(p.frontFold, 0);
    let peak = 0;
    for (let i = 1; i <= 180; i++) {
      p.fly(1 / 60, 0, bar, { ...still, wind: [0, gradual ? 7 - 7 * i / 180 : 0] });
      peak = Math.max(peak, p.frontFold);
    }
    return peak;
  };
  assert.equal(encounter(0, false), 0);
  assert.equal(encounter(1, true), 0);
  assert.ok(encounter(1, false) > 0.65);
});

test('a gust crossing the span shares the fabric between tip, nose and stall', () => {
  const p = pilot({ height: 300 });
  fly(p, 2, { bar: 1 });
  let tip = 0, front = 0;
  for (let i = 0; i < 180; i++) {
    const air = { ...still, thermals: { lift: x => i < 12 && x > -2 ? 0 : -5 } };
    p.fly(1 / 60, 0, i < 30 ? 1 : -1, air);
    assert.ok(p.leftFold + p.rightFold + p.frontFold + p.stall <= 1 + 1e-10);
    tip = Math.max(tip, p.leftFold);
    front = Math.max(front, p.frontFold);
  }
  assert.ok(tip > 0.75 && front > 0.5 && p.stall > 0.5);
});

test('the gusty practice routes fold different parts of the wing in the same moving wind', () => {
  const { lat, lon } = JSON.parse(model('manifest.json')).origin;
  const sky = new Ephemeris(lat, lon);
  const weather = practiceWeather(sky, true);
  assert.equal(Math.round(weather.speed * 3.6), 36);
  assert.equal(Math.round(weather.gust * 3.6), 63);
  const calm = practiceWeather(sky, false);
  assert.equal(Math.round(calm.speed * 3.6), 5);
  for (const hz of [10, 15, 30, 59.94, 120]) {
    for (const [x, z, height, bearing, fold] of [
      [-1915, -1265, 103, 166, 'leftFold'],
      [-1953, -1283, 131, 132, 'frontFold'],
    ]) {
      const p = pilot({ x, z, height, heading: bearing * Math.PI / 180 }, dem);
      const air = { ...weather, gusts: { x: 0, y: 0 } };
      let peak = 0, other = 0;
      for (let i = 0; i < 13 * hz; i++) {
        const drift = (1.5 + air.speed) / (air.speed * hz);
        air.gusts.x += air.wind[0] * drift;
        air.gusts.y += air.wind[1] * drift;
        const before = p.sink;
        p.fly(1 / hz, 0, 0, air);
        if (p[fold]) assert.ok((p.sink - before) * hz <= 9.81 + 1e-6, fold + ' exceeds free fall at ' + hz + ' Hz');
        peak = Math.max(peak, p[fold]);
        other = Math.max(other, p.leftFold + p.rightFold + p.frontFold - p[fold]);
      }
      assert.ok(peak > 0.55 && other < 0.1, fold + ' at ' + hz + ' Hz, peak ' + peak + ', other ' + other);
      assert.ok(!p.result && p[fold] < 0.01, 'the wing reopens clear of the slope');
    }
  }
});

test('switching weather or resuming discards stale air samples without resetting the flight', () => {
  const p = pilot({ height: 240 });
  fly(p, 2, { air: { ...still, wind: [0, 9] }, bar: 1 });
  const speed = p.speed;
  p.resetAir();
  p.fly(1 / 30, 0, 1, still);
  assert.ok(Math.abs(p.speed - speed) < 0.05);
  assert.equal(p.leftFold + p.rightFold + p.frontFold, 0);
  assert.equal(p.result, null);
});

test('a collapse adds sink to an autonomous landing circuit until the wing refills', () => {
  for (const hz of [15, 60, 120]) {
    for (const lift of [x => x < -2 ? -4.4 : 0, () => -6]) {
      const p = pilot({ height: 140 });
      const approach = (seconds, air) => {
        for (let i = 0; i < seconds * hz; i++) p.fly(1 / hz, 0, 0, air, 1.45);
      };
      approach(1, still);
      assert.equal(p.climb, -1.45);
      const y = p.y;
      approach(0.4, { ...still, thermals: { lift } });
      assert.ok(p.leftFold + p.frontFold > 0.6);
      assert.ok(p.climb < -3 && p.climb >= -1.45 - 9.81 * 0.4);
      assert.ok(y - p.y > 1, 'the approach loses height faster with a folded wing');
      approach(5, still);
      assert.equal(p.climb, -1.45);
    }
  }
});

test('a tip folded on the way to a landing field reopens during the autonomous circuit', () => {
  const p = pilot({ height: 140 });
  fly(p, 1);
  fly(p, 0.2, { air: { ...still, thermals: { lift: x => x < -2 ? -4 : 0 } } });
  assert.ok(p.leftFold > 0.6);
  for (let i = 0; i < 150; i++) p.fly(1 / 30, 0, 0, still, 1.45);
  assert.equal(p.leftFold, 0);
  assert.ok(Math.abs(p.bank) < 0.01 && p.climb === -1.45);
});

test('losing support cannot accelerate a stall faster than free fall in still air', () => {
  for (const hz of [15, 60, 120]) {
    const p = pilot({ height: 100 });
    fly(p, 1, { hz });
    for (let i = 0; i < 3 * hz; i++) {
      const before = p.climb;
      p.fly(1 / hz, 0, -1, still);
      assert.ok((before - p.climb) * hz <= 9.81 + 1e-6);
    }
  }
});

test('a stall drops sharply, then rocks through a nearly vertical descent in still air', () => {
  for (const hz of [15, 60, 120]) {
    const p = pilot({ height: 300 });
    const hold = { hz, bar: -1 };
    fly(p, 2, hold);
    assert.ok(p.climb < -10 && p.climb > -12, 'short initial drop');
    assert.ok(p.surge < -0.45, 'the canopy falls back on entry');
    fly(p, 4, hold);
    const { z, y } = p;
    let aft = 0, forward = -1, swings = 0;
    for (let i = 0; i < 9 * hz; i++) {
      const rate = p.surgeRate;
      p.fly(1 / hz, 0, -1, still);
      if (rate < 0 && p.surgeRate >= 0) swings++;
      aft = Math.min(aft, p.surge);
      forward = Math.max(forward, p.surge);
      assert.ok(p.speed >= 0 && p.speed < 0.6 && p.climb < -7 && p.climb > -9.5);
    }
    assert.ok(swings >= 3 && forward - aft > 0.35, 'the swing persists while held');
    assert.ok(Math.abs((y - p.y) / 9 - 8.3) < 0.1);
    assert.ok(p.z > z + 1 && p.z < z + 5, 'the wing drifts backwards through still air');
    assert.equal(p.heading, 0);
  }
});

test('crossing zero airspeed keeps steering and practice guidance finite', () => {
  const p = pilot({ height: 300 });
  p.forwardSpeed = 0;
  assert.equal(headingError(p, 0, still.wind), 0);
  p.turn(1 / 60, 0);
  assert.ok(Number.isFinite(p.heading) && Number.isFinite(p.course));
});

test('the harness lags the canopy, swings through centre and damps at different frame rates', () => {
  for (const hz of [15, 60]) {
    const p = pilot({ height: 100 });
    fly(p, 0.4, { turn: 1, hz });
    assert.ok(p.bank > p.swing && p.swing > 0 && p.bodyRoll < p.swing);
    fly(p, 1.6, { turn: 1, hz });
    fly(p, 0.6, { hz });
    assert.ok(p.swing > p.bank + 0.1, 'pilot still swinging after release');
    fly(p, 2.8, { hz });
    assert.ok(p.swing < 0, 'pendulum crosses centre');
    fly(p, 7, { hz });
    assert.ok(Math.abs(p.swing) < 0.01 && Math.abs(p.bodyRoll) < 0.01);
  }
});

test('pitch and fore-aft swing change sign as the brakes come off', () => {
  const p = pilot({ height: 100 });
  fly(p, 1.5, { bar: -1 });
  assert.ok(p.pitch > 0 && p.surge < 0);
  fly(p, 1.5);
  assert.ok(p.surge > 0 && p.pitch < 0);
  fly(p, 10);
  assert.ok(Math.abs(p.pitch) < 0.01 && Math.abs(p.surge) < 0.01);
});

test('the canopy responds to a thermal before its load reaches the pilot', () => {
  const p = pilot({ height: 200 });
  fly(p, 1);
  const air = { ...still, thermals: { lift: () => 4 } };
  p.fly(1 / 60, 0, 0, air);
  assert.ok(p.pitch > 0 && p.climb < 0);
  fly(p, 1, { air });
  assert.ok(p.climb > 2.7 && p.climb < 3);
  fly(p, 0.15);
  assert.ok(p.pitch < 0);
  fly(p, 3);
  assert.ok(Math.abs(p.climb + 1.1) < 0.01);
});

test('a turn pulls the inside brake and shifts weight, while both brakes slow the wing evenly', () => {
  const p = pilot({ height: 100 });
  fly(p, 1, { turn: -1 });
  assert.ok(p.leftBrake > 0.5 && p.rightBrake === 0 && p.weight < -0.7);
  const angle = p.bank;
  fly(p, 1.2, { turn: 1 });
  assert.ok(angle < 0 && p.bank > 0 && p.rightBrake > 0.5 && p.weight > 0.7);
  fly(p, 2, { bar: -1 });
  assert.ok(p.leftBrake > 0.98 && p.rightBrake > 0.98 && p.speed < 6.5);
  fly(p, 2, { bar: 1 });
  assert.ok(p.leftBrake < 0.01 && p.rightBrake < 0.01 && p.speed > 13);
});

test('a timed flare softens touchdown, spending limited airspeed without adding height', () => {
  for (const hz of [15, 60]) {
    const p = pilot({ height: 0.48 });
    const start = p.y;
    fly(p, 0.5, { hz, bar: -1 });
    assert.ok(p.y < start && p.height > 0 && p.climb > -0.8);
    fly(p, 3, { hz, bar: -1 });
    assert.equal(p.result, 'landed');
    assert.ok(p.speed < 8 && p.climb > -1.1 && p.climb < 0);
    const early = pilot({ height: 3.9 });
    fly(early, 5, { hz, bar: -1 });
    assert.equal(early.result, 'landed');
    assert.ok(early.climb < -1.5, 'brakes held high cannot hold the wing up indefinitely');
  }
});

test('a running launch clears a lip at the footfall that passes it', () => {
  for (const hz of [15, 30, 60]) {
    for (const edge of [() => 20, d => 0.6 * d]) {
      const hill = { at: x => 300 - (x > 20 ? edge(x - 20) : 0) };
      const p = pilot({ heading: Math.PI / 2 }, hill);
      p.startRun(11);
      for (let i = 0; i < 5 * hz && p.running && !p.result; i++) p.run(1 / hz, 0, still);
      fly(p, 1, { hz });
      assert.equal(p.result, null, String(hz));
      assert.ok(!p.running && p.x > 26 && p.height > 2);
    }
  }
});

test('a tree or wall on the first airborne step blocks launch at the lip', () => {
  for (const obstacle of ['tree', 'wall']) {
    const hill = { at: x => 300 - 0.6 * Math.max(0, x - 20) };
    const p = pilot({ heading: Math.PI / 2 }, hill);
    if (obstacle === 'tree') p.explorer.viewer.trees.top = x => x > 20 ? 312 : -Infinity;
    else p.explorer.bump = point => { if (point.x > 20) point.x = 20; };
    p.startRun(7.5);
    p.run(3, 0, still);
    assert.equal(p.result, 'aborted', obstacle);
    assert.equal(p.x, 20);
  }
});

test('a running launch can clear the trees below a ledge', () => {
  const p = pilot({ heading: Math.PI / 2 }, { at: x => x > 20 ? 280 : 300 });
  p.explorer.viewer.trees.top = x => x > 20 ? 292 : -Infinity;
  p.startRun(7.5);
  p.run(3, 0, still);
  assert.equal(p.running, false);
  fly(p, 1);
  assert.equal(p.result, null);
  assert.ok(p.x > 26 && p.y > 292);
});

test('a thermal catching one side raises that tip first, with no phantom brake input', () => {
  for (const hz of [15, 60]) {
    for (const side of [-1, 1]) {
      const p = pilot({ heading: Math.PI / 2, height: 100 });
      const air = { ...still, thermals: { lift: (x, y, z) => side * z > 3 ? 3 : 0 } };
      fly(p, 0.5, { air, hz });
      assert.ok(-side * p.bank > 0.055 && Math.abs(p.bank) < 0.21);
      assert.equal(p.leftBrake + p.rightBrake, 0);
      assert.ok(p.climb > -1.1, 'lift under the tip carries part of the load');
      fly(p, 2, { hz });
      assert.ok(Math.abs(p.bank) < 0.01);
    }
  }
});

test('entering a head gust changes airspeed before the wing pitches and settles back to trim', () => {
  const p = pilot({ height: 100 });
  fly(p, 1);
  const air = { ...still, wind: [0, 3] };
  p.fly(1 / 30, 0, 0, air);
  assert.ok(p.speed > 12 && p.pitch > 0);
  fly(p, 1, { air });
  assert.ok(p.surge < 0);
  fly(p, 9, { air });
  assert.ok(Math.abs(p.speed - 10) < 0.01 && Math.abs(p.pitch) < 0.01);
  assert.equal(p.heading, 0);
});

test('the moving gust pattern changes both ground drift and the wind felt on the run', () => {
  const air = { ...still, wind: [0, 4], speed: 4, gust: 7, gusts: { x: 0, y: 0 } };
  const p = pilot({ height: 100 });
  p.fly(0.1, 0, 0, air);
  assert.ok(p.z < -0.61, 'a lull carries the wing less than the mean wind');
  const q = pilot();
  q.startRun(7.5);
  q.run(0.1, 0, air);
  assert.ok(q.speed > 7.5 && q.speed < 10);
  air.gusts.y = -65;
  const r = pilot();
  r.startRun(7.5);
  r.run(0.1, 0, air);
  assert.ok(r.speed > q.speed);
});

test('light brake finds minimum sink and deep brake steepens the glide progressively', () => {
  const steady = brake => {
    const p = pilot({ height: 300 });
    fly(p, 12, { bar: -brake });
    return { speed: p.speed, sink: -p.climb };
  };
  const [trim, light, mid, deep, full, bar] = [0, 0.2, 0.5, 0.8, 1, -1].map(steady);
  assert.ok(light.speed < trim.speed && light.sink < trim.sink - 0.04);
  assert.ok(mid.sink > light.sink && deep.sink > mid.sink);
  assert.ok(full.sink > 3 && full.sink - deep.sink > deep.sink - mid.sink);
  assert.ok(bar.speed > trim.speed && bar.sink > trim.sink);
  assert.ok(trim.speed / trim.sink > light.speed / light.sink);
});

test('Glide defaults to a thermal turn and light brakes, with full travel on Shift', () => {
  const e = Object.assign(Object.create(Explorer.prototype), { mode: 'glide', held: new Set(['right', 'back']) });
  assert.deepEqual(e.controls(), { ahead: -0.2, aside: 0.6 });
  e.held.add('fast');
  assert.deepEqual(e.controls(), { ahead: -1, aside: 1 });
  e.held = new Set(['turnLeft', 'ahead']);
  assert.deepEqual(e.controls(), { ahead: 0.5, aside: -0.6 });
  e.held.add('back');
  assert.equal(e.controls().ahead, 0, 'opposing keys cancel despite different travel');
  e.held.delete('back');
  for (const mode of ['walk', 'fly']) {
    e.mode = mode;
    assert.deepEqual(e.controls(), { ahead: 1, aside: 0 });
  }
});

test('the nose leads the air track on entry and the slip reverses on rollout, independent of steady wind', () => {
  for (const turn of [-1, 1]) {
    const p = pilot({ height: 300 });
    const air = { ...still, wind: [3, -1] };
    const measuredSlip = command => {
      const { x, z } = p;
      p.fly(1 / 60, command, 0, air);
      const east = 60 * (p.x - x) - air.wind[0];
      const south = 60 * (p.z - z) - air.wind[1];
      const slip = p.heading - Math.atan2(east, -south);
      return turn * Math.atan2(Math.sin(slip), Math.cos(slip));
    };
    fly(p, 0.3, { turn, air });
    assert.ok(measuredSlip(turn) > 0.055, 'more than three degrees on entry');
    fly(p, 1.6, { turn, air });
    assert.ok(Math.abs(measuredSlip(turn)) < 0.02, 'settles in a coordinated turn');
    fly(p, 0.3, { air });
    assert.ok(measuredSlip(0) < -0.04, 'the track carries on as the wing straightens');
    fly(p, 3, { air });
    assert.ok(Math.abs(measuredSlip(0)) < 0.002);
  }
});

test('a prolonged hard turn tightens and accelerates, a gentle circle stays level in bank', () => {
  for (const turn of [-1, 1]) {
    const p = pilot({ height: 500 });
    const arc = () => {
      const start = p.course;
      fly(p, 0.2, { turn });
      return { radius: p.speed * 0.2 / Math.abs(p.course - start), bank: turn * p.bank, speed: p.speed, sink: -p.climb };
    };
    fly(p, 1.8, { turn });
    const entry = arc();
    fly(p, 3, { turn });
    const middle = arc();
    fly(p, 5, { turn });
    const deep = arc();
    assert.ok(entry.bank < 0.6 && entry.bank < middle.bank && middle.bank < deep.bank && deep.bank < 1.2);
    assert.ok(entry.radius > middle.radius && middle.radius > deep.radius);
    assert.ok(deep.speed > entry.speed + 3 && deep.sink > 7);
    fly(p, 7);
    assert.ok(Math.abs(p.bank) < 0.01 && Math.abs(p.speed - 10) < 0.1);
    fly(p, 20, { turn: 0.6 * turn });
    assert.ok(Math.abs(p.bank) < 0.4 && p.climb > -2 && p.speed < 11);
  }
});

test('a dive pays for speed in height and recovers only part of that energy on exit', () => {
  const run = hz => {
    const p = pilot({ height: 500 });
    const energy = () => p.y + p.speed ** 2 / (2 * 9.81);
    const stage = (seconds, turn, bar = 0) => {
      let best = -Infinity;
      for (let i = 0; i < hz * seconds; i++) {
        const before = energy();
        p.fly(1 / hz, turn, bar, still);
        assert.ok(energy() < before, 'no energy gain without rising air');
        best = Math.max(best, p.climb);
      }
      return best;
    };
    stage(9, 1);
    const low = p.y, stored = (p.speed ** 2 - 100) / (2 * 9.81);
    assert.ok(stored > 3);
    assert.ok(stage(2, 0) > 0.5 && p.y - low > 0 && p.y - low < stored);
    stage(4, 0);
    stage(3, 0, 1);
    stage(3, 0, -1);
    stage(4, 0);
    return p;
  };
  const slow = run(10), fast = run(60);
  assert.ok(Math.hypot(slow.x - fast.x, slow.y - fast.y, slow.z - fast.z) < 0.3);
});

test('at full symmetric brake, weight shift banks the wing without an inside brake yaw kick', () => {
  const p = pilot({ height: 300 });
  fly(p, 3, { bar: -1 });
  fly(p, 0.3, { turn: 1, bar: -1 });
  assert.equal(p.leftBrake, p.rightBrake);
  assert.ok(p.bank > 0 && p.course > 0);
  assert.ok(p.heading <= p.course);
});

test('the suspension follows the canopy through a spiral exit and reversal', () => {
  for (const next of [0, -1]) {
    const p = pilot({ height: 500 });
    for (let i = 0; i < 15 * 60; i++) {
      p.fly(1 / 60, i < 9 * 60 ? 1 : next, 0, still);
      assert.ok(Math.abs(p.bank - p.swing) < 0.4, 'the pilot stays under the arch of the wing');
    }
  }
});
