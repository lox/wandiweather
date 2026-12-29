import assert from 'node:assert/strict';
import test from 'node:test';
import { Explorer } from '../../internal/valley/web/js/explore.js';
import { THREE } from '../../internal/valley/web/js/gpu.js';
import { Ground } from '../../internal/valley/web/js/ground.js';
import { landingSurface } from '../../internal/valley/web/js/landing-surface.js';
import { Paraglider } from '../../internal/valley/web/js/paraglider.js';
import { buildStructures } from '../../internal/valley/web/js/structures.js';
import { banks } from '../../internal/valley/web/js/ribbons.js';

function valley() {
  const dem = { at: () => 11 };
  const features = {
    creeks: [{ w: 70, p: [0, 0, 0, -1000], z: [100, 0] }],
    ponds: [{ p: [200, 0, 80, 0, 0, -80, -80, 0], z: 120 }],
    roads: [], bridges: [], buildings: [], fences: [], orchards: [], power: [],
  };
  const ground = banks(features, [], dem);
  features.landmarks = { ground, made: new Set(), solids: [], footprints: [], roofs: [], decks: [], lamps: [], stones: [] };
  const { water } = buildStructures(features, dem);
  const paint = { lift: (x, z) => ground(x, z).y - dem.at(x, z), waterDepth: () => undefined };
  const viewer = { dem, ground: { paint }, current: { water }, decks: [] };
  const explorer = Object.assign(Object.create(Explorer.prototype), { viewer });
  const at = (x, z, feet = Infinity, launch = false) => {
    const y = explorer.floor(x, z, feet) + (launch ? 1.7 : 0);
    const pilot = new Paraglider(explorer, { x, y, z, heading: 0 });
    if (!launch) pilot.result = 'landed';
    return landingSurface(viewer, pilot);
  };
  return { viewer, paint, at };
}

test('a dry gravel bar, the flowing channel and a pond have separate footprints', () => {
  const { at, paint } = valley();
  assert.equal(at(-2.1, 5), 'water');
  assert.equal(at(2.1, 5), 'gravel');
  assert.equal(at(4.1, 5), 'grass', 'the water mesh extends past the actual bank');
  assert.equal(at(22, 4), 'water');
  assert.equal(at(19.9, 4), 'grass');
  paint.lift = () => 0; // the paint patch can lag behind a moving camera
  assert.equal(at(-2.1, 5), 'water');
  assert.equal(at(2.1, 5), 'gravel');
});

test('painted shallows can extend past the nominal bank, and a painted zero is dry', () => {
  const { viewer, at } = valley();
  const { paint } = new Ground({}, {}, { cover: { width: 1, height: 1 }, textures: { ground: { means: [] } } });
  viewer.ground.paint = paint;
  // The feet lie midway between four 12.5 cm texels on the cached patch.
  // One wet texel gives 2.4 cm of water where the 3.5 m bank dips.
  const values = new Uint16Array(24 * 24 * 4);
  values[2] = THREE.DataUtils.toHalfFloat(0.096);
  paint.patch = { window: [3.65 - 0.125, 5 - 0.125], values };
  assert.ok(Math.abs(paint.waterDepth(3.65, 5) - 0.024) < 0.0001);
  assert.equal(paint.lift(3.65, 5), 0);
  assert.equal(at(3.65, 5), 'water');
  assert.equal(at(3.9, 5), 'grass');
  assert.equal(at(-2.1, 5), 'water', 'fall back to the channel outside the cached patch');
  paint.patch.window[0] = -2.1 - 0.125;
  values.fill(0);
  assert.equal(at(-2.1, 5), 'gravel', 'a dry patch overrides the analytical channel');
});

