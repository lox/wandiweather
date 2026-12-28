import assert from 'node:assert/strict';
import test from 'node:test';
import { growFauna, ROO } from '../../internal/valley/web/js/fauna.js';
import { THREE } from '../../internal/valley/web/js/gpu.js';
import { openGrass } from '../../internal/valley/web/js/paddocks.js';
import { findPerches, foothold } from '../../internal/valley/web/js/perches.js';
import { Wildlife } from '../../internal/valley/web/js/wildlife.js';

const models = growFauna();
const fair = { day: 1, rain: 0, wind: [1, 0], gust: 2, wet: 0 };
const HILL = 0.12; // metres risen for each metre east

function extent({ position }, axis) {
  let [lo, hi] = [Infinity, -Infinity];
  for (let i = axis; i < position.length; i += 3) {
    lo = Math.min(lo, position[i]);
    hi = Math.max(hi, position[i]);
  }
  return { lo, hi, size: hi - lo };
}

// A sloping lawn 400 m across, closed beyond, with a row of gums along two sides.
function scene({ eye = [0, 30, 0], row = 120, fences = [-60, 60] } = {}) {
  const position = new Float32Array([0, 0, 0, 1.5, 5, 0, -1.5, 5.5, 0, 0, 10, 0.2]);
  const shape = {
    form: 0, height: 10, radius: 3,
    lods: [{
      position, normal: new Int8Array(16).map((_, i) => (i % 4 === 1 ? 127 : 0)),
      bend: new Uint8Array([0, 20, 0, 0, 90, 20, 0, 0, 90, 20, 0, 0, 200, 90, 255, 0]),
    }],
  };
  const gums = Array.from({ length: 48 }, (_, i) => ({ x: -180 + 15 * (i % 24), z: i < 24 ? row : -row, y: HILL * (-180 + 15 * (i % 24)), height: 12, form: 0, shape: 0, wide: 1, turn: 0.4, hash: i / 48 }));
  const camera = new THREE.PerspectiveCamera(62, 1, 0.15, 10000);
  camera.position.set(eye[0], HILL * eye[0] + eye[1], eye[2]);
  const viewer = {
    camera, clearance: eye[1], size: { x: 900, y: 900 }, scene: new THREE.Scene(),
    near: { scene: new THREE.Scene(), cascades: [0, 1, 2, 3].map(() => ({ centre: { x: 0 } })) },
    dem: { at(x, z, slope) { if (slope) { slope[0] = HILL; slope[1] = 0; } return HILL * x; } },
    ground: { paint: { lift: () => 0 } },
    trees: { shapes: [shape], around: (x, z, reach, each) => gums.forEach((t) => Math.abs(t.x - x) < reach && Math.abs(t.z - z) < reach && each(t)) },
  };
  const n = 40;
  const open = { data: new Uint8Array(n * n).fill(2), width: n, height: n, cell: 10, x0: -200, z0: -200 };
  const posts = [];
  for (let x = -190; x < 190; x += 4) for (const z of fences) posts.push(x, HILL * x, z, 0.12); // each 1.2 m high
  const wildlife = new Wildlife(viewer, { models, open, perches: findPerches([shape]) }, [posts], {});
  const all = (kind) => [...wildlife.all()].filter((a) => !kind || a.kind === kind || a.species === kind);
  const run = (seconds, air = fair, walking = false, each) => {
    for (let t = 0; t < seconds; t += 1 / 30) {
      wildlife.update(1 / 30, air, { walking });
      each?.();
    }
  };
  run(2);
  return { viewer, wildlife, all, run };
}

