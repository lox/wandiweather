import assert from 'node:assert/strict';
import test from 'node:test';
import { GroundLight } from '../../internal/valley/web/js/bounce.js';
import { Ephemeris } from '../../internal/valley/web/js/ephemeris.js';
import { Ground } from '../../internal/valley/web/js/ground.js';
import { THREE } from '../../internal/valley/web/js/gpu.js';
import { Meadow } from '../../internal/valley/web/js/meadow.js';
import { Post } from '../../internal/valley/web/js/post.js';
import { Sky } from '../../internal/valley/web/js/sky.js';
import { Stones } from '../../internal/valley/web/js/stones.js';
import { Terrain } from '../../internal/valley/web/js/terrain.js';
import { Trees } from '../../internal/valley/web/js/trees.js';
import { waterMesh } from '../../internal/valley/web/js/water.js';

function ground(gpu) {
  return new Ground(gpu, { mesh: Terrain.prototype.mesh }, { cover: { width: 1, height: 1 }, textures: { ground: { means: [] } } });
}

// Count work at the renderer boundary without needing a GPU.
function renderer() {
  return {
    capabilities: { reversedDepthBuffer: true },
    draws: 0, reads: 0,
    setRenderTarget() {}, setClearColor() {}, clear() {},
    render() { this.draws++; },
    async readRenderTargetPixelsAsync() { this.reads++; },
  };
}

test('bounce recipients share the existing sky visibility map independently of the light grid', () => {
  const gpu = renderer();
  const land = ground(gpu);
  const light = new GroundLight(gpu, land, { shared: {} }, 1);
  assert.equal(light.shared.uGroundMap, land.shared.uGroundMap);
  assert.equal(light.field.textures.length, 1);
  assert.equal(light.field.texture.type, THREE.UnsignedByteType);
});

test('reflected light redraws once per ridge or seasonal change, with no CPU readback', () => {
  const gpu = renderer();
  const land = ground(gpu);
  land.dateKey = 0;
  const light = new GroundLight(gpu, land, { shared: {} }, 1);
  light.update(false);
  assert.equal(gpu.draws, 1);
  for (let i = 0; i < 60; i++) light.update(false);
  assert.equal(gpu.draws, 1);
  light.update(true);
  assert.equal(gpu.draws, 2);
  land.dateKey++;
  light.update(false);
  light.update(false);
  assert.equal(gpu.draws, 3);
  assert.equal(gpu.reads, 0);
});

test('cloud tracking uses camera motion relative to the wind and pauses across a time jump', () => {
  const post = new Post(renderer());
  post.resize(32, 24);
  const camera = new THREE.Vector3(12, 800, -7);
  const cloudDrift = new THREE.Vector2(3, 6);
  const draw = (time) => post.run({
    camera, cloudDrift, time, viewProj: new THREE.Matrix4(), dt: 1 / 60,
    size: new THREE.Vector2(32, 24), jitter: new THREE.Vector2(), night: 0, dusk: 0, low: 0, murk: 0,
  });
  draw(0);
  camera.add(new THREE.Vector3(2, 1, 0));
  cloudDrift.add(new THREE.Vector2(2, 3));
  draw(17);
  const { uMoved, uCloudMoved, uTrackClouds, uBlend } = post.temporal.uniforms;
  assert.equal(uBlend.value, 0.5, 'the first two cloud samples should contribute equally');
  assert.deepEqual(uMoved.value.toArray(), [2, 1, 0]);
  // Flying with the wind cancels eastward motion only for the clouds.
  assert.deepEqual(uCloudMoved.value.toArray(), [0, 1, -3]);
  assert.equal(uTrackClouds.value, true);
  draw(300000);
  assert.equal(uTrackClouds.value, false);
  draw(300000);
  assert.equal(uTrackClouds.value, true);
  assert.deepEqual(uCloudMoved.value.toArray(), [0, 0, 0]);
  post.reset = true;
  draw(300017);
  assert.equal(uTrackClouds.value, false);
  assert.equal(uBlend.value, 1, 'a cut must discard the previous view');
});

