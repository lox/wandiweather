import assert from 'node:assert/strict';
import test from 'node:test';
import { Air } from '../../internal/valley/web/js/air.js';
import { frame } from '../../internal/valley/web/js/frame.js';
import { THREE, vec3 } from '../../internal/valley/web/js/gpu.js';
import { noClouds } from '../../internal/valley/web/js/shadows.js';
import { Thermals } from '../../internal/valley/web/js/thermals.js';
import { Viewer } from '../../internal/valley/web/js/viewer.js';
import { OVERCAST, Weather } from '../../internal/valley/web/js/weather.js';

function weather({ dewpoint = 11.5, wind_speed = 1, rain_rate = 0, altitude = 6 } = {}) {
  const time = '2026-04-25T20:00:00Z';
  const readings = [{ time, temp: 12, dewpoint, wind_speed, wind_dir: 'W', rain_rate }];
  return new Weather({ readings, hours: [], past: [], current: {}, rain_rate }).at(Date.parse(time), altitude);
}

test('daylight remains distinct from heating under cloud', () => {
  const time = '2026-04-25T20:00:00Z';
  const overcast = new Weather({ readings: [], past: [], hours: [{ time, cloud_cover: 100 }], rain_rate: 0 });
  const noon = overcast.at(Date.parse(time), 40);
  assert.equal(noon.day, 1);
  assert.equal(noon.heap, 0);
  assert.equal(overcast.at(Date.parse(time), -6).day, 0);
});

function atmosphere() {
  const renderer = { setRenderTarget() {}, render() {} };
  return new Air(renderer, {
    sky: { uniforms: {} }, ridges: {}, floor: { data: new Uint16Array(1), size: 1 }, shared: noClouds(),
    near: { shared: {} }, ground: { paint: { shared: {} }, terrain: { demUniforms: {} } },
  });
}

test('contact shadows switch both sampling and reconstruction and reset the lighting history', () => {
  const air = atmosphere();
  const viewer = Object.assign(Object.create(Viewer.prototype), { air, post: { reset: false } });
  assert.equal(viewer.contactShadows, true);
  viewer.contactShadows = false;
  assert.equal(viewer.post.reset, true);
  assert.equal(air.march.uniforms.uContacts.value, false);
  assert.equal(air.compose.uniforms.uContacts.value, false);
  viewer.post.reset = false;
  air.resize({ x: 641, y: 359 });
  air.setWeather(weather());
  assert.equal(viewer.contactShadows, false);
  viewer.contactShadows = false;
  assert.equal(viewer.post.reset, false);
  viewer.contactShadows = true;
  assert.equal(viewer.post.reset, true);
  assert.equal(air.compose.uniforms.uContacts.value, true);
});

test('creek mist burns off with the valley fog and stays out of dry, windy and rainy scenes', () => {
  const dawn = weather();
  assert.ok(dawn.creekMist > weather({ altitude: 15 }).creekMist);
  for (const state of [{ altitude: 30 }, { wind_speed: 15 }, { dewpoint: 5 }, { rain_rate: 2 }]) {
    assert.equal(weather(state).creekMist, 0);
  }
  const air = atmosphere();
  air.setWeather(dawn);
  assert.ok(air.march.uniforms.uFog.value.w > 0);
  air.setWeather(weather({ dewpoint: 5 }));
  assert.equal(air.march.uniforms.uFog.value.w, 0);
});

test('mist follows the wind and keeps its position across weather changes', () => {
  const air = atmosphere();
  const viewer = { air, pace: 1 };
  air.setWeather(weather());
  frame.uWind.value.set(1, 0, 1, 1);
  Viewer.prototype.blow.call(viewer, 2);
  const first = air.march.uniforms.uMistDrift.value.clone();
  assert.ok(first.x > 0 && first.y > 0 && first.z === 0);
  air.setWeather(weather({ dewpoint: 11.3 }));
  frame.uWind.value.set(0, -1, 1, 1);
  Viewer.prototype.blow.call(viewer, 1);
  const second = air.march.uniforms.uMistDrift.value;
  assert.equal(second.x, first.x);
  assert.ok(second.z < 0 && second.y > first.y);
});

