import assert from 'node:assert/strict';
import test from 'node:test';
import { FrameStats, WEATHER_SCENES, WeatherPreview } from '../../internal/valley/web/js/debug.js';
import { Ephemeris } from '../../internal/valley/web/js/ephemeris.js';
import { vec3, vec4 } from '../../internal/valley/web/js/gpu.js';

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

function preview() {
  const viewer = {
    camera: { position: vec3(1, 400, 2) }, clearance: 12, yaw: Math.PI / 2, pitch: 0,
    sky: { ephemeris: new Ephemeris(-36.78, 146.98) },
    air: { cloud: { uCloudDrift: { value: vec4(50, 60, 0, 0) } }, mistDrift: { value: vec3(7, 8, 9) } },
    post: {}, setSeason(ms) { this.season = ms; }, setWeather(state) { this.weather = state; },
  };
  const explorer = {
    mode: 'walk',
    jump(view, mode) { this.view = view; this.mode = mode; },
  };
  return new WeatherPreview(viewer, explorer);
}

test('each weather test isolates its effect at a fixed time and viewpoint', () => {
  const p = preview();
  const checks = {
    rays: (w) => w.sunbeams !== false && w.fog > 0,
    mist: (w) => w.creekMist > 0,
    fog: (w) => w.fog > 0,
    clouds: (w) => w.cover > 0 || w.high > 0,
    gold: (w) => w.warmSun !== false,
    rain: (w) => w.rain > 0,
    wind: (w) => w.speed > 4 && w.gust > 9 && w.temp > 23,
    storm: (w) => w.rain > 0 && w.storm,
    night: (w) => w.rain > 0,
  };
  assert.deepEqual(WEATHER_SCENES.map((s) => s.id).sort(), Object.keys(checks).sort());
  for (const scene of WEATHER_SCENES) {
    p.start(scene);
    const { time, weather } = p.viewer;
    assert.ok(checks[scene.id](weather), scene.id);
    assert.equal(time, p.viewer.season);
    const sun = p.viewer.sky.ephemeris.sun(time).altitude;
    assert.ok(scene.id === 'night' ? sun < -5 : sun > 0, scene.id);
    if (scene.id === 'night') assert.ok(weather.temp > 15 && weather.wet > 0);
    const view = p.explorer.view;
    p.toggle();
    assert.equal(checks[scene.id](p.viewer.weather), false, scene.id);
    assert.equal(p.state, p.viewer.weather);
    if (scene.id === 'mist') assert.equal(p.viewer.weather.fog, weather.fog);
    assert.equal(p.viewer.time, time);
    assert.equal(p.explorer.view, view);
    p.toggle();
    assert.deepEqual(p.viewer.weather, weather);
  }
});

test('changing tests and resetting the view keep the original return point and weather drift', () => {
  const p = preview();
  const drift = p.viewer.air.mistDrift.value;
  p.start(WEATHER_SCENES[0]);
  assert.equal(p.explorer.mode, 'fly');
  p.viewer.camera.position.set(5, 6, 7);
  p.start(WEATHER_SCENES[1]);
  p.toggle();
  drift.set(4, 5, 6);
  p.resetView();
  assert.equal(p.enabled, false);
  assert.deepEqual(drift.toArray(), [0, 0, 0]);
  p.stop();
  assert.equal(p.scene, null);
  assert.equal(p.explorer.mode, 'walk');
  assert.deepEqual(p.explorer.view, [1, 2, 12, 90, 0]);
  assert.deepEqual(drift.toArray(), [7, 8, 9]);
  assert.deepEqual(p.viewer.air.cloud.uCloudDrift.value.toArray().slice(0, 2), [50, 60]);
});
