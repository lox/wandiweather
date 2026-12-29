import assert from 'node:assert/strict';
import test from 'node:test';
import { Current } from '../../internal/valley/web/js/current.js';
import { Drift, floatLeaf } from '../../internal/valley/web/js/drift.js';
import { FORM } from '../../internal/valley/web/js/forest.js';

const creek = { ax: 0, ay: 20, az: -24, dx: 0, dy: 0, dz: 48, length: 48, half: 3.2, speed: 1, end: 1 };
const weather = { rain: 0, wind: [0, 0], speed: 0, gust: 0, temp: 25, cover: 0.1 };
const summer = { weather, month: 1, sun: { altitude: 47 }, reaches: [creek], seconds: 0 };

function valley(cover = 1, form) {
  const viewer = {
    camera: { position: { x: 0, y: 21.7, z: 0 } }, clearance: 1.7, dem: { at: () => 20 },
    trees: {
      shapes: [{ radius: 1 }], scans: 0,
      around(x, z, reach, each) {
        this.scans++;
        if (form != null) each({ x: 0.3, y: 20, z: -1, height: 6, wide: 1, shape: 0, form });
      },
    },
    ground: { paint: { waterDepth: () => undefined, lift: () => 0 } },
  };
  const drift = new Drift(viewer, { cover: () => cover });
  function draw(seconds, changes = {}, dt = 1 / 30) {
    const shapes = [];
    const add = (...args) => shapes.push(args);
    drift.update(dt, { ...summer, seconds, ...changes }, { oval: add, tri: add });
    return shapes;
  }
  return { viewer, drift, draw };
}

test('warm sunny clearings have butterflies, water has darting dragonflies, and insects stay put as the observer walks', () => {
  const { viewer, drift, draw } = valley();
  const shapes = draw(0);
  assert.ok(shapes.length && shapes.length < 350);
  for (const args of shapes) assert.ok(args.flat().every(Number.isFinite));
  const insect = kind => drift.insects.find(i => i.kind === kind);
  assert.ok(insect('butterfly'));
  const dragonfly = { ...insect('dragonfly') };
  assert.ok(Math.abs(dragonfly.x) < creek.half && dragonfly.y > 20 && dragonfly.y < 21.5);
  viewer.camera.position.x += 0.6;
  draw(0);
  assert.equal(insect('dragonfly').x, dragonfly.x);
  let slow = Infinity, fast = 0;
  let previous = dragonfly;
  for (let step = 1; step <= 150; step++) {
    draw(step / 30);
    const d = insect('dragonfly');
    const speed = Math.hypot(d.x - previous.x, d.z - previous.z) * 30;
    slow = Math.min(slow, speed);
    fast = Math.max(fast, speed);
    previous = { ...d };
  }
  assert.ok(slow < 0.25 && fast > 1.3 && fast < 10, 'hover between short pursuits');
  assert.equal(viewer.trees.scans, 1);
  const forest = valley(9);
  forest.draw(0, { reaches: [] });
  assert.equal(forest.drift.insects.length, 0, 'no butterflies in closed forest or dragonflies on dry hills');
});

test('weather, daylight, season, height and reduced motion limit the small flying wildlife', () => {
  const { viewer, draw } = valley();
  assert.deepEqual(draw(0, { reduced: true }), []);
  viewer.clearance = 80;
  assert.deepEqual(draw(0), []);
  assert.equal(viewer.trees.scans, 0, 'no canopy search at height or with reduced motion');
  viewer.clearance = 2;
  assert.ok(draw(1).length > 0);
  for (const changes of [{ sun: { altitude: -9 } }, { month: 7 }, { weather: { temp: 4 } },
    { weather: { rain: 4 } }, { weather: { wind: [11, 0], speed: 11, gust: 14 } }]) {
    assert.deepEqual(draw(2, { ...changes, weather: { ...weather, ...changes.weather } }), []);
  }
});

test('a butterfly close up has a dark border around both bright wings', () => {
  const { viewer, drift, draw } = valley();
  draw(0, { reaches: [] });
  const bug = drift.insects[0];
  Object.assign(viewer.camera.position, { x: bug.x, y: bug.y, z: bug.z + 1 });
  const shapes = draw(0, { reaches: [] }).filter(([[x, y, z]]) =>
    Math.hypot(x - bug.x, y - bug.y, z - bug.z) < 0.1);
  const spots = shapes.filter(a => a[3] === 0xffeac6);
  assert.ok(spots.length >= 2);
  const border = shapes.filter(a => a[3] === 0x201819);
  assert.ok(border.length >= 10);
});

