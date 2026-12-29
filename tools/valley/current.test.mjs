import assert from 'node:assert/strict';
import test from 'node:test';
import { Current } from '../../internal/valley/web/js/current.js';
import { stoneWaterline } from '../../internal/valley/web/js/stones.js';

// A straight reach flowing south. The same rock, viewed from both banks,
// should part the current to either side and leave a wake only downstream.
function reach(stones = [], speed = 1, endSpeed = speed, reverse = false) {
  const data = [];
  const dir = reverse ? -1 : 1;
  for (const z of [-12, 12]) {
    for (const s of [1, -1]) data.push(4 * s * dir, 20, z * dir, 4 * s, z, 3.2, z < 0 ? speed : endSpeed);
  }
  return new Current({ data, index: [0, 1, 2, 1, 3, 2] }, [{ key: [128, 128], stones }]);
}

function texel(current, x, z) {
  const { width } = current.shared.uCurrent.value.image;
  const origin = current.shared.uCurrentGrid.value;
  const cell = (u) => Math.floor((0.5 + u * origin.z) * width);
  return cell(x - origin.x) + width * cell(z - origin.y);
}

function sample(current, x, z) {
  const { data } = current.shared.uCurrent.value.image;
  const i = texel(current, x, z) * 4;
  return [...data.subarray(i, i + 4)];
}

function crest(current, x, z) {
  return current.shared.uImpact.value.image.data[texel(current, x, z)];
}

const bank = { x: 0, z: 0, segments: [] };

test('a boulder splits the current, leaves a trailing wake and stays put when the grid moves', () => {
  const flow = reach([0, 19.91, 0, 0.4, 20, 0.3]);
  flow.update(bank);
  const left = sample(flow, -0.48, 0), right = sample(flow, 0.48, 0);
  assert.ok(left[0] < 128 && right[0] > 128, 'opposing deflections');
  assert.ok(sample(flow, 0.3, 1.1)[2] > sample(flow, 0.3, -1.1)[2]);
  const version = flow.shared.uCurrent.value.version;
  flow.update(bank);
  assert.equal(flow.shared.uCurrent.value.version, version, 'no upload while looking around');
  flow.update({ ...bank, x: -9.2, z: 0.7 });
  assert.deepEqual(sample(flow, 0.48, 0), right);
});

test('walking reuses rock wakes without dragging old timber or doubling a wake at the window edge', () => {
  let slices = 0;
  const stones = [0, 19.91, 0, 0.4, 20, 0.3, 1, 19.8, 31.9, 0.6, 20, 0.1, -1, 19.8, 35, 0.6, 20, 0.2];
  // Only the centre rock stays entirely inside the window throughout the walk.
  Object.defineProperty(stones, 5, { get() { slices++; return 0.3; } });
  const flow = reach(stones, 1.6);
  flow.update({ ...bank, segments: [-1, 0, 0.08, 20, 1, 0, 0.08, 20] });
  for (const [x, z] of [[4, 8], [-6, 9], [-6, -2], [0, 5]]) {
    const fresh = reach(Array.from(stones), 1.6);
    const before = slices;
    const next = { x, z, segments: [] };
    flow.update(next);
    assert.equal(slices, before, 'do not revisit the centre rock to rebuild its contour');
    fresh.update(next);
    for (const name of ['uCurrent', 'uImpact']) {
      const pixels = field => Buffer.from(field.shared[name].value.image.data.buffer);
      assert.ok(pixels(flow).equals(pixels(fresh)), `${name} changed after moving to ${x}, ${z}`);
    }
  }
});

test('a drowned stone stays visible without whitewater, a snag breaks the surface, and a dry rock has no effect', () => {
  const flow = reach([0, 19.4, 0, 0.24, 20, 0, 0, 20.5, 6, 0.2, 20, 0]);
  flow.update({ ...bank, segments: [-0.3, -5, 0.05, 20, 0.3, -5, 0.05, 20] });
  const [,, foam, rock] = sample(flow, 0, 0);
  assert.ok(rock > 0);
  assert.equal(foam, 0);
  assert.ok(sample(flow, 0, -4.85)[2] > 0);
  assert.deepEqual(sample(flow, 0, 6), [128, 128, 0, 0]);
  flow.update({ ...bank, x: 200 });
  assert.equal(flow.shared.uCurrentGrid.value.z, 0, 'a jump to dry ground clears the wakes');
});

