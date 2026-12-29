import assert from 'node:assert/strict';
import test from 'node:test';
import { Air } from '../../internal/valley/web/js/air.js';
import { frame } from '../../internal/valley/web/js/frame.js';
import { THREE, vec3 } from '../../internal/valley/web/js/gpu.js';
import { Post } from '../../internal/valley/web/js/post.js';
import { Quality } from '../../internal/valley/web/js/quality.js';
import { Viewer } from '../../internal/valley/web/js/viewer.js';
import { noClouds } from '../../internal/valley/web/js/shadows.js';
import { buildStructures } from '../../internal/valley/web/js/structures.js';
import { banks, buildRibbons, creekLevel } from '../../internal/valley/web/js/ribbons.js';
import { waterMesh } from '../../internal/valley/web/js/water.js';

test('gravel shelves trade sides without damming the channel or moving the surveyed banks', () => {
  for (const half of [1.6, 3.5, 8]) {
    const creek = { w: half * 20, p: [0, 0, 0, -2000], z: [100, 0] };
    const ground = banks({ creeks: [creek], roads: [], bridges: [] }, [], { at: () => 11 });
    const level = 10 + creekLevel(half);
    const exposed = new Set();
    for (let z = 0; z <= 200; z++) {
      assert.ok(ground(0, z).y < level - 0.05);
      assert.equal(ground(half + 4, z).y, 11);
      for (const side of [-1, 1]) {
        if (ground(side * 0.65 * half, z).y > level) exposed.add(side);
      }
    }
    assert.equal(exposed.size, 2);
  }
});

test('ponds and the close creek mesh follow the same moving gusts as the trees', () => {
  const mesh = waterMesh({ data: new Float32Array(), bar: new Float32Array(), index: new Uint32Array() }, {}, {}, {});
  for (const water of [mesh, mesh.children[0]]) {
    assert.equal(water.material.uniforms.uWind, frame.uWind);
    assert.equal(water.material.uniforms.uGusts, frame.uGusts);
  }
});

test('reflections follow the last completed frame and skip stale history after jumps and resize', () => {
  const post = { reset: true, previous: new THREE.Matrix4(), lastCamera: vec3(), history: [{ texture: {} }, { texture: {} }] };
  const air = { half: { textures: [{}, {}] } };
  const mesh = waterMesh({ data: new Float32Array(0), bar: new Float32Array(0), index: new Uint32Array(0) }, {}, post, air);
  const u = mesh.material.uniforms;
  const camera = new THREE.PerspectiveCamera();
  const render = () => mesh.onBeforeRender(null, null, camera);
  render();
  assert.equal(u.uReflect.value, false);
  post.reset = false;
  render();
  assert.equal(u.uReflect.value, true);
  assert.equal(u.uLastColour.value, post.history[1].texture);
  assert.equal(u.uLastDistance.value, air.half.textures[1]);
  post.history.reverse();
  render();
  assert.equal(u.uLastColour.value, post.history[1].texture);
  camera.position.x += 120;
  render();
  assert.equal(u.uReflect.value, false);
  post.lastCamera.copy(camera.position);
  post.reset = true;
  render();
  assert.equal(u.uReflect.value, false);
});

function atmosphere(renderer) {
  return new Air(renderer, {
    sky: { uniforms: {} }, ridges: {}, floor: { data: new Uint16Array(1), size: 1 }, shared: noClouds(),
    near: { shared: {} }, ground: { paint: { shared: {} }, terrain: { demUniforms: {} } },
  });
}

