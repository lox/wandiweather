import assert from 'node:assert/strict';
import test from 'node:test';
import { wing } from '../../internal/valley/web/js/wing.js';

test('the chase camera sees an arched, metre-scale wing centred over the harness', () => {
  // A flipped or scaled model can put the pilot underground, or the wing
  // outside the frame. Inspect the actual triangles in seat coordinates.
  const { geometry } = wing();
  const p = geometry.getAttribute('position');
  const crown = [], tips = [[], []], feet = [];
  for (const i of geometry.index.array) {
    const x = p.getX(i), y = p.getY(i), z = p.getZ(i);
    assert.ok(Number.isFinite(x + y + z));
    if (Math.abs(x) < 0.4 && y > 5) crown.push(y);
    if (Math.abs(x) > 5.3) tips[Number(x > 0)].push(y);
    if (y < -0.35) feet.push(z);
  }
  assert.ok(Math.max(...crown) > 6.5 && Math.max(...crown) < 7.5);
  for (const side of tips) assert.ok(Math.max(...side) > 4 && Math.max(...side) < 5.5);
  assert.ok(feet.length && feet.every(z => z < 0), 'legs extend forward');
});
