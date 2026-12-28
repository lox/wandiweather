import assert from 'node:assert/strict';
import test from 'node:test';
import { PLACES, view } from '../../internal/valley/web/js/places.js';
import { Kangaroos } from '../../internal/valley/web/js/kangaroos.js';

test('the paddock viewpoint faces the mob without triggering a retreat', () => {
  const place = PLACES.find(p => p.name === 'Kangaroo paddock');
  assert.ok(place);
  assert.match(place.about, /dawn|dusk/i);
  const { x, z, bearing } = view(place);
  const mob = new Kangaroos({ dem: { at: () => 0 } }).mobs[0];
  for (const a of mob) {
    const d = Math.hypot(a.x - x, a.z - z);
    assert.ok(d > 6.5 && d < 20);
    assert.ok(((a.x - x) * Math.sin(bearing) - (a.z - z) * Math.cos(bearing)) / d > 0.89);
  }
});

test('the gum viewpoint looks up to the swing bridge perch from outside flight distance', () => {
  const place = PLACES.find(p => p.name === 'Kookaburra gum');
  assert.ok(place);
  const { x, z, tilt, bearing } = view(place);
  // Position of the occupied branch in the generated valley in still air.
  const dx = -169.64 - x, dz = -665.43 - z;
  const distance = Math.hypot(dx, dz);
  assert.ok(distance > 3.2 && distance < 7);
  assert.ok(Math.abs(Math.atan2(dx, -dz) - bearing) < 0.1);
  assert.ok(tilt > 0);
});