test('the cloud shadow sheet covers the ray to a low Sun and stays snapped to whole texels', () => {
  const air = atmosphere();
  const eye = vec3(230, 385, -610);
  const base = 1980;
  air.setWeather({ ...weather(), base });
  for (const direction of [[1, 0.06, -0.3], [0, 1, 0], [0, 0, 1]]) {
    const sun = frame.uSunDir.value.set(...direction).normalize();
    air.castShadows(eye);
    const sheet = air.shared.uCloudSheet.value;
    const slant = (base - eye.y) / Math.max(sun.y, 0.05);
    const cell = 1 / (sheet.z * air.shadeMap.width);
    assert.equal(sheet.w, base);
    for (const [origin, projected] of [[sheet.x, eye.x + sun.x * slant], [sheet.y, eye.z + sun.z * slant]]) {
      assert.ok(Math.abs(origin + 0.5 / sheet.z - projected) <= cell / 2);
      assert.equal(origin % cell + 0, 0);
    }
  }
});

test('low direct sunlight warms the air and surfaces together, leaving noon, overcast and moonlight alone', () => {
  const air = atmosphere();
  const light = (altitude, cover = 0, warmSun = true) => {
    const white = { value: vec3(1, 1, 1) };
    const sky = {
      update() {}, sun: { altitude, dir: [0, Math.sin(altitude * Math.PI / 180), 1] }, moon: { dir: [0, 1, 0] },
      sunLight: [1, 1, 1], moonLight: [1, 1, 1], useMoon: altitude < -3.3, exposure: 1,
      uniforms: { uSunTop: white, uMoonTop: white },
    };
    Viewer.prototype.updateLight.call({
      sky, air, warmSun, clouds: { cover }, camera: { position: vec3() }, ridges: { update() {} },
      post: { finish: { uniforms: { uWhite: { value: vec3() } } } },
    });
    assert.deepEqual(white.value.toArray(), [1, 1, 1]);
    assert.deepEqual(air.lightTop.value, frame.uSunLight.value);
    return frame.uSunLight.value.clone();
  };
  const gold = light(10);
  assert.ok(gold.x > gold.y && gold.y > gold.z);
  for (const colour of [light(60), light(10, 1), light(-15), light(10, 0, false)]) assert.deepEqual(colour.toArray(), [1, 1, 1]);
});

function noon() {
  const sky = {
    update() {}, sun: { altitude: 90, dir: [0, 1, 0] }, sunLight: [Math.PI, Math.PI, Math.PI],
    uniforms: { uSunTop: { value: vec3() }, uNightGlow: { value: vec3() } }, exposure: 1,
  };
  return Object.assign(Object.create(Viewer.prototype), {
    sky, air: atmosphere(), clouds: { cover: 0, gloom: 0 }, camera: { position: vec3() }, ridges: { update() {} },
    post: { finish: { uniforms: { uWhite: { value: vec3() } } } },
  });
}

test('before the first sky reading, reflected sunlight cannot feed back into the next frame', () => {
  const viewer = noon();
  // A Lambertian surface under π units of overhead light returns its albedo.
  for (let i = 0; i < 3; i++) {
    viewer.updateLight();
    assert.deepEqual(frame.uBounceSky.value.toArray(), [0, 0, 0]);
    assert.ok(frame.uMeanBounce.value.distanceTo(vec3(0.085, 0.082, 0.045)) < 1e-6);
  }
});

test('jumping into night cannot amplify the previous daylight while the GPU reads the new sky', () => {
  const v = noon();
  v.sky.clearSky = new Float64Array(27);
  v.sky.clearSky.set([0.4, 0.5, 0.6]);
  v.sky.ambientView = { exposure: 1 };
  v.updateLight();
  const day = frame.uBounceSky.value.length();
  v.sky.sunLight = [0, 0, 0];
  v.sky.exposure = 1e5;
  v.updateLight();
  assert.ok(frame.uBounceSky.value.length() < day);
  v.post.reset = false;
  v.sky.ambientView = { exposure: v.sky.exposure };
  v.sky.clearSky[0] = 1e-8;
  v.sky.clearSky.fill(0, 1);
  v.updateLight();
  assert.ok(frame.uBounceSky.value.x > 0);
  assert.equal(v.post.reset, true, 'adapt once to the new sky, discarding the transition frame');
});

