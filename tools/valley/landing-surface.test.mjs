import assert from 'node:assert/strict';
import test from 'node:test';
import { Explorer } from '../../internal/valley/web/js/explore.js';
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
  const paint = { lift: (x, z) => ground(x, z).y - dem.at(x, z) };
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