test('touchdown samples the current creek tile when the cached patch is still behind the pilot', () => {
  const { viewer, at } = valley();
  const reads = [];
  const renderer = {
    readRenderTargetPixels(target, x, z, width, height, values, face, attachment) {
      if (attachment !== 1) return; // dry ground material
      assert.ok(values instanceof Uint16Array);
      reads.push([x, z, width, height]);
      // Only the upper-right texel is wet. The sample has weights 0.25 and 0.75.
      values[14] = THREE.DataUtils.toHalfFloat(0.128);
    },
  };
  const { paint } = new Ground(renderer, {}, { cover: { width: 1, height: 1 }, textures: { ground: { means: [] } } });
  viewer.ground.paint = paint;
  paint.patch = { window: [20, 20], values: new Uint16Array(24 * 24 * 4) };
  const tile = paint.windows[0];
  tile.x = 3.65 - 0.75 * 0.125;
  tile.z = 5 - 1.25 * 0.125;
  assert.equal(at(3.65, 5, 11, true), 'grass', 'no synchronous depth read at launch');
  assert.equal(at(3.65, 5), 'water', '2.4 cm of water outside the nominal channel');
  assert.deepEqual(reads, [[512, 512, 2, 2]]);
  assert.equal(at(3.65 - 0.25 * 0.125, 5), 'grass', 'the neighbouring dry texel stays dry');
  assert.equal(at(22, 4), 'water', 'ponds need no depth sample');
  tile.x = 3.65 - 64 + 0.025;
  tile.z = 5 - 64 + 0.025;
  assert.equal(at(3.65, 5), 'water');
  assert.deepEqual(reads.at(-1), [1022, 1022, 2, 2], 'stay inside the fine tile');
  tile.x += 200;
  assert.equal(at(-2.1, 5), 'water', 'use the analytical bed outside the fine tile');
  assert.equal(reads.length, 3);
});

// A bank rises 1 in 4 across the direction of flight, starting 0.5 m
// above the DEM. The camera can trail the pilot by over half a tile.
function onBank(behind, height, start = 0) {
  const { viewer } = valley();
  const reads = [];
  const sample = (rt, x, z, w, h, values, face, attachment) => {
    if (attachment !== 1) return;
    for (let i = 0; i < w * h; i++) {
      const east = paint.windows[0].x - start + (x + i % w + 0.5 - 512) * 0.125;
      values[i * 4] = THREE.DataUtils.toHalfFloat(0.5 + 0.25 * east);
    }
  };
  const renderer = {
    getRenderTarget() { return null; }, setRenderTarget() {}, setClearColor() {}, clear() {}, render() {},
    readRenderTargetPixels(...args) {
      if (args[7] === 1) reads.push('sync');
      sample(...args);
    },
    async readRenderTargetPixelsAsync(...args) {
      reads.push('async');
      sample(...args);
    },
  };
  const { paint } = new Ground(renderer, {}, { cover: { width: 1, height: 1 }, textures: { ground: { means: [] } } });
  viewer.ground.paint = paint;
  const eye = start - behind;
  paint.update({ x: eye, z: 0 });
  const values = new Uint16Array(24 * 24 * 4);
  sample(null, 500 + (eye - paint.windows[0].x) * 8, 500, 24, 24, values, null, 1);
  paint.patch = { window: [eye - 1.5, -1.5], values };
  viewer.trees = { top: () => -Infinity, around() {} };
  viewer.footprints = [];
  const e = Object.assign(Object.create(Explorer.prototype), { viewer });
  const p = e.pilot = new Paraglider(e, { x: start, z: 0, y: 11 + height, heading: Math.PI / 2 });
  return { p, viewer, reads };
}

test('touchdown and runout use the same painted bank in pilot and chase view, even before the next GPU read', () => {
  const land = behind => {
    const { p, viewer, reads } = onBank(behind, 0.7);
    p.fly(1 / 15, 0, 0, { wind: [0, 0] });
    assert.equal(p.result, 'landed');
    const hit = p.touchdown;
    assert.ok(Math.abs(hit.y - (11.5 + 0.25 * hit.x)) < 1e-6);
    assert.ok(Math.abs(hit.impact - (1.1 + 10 * 0.25) / Math.hypot(1, 0.25)) < 1e-6);
    assert.notEqual(landingSurface(viewer, hit), 'wood', 'a raised bank is not a bridge deck');
    p.runOut(0.45);
    assert.ok(p.stride > 2 && Math.abs(p.y - (11.5 + 0.25 * p.x)) < 1e-6);
    assert.ok(reads.filter(r => r === 'sync').length <= 1, 'one sample covers the full contact and steps');
    return { hit, stride: p.stride };
  };
  const pilot = land(0);
  assert.deepEqual(land(19), pilot);
  // 240 × 1360 puts the pilot beyond the chase camera's 128 m tile.
  assert.deepEqual(land(12 / (240 / 1360)), pilot);
  assert.deepEqual(land(63), pilot, 'the slope probes also need the fine tile');
});