test('fog under a solid cloud deck cannot scatter a second copy of the direct beam', () => {
  const v = noon();
  v.sky.clearSky = new Float64Array(27);
  v.clouds.cover = 1;
  v.air.setWeather({ ...weather(), cover: 1, fog: 0 });
  v.updateLight();
  const overcast = frame.uBounceSky.value.clone();
  v.air.fogOver = () => 2;
  v.updateLight();
  assert.ok(frame.uBounceSky.value.distanceTo(overcast) < 1e-6);
});

test('under solid cloud the ground reflects only the diffuse share of daylight', () => {
  const viewer = noon();
  viewer.sky.clearSky = new Float64Array(27);
  viewer.clouds.cover = 1;
  viewer.air.setWeather({ ...weather(), cover: 1, fog: 0 });
  viewer.updateLight();
  // The green channel is neutral in the overcast model. Its low-order
  // approximation should reproduce the measured daylight fraction within 1%.
  const sky = frame.uBounceSky.value.y;
  assert.ok(Math.abs(sky / OVERCAST - 1) < 0.01);
  assert.ok(Math.abs(frame.uMeanBounce.value.y - 0.082 * sky) < 1e-6);
});

test('cloud and contact shadows follow the same direct beam until the last cloud gaps close', () => {
  const air = atmosphere();
  const state = weather();
  const light = (cover) => {
    air.setWeather({ ...state, cover, high: 0 });
    const beam = air.shade.uniforms.uDirect.value;
    assert.equal(air.march.uniforms.uDirect?.value, beam, `contact shadows at ${cover * 100}% cover`);
    return beam;
  };
  assert.equal(light(0), 1);
  assert.ok(light(0.9) > light(0.95));
  assert.ok(light(0.95) > 0);
  assert.equal(light(1), 0);
});

test('a sunbeam comparison only changes the air and normal weather restores it', () => {
  const air = atmosphere();
  const state = weather();
  air.setWeather({ ...state, sunbeams: false });
  assert.equal(air.march.uniforms.uSunbeams.value, false);
  assert.equal(air.fog.value.x, state.fog);
  air.setWeather(state);
  assert.equal(air.march.uniforms.uSunbeams.value, true);
});

test('the sky ray projects back onto the same pixel as the terrain through every jitter phase', () => {
  const camera = new THREE.PerspectiveCamera(55, 1.5, 0.1, 90000);
  const viewer = { camera, yaw: 2.6, pitch: -0.12, size: { x: 1280, y: 720 }, dem: { at: () => 0 } };
  const air = atmosphere();
  for (let i = 0; i < 16; i++) {
    viewer.frameIndex = i;
    Viewer.prototype.updateCamera.call(viewer);
    const pixel = vec3(0.4, -0.2, 0.5);
    const world = pixel.clone().applyMatrix4(air.march.uniforms.uInvViewProj.value);
    assert.ok(world.applyMatrix4(frame.uViewProj.value).distanceTo(pixel) < 1e-9);
  }
});

test('air reconstruction tracks the moving sample within each 2×2 or 3×3 block', () => {
  const air = atmosphere();
  for (const divide of [2, 3]) {
    air.divide = divide;
    air.resize({ x: 641, y: 359 });
    const phases = new Set();
    for (let frame = 0; frame < divide ** 2; frame++) {
      air.run(null, null, frame);
      const { uPick, uDivide } = air.compose.uniforms;
      assert.equal(uDivide?.value, divide);
      assert.deepEqual(uPick.value, air.march.uniforms.uPick.value);
      phases.add(uPick.value.toArray().join(','));
    }
    assert.equal(phases.size, divide ** 2);
  }
});