test('Auto keeps the last bank reflection, temporal samples and exposure through detail changes', () => {
  const renderer = { setRenderTarget() {}, render() {}, setPixelRatio() {}, setSize() {} };
  const air = atmosphere(renderer), post = new Post(renderer);
  const camera = new THREE.PerspectiveCamera();
  const viewer = Object.assign(Object.create(Viewer.prototype), {
    renderer, camera, air, post, scale: 1, trees: { setDetail() {} }, meadow: { setDetail() {} },
  });
  viewer.resize(1554, 1023, 2);
  const quality = new Quality(viewer);
  quality.choice = 'auto';
  quality.start();
  const water = waterMesh({ data: new Float32Array(), bar: new Float32Array(), index: new Uint32Array() }, {}, post, air);
  const u = water.material.uniforms;
  const reflect = () => water.onBeforeRender(renderer, null, camera);
  let frame = 0;
  function finish() {
    const size = viewer.size, jitter = new THREE.Vector2(0.25, -0.4);
    const colour = air.run(null, null, frame++, jitter);
    post.run({
      camera: camera.position, viewProj: new THREE.Matrix4(), cloudDrift: new THREE.Vector2(),
      size, colour, jitter, time: frame * 16, dt: 1 / 60, night: 0, dusk: 0, low: 0, murk: 0,
    });
  }
  reflect();
  assert.equal(u.uReflect.value, false);
  finish();
  for (const tier of [0, 1, 2, 3, 2, 1]) {
    const colour = post.history[1].texture, distance = air.half.textures[1];
    const grid = air.distanceGrid.clone();
    let released = false;
    for (const target of [post.history[1], air.half]) {
      target.addEventListener('dispose', () => { released = true; });
    }
    quality.set(tier);
    reflect();
    assert.equal(u.uReflect.value, true, 'the water still sees the previous bank');
    assert.equal(released, false, 'both previous images survive until the creek draws');
    assert.equal(u.uLastColour.value, colour);
    assert.equal(u.uLastDistance.value, distance);
    assert.deepEqual(u.uLastDistanceGrid.value, grid);
    finish();
    assert.equal(post.temporal.uniforms.uHistory.value, colour);
    assert.equal(post.temporal.uniforms.uBlend.value, 1 / frame);
    assert.ok(post.adapt.uniforms.uRate.value < 0.04, 'exposure continues adapting');
    assert.equal(post.history[1].width, post.width);
    assert.equal(air.half.width, Math.ceil(viewer.size.x / air.divide));
  }
  viewer.resize(800, 600, 1);
  quality.set(0);
  reflect();
  assert.equal(u.uReflect.value, false, 'a real resize still cuts history');
  finish();
  assert.equal(post.temporal.uniforms.uBlend.value, 1);
  assert.equal(post.adapt.uniforms.uRate.value, 1);
});

test('reflected rays find the air texel that sampled them through jitter, rotating picks and partial blocks', () => {
  const air = atmosphere({ setRenderTarget() {}, render() {} });
  const post = { lastCamera: vec3(), history: [{}, { texture: {} }] };
  const mesh = waterMesh({ data: new Float32Array(), bar: new Float32Array(), index: new Uint32Array() }, {}, post, air);
  const camera = new THREE.PerspectiveCamera();
  for (const divide of [2, 3]) {
    air.divide = divide;
    air.resize({ x: 641, y: 359 });
    const { width, height } = air.half;
    for (let i = 0; i < divide ** 2; i++) {
      const jitter = { x: 0.31 - i * 0.08, y: -0.42 + i * 0.1 };
      air.run(null, null, i, jitter);
      mesh.onBeforeRender(null, null, camera);
      const grid = mesh.material.uniforms.uLastDistanceGrid.value;
      const pick = air.march.uniforms.uPick.value;
      for (const [x, y] of [[0, 0], [81, 42], [width - 1, height - 1]]) {
        // Project the ray actually marched by this block onto the unjittered history.
        const u = (x * divide + pick.x + 0.5 - jitter.x) / air.full.x;
        const v = (y * divide + pick.y + 0.5 - jitter.y) / air.full.y;
        assert.ok(Math.abs((u * grid.x + grid.z) * width - (x + 0.5)) < 1e-9);
        assert.ok(Math.abs((v * grid.y + grid.w) * height - (y + 0.5)) < 1e-9);
      }
    }
  }
});

test('cobbles settle in shallows and exposed gravel, away from roads and yards', () => {
  const features = {
    creeks: [{ w: 70, p: [0, 0, 0, -500, 0, -500], z: [100, 0, 0] }],
    roads: [], bridges: [], ponds: [], buildings: [], fences: [], orchards: [], power: [],
    landmarks: {
      made: new Set(), solids: [], footprints: [], roofs: [], decks: [], stones: [], lamps: [],
      ground: (x, z) => ({ y: Math.abs(x) < 2 ? 9 : 10.15, road: z < 12 ? 0 : Infinity, yard: z > 75 }),
    },
  };
  const stones = buildStructures(features, {}).tiles.flatMap((t) => [...t.stones]);
  assert.ok(stones.length > 0);
  for (let i = 0; i < stones.length; i += 6) {
    const [, y, z, size, level] = stones.slice(i, i + 6);
    assert.ok(z >= 12 && z <= 75);
    assert.ok(y + size >= level);
  }
});

test('a mapped bend builds a gravel bar on its inside and scours the opposite bank', () => {
  for (const turn of [-1, 1]) {
    // South, then east or west. The inside bank is north of the second leg.
    const creek = { w: 70, p: [0, 200, 0, -200, turn * 200, 0], z: [100, 0, 0] };
    const features = { creeks: [creek], roads: [], bridges: [], ponds: [], buildings: [], fences: [], orchards: [], power: [] };
    const ground = banks(features, [], { at: () => 10 });
    const level = 10 + creekLevel(3.5);
    assert.ok(ground(turn * 2, -2).y > level);
    assert.ok(ground(-turn * 2, 2).y < level);

    features.landmarks = { ground, made: new Set(), solids: [], footprints: [], roofs: [], decks: [], stones: [], lamps: [], yards: [] };
    const { water } = buildStructures(features, {});
    const ribbon = buildRibbons(features);
    // Both ends of the cross section and both reaches must agree at the join.
    assert.ok(water.bar[2] * turn > 0);
    assert.equal(water.bar[2], water.bar[3]);
    for (const vertex of [2, 3, 4, 5]) assert.equal(ribbon.data[vertex * 7 + 5], water.bar[2]);
  }
});

