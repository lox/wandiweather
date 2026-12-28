import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { gunzipSync } from 'node:zlib';
import { decodeHeights, decodePlanes } from '../../internal/valley/web/js/decode.js';
import { HeightGrid } from '../../internal/valley/web/js/dem.js';
import { Ephemeris } from '../../internal/valley/web/js/ephemeris.js';
import { THREE } from '../../internal/valley/web/js/gpu.js';
import { PLACES, START } from '../../internal/valley/web/js/places.js';
import { Thermals } from '../../internal/valley/web/js/thermals.js';
import { Soaring } from '../../internal/valley/web/js/soaring.js';

const model = name => readFileSync(new URL('../../internal/valley/web/model/' + name, import.meta.url));
const { terrain: { core }, origin, cover } = JSON.parse(model('manifest.json'));
const dem = new HeightGrid(core, decodeHeights(gunzipSync(model(core.file)), core));
const fair = { wind: [0, 0], gust: 2, day: 1, heap: 1, wet: 0, rain: 0, base: 1757,
  thermals: { sources: [], lift: () => 0 } };

function sunny() {
  const [kind, , canopy] = decodePlanes(gunzipSync(model(cover.file)), cover.width, cover.height, 3);
  const map = new Uint8Array(kind.length * 4);
  for (let i = 0; i < kind.length; i++) {
    map[i * 4] = kind[i];
    map[i * 4 + 2] = canopy[i] * 17; // Expand the 4-bit canopy share as in the ground worker.
  }
  const thermals = new Thermals(dem, cover, map);
  // At noon a light north-westerly carries a thermal across the route to the windsock field.
  const air = { ...fair, thermals, wind: [1, 1] };
  const ms = Date.parse('2026-12-27T12:00:00+11:00');
  thermals.update(0, air, new Ephemeris(origin.lat, origin.lon).sun(ms).dir, { cloudSun: () => 1 }, ms);
  return air;
}

function sky(air = fair, place = START) {
  const { x, north, height, bearing, tilt } = place;
  const camera = new THREE.PerspectiveCamera(62, 1, 0.15, 260000);
  camera.position.set(x, dem.at(x, -north) + height, -north);
  camera.rotation.set(tilt * Math.PI / 180, -bearing * Math.PI / 180, 0, 'YXZ');
  camera.updateMatrixWorld();
  const scene = new THREE.Scene();
  scene.matrixWorldAutoUpdate = false;
  const viewer = { scene, camera, dem, trees: { top: () => -Infinity } };
  const traffic = new Soaring({ viewer, floor: (x, z) => dem.at(x, z), bump() {} });
  const visible = name => scene.children.filter(m => m.visible && m.name === name);
  const inView = name => visible(name).filter(m => {
    const p = m.position.clone().project(camera);
    return Math.abs(p.x) < 1 && Math.abs(p.y) < 1 && p.z < 1 && p.z > 0;
  });
  traffic.update(0, air);
  return { traffic, visible, inView, scene, camera };
}

test('the same flights are visible on foot at Mystic and from the opening view', () => {
  const a = sky(), b = sky(fair, PLACES.find(p => p.name === 'Mystic launch'));
  for (const { inView, scene } of [a, b]) {
    assert.ok(scene.children.length < 32);
    const pilots = inView('Paraglider');
    assert.ok(pilots.length > 0);
    for (const m of pilots) assert.deepEqual(new THREE.Vector3().setFromMatrixPosition(m.matrixWorld), m.position);
    assert.ok(inView('Eagle').length > 0);
  }
  b.camera.rotateY(Math.PI);
  for (let i = 0; i < 35; i++) {
    a.traffic.update(0.1, fair);
    b.traffic.update(0.1, fair);
  }
  assert.deepEqual(a.traffic.pilots.map(f => f.mesh.position), b.traffic.pilots.map(f => f.mesh.position));
});

test('overcast daylight still sees birds and occasional pilots, with more of both in good weather', () => {
  const grey = sky({ ...fair, heap: 0 });
  const bright = sky();
  const count = s => s.visible('Paraglider').length;
  assert.ok(count(grey) >= 1 && count(grey) <= 2);
  assert.ok(count(bright) > count(grey));
  assert.ok(grey.visible('Eagle').length);
  for (const change of [{ rain: 0.4 }, { base: 780 }, { wind: [7, 0] }, { gust: 13 }]) {
    const marginal = sky({ ...fair, ...change });
    assert.equal(count(marginal), 0);
    assert.ok(marginal.scene.children.some(m => m.name === 'Eagle' && m.visible));
  }
  for (const change of [{ day: 0 }, { rain: 4 }, { wind: [12, 0] }]) {
    assert.ok(sky({ ...fair, ...change }).scene.children.every(m => !m.visible));
  }
});