test('temporal filtering follows the banking wing instead of smearing it across the hillside', () => {
  const post = new Post(renderer());
  post.resize(64, 32);
  const camera = new THREE.Vector3(5, 720, -1000);
  const wing = new THREE.Matrix4().makeTranslation(5, 710, -1020);
  const draw = () => post.run({
    camera, tracked: wing, viewProj: new THREE.Matrix4(), cloudDrift: new THREE.Vector2(),
    size: new THREE.Vector2(64, 32), jitter: new THREE.Vector2(), time: 0, dt: 1 / 60, night: 0, dusk: 0, low: 0, murk: 0,
  });
  draw();
  // Move together one metre east and bank 90°. A point 4 m to the right
  // of the seat now lies 4 m below it. Recover its previous pixel.
  camera.x++;
  wing.makeRotationZ(-Math.PI / 2).setPosition(6, 710, -1020);
  draw();
  const point = new THREE.Vector3(0, -14, -20);
  point.applyMatrix4(post.temporal.uniforms.uTrackedToPrevious.value);
  assert.ok(point.distanceTo(new THREE.Vector3(4, -10, -20)) < 1e-6);
});

test('portrait focus uses the overlay buffer without blurring history or adding work to ordinary frames', () => {
  const gpu = renderer();
  const post = new Post(gpu);
  post.resize(96, 48);
  const depth = new THREE.DepthTexture(64, 32);
  const draw = (focus, overlay) => {
    gpu.draws = 0;
    post.run({
      focus, overlay, depth, camera: new THREE.Vector3(), cloudDrift: new THREE.Vector2(), viewProj: new THREE.Matrix4(),
      size: new THREE.Vector2(64, 32), jitter: new THREE.Vector2(0.25, -0.25), time: 0, dt: 1 / 60, night: 0, dusk: 0, low: 0, murk: 0,
    });
    return gpu.draws;
  };
  const ordinary = draw();
  assert.equal(post.finish.uniforms.uColour.value, post.history[1].texture);
  for (const reversed of [false, true]) {
    const projection = new THREE.Matrix4().makePerspective(-1, 1, 1, -1, 0.15, 1000, THREE.WebGLCoordinateSystem, reversed);
    const p = projection.elements, scale = reversed ? 1 : 2, bias = reversed ? 0 : -1;
    post.temporal.uniforms.uDepthParams = { value: new THREE.Vector4(p[10], p[14], scale, bias) };
    assert.equal(draw(8), ordinary + 1);
    const { uFrom, uDepth, uDefocus } = post.portrait.uniforms;
    assert.equal(uFrom.value, post.history[1].texture);
    assert.equal(uDepth.value, depth);
    assert.equal(post.finish.uniforms.uColour.value, post.over.texture);
    for (const z of [4, 8, 80]) {
      const stored = (new THREE.Vector3(0, 0, -z).applyMatrix4(projection).z - bias) / scale;
      assert.ok(Math.abs(stored * uDefocus.value.x + uDefocus.value.y - (1 - 8 / z)) < 1e-6);
    }
  }
  let rain;
  assert.equal(draw(4, target => { rain = target; }), ordinary + 1);
  assert.equal(rain, post.over);
  assert.equal(draw(0), ordinary);
  assert.equal(post.finish.uniforms.uColour.value, post.history[1].texture);
});

test('a steady sky reuses its table, but time, height and haze each refresh it', async () => {
  const gpu = renderer();
  const sky = new Sky(gpu, new Ephemeris(-36.7, 147));
  const noon = Date.UTC(2026, 0, 1, 1);
  const update = async (ms, cameraHeight = 400, mie = 2) => {
    sky.update(ms, { cameraHeight, mie });
    await sky.ready;
  };
  await update(noon);
  const draws = gpu.draws;
  await update(noon);
  assert.equal(gpu.draws, draws);
  assert.equal(gpu.reads, 1);
  await update(noon + 16);
  await update(noon, 400); // scrub backwards
  await update(noon, 400.1);
  await update(noon, 400.1, 2.001);
  assert.equal(gpu.reads, 5);
});