test('ground heating reads the red channel along the same Sun ray and filters like the shadow texture', async () => {
  const air = atmosphere();
  const { width: size, texture } = air.shadeMap;
  assert.equal(texture.format, THREE.RGBAFormat);
  assert.equal(texture.type, THREE.UnsignedByteType);
  const base = 1300;
  air.setWeather({ ...weather(), base });
  frame.uSunDir.value.set(0.5, 0.01, -0.25);
  air.renderer.readRenderTargetPixelsAsync = async (map, x, y, w, h, pixels) => {
    assert.equal(map, air.shadeMap);
    assert.deepEqual([x, y, w, h], [0, 0, size, size]);
    assert.ok(pixels instanceof Uint8Array);
    assert.equal(pixels.length, size * size * 4);
    const middle = (size / 2 * size + size / 2) * 4;
    pixels.set([32, 0, 0, 255], middle);
    pixels[middle + 4] = 96;
    pixels[middle + size * 4] = 128;
    pixels[middle + size * 4 + 4] = 144;
    pixels[0] = 81;
    return pixels;
  };
  assert.equal(air.cloudSun(0, 0, 0), 1);
  air.castShadows(vec3(0, base, 0), 0.01);
  await air.readingShade;
  const sheet = air.shared.uCloudSheet.value;
  const cell = 1 / (sheet.z * size);
  // The shader clamps the low Sun's vertical component at 0.05.
  const x = cell / 2 - 1000, z = cell / 2 + 500;
  assert.equal(air.cloudSun(x, base - 100, z), 32 / 255);
  assert.equal(air.cloudSun(cell / 2, base + 500, cell / 2), 32 / 255);
  assert.equal(air.cloudSun(cell, base, cell), 100 / 255);
  assert.equal(air.cloudSun(sheet.x, base, sheet.y), 81 / 255);
  assert.equal(air.cloudSun(sheet.x - 1, base, sheet.y), 1);
});

test('cloud shadows keep their captured projection, follow drift and limit pending reads', async () => {
  const air = atmosphere();
  const reads = [];
  air.renderer.readRenderTargetPixelsAsync = (...args) => {
    const read = Promise.withResolvers();
    reads.push(read);
    const pixels = args[5];
    const size = air.shadeMap.width;
    pixels[(size / 2 * size + size / 2) * 4] = 64 * reads.length;
    return read.promise;
  };
  const eye = vec3(0, 1000, 0);
  frame.uSunDir.value.set(0, 1, 0);
  air.castShadows(eye, 0.1);
  const cell = 1 / (air.shared.uCloudSheet.value.z * air.shadeMap.width);
  frame.uSunDir.value.set(1, 1, 0);
  air.castShadows(vec3(400, 800, 100), 0.5);
  reads[0].resolve();
  await air.readingShade;
  assert.equal(air.cloudSun(cell / 2, 0, cell / 2), 64 / 255);
  air.cloud.uCloudDrift.value.set(200, -75, 0, 0);
  const sample = () => air.cloudSun(200 + cell / 2, 0, -75 + cell / 2);
  assert.equal(sample(), 64 / 255);
  air.castShadows(eye, 0.25);
  assert.equal(reads.length, 1);
  air.castShadows(eye, 0.25);
  air.castShadows(eye, 1);
  assert.equal(reads.length, 2);
  assert.equal(sample(), 64 / 255);
  reads[1].resolve();
  await air.readingShade;
  assert.equal(sample(), 0);
});

test('switching skies discards old shadows, including a read still in flight', async () => {
  const air = atmosphere();
  const eye = vec3(0, 500, 0);
  frame.uSunDir.value.set(0, 1, 0);
  const sky = weather({ altitude: 45 });
  air.setWeather({ ...sky, heap: 1, cover: 0.6 });
  let reads = 0;
  air.renderer.readRenderTargetPixelsAsync = async () => { reads++; };
  air.castShadows(eye, 1);
  await air.readingShade;
  assert.equal(air.cloudSun(0, 500, 0), 0);
  air.castShadows(eye, 1);
  air.setWeather({ ...sky, heap: 0, cover: 1 });
  await air.readingShade;
  air.castShadows(eye, 1);
  assert.equal(reads, 2, 'skip readback while thermal heating is off');
  air.setWeather({ ...sky, heap: 1, cover: 0.22 });
  assert.equal(air.cloudSun(0, 500, 0), 1);
  air.castShadows(eye, 0.01);
  assert.equal(reads, 3, 'sample the new sky on its first frame');
});