test('each animal is life size, with its weight shared fully among real bones', () => {
  // Wingspans and a standing height from field guides, in metres.
  for (const [name, low, high] of [['kookaburra', 0.6, 0.75], ['magpie', 0.65, 0.9], ['cockatoo', 0.95, 1.15], ['rosella', 0.44, 0.6], ['galah', 0.7, 0.9]]) {
    const { size } = extent(models[`${name}-flying`][0], 0);
    assert.ok(size > low && size < high, `${name} spans ${size.toFixed(2)} m`);
  }
  const { lo, size } = extent(models.kangaroo[0], 1);
  assert.ok(Math.abs(lo) < 0.02 && size > 1.1 && size < 1.8, `kangaroo stands ${size.toFixed(2)} m from ${lo.toFixed(3)}`);
  for (const [name, levels] of Object.entries(models)) for (const { position, hold, joint, joints } of levels) {
    for (let i = 0; i < position.length / 3; i++) {
      const total = hold[4 * i] + hold[4 * i + 1] + hold[4 * i + 2] + hold[4 * i + 3];
      assert.ok(Math.abs(total - 255) <= 2, `${name} holds ${total}`);
      assert.ok(Math.max(...joint.subarray(4 * i, 4 * i + 4)) < joints.length, name);
    }
  }
});

test('fences divide a paddock, and only mown grass runs up to a house', () => {
  const [width, height] = [30, 20];
  const kind = new Uint8Array(width * height).fill(1);
  for (let j = 0; j < height; j++) for (let i = 15; i < width; i++) kind[j * width + i] = 2;
  // Lines are in decimetres east and north, each point relative to the last.
  const features = {
    roads: [], creeks: [], ponds: [], fences: [{ p: [755, 0, 0, -2000] }],
    buildings: [{ r: [[2255, -1005, 40, 30, 0]] }],
  };
  const open = openGrass({ kind, width }, { x0: 0, y1: 0, cell: 10 }, features);
  const at = (x, south) => open.data[Math.floor(south / 10) * width + Math.floor(x / 10)];
  assert.equal(at(45, 105), 1);
  assert.equal(at(105, 105), 1);
  for (let south = 5; south < 200; south += 10) assert.equal(at(75, south), 0);
  assert.equal(at(225, 105), 0);
  assert.equal(at(245, 105), 2);
});

test('a foothold turns and stretches with its tree', () => {
  const hold = { p: [2, 5, 1], n: [0, 1, 0], thick: 0, bend: [0, 0, 0, 0] };
  const at = foothold(hold, { height: 10 }, { x: 100, y: 300, z: -50, height: 20, wide: 1.5, turn: Math.PI / 2, hash: 0 });
  // Twice as tall, half as wide again, and a quarter turn takes east to south and south to west.
  assert.ok(Math.abs(at.x - 98.5) < 1e-9 && Math.abs(at.y - 310) < 1e-9 && Math.abs(at.z + 47) < 1e-9);
});

test('a walker puts the kangaroos to flight over open ground, landing on their feet', () => {
  const { viewer, wildlife, all, run } = scene();
  const mob = all('kangaroo');
  assert.ok(mob.length >= 4);
  const roo = mob[0];
  const from = { x: roo.x, z: roo.z };
  const eye = viewer.camera.position.set(roo.x + 4, HILL * (roo.x + 4) + 1.7, roo.z);
  let [highest, lowest] = [-Infinity, Infinity];
  let [grounded, frames] = [0, 0];
  const sole = new THREE.Vector3();
  run(9, fair, true, () => {
    for (const a of mob) assert.ok(wildlife.isOpen(a.x, a.z));
    if (roo.mood !== 'hop') return;
    const feet = Math.min(...[[0.112, 0.004, 0.30], [0.112, 0.006, 0.155], [0.118, 0.056, -0.115]].map((p) => sole.set(...p).applyMatrix4(roo.bones[ROO.rightFoot]).y));
    const clear = roo.lift + feet;
    highest = Math.max(highest, clear);
    lowest = Math.min(lowest, clear);
    grounded += clear < 0.02;
    frames++;
  });
  assert.ok(Math.hypot(roo.x - eye.x, roo.z - eye.z) > 15);
  assert.ok(roo.x < from.x, 'it went away from the walker');
  assert.ok(highest > 0.2 && highest < 1.2, `cleared ${highest.toFixed(2)} m`);
  assert.ok(lowest > -0.02 && lowest < 0.02, `landed at ${lowest.toFixed(3)} m`);
  // The feet push off the ground for about a third of every bound.
  assert.ok(grounded / frames > 0.22 && grounded / frames < 0.5, `on the ground for ${(grounded / frames).toFixed(2)}`);
});

