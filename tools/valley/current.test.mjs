import assert from 'node:assert/strict';
import test from 'node:test';
import { Current } from '../../internal/valley/web/js/current.js';

// A straight reach flowing south. The same rock, viewed from both banks,
// should part the current to either side and leave a wake only downstream.
function reach(stones = []) {
  const data = [];
  for (const z of [-12, 12]) {
    for (const s of [1, -1]) data.push(4 * s, 20, z, 4 * s, z, 3.2, 1);
  }
  return new Current({ data, index: [0, 1, 2, 1, 3, 2] }, [{ key: [128, 128], stones }]);
}

function sample(current, x, z) {
  const { data, width } = current.shared.uCurrent.value.image;
  const origin = current.shared.uCurrentGrid.value;
  const cell = (u) => Math.floor((0.5 + u * origin.z) * width);
  const i = (cell(x - origin.x) + width * cell(z - origin.y)) * 4;
  return [...data.subarray(i, i + 4)];
}

test('a boulder splits the current, leaves a trailing wake and stays put when the grid moves', () => {
  const flow = reach([0, 19.91, 0, 0.4, 20, 0.3]);
  const bank = { x: 0, z: 0, obstacles: [] };
  flow.update(bank);
  const left = sample(flow, -0.48, 0), right = sample(flow, 0.48, 0);
  assert.ok(left[0] < 128 && right[0] > 128, 'opposing deflections');
  assert.ok(sample(flow, 0.3, 1.1)[2] > sample(flow, 0.3, -1.1)[2]);
  const version = flow.shared.uCurrent.value.version;
  flow.update(bank);
  assert.equal(flow.shared.uCurrent.value.version, version, 'no upload while looking around');
  flow.update({ x: -9.2, z: 0.7, obstacles: [] });
  assert.deepEqual(sample(flow, 0.48, 0), right);
});

test('a drowned stone stays visible without whitewater, a snag breaks the surface, and a dry rock has no effect', () => {
  const flow = reach([0, 19.4, 0, 0.24, 20, 0, 0, 20.5, 6, 0.2, 20, 0]);
  flow.update({ x: 0, z: 0, obstacles: [0, -5, 0.05, 20] });
  const [,, foam, rock] = sample(flow, 0, 0);
  assert.ok(rock > 0);
  assert.equal(foam, 0);
  assert.ok(sample(flow, 0, -4.85)[2] > 0);
  assert.deepEqual(sample(flow, 0, 6), [128, 128, 0, 0]);
  flow.update({ x: 200, z: 0, obstacles: [] });
  assert.equal(flow.shared.uCurrentGrid.value.z, 0, 'a jump to dry ground clears the wakes');
});
