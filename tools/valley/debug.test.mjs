import assert from 'node:assert/strict';
import test from 'node:test';
import { FrameStats } from '../../internal/valley/web/js/debug.js';

function viewer(gl) {
  const info = { render: { calls: 0 } };
  return {
    renderer: { info, getContext: () => gl },
    render() { info.render.calls += 10; },
  };
}

test('slow frames count their full interval and report draw calls without a GPU timer', () => {
  const stats = new FrameStats(viewer({ getExtension: () => null }));
  for (const now of [0, 250]) assert.equal(stats.render(now, 0.1), undefined);
  // Two frames in half a second, even though motion is capped at 100 ms.
  const sample = stats.render(500, 0.1);
  assert.equal(sample.fps, 4);
  assert.equal(sample.frameMs, 250);
  assert.equal(sample.calls, 25);
  assert.equal(sample.gpuMs, null);
  stats.dispose();
});

test('GPU samples wait for completion, skip invalid timings and release the query', () => {
  let ready = false, disjoint = false, active = false, deleted = false;
  const query = {};
  const gl = {
    QUERY_RESULT_AVAILABLE: 1, QUERY_RESULT: 2,
    getExtension: () => ({ TIME_ELAPSED_EXT: 3, GPU_DISJOINT_EXT: 4 }),
    createQuery: () => query,
    beginQuery(target, q) { assert.equal(q, query); active = true; },
    endQuery() { active = false; },
    getQueryParameter(q, param) {
      if (param === this.QUERY_RESULT_AVAILABLE) return ready;
      assert.ok(ready && !disjoint, 'only read valid, completed queries');
      return 12_500_000;
    },
    getParameter: () => disjoint,
    deleteQuery(q) { assert.equal(q, query); deleted = true; },
  };
  const scene = viewer(gl);
  const timed = [];
  scene.render = () => timed.push(active);
  const stats = new FrameStats(scene);
  stats.render(0);
  stats.render(200);
  assert.deepEqual(timed, [true, false]);
  ready = true;
  disjoint = true;
  assert.equal(stats.render(500).gpuMs, null);
  disjoint = false;
  assert.equal(stats.render(1000).gpuMs, 12.5);
  assert.equal(active, false);
  stats.dispose();
  assert.equal(deleted, true);
});