test('each new pilot leaves the mat at Mystic and descends into a mapped field', () => {
  const { traffic, scene } = sky();
  const count = scene.children.length;
  const initial = new Set(traffic.pilots.map(f => f.p));
  const launched = new Set(), landed = new Set();
  for (let i = 0; i < 3800; i++) {
    traffic.update(0.25, fair);
    for (const { p, field } of traffic.pilots) {
      if (!p || initial.has(p) || launched.has(p)) continue;
      assert.ok(Math.abs(p.x + 1259) < 29 && Math.abs(p.z + 2391) < 18 && p.height < 5);
      launched.add(p);
      assert.ok(field);
    }
    for (const p of launched) {
      if (!p.result || landed.has(p)) continue;
      assert.equal(p.result, 'landed');
      assert.ok(p.height === 0 && Math.abs(p.bank) < 0.14);
      landed.add(p);
    }
  }
  assert.equal(scene.children.length, count);
  const fields = [[-173, -3904], [-35, -2175], [-645, -4595], [-135, -1245]];
  const hits = new Set();
  for (const p of landed) {
    const target = fields.find(([x, z]) => Math.hypot(x - p.x, z - p.z) < 45);
    assert.ok(target, 'touchdown on open ground at ' + [p.x, p.z]);
    hits.add(target);
  }
  assert.ok(hits.has(fields[0]) && hits.size >= 3, 'land beside the windsock and at other fields');
});

test('pilots fly through mapped lift, bank, climb and glide on to land', () => {
  const air = sunny();
  const { traffic } = sky(air);
  const flights = traffic.pilots.map(f => f.p).filter(Boolean);
  let high = 0;
  const start = new Map();
  for (let i = 0; i < 3000; i++) {
    traffic.update(0.25, air);
    for (const p of flights) {
      if (p.result) continue;
      if (p.climb > 1 && p.bank > 0.15) {
        if (!start.has(p)) start.set(p, p.y);
        high = Math.max(high, p.y - start.get(p));
      }
    }
  }
  assert.ok(high > 20, `best banked climb gained ${high.toFixed(1)} m`);
  assert.ok(flights.length > 3);
  for (const p of flights) assert.equal(p.result, 'landed', 'continued down to the field at ' + [p.x, p.z]);
});

test('losing a climb or changing mode never moves a pilot to a different place', () => {
  const air = sunny();
  const { traffic } = sky(air);
  const flight = traffic.pilots.find(f => f.source);
  assert.ok(flight);
  const { p } = flight;
  const pos = flight.mesh.position.clone();
  air.thermals.sources = [];
  for (const mode of ['walk', 'fly', 'glide']) {
    traffic.explorer.mode = mode;
    for (let i = 0; i < 10; i++) traffic.update(0.1, air);
  }
  assert.equal(flight.p, p);
  assert.ok(flight.mesh.visible && flight.mesh.position.distanceTo(pos) < 38);
  assert.ok(!flight.source && p.climb < 0);
});

test('headwinds steer traffic to reachable fields and each final approach lines up before touchdown', () => {
  for (const wind of [[0, -2], [-5.5, 0], [-2, -2], [-3.34, 3.34], [0, 5], [2, 0]]) {
    const air = { ...fair, wind };
    const { traffic } = sky(air);
    const flights = traffic.pilots.filter(f => f.p).map(({ p, field }) => ({ p, field }));
    assert.ok(flights.length, 'dry daylight has flying weather');
    for (let i = 0; i < 1800; i++) traffic.update(0.4, air);
    for (const { p, field } of flights) {
      assert.equal(p.result, 'landed');
      assert.ok(Math.hypot(p.x - field.x, p.z - field.z) < 25, 'wind ' + wind + ', touchdown ' + [p.x, p.z]);
      assert.ok(Math.abs(p.bank) < 0.14);
    }
  }
});

test('a change of time can open a busy sky immediately, changing camera mode keeps existing flights', () => {
  const air = { ...fair, day: 0 };
  const { traffic, visible } = sky(air);
  assert.equal(visible('Paraglider').length, 0);
  traffic.update(0.1, fair, 3600000);
  const n = visible('Paraglider').length;
  assert.ok(n > 3);
  traffic.update(0.1, { ...fair, heap: 0 }, 7200000);
  assert.equal(visible('Paraglider').length, 1);
  traffic.update(0.1, fair, 10800000);
  assert.equal(visible('Paraglider').length, n);
});

test('a jump on the time strip clears wind history on every wing without ending flights', () => {
  const before = { ...fair, wind: [0, 4], speed: 4, gust: 6 };
  const after = { ...fair, wind: [0, -7], speed: 7, gust: 8 };
  const { traffic } = sky(before);
  for (let i = 0; i < 60; i++) traffic.update(1 / 30, before);
  const flights = traffic.pilots.map(f => f.p).filter(Boolean);
  assert.ok(flights.length > 1);
  traffic.resetAir();
  for (let i = 0; i < 7; i++) traffic.update(1 / 30, after, 10 * 60 * 1000);
  for (const p of flights) {
    assert.ok(traffic.pilots.some(f => f.p === p));
    assert.equal(p.frontFold + p.leftFold + p.rightFold, 0);
  }
});

test('pilots wait for the new sky before replaying earlier departures', () => {
  const pending = { ...fair, thermals: { ...fair.thermals, pending: true } };
  const { traffic, visible } = sky(pending);
  assert.equal(visible('Paraglider').length, 0);
  traffic.update(0.1, fair);
  assert.ok(visible('Paraglider').length > 3);
  const flight = traffic.pilots[0].p;
  traffic.update(0.1, pending);
  assert.equal(traffic.pilots[0].p, flight, 'existing flights are not restarted');
  traffic.update(0.1, pending, 3600000);
  assert.equal(visible('Paraglider').length, 0);
  traffic.update(0.1, fair, 3600000);
  assert.ok(visible('Paraglider').length > 3);
});