test('practice swaps the shadow sheet even with the same cloud base and heating', async () => {
  const air = atmosphere();
  const eye = vec3(0, 500, 0);
  frame.uSunDir.value.set(0, 1, 0);
  const valley = { ...weather({ altitude: 45 }), heap: 1, cover: 0.55 };
  const practice = { ...valley, cover: 0.22, practice: true };
  air.renderer.readRenderTargetPixelsAsync = async () => {};
  air.setWeather(valley);
  for (const next of [practice, valley]) {
    air.castShadows(eye, 0.01);
    await air.readingShade;
    assert.equal(air.cloudSun(0, 500, 0), 0);
    air.castShadows(eye, 1);
    air.setWeather(next);
    assert.equal(air.cloudSun(0, 500, 0), 1, 'drop the last complete sheet');
    await air.readingShade;
    assert.equal(air.cloudSun(0, 500, 0), 1, 'discard the pending read');
  }
});

// One flat patch under the midday Sun. As in the frame loop, update the
// heating before rendering the sky that will supply the next shadow sheet.
function heating() {
  const air = atmosphere();
  const field = new Thermals({ at: () => 300 }, { x0: 0, y1: 0, width: 1, height: 1, cell: 160 }, [1, 0, 0, 255]);
  const { x, z } = field.sites[0];
  const eye = vec3(x, 500, z);
  frame.uSunDir.value.set(0, 1, 0);
  const sky = { ...weather({ altitude: 45 }), wind: [0, 0], base: 1500, heap: 1, wet: 0 };
  const tick = (practice, dt = 0.01) => {
    const state = { ...sky, cover: practice ? 0.22 : 0.55, practice };
    air.setWeather(state);
    field.update(dt, state, [0, 1, 0], air, 0);
    air.castShadows(eye, dt);
    return field.lift(x, 500, z);
  };
  return { air, tick };
}

test('the first thermal after a sky change uses the new shadow, even on a delayed read', async () => {
  const { air, tick } = heating();
  const pending = Promise.withResolvers();
  air.renderer.readRenderTargetPixelsAsync = async (...args) => {
    const pixels = args[5];
    if (air.practice) pixels.fill(255);
    else {
      await pending.promise;
      pixels.fill(80);
    }
  };
  tick(true);
  await air.readingShade;
  assert.equal(tick(true), 3.8);
  assert.equal(tick(false), 0, 'do not fly on the previous lift or assume full sun');
  assert.equal(tick(false, 0.5), 0);
  pending.resolve();
  await air.readingShade;
  const shaded = 3.8 * (80 / 255);
  assert.equal(tick(false), shaded, 'do not blend in the old sky for twelve seconds');
  assert.equal(tick(true), 0);
  await air.readingShade;
  assert.equal(tick(true), 3.8);
});

test('heating falls back without readback and resets when a stalled sheet recovers', async () => {
  const { air, tick } = heating();
  assert.equal(tick(false), 3.8, 'no GPU readback support');
  const pending = Promise.withResolvers();
  air.renderer.readRenderTargetPixelsAsync = () => pending.promise;
  tick(true);
  assert.equal(tick(true, 2.1), 0);
  assert.equal(tick(true), 3.8, 'do not wait forever for the GPU');
  pending.resolve();
  await air.readingShade;
  air.renderer.readRenderTargetPixelsAsync = async (...args) => { args[5].fill(80); };
  tick(true);
  await air.readingShade;
  assert.equal(tick(true), 3.8 * (80 / 255));
});

test('a failed sheet uses the fallback until a retry supplies shadows', async t => {
  const { air, tick } = heating();
  const warning = t.mock.method(console, 'warn', () => {});
  const error = new Error('readback failed');
  air.renderer.readRenderTargetPixelsAsync = async () => { throw error; };
  tick(true);
  await air.readingShade;
  assert.equal(warning.mock.calls[0].arguments[1], error);
  assert.equal(tick(true), 3.8);
  air.renderer.readRenderTargetPixelsAsync = async (...args) => { args[5].fill(80); };
  assert.equal(tick(true, 1), 3.8);
  await air.readingShade;
  assert.equal(tick(true), 3.8 * (80 / 255));
});