test('leaves detach from loaded gum crowns, tumble, then ride the channel', () => {
  const { drift, draw } = valley(10, FORM.tallGum);
  const pine = valley(7, FORM.pine);
  let leaf, start;
  for (let i = 0; i < 300; i++) {
    draw(i / 15, {}, 1 / 15);
    if (!leaf && drift.leaves.length) {
      leaf = drift.leaves[0];
      start = { ...leaf };
    }
    if (leaf?.floating && leaf.z > start.z + 2) break;
  }
  assert.ok(start.y > 22 && Math.abs(start.x) < 1.5);
  assert.ok(leaf.floating && Math.abs(leaf.y - 20) < 0.06 && leaf.z > start.z + 2);
  pine.draw(1);
  assert.equal(pine.drift.leaves.length, 0);
});

test('overhanging tips can scatter leaves in the current even when most of the canopy is inland', () => {
  const { viewer, drift, draw } = valley(10);
  viewer.trees.around = (x, z, reach, each) => {
    for (let i = -5; i <= 5; i++) each({ x: 10, y: 20, z: i * 2, height: 10, wide: 3, shape: 0, form: FORM.dryGum });
    each({ x: -4.5, y: 20, z: 0, height: 10, wide: 3, shape: 0, form: FORM.openGum });
  };
  const caught = new Set();
  for (let i = 0; i < 600; i++) {
    draw(i / 10, {}, 0.1);
    for (const leaf of drift.leaves) if (leaf.floating) caught.add(leaf);
  }
  assert.ok(caught.size >= 2, 'leaves from exposed tips should reach the water');
});

test('ground contact stops tumbling, and a painted dry bar keeps a leaf out of the current', () => {
  const { viewer, drift, draw } = valley(10, FORM.openGum);
  viewer.ground.paint.waterDepth = () => 0;
  draw(0);
  const leaf = drift.leaves[0];
  for (let i = 1; i <= 50; i++) draw(i / 10, {}, 0.1);
  assert.ok(drift.leaves.includes(leaf) && leaf.resting && !leaf.floating);
  const { x, y, z, heading } = leaf;
  assert.ok(y >= 20 && y < 20.03);
  draw(5.1);
  assert.deepEqual([leaf.x, leaf.y, leaf.z, leaf.heading], [x, y, z, heading]);
});

function currentPatch(stones, segments) {
  const water = { data: [], index: [0, 1, 2, 1, 3, 2] };
  for (const z of [-12, 12]) for (const x of [4, -4]) water.data.push(x, 20, z, x, z, creek.half, 1);
  const current = new Current(water, [{ key: [0, 0], stones }]);
  current.update({ x: 0, z: 0, segments });
  return current;
}

test('a floating leaf follows the same split round a rock as the shader and rejoins the run', () => {
  const current = currentPatch([0, 19.95, 0, 0.45, 20, 0.3], []);
  for (const sign of [-1, 1]) {
    const leaf = { x: sign * 0.19, z: -2, y: 20 };
    let wide = 0;
    for (let i = 0; i < 150; i++) {
      floatLeaf(leaf, creek, current, 1 / 30);
      wide = Math.max(wide, sign * leaf.x);
    }
    assert.ok(wide > 0.4 && leaf.z > 1.6 && Math.abs(leaf.x) < wide - 0.1);
  }
});

test('thin branches spanning the flow divert a leaf even at low frame rates', () => {
  const current = currentPatch([], [-0.48, 0, 0.063, 20, 0.48, 0, 0.063, 20]);
  const fast = { ...creek, speed: 2.1, end: 2.1 };
  for (const dt of [1 / 60, 1 / 10]) {
    const leaf = { x: -0.08, y: 20, z: -2 };
    for (let t = 0; t < 3; t += dt) {
      floatLeaf(leaf, fast, current, dt);
      if (Math.abs(leaf.z) < 0.063) assert.ok(leaf.x < -0.48, 'go round the tip of the stick');
    }
    assert.ok(leaf.z > 1);
  }
});