test('ambient light reads only the upper hemisphere and keeps a uniform sky symmetric', async () => {
  const gpu = renderer();
  const sky = new Sky(gpu, new Ephemeris(-36.7, 147));
  let region;
  gpu.readRenderTargetPixelsAsync = async (target, x, y, w, h, pixels) => {
    region = [x, y, w, h];
    pixels.fill(0x3c00); // 1.0 in half precision
  };
  sky.update(0, { cameraHeight: 400, mie: 2 });
  await sky.ready;
  assert.deepEqual(region, [0, sky.view.height / 2, sky.view.width, sky.view.height / 2]);
  // The constant harmonic is 1 / sqrt(4π), integrated over 2π steradians.
  assert.ok(Math.abs(sky.clearSky[0] * sky.exposure - Math.sqrt(Math.PI)) < 0.002);
  assert.ok(Math.abs(sky.clearSky[6] * sky.exposure) < 1e-10); // no north/south bias
  assert.ok(Math.abs(sky.clearSky[9] * sky.exposure) < 1e-10); // no east/west bias
});

test('a time jump during an ambient read still gets the new light', async () => {
  const gpu = renderer();
  const sky = new Sky(gpu, new Ephemeris(-36.7, 147));
  const air = { cameraHeight: 400, mie: 2 };
  sky.update(0, air);
  sky.update(3600000, air);
  await sky.ready;
  sky.update(3600000, air);
  await sky.ready;
  sky.update(3600000, air);
  await sky.ready;
  assert.equal(gpu.reads, 2);
});

test('looking around on the spot reuses the ground patch until the eye moves', async () => {
  const gpu = renderer();
  const { paint } = ground(gpu);
  for (const x of [0, 0, 0, 5, 5]) {
    paint.update({ x, z: 0 });
    paint.readLift(x, 0);
    await new Promise(setImmediate);
  }
  assert.equal(gpu.reads, 2);
});

function forest(distance) {
  const land = ground(renderer());
  const trees = new Trees();
  trees.shapes = [];
  trees.materials(land.shared);
  const starts = new Uint32Array(17).fill(1, 1);
  trees.addBlock({ x0: distance, z0: 0, data: new Uint16Array(4), starts, tall: [1] });
  return { land, trees };
}

test('the last individual trees can hide terrain before it is shaded, with sky drawn last', () => {
  const { land, trees } = forest(4790);
  const sky = new Sky(renderer(), new Ephemeris(-36.7, 147));
  const terrain = land.mesh({}, 32);
  trees.setDetail(1);
  trees.select({ x: 0, y: 200, z: 0 }, { intersectsBox: () => true });
  const card = trees.group.children.find((mesh) => mesh.visible);
  assert.ok(card && card.material.depthWrite);
  assert.ok(card.renderOrder < terrain.renderOrder);
  assert.ok(terrain.renderOrder < sky.dome.renderOrder);
});

test('terrain leaves an already drawn surface visible when both have exactly the same depth', () => {
  const terrain = ground(renderer()).mesh({}, 32);
  assert.ok(terrain.material.depthTest);
  assert.equal(terrain.material.depthFunc, THREE.LessDepth);
});

test('standard depth preserves the original draw order for overlapping distant hills', () => {
  const gpu = renderer();
  gpu.capabilities.reversedDepthBuffer = false;
  const terrain = ground(gpu).mesh({}, 32);
  assert.equal(terrain.renderOrder, 0);
  assert.equal(terrain.material.depthFunc, THREE.LessEqualDepth);
});

test('a forest 4 km away keeps its individual trees at every detail level', () => {
  const { land: { shared }, trees } = forest(4000);
  const visible = (detail) => {
    trees.setDetail(detail);
    trees.select({ x: 0, y: 200, z: 0 }, { intersectsBox: () => true });
    return trees.group.children.some((mesh) => mesh.visible);
  };
  for (const detail of [1, 0.55, 0.75, 0.9]) {
    assert.equal(visible(detail), true);
    assert.deepEqual(shared.uShell.value.toArray(), [3900, 4800]);
  }
});