test('a missed refresh warms shaded ground gradually and the retry restores it immediately', async t => {
  const { air, tick } = heating();
  const warning = t.mock.method(console, 'warn', () => {});
  let reads = 0;
  air.renderer.readRenderTargetPixelsAsync = async (...args) => {
    if (++reads === 2) throw new Error('missed refresh');
    args[5].fill(80);
  };
  tick(false);
  await air.readingShade;
  const shaded = 3.8 * (80 / 255);
  assert.equal(tick(false), shaded);
  assert.equal(tick(false, 1), shaded);
  await air.readingShade;
  assert.equal(warning.mock.callCount(), 1);
  assert.equal(tick(false), shaded, 'a missed read is not a change of sky');
  const warming = tick(false, 0.99);
  assert.ok(warming > shaded && warming < 1.41, 'one second of ordinary heating');
  await air.readingShade;
  assert.equal(tick(false), shaded);
});

test('the shadow map travels with the cloud and refreshes when the light, weather or projected area changes', () => {
  const air = atmosphere();
  const eye = vec3(0, 400, 0);
  const sun = frame.uSunDir.value.set(0, 1, 0);
  const state = { ...weather({ altitude: 45 }), cover: 0.4, base: 1400 };
  air.setWeather(state);
  let draws = 0;
  air.renderer.render = () => draws++;
  air.castShadows(eye);
  const sheet = air.shared.uCloudSheet.value;
  const { x, y } = sheet;
  air.cloud.uCloudDrift.value.x += 2;
  air.cloud.uCloudDrift.value.y -= 1;
  air.castShadows(eye);
  assert.equal(draws, 1);
  assert.equal(sheet.x, x + 2);
  assert.equal(sheet.y, y - 1);
  sun.set(0.1, 1, 0).normalize();
  air.castShadows(eye);
  assert.equal(draws, 2);
  for (const patch of [{ cover: 0.6 }, { thick: 600 }, { density: 0.08 }, { high: 0.8 }, { cover: 1 }]) {
    Object.assign(state, patch);
    air.setWeather(state);
    const before = draws;
    air.castShadows(eye);
    assert.equal(draws, before + 1);
  }
  air.setWeather({ ...state, cover: 0.4 });
  air.castShadows(eye);
  const before = draws;
  eye.x += 1000;
  air.castShadows(eye);
  assert.equal(draws, before + 1);
});

test('interpolated weather reuses shadow rays until the differences add up', () => {
  const air = atmosphere();
  const eye = vec3(0, 400, 0);
  frame.uSunDir.value.set(0, 1, 0);
  const time = Date.UTC(2026, 0, 1, 1);
  const hours = [30, 40].map((cloud_cover, i) => ({ time: new Date(time + i * 3600000).toISOString(), cloud_cover }));
  const forecast = new Weather({ readings: [], past: [], hours, rain_rate: 0 });
  let draws = 0;
  air.renderer.render = () => draws++;
  for (let i = 0; i < 60; i++) {
    air.setWeather(forecast.at(time + 1000 * i / 60, 45));
    air.castShadows(eye);
  }
  assert.ok(draws < 10, `drew ${draws} sheets in one second`);
  const last = draws;
  air.setWeather(forecast.at(time + 60000, 45));
  air.castShadows(eye);
  assert.equal(draws, last + 1);
  for (const cover of [1, 0.99999, 1]) {
    air.setWeather({ ...weather(), cover });
    air.castShadows(eye);
  }
  assert.equal(draws, last + 4, 'always refresh when the last gap in the cloud opens or closes');
});

test('dry air keeps the full sample grid and the first drop or mist restores wet scattering', () => {
  const air = atmosphere();
  air.resize({ x: 2642, y: 1739 });
  const draws = [];
  air.renderer.render = scene => draws.push(scene.children[0].material);
  const render = patch => {
    air.setWeather({ ...weather({ altitude: 45 }), fog: 0, rain: 0, ...patch });
    air.run(null, null, 3);
    return draws.at(-2);
  };
  const dry = render({});
  const wet = render({ rain: 0.001 });
  assert.notEqual(dry, wet, 'the dry shader drops the fog and rain paths');
  assert.equal(wet, render({ fog: 0.0001 }));
  assert.equal(dry, render({}));
  assert.equal(dry.defines.STEPS, wet.defines.STEPS);
  assert.equal(dry.uniforms.uPick, wet.uniforms.uPick);
  assert.deepEqual(dry.uniforms.uFull.value.toArray(), [2642, 1739]);
  assert.equal(draws.length, 8, 'one march and one reconstruction per frame');
});