test('only fast water breaks against the upstream face, whichever way the creek turns', () => {
  const stone = [0, 19.92, 0, 0.46, 20, 0.34];
  for (const reverse of [false, true]) {
    const flow = reach(stone, 1.7, 1.7, reverse);
    flow.update(bank);
    const dir = reverse ? -1 : 1;
    const profile = Array.from({ length: 17 }, (_, i) => crest(flow, 0, dir * (i - 8) / 10));
    assert.ok(Math.max(...profile.slice(1, 6)) > 170, 'breaking lip just outside the rock');
    assert.ok(profile.slice(9).every((n) => n === 0), 'no halo on the lee side');
    assert.equal(profile[0], 0, 'the lip stays attached');
    flow.update({ ...bank, x: 4.1, z: -7.2 });
    assert.deepEqual(Array.from({ length: 17 }, (_, i) => crest(flow, 0, dir * (i - 8) / 10)), profile);
  }
  const slow = reach(stone, 0.45);
  slow.update(bank);
  assert.ok(sample(slow, 0.48, 0)[0] > 128, 'a slow current still has to go around the rock');
  assert.ok(slow.shared.uImpact.value.image.data.every((n) => !n));
});

test('a slow pool parts around the same obstacles as a rapid but raises much smaller waves behind them', () => {
  const stone = [0, 19.92, 0, 0.46, 20, 0.34];
  const snag = { ...bank, segments: [-0.4, -5, 0.06, 20, 0.4, -5, 0.06, 20] };
  const pool = reach(stone, 0.45), rapid = reach(stone, 1.7);
  pool.update(snag);
  rapid.update(snag);
  const [x, z,, rock] = sample(pool, 0.48, 0);
  const [u, v,, fastRock] = sample(rapid, 0.48, 0);
  assert.ok(x > 128 && rock > 0);
  assert.deepEqual([x, z, rock], [u, v, fastRock], 'same streamline and submerged outline');
  for (const [side, along] of [[0.6, 1.1], [0.48, -4.5]]) {
    const slow = sample(pool, side, along)[2], fast = sample(rapid, side, along)[2];
    assert.ok(slow > 0 && 2 * slow < fast, `wake at ${side}, ${along}: pool ${slow}, rapid ${fast}`);
  }
});

test('the full wet span of a stick turns the current with spray only on the leading side', () => {
  const flow = reach([], 1.7);
  const span = [-0.72, 0, 0.05, 20, 0.72, 0, 0.05, 20];
  flow.update({ ...bank, segments: span });
  const profile = [];
  for (const x of [-0.48, -0.21, 0, 0.21, 0.48]) {
    assert.ok(crest(flow, x, -0.094) > 100);
    assert.equal(crest(flow, x, 0.094), 0);
    const split = sample(flow, x, -0.094);
    if (x) assert.ok((split[0] - 128) * x > 0, 'ripples wrap towards the nearer end');
    profile.push(split);
  }
  const mid = [0, 0, 0.05, 20];
  flow.update({ ...bank, segments: [...span.slice(0, 4), ...mid, ...mid, ...span.slice(4)] });
  assert.deepEqual([-0.48, -0.21, 0, 0.21, 0.48].map((x) => sample(flow, x, -0.094)), profile);
});

test('a thin crest follows each boulder face even when the rocks have the same nominal size', () => {
  for (const seed of [0.73, 0.54, 0.13]) {
    const flow = reach([0, 19.96, 0, 1.15, 20, seed], 1.6);
    flow.update(bank);
    const line = stoneWaterline(1.15, 0.04, seed);
    const upstream = line[3 * line.length / 4];
    assert.ok(crest(flow, 0, -upstream - 0.035) > 140);
    assert.equal(crest(flow, 0, -upstream - 0.26), 0, 'keep the froth close to the rock');
  }
});

test('breaking depends on speed at contact and stones below the surface leave no white rim', () => {
  const flow = reach([0, 19.84, 0, 0.18, 20, 0.2], 0.4, 1.8);
  const twig = (z) => [-0.4, z, 0.06, 20, 0.4, z, 0.06, 20];
  flow.update({ ...bank, segments: [...twig(-9), ...twig(9)] });
  assert.equal(crest(flow, 0, -9.1), 0);
  assert.ok(crest(flow, 0, 8.9) > 100);
  assert.ok(sample(flow, 0, 0)[3] > 0);
  for (let z = -0.5; z < 0.5; z += 0.03) assert.equal(crest(flow, 0, z), 0);
  flow.update(bank);
  assert.equal(crest(flow, 0, 8.9), 0, 'no ghost bow wave after wood leaves the patch');
});