test('a mob keeps out of each other\'s way as it grazes and flees', () => {
  const { viewer, all, run } = scene();
  const closest = () => {
    const still = all('kangaroo').filter((a) => a.mood !== 'hop');
    return Math.min(...still.flatMap((a, i) => still.slice(i + 1).map((b) => Math.hypot(a.x - b.x, a.z - b.z))));
  };
  assert.ok(closest() > 1.5, `settled ${closest().toFixed(2)} m apart`);
  const roo = all('kangaroo')[0];
  viewer.camera.position.set(roo.x + 4, HILL * (roo.x + 4) + 1.7, roo.z);
  run(40, fair, true);
  assert.ok(closest() > 1, `regrouped ${closest().toFixed(2)} m apart`);
});

test('a frightened kangaroo will not cross closed ground', () => {
  const { viewer, wildlife, all, run } = scene();
  const roo = all('kangaroo')[0];
  const { data, width, height, cell, x0 } = wildlife.open;
  const column = Math.floor((roo.x - 12 - x0) / cell); // a road across its way out
  for (let j = 0; j < height; j++) data[j * width + column] = 0;
  viewer.camera.position.set(roo.x + 4, HILL * (roo.x + 4) + 1.7, roo.z);
  const from = { x: roo.x, z: roo.z };
  run(9, fair, true, () => assert.ok(wildlife.isOpen(roo.x, roo.z)));
  assert.ok(Math.hypot(roo.x - from.x, roo.z - from.z) > 20, 'it went round');
});

test('a kangaroo turning to flee does not swing over a fence', () => {
  const { viewer, wildlife, all, run } = scene();
  viewer.camera.position.x += 100; // near enough to watch, too far to frighten
  const roo = all('kangaroo')[0];
  const { data, width, height, cell, x0 } = wildlife.open;
  const column = Math.floor((roo.x - x0) / cell) + 1;
  for (let j = 0; j < height; j++) data[j * width + column] = 0;
  const z = roo.z;
  Object.assign(roo, { x: x0 + column * cell - 0.2, heading: Math.PI / 2 }); // nose to the fence
  roo.goTo({ x: roo.x - 0.5, z: z - 30 }, 8);
  run(8, fair, false, () => assert.ok(wildlife.isOpen(roo.x, roo.z)));
  assert.ok(z - roo.z > 20, `it went ${(z - roo.z).toFixed(1)} m`);
});

test('one long step stops at a closed corner it would cut, not at one it passes', () => {
  // From the square west of a closed one to the square north of it, either
  // clipping its corner or passing just outside.
  const step = (west, south) => {
    const { viewer, wildlife, all } = scene();
    viewer.camera.position.x += 100;
    const roo = all('kangaroo')[0];
    const { data, width, cell, x0, z0 } = wildlife.open;
    const [i, j] = [Math.floor((roo.x - x0) / cell), Math.floor((roo.z - z0) / cell)];
    data[j * width + i] = 0;
    const from = { x: x0 + i * cell - west, z: z0 + j * cell + south };
    Object.assign(roo, from, { heading: 0.75 * Math.PI, speed: 6 });
    roo.goTo({ x: from.x + 20, z: from.z - 20 }, 8);
    wildlife.update(0.1, fair); // a slow frame
    for (let t = 0; t <= 1; t += 0.02) assert.ok(wildlife.isOpen(from.x + (roo.x - from.x) * t, from.z + (roo.z - from.z) * t));
    return Math.hypot(roo.x - from.x, roo.z - from.z);
  };
  assert.equal(step(0.1, 0.2), 0);
  assert.ok(step(0.2, 0.1) > 0.4);
});

test('a landed bird casts its folded shape, not its last wingbeat', () => {
  const { viewer, wildlife, all } = scene();
  const bird = all('bird').find((b) => !b.at.ground);
  for (const home of wildlife.homes.values()) home.animals = home.animals.filter((a) => a === bird);
  Object.assign(bird, { look: 0, aim: 0, flick: 10 }); // sits still once down
  bird.fly(bird.at);
  const map = viewer.near.cascades[0].centre;
  let flying = true;
  for (let n = 0; n < 200 && flying; n++) {
    viewer.camera.position.set(bird.x + 20, bird.y, bird.z);
    map.x = 0;
    wildlife.update(1 / 30 + 1e-6, fair);
    flying = Boolean(bird.flight);
  }
  assert.ok(!flying && Number.isNaN(map.x));
});

