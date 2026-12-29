import assert from 'node:assert/strict';
import test from 'node:test';
import { FrameStats, WEATHER_SCENES, WeatherPreview } from '../../internal/valley/web/js/debug.js';
import { Kangaroos } from '../../internal/valley/web/js/kangaroos.js';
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
    rosella: (w) => w.wildlife !== false && w.rain === 0,
    birds: (w) => w.wildlife !== false && w.rain === 0,
    sulphur: (w) => w.wildlife !== false && w.rain === 0,
    ganggang: (w) => w.wildlife !== false && w.rain === 0,
    galah: (w) => w.wildlife !== false && w.rain === 0,
    yellowtail: (w) => w.wildlife !== false && w.rain === 0,
    flock: (w) => w.wildlife !== false && w.rain === 0,
    portrait: (w) => w.wildlife !== false && w.gust < 6,
    joey: (w) => w.wildlife !== false && w.gust < 6,
    roos: (w) => w.wildlife !== false && w.gust < 6,
    creeklife: (w) => w.wildlife !== false && w.temp > 18 && w.speed < 3,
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

test('close wildlife views restore the normal lens on scene changes and exit', () => {
  const p = preview();
  p.viewer.camera.fov = 62;
  const scene = name => WEATHER_SCENES.find(s => s.id === name);
  p.start(scene('birds'));
  assert.ok(p.viewer.camera.fov < 28);
  p.start(scene('mist'));
  assert.equal(p.viewer.camera.fov, 62);
  p.start(scene('roos'));
  assert.ok(p.viewer.camera.fov < 40);
  p.stop();
  assert.equal(p.viewer.camera.fov, 62);
});

test('resetting the wildlife demo restores animals that already took flight', () => {
  const p = preview();
  let count = 0;
  p.viewer.wildlife = { reset() { count++; } };
  p.start(WEATHER_SCENES.find(s => s.id === 'roos'));
  p.toggle();
  p.toggle();
  p.resetView();
  assert.equal(count, 2);
  p.start(WEATHER_SCENES.find(s => s.id === 'rays'));
  assert.equal(count, 2);
});

test('a weather preview preserves the live flock even when a wildlife demo follows it', async () => {
  const { Wildlife } = await import('../../internal/valley/web/js/wildlife.js');
  const { THREE } = await import('../../internal/valley/web/js/gpu.js');
  const p = preview(), viewer = p.viewer;
  Object.assign(viewer, { scene: new THREE.Scene(), dem: { at: () => 0 } });
  const w = viewer.wildlife = new Wildlife(viewer, {});
  const live = w.birds;
  live.groups.group = { flying: true, time: 3 };
  w.seconds = 42;
  const scene = id => WEATHER_SCENES.find(s => s.id === id);
  p.start(scene('clouds'));
  w.birds.groups.group = null; // the distant viewpoint loses the roost
  w.seconds++;
  p.start(scene('joey'));
  p.start(scene('rain'));
  assert.equal(w.kangaroos.mobs[0].find(a => a.joey).alert, 0, 'staging stays in its demo');
  p.stop();
  assert.equal(w.birds, live);
  assert.deepEqual(w.birds.groups.group, { flying: true, time: 3 });
  assert.equal(w.seconds, 42);
});

test('the kangaroo preview catches low direct sun while the mob is still feeding', () => {
  const p = preview();
  p.start(WEATHER_SCENES.find(s => s.id === 'roos'));
  const altitude = p.viewer.sky.ephemeris.sun(p.viewer.time).altitude;
  assert.ok(altitude > 13 && altitude < 17);
  assert.ok(p.viewer.camera.fov >= 26 && p.viewer.camera.fov <= 30);
});

test('the close lens frames a mother with her joey, clear of the flight distance', () => {
  const p = preview();
  p.start(WEATHER_SCENES.find(s => s.id === 'joey'));
  const [x, z, height, bearing] = p.explorer.view;
  const roos = new Kangaroos({ dem: { at: () => 0 }, camera: { position: { x, z, y: height } }, trees: { around() {} } });
  const mob = roos.mobs[0], mother = mob.find(a => a.joey);
  const env = { weather: p.state, sun: p.viewer.sky.ephemeris.sun(p.viewer.time) };
  for (let i = 0; i < 110; i++) roos.update(0.05, env, { oval() {}, loft() {} });
  assert.ok(mother.alert > 0.95 && !mob.some(a => a.run));
  const angle = Math.atan2(mother.x - x, z - mother.z) * 180 / Math.PI;
  assert.ok(Math.abs(angle - bearing) < 2 && p.viewer.camera.fov <= 14);
});