test('narrow chase view samples contact and road sound without repainting the coarse valley tiles', () => {
  // From 188 to 256 m the camera and pilot straddle all four snap boundaries.
  const { p, viewer } = onBank(68, 0.7, 256);
  const { paint } = viewer.ground;
  viewer.camera = { position: { x: 188, z: 0 } };
  const tiles = paint.windows.map(w => ({ ...w }));
  const draws = [];
  paint.renderer.render = () => draws.push(paint.texel.value);
  p.fly(1 / 15, 0, 0, { wind: [0, 0] });
  assert.equal(p.result, 'landed');
  paint.update(viewer.camera.position);
  assert.deepEqual(draws, [0.125, 0.125], 'only the fine tile moves to the pilot and back');
  draws.length = 0;
  paint.renderer.readRenderTargetPixels = (rt, x, z, width, height, values) => {
    assert.deepEqual([width, height], [1, 1]);
    assert.ok(Math.abs(p.x - paint.windows[0].x) < 4);
    values.set([255, 0, 0, 255]);
  };
  assert.equal(landingSurface(viewer, p.touchdown), 'hard');
  assert.deepEqual(draws, [0.125, 0.125], 'the sound fallback also draws only the fine tile');
  assert.deepEqual(paint.windows, tiles);
});

test('an ordinary final reads the bank ahead of contact without stalling on a GPU read', async () => {
  const { p, reads } = onBank(19, 1.8);
  for (let i = 0; i < 60 && !p.result; i++) {
    p.fly(1 / 60, 0, 0, { wind: [0, 0] });
    await new Promise(setImmediate);
  }
  assert.equal(p.result, 'landed');
  assert.ok(Math.abs(p.touchdown.slope[0] - 0.25) < 1e-6);
  assert.ok(reads.includes('async') && !reads.includes('sync'));
});

test('a late camera or approach read cannot replace the ground under the runner', async () => {
  const { p, viewer, reads } = onBank(19, 1.8);
  const { paint } = viewer.ground;
  let finish;
  paint.renderer.readRenderTargetPixelsAsync = () => new Promise(resolve => { finish = resolve; });
  p.fly(1 / 60, 0, 0, { wind: [0, 0] });
  assert.equal(typeof finish, 'function');
  for (let i = 0; i < 30 && !p.result; i++) p.fly(1 / 60, 0, 0, { wind: [0, 0] });
  assert.equal(p.result, 'landed');
  paint.patch = null;
  finish();
  await new Promise(setImmediate);
  p.runOut(0.3);
  assert.ok(p.stride > 2 && Math.abs(p.y - (11.5 + 0.25 * p.x)) < 1e-6);
  assert.deepEqual(reads, ['sync']);
});

test('the actual floor separates a timber deck from the creek below on landing and launch', () => {
  const { at, viewer } = valley();
  viewer.decks = new Float32Array([-6, 14, 5, 6, 16, 5, 1]);
  assert.equal(at(0, 5), 'wood');
  assert.equal(at(0, 5, 15, true), 'wood');
  assert.equal(at(0, 5, 11), 'water');
  assert.equal(at(0, 7), 'water');
});

test('only a touchdown in the loaded ground tile samples its road material', () => {
  const { paint, at } = valley();
  paint.size = 2048;
  paint.windows = [{ x: 40, z: -8, extent: 128 }];
  paint.rt = {};
  let reads = 0, colour;
  paint.renderer = {
    readRenderTargetPixels(target, x, z, w, h, pixel) {
      assert.equal(target, paint.rt);
      assert.deepEqual([x, z, w, h], [528, 504, 1, 1]);
      pixel.set(colour);
      reads++;
    },
  };
  assert.equal(at(42, -9, 11, true), 'grass');
  assert.equal(at(128, -9), 'grass');
  assert.equal(reads, 0);
  for (const [kind, expected] of [
    [[255, 0, 0, 255], 'hard'], [[191, 64, 0, 255], 'hard'], [[255, 255, 0, 255], 'hard'],
    [[0, 181, 0, 181], 'gravel'], [[0, 0, 110, 110], 'gravel'], [[0, 0, 0, 0], 'grass'],
  ]) {
    colour = kind;
    assert.equal(at(42, -9), expected);
  }
  assert.equal(reads, 6);
});