test('stones outside the view or fully faded are skipped, including after a turn', () => {
  const rock = (x, z) => [x, 0, z, 1, 0, 0];
  const stones = new Stones([{ key: [0, 0], stones: new Float32Array([
    ...rock(0, -10), ...rock(10.5, -10), // the second straddles the edge
    ...rock(0, -125), ...rock(0, 10), ...rock(30, -10),
  ]) }], {});
  const camera = new THREE.PerspectiveCamera(90, 1, 0.1, 1000);
  const count = (yaw) => {
    camera.rotation.y = yaw;
    camera.updateMatrixWorld();
    const clip = new THREE.Matrix4().multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
    stones.select(camera.position, 0, new THREE.Frustum().setFromProjectionMatrix(clip), 500);
    return stones.group.children.reduce((n, mesh) => n + (mesh.visible ? mesh.geometry.instanceCount : 0), 0);
  };
  assert.equal(count(0), 2);
  assert.equal(count(Math.PI), 1);
  assert.equal(count(0), 2);
});

test('a narrow viewport submits less grass and widening it restores the original coverage', () => {
  const camera = new THREE.PerspectiveCamera(75, 1, 0.1, 1000);
  const meadow = new Meadow({});
  const count = (width) => {
    camera.aspect = width / 768;
    camera.updateProjectionMatrix();
    meadow.select(1.7, 500, camera.projectionMatrix, width);
    return meadow.blades.mesh.geometry.instanceCount;
  };
  const wide = count(1536);
  const narrow = count(375);
  assert.ok(narrow > 0 && narrow < wide);
  assert.equal(count(1536), wide);
});

test('only a nearby creek needs quarter-metre terrain, with stitched edges on dry ground', () => {
  const terrain = Object.create(Terrain.prototype);
  terrain.heightRange = () => [0, 1];
  terrain.mesh({}, 32);
  const grid = (x, y) => {
    const count = terrain.select({ x, y, z: 1 }, y, { intersectsBox: () => true });
    assert.ok(count < terrain.nodes.count, 'no patches lost to the instance limit');
    return Math.min(...terrain.nodes.array.slice(0, count * 4).filter((_, i) => i % 4 === 2)) / 32;
  };
  assert.equal(grid(1, 2), 1, 'dry ground keeps its metre grid');
  const data = [];
  for (const z of [-12, 12]) for (const s of [1, -1]) data.push(8 + s * 3, 0, z, s * 3, 0, 2.2, 1);
  for (const [x, z] of [[510, 0], [514, 0], [512, 4]]) data.push(x, 0, z, 0, 0, 1, -1);
  terrain.setCreeks({ data, index: [0, 1, 2, 1, 3, 2, 4, 5, 6] });
  assert.equal(grid(512, 2), 1, 'a pond has no ragged creek shore');
  assert.ok(grid(1, 100) >= 1, 'a high flyover skips the extra detail');
  assert.equal(grid(1, 2), 0.25);
  const at = (x, z) => {
    for (let i = 0; i < terrain.object.geometry.instanceCount; i++) {
      if (terrain.nodes.getX(i) === x && terrain.nodes.getY(i) === z) return [terrain.nodes.getZ(i), terrain.stitch.getX(i)];
    }
    assert.fail(`no patch at ${x}, ${z}`);
  };
  assert.equal(at(-16, 0)[0], 16, 'leave one intermediate level between the bank and dry ground');
  assert.deepEqual(at(0, 0), [8, 0], 'snap the west edge where the metre spacing doubles');
  assert.equal(at(-64, 0)[0], 32, 'dry patches stay coarse in the same view');
});

test('water can reveal the real bed and submerged rocks in both depth conventions', () => {
  for (const reversedDepthBuffer of [true, false]) {
    const gpu = renderer();
    gpu.capabilities.reversedDepthBuffer = reversedDepthBuffer;
    const land = ground(gpu).mesh({}, 32);
    const sky = new Sky(gpu, new Ephemeris(-36.7, 147));
    const river = waterMesh({ data: new Float32Array(), bar: new Float32Array(), index: new Uint32Array() }, {}, {}, {});
    assert.ok(land.renderOrder < river.renderOrder && river.renderOrder < sky.dome.renderOrder);
    assert.ok(river.material.depthWrite);
    assert.equal(river.material.blending, THREE.CustomBlending);
    assert.equal(river.material.blendDst, THREE.OneMinusSrcAlphaFactor);
  }
});