test('a straight mapped reach has pools, shoals and sand tongues reaching a third of the way across', () => {
  const creek = { w: 70, p: [0, 0, 0, -6000], z: [100, 0] };
  const ground = banks({ creeks: [creek], roads: [], bridges: [] }, [], { at: () => 10.6 });
  const depth = (x, z) => 10 + creekLevel(3.5) - ground(x, z).y;
  let shoals = 0, pools = 0;
  const bars = new Set();
  for (let z = 0; z < 600; z++) {
    if (depth(0, z) < 0.26) shoals++;
    if (depth(0, z) > 0.6 && depth(-2.6, z) > 0 && depth(2.6, z) > 0) pools++;
    for (const side of [-1, 1]) {
      if (depth(side * 1.15, z) < 0 && depth(-side * 1.15, z) > 0.15) bars.add(side);
    }
  }
  assert.ok(shoals > 15 && pools > 15, 'both fast shallows and broad pools should be common');
  assert.equal(bars.size, 2, 'both banks should have wide sandbars');
});

test('the current accelerates through constrictions even on a constant grade, with continuous travel time', () => {
  const p = [0, 0], z = [1000];
  for (let i = 0; i < 60; i++) { p.push(0, -80); z.push(-1); }
  const features = {
    creeks: [{ w: 70, p, z }], roads: [], bridges: [], ponds: [], buildings: [], fences: [], orchards: [], power: [],
  };
  const ground = banks(features, [], { at: () => 101 });
  features.landmarks = { ground, made: new Set(), solids: [], footprints: [], roofs: [], decks: [], stones: [], lamps: [] };
  const { data } = buildStructures(features, {}).water;
  const speeds = [];
  for (let i = 0; i < data.length; i += 14) {
    speeds.push(data[i + 6]);
    assert.equal(data[i + 4], data[i + 11]);
    if (i) assert.ok(data[i + 4] > data[i - 10], 'water must always travel downstream');
  }
  assert.ok(Math.max(...speeds) > 1.7 * Math.min(...speeds));
});

test('even the cut bank has small inlets where there is no point bar', () => {
  // At a sharp eastward turn the west bank stays on the outside.
  const creek = { w: 70, p: [0, 600, 0, -600, 600, 0], z: [100, 0, 0] };
  const ground = banks({ creeks: [creek], roads: [], bridges: [] }, [], { at: () => 10.5 });
  const widths = [];
  for (let z = -24; z < -4; z++) {
    let x = 0;
    while (x < 5 && ground(-x, z).y < 10 + creekLevel(3.5)) x += 0.05;
    widths.push(x);
  }
  assert.ok(Math.max(...widths) - Math.min(...widths) > 0.55, 'twenty metres of straight-cut edge looks like a canal');
});

test('nearby wave geometry replaces each selected reach exactly once and leaves ponds intact', () => {
  const data = new Float32Array(9 * 7);
  for (let i = 0; i < 6; i++) data.set([i % 2 ? -3 : 3, 12 - (i >> 1), 8 * (i >> 1), i % 2 ? -3 : 3, 8 * (i >> 1), 3, 1], i * 7);
  const index = Uint32Array.from([0, 1, 2, 1, 3, 2, 2, 3, 4, 3, 5, 4, 6, 7, 8]);
  const source = index.slice();
  const river = waterMesh({ data, index, bar: new Float32Array(9) }, {}, {}, {});
  river.refine([0]);
  const far = river.geometry.index.array, near = river.children[0].geometry;
  assert.equal(near.instanceCount, 2);
  assert.ok(far.slice(0, 6).every((i) => i === 0));
  assert.deepEqual(far.slice(6), source.slice(6));
  assert.deepEqual(index, source, 'keep the survey intact for plant placement and current');
  // Every subdivision stays inside its triangle, with no holes.
  const grid = near.attributes.position;
  let area = 0;
  for (let i = 0; i < near.index.count; i += 3) {
    const [a, b, c] = near.index.array.subarray(i, i + 3);
    const u = (k) => grid.getX(k) - grid.getX(a), v = (k) => grid.getY(k) - grid.getY(a);
    const twice = u(b) * v(c) - v(b) * u(c);
    assert.ok(twice > 0 && twice < 0.002, 'small triangles with consistent winding');
    area += twice;
  }
  assert.ok(Math.abs(area - 1) < 1e-5);
  river.refine([6]);
  assert.deepEqual(far.slice(0, 6), source.slice(0, 6));
  assert.deepEqual(far.slice(12), source.slice(12));
  river.refine([]);
  assert.ok(!river.children[0].visible);
  assert.deepEqual(far, source);
});