test('a shadow map is redrawn when an animal in it leaves, and holds no others', () => {
  const { viewer, wildlife, all, run } = scene();
  const { cascades } = viewer.near;
  const roo = all('kangaroo')[0];
  viewer.camera.position.set(roo.x + 20, HILL * (roo.x + 20) + 30, roo.z);
  run(1);
  const shown = (k) => { wildlife.cast({ k }); return all().filter((a) => a.shade.visible); };
  assert.ok(shown(1).includes(roo));
  assert.ok(shown(1).every((a) => a.kind === 'kangaroo')); // birds are too small to matter that far off
  assert.equal(shown(2).length + shown(3).length, 0);
  viewer.camera.position.x += 5000;
  cascades.forEach((c) => { c.centre.x = 0; });
  run(1);
  assert.ok(Number.isNaN(cascades[1].centre.x));
  assert.equal(shown(1).length, 0);
});

test('birds keep moving on in fair weather, sit out rain and are gone by night', () => {
  const { viewer, all, run } = scene();
  const flown = (air, seconds = 70) => {
    const seen = new Set();
    run(seconds, air, false, () => all('bird').forEach((b) => b.flight && seen.add(b)));
    return seen.size;
  };
  assert.ok(all('bird').length > 5);
  const settled = { ...fair, rain: 4 };
  run(20, settled); // those already on the wing come down
  assert.equal(flown(settled), 0);
  const home = viewer.camera.position.clone();
  const near = all('bird').find((b) => !b.at.ground);
  viewer.camera.position.set(near.x + 1, near.y, near.z);
  assert.equal(flown(settled, 5), 0); // not even for someone close by
  viewer.camera.position.copy(home);
  assert.ok(all('bird').some((b) => b.mesh.visible));
  assert.ok(flown(fair) > all('bird').length / 2);
  run(1, { ...fair, day: 0 });
  assert.ok(all('bird').every((b) => !b.mesh.visible));
  assert.ok(all('kangaroo').some((k) => k.mesh.visible));
});

test('no two birds share a perch, whatever their flock', () => {
  const { all, run } = scene({ row: 40, fences: [] });
  // Magpies, rosellas and galahs want some of the same limbs here.
  const wanted = [...new Set(all('bird').map((b) => b.home))].flatMap((h) => h.perches.map((p) => `${p.x},${p.y},${p.z}`));
  assert.ok(new Set(wanted).size < wanted.length);
  run(300, fair, false, () => {
    const taken = all('bird').filter((b) => !b.flight && !b.at.ground).map((b) => `${b.x},${b.y},${b.z}`);
    assert.equal(new Set(taken).size, taken.length);
  });
});

test('a call comes from a bird that is there', () => {
  const { viewer, wildlife, all } = scene();
  const singer = all('bird').find((b) => !b.flight);
  viewer.camera.position.set(singer.x + 12, singer.y + 1, singer.z);
  wildlife.update(0, fair);
  const call = wildlife.sing(singer.species);
  assert.ok(all(singer.species).some((b) => Math.hypot(b.x - call.x, b.z - call.z) < 0.01));
  assert.equal(wildlife.sing('emu'), null);
  // After a jump across the valley, the birds left behind are out of earshot.
  viewer.camera.position.x += 500;
  wildlife.update(0, fair);
  const next = wildlife.sing(singer.species);
  assert.ok(!next || Math.hypot(next.x - viewer.camera.position.x, next.z - viewer.camera.position.z) < 75);
});

test('homes left behind are cleared away, and are the same on the way back', () => {
  const { viewer, all, run } = scene();
  const homes = () => all().map((a) => a.species).sort().join();
  const before = homes();
  assert.ok(before);
  viewer.camera.position.x += 5000;
  run(3);
  assert.equal(viewer.scene.children.length, all().length);
  viewer.camera.position.x -= 5000;
  run(3);
  assert.equal(homes(), before);
});
