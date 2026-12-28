import assert from 'node:assert/strict';
import test from 'node:test';
import { Thermals } from '../../internal/valley/web/js/thermals.js';

const clear = { wind: [0, 0], heap: 1, wet: 0, base: 1800 };
const noon = [0, 1, 0];
const light = { cloudSun: () => 1 };

// A 4 km square, with positions and north-to-south rows as in the worker.
function landscape(at = () => 300, surface = () => [1, 0]) {
  const cover = { x0: -2000, y1: 2000, cell: 20, width: 200, height: 200 };
  const map = new Uint8Array(cover.width * cover.height * 4);
  for (let j = 0; j < cover.height; j++) for (let i = 0; i < cover.width; i++) {
    const [kind, canopy] = surface(cover.x0 + (i + 0.5) * 20, (j + 0.5) * 20 - cover.y1);
    map.set([kind, 0, canopy, 255], 4 * (j * cover.width + i));
  }
  return new Thermals({ at }, cover, map);
}

test('opposite faces of a hill take turns in the sun, even when the time strip jumps', () => {
  const field = landscape(x => 1100 - Math.abs(x) * 0.7);
  field.update(0, clear, [0.8, 0.6, 0], light, 0);
  assert.ok(field.sources.some(s => s.x > 500 && s.strength > 2));
  assert.ok(!field.sources.some(s => s.x < -500 && s.strength > 1));
  field.update(0.01, clear, [-0.8, 0.6, 0], light, 8 * 3600e3);
  assert.ok(field.sources.some(s => s.x < -500 && s.strength > 2));
  assert.ok(!field.sources.some(s => s.x > 500 && s.strength > 1));
});

test('a ridge casts shade across flat ground even when the sky is clear', () => {
  const field = landscape(x => 300 + Math.max(0, 800 - Math.abs(x) * 2));
  field.update(1, clear, [Math.sqrt(0.84), 0.4, 0], light, 0);
  assert.ok(field.sources.some(s => s.x > 600));
  assert.ok(!field.sources.some(s => s.x < -500 && s.x > -1500));
});

test('exposed ground heats more than closed canopy, and water never launches a thermal', () => {
  const field = landscape(undefined, (x, z) => z > 0 ? [13, 0] : x < 0 ? [5, 0] : [9, 255]);
  field.update(1, clear, noon, light, 0);
  assert.ok(field.sources.length > 1);
  assert.ok(field.sources.every(s => s.z < 0));
  const strongest = side => Math.max(0, ...field.sources.filter(s => side * s.x > 400).map(s => s.strength));
  assert.ok(strongest(-1) > strongest(1) + 1);
});

test('a moving cloud cools one patch and lets another warm up, with a short delay', () => {
  const field = landscape();
  let side = 1;
  const clouds = { cloudSun: (x, y, z) => side * z > 0 ? 1 : 0 };
  field.update(0, clear, noon, clouds, 0);
  const s = field.sources.find(s => s.z > 500);
  const before = s.strength;
  assert.ok(before > 2 && field.sources.every(p => p.z > 0));
  side = -1;
  field.update(1, clear, noon, clouds, 1000);
  assert.ok(field.sources.includes(s) && s.strength < before && s.strength > before / 2);
  for (let t = 2; t <= 90; t++) field.update(1, clear, noon, clouds, t * 1000);
  assert.ok(field.sources.some(p => p.z < -500 && p.strength > 2));
  assert.equal(field.lift(s.x, s.y + 200, s.z), 0);
});

test('wind favours the uphill face and carries the rising core farther downwind with height', () => {
  const field = landscape(x => 800 + x * 0.3);
  const run = east => {
    field.update(1, { ...clear, wind: [east, 0] }, noon, light, east * 3600e3);
    return field.sources.find(s => Math.abs(s.x) < 1000);
  };
  const s = run(4);
  const fast = s.strength;
  assert.deepEqual(field.centre(s, s.y), { x: s.x, z: s.z });
  const low = field.centre(s, s.y + 100);
  const high = field.centre(s, s.y + 400);
  assert.ok(high.x > low.x && low.x > s.x && high.z === s.z);
  assert.ok(field.lift(high.x, s.y + 400, high.z) > 2);
  assert.ok(field.lift(s.x, s.y + 400, s.z) < 1);
  const reverse = run(-4);
  assert.ok(reverse.strength < fast);
  assert.ok(field.centre(reverse, reverse.y + 200).x < reverse.x);
});

test('no residual lift at night, on soaked ground, above cloud base or below the source', () => {
  const field = landscape();
  field.update(1, clear, noon, light, 0);
  const { x, y, z } = field.sources[0];
  assert.equal(field.lift(x, clear.base, z), 0);
  assert.equal(field.lift(x, y - 20, z), 0);
  field.update(1, { ...clear, wet: 1 }, noon, light, 1000);
  assert.equal(field.lift(x, y + 200, z), 0);
  field.update(1, clear, [0, -1, 0], light, 2000);
  assert.equal(field.sources.length, 0);
});

test('switching to or from practice at the same clock time immediately changes the air', () => {
  const field = landscape();
  const overcast = { ...clear, heap: 0 };
  field.update(0, overcast, noon, light, 0);
  field.update(0.01, clear, noon, light, 0);
  assert.ok(field.sources.some(s => s.strength > 2));
  field.update(0.01, overcast, noon, light, 0);
  assert.equal(field.sources.length, 0);
});

test('practice resets existing climbs even when the time and cloud base match', () => {
  const field = landscape();
  const shade = { cloudSun: () => 0 };
  field.update(0, clear, noon, shade, 0);
  assert.equal(field.sources.length, 0);
  field.update(0.01, { ...clear, practice: true }, noon, light, 0);
  assert.ok(field.sources.some(s => s.strength > 2));
  field.update(0.01, clear, noon, shade, 0);
  assert.equal(field.sources.length, 0);
});