test('the joey is visible immediately even with reduced motion, without staging the regular mob', async () => {
  const { Wildlife } = await import('../../internal/valley/web/js/wildlife.js');
  const { THREE } = await import('../../internal/valley/web/js/gpu.js');
  const p = preview(), viewer = p.viewer;
  Object.assign(viewer, { scene: new THREE.Scene(), dem: { at: () => 0 } });
  const wildlife = viewer.wildlife = new Wildlife(viewer, {});
  const mother = () => wildlife.kangaroos.mobs[0].find(a => a.joey);
  p.start(WEATHER_SCENES.find(s => s.id === 'joey'));
  assert.ok(mother().lookout && mother().alert === 1);
  mother().alert = 0;
  p.resetView();
  assert.equal(mother().alert, 1);
  p.start(WEATHER_SCENES.find(s => s.id === 'roos'));
  assert.equal(mother().alert, 0);
});

test('the long lens keeps the buck in focus, and the wider view restores normal depth', async () => {
  const { Wildlife } = await import('../../internal/valley/web/js/wildlife.js');
  const { THREE } = await import('../../internal/valley/web/js/gpu.js');
  const p = preview(), viewer = p.viewer;
  Object.assign(viewer, { scene: new THREE.Scene(), dem: { at: () => 0 } });
  viewer.wildlife = new Wildlife(viewer, {});
  const scene = id => WEATHER_SCENES.find(s => s.id === id);
  p.start(scene('portrait'));
  const a = viewer.wildlife.kangaroos.animals[0];
  assert.equal(viewer.portrait, a);
  assert.ok(a.heading > 0.9 && Math.abs(a.gaze + a.heading) < 0.15);
  p.resetView();
  assert.notEqual(viewer.portrait, a);
  p.start(scene('roos'));
  assert.equal(viewer.portrait, null);
  p.start(scene('joey'));
  assert.ok(viewer.portrait.joey);
  p.stop();
  assert.equal(viewer.portrait, null);
});

test('the perch opens on a close portrait and resets focus when leaving the scene', () => {
  const p = preview();
  p.start(WEATHER_SCENES.find(s => s.id === 'birds'));
  assert.equal(p.viewer.portrait, 'kookaburra');
  assert.ok(p.viewer.camera.fov < 9);
  p.stop();
  assert.equal(p.viewer.portrait, null);
});

test('rotating the phone preserves the whole subject and leaving a portrait restores the live mob', async () => {
  const { Wildlife } = await import('../../internal/valley/web/js/wildlife.js');
  const { THREE } = await import('../../internal/valley/web/js/gpu.js');
  const p = preview(), viewer = p.viewer;
  Object.assign(viewer, { scene: new THREE.Scene(), dem: { at: () => 0 } });
  const w = viewer.wildlife = new Wildlife(viewer, {});
  const live = w.kangaroos;
  viewer.camera.aspect = 390 / 844;
  viewer.camera.fov = 62;
  for (const name of ['portrait', 'joey', 'birds', 'rosella', 'sulphur', 'ganggang', 'galah', 'yellowtail']) {
    const scene = WEATHER_SCENES.find(s => s.id === name);
    p.start(scene);
    const half = fov => Math.tan(fov * Math.PI / 360);
    assert.ok(half(viewer.camera.fov) * viewer.camera.aspect >= half(scene.fov));
    assert.notEqual(w.kangaroos, live);
    viewer.camera.aspect = 1.6;
    p.resize();
    assert.equal(viewer.camera.fov, scene.fov);
    viewer.camera.aspect = 390 / 844;
  }
  p.stop();
  p.resize();
  assert.equal(w.kangaroos, live);
  assert.equal(viewer.camera.fov, 62);
});

test('rosella and cockatoo portraits focus on the right species and release the lens for the flock', () => {
  const p = preview();
  for (const id of ['rosella', 'sulphur', 'ganggang', 'galah', 'yellowtail']) {
    p.start(WEATHER_SCENES.find(s => s.id === id));
    assert.equal(p.viewer.portrait, id);
  }
  p.start(WEATHER_SCENES.find(s => s.id === 'flock'));
  assert.equal(p.viewer.portrait, null);
});
