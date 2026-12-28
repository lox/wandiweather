import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { gunzipSync } from 'node:zlib';
import { decodeHeights } from '../../internal/valley/web/js/decode.js';
import { HeightGrid } from '../../internal/valley/web/js/dem.js';
import { Eagles } from '../../internal/valley/web/js/eagles.js';
import { THREE } from '../../internal/valley/web/js/gpu.js';
import { PLACES, START } from '../../internal/valley/web/js/places.js';
import { Thermals } from '../../internal/valley/web/js/thermals.js';

const model = name => readFileSync(new URL('../../internal/valley/web/model/' + name, import.meta.url));
const { core } = JSON.parse(model('manifest.json')).terrain;
const dem = new HeightGrid(core, decodeHeights(gunzipSync(model(core.file)), core));
const grey = { day: 1, rain: 0.2, wet: 1, heap: 0, base: 1200, wind: [0, 0] };
const fair = { ...grey, rain: 0, wet: 0, heap: 1 };

function sky({ x, north, height, bearing, tilt } = START) {
  const camera = new THREE.PerspectiveCamera(62, 1, 0.15, 260000);
  camera.position.set(x, dem.at(x, -north) + height, -north);
  camera.rotation.set(tilt * Math.PI / 180, -bearing * Math.PI / 180, 0, 'YXZ');
  camera.updateMatrixWorld();
  const scene = new THREE.Scene();
  scene.matrixWorldAutoUpdate = false;
  const eagles = new Eagles({ viewer: { camera, scene, dem } });
  const visible = () => scene.children.filter(m => m.visible);
  const inView = () => visible().filter(m => {
    const p = m.position.clone().project(camera);
    return Math.abs(p.x) < 1 && Math.abs(p.y) < 1 && p.z < 1 && p.z > 0;
  });
  return { eagles, visible, inView, camera };
}

test('eagles still hunt on a grey day, with more in sunshine and none in storms or darkness', () => {
  const { eagles, visible } = sky();
  eagles.update(0, grey);
  const count = visible().length;
  assert.ok(count > 0);
  eagles.update(0, fair);
  assert.ok(visible().length > count);
  const positions = visible().map(m => m.position.toArray().join(','));
  assert.equal(new Set(positions).size, positions.length);
  for (const change of [{ day: 0 }, { rain: 5 }, { wind: [13, 0] }, { gust: 23 }]) {
    eagles.update(0.1, { ...fair, ...change });
    assert.equal(visible().length, 0);
    eagles.update(0.1, fair);
    assert.equal(visible().length, positions.length);
  }
});

test('the same birds patrol Mystic and Wandi without thermals regardless of the observer', () => {
  const places = [START, ...PLACES.filter(p => ['Mystic launch', 'Wandi Pub'].includes(p.name))];
  const views = places.map(sky);
  for (const { eagles, camera, inView } of views) {
    eagles.update(0, grey);
    assert.ok(inView().length);
    camera.rotateY(Math.PI);
  }
  const [m] = views[0].visible();
  const start = m.position.clone();
  const wind = { ...grey, wind: [0, 7] };
  for (let i = 0; i < 1200; i++) {
    for (const { eagles } of views) eagles.update(0.1, i < 40 ? grey : wind);
    assert.ok(m.visible && m.position.y > dem.at(m.position.x, m.position.z) + 30);
    if (i === 30) assert.ok(m.position.distanceTo(start) > 20);
  }
  for (const { eagles } of views.slice(1)) {
    assert.deepEqual(eagles.flock.map(f => f.mesh.position), views[0].eagles.flock.map(f => f.mesh.position));
  }
});

test('a hunting eagle banks into a rising column and keeps flying as it fades', () => {
  const { eagles, inView } = sky();
  eagles.update(0, grey);
  const [m] = inView();
  const start = m.position.clone();
  const thermals = new Thermals(dem, { width: 0, height: 0 }, []);
  thermals.base = fair.base;
  thermals.wind = fair.wind;
  const { x, z } = start;
  thermals.sources = [{ x, z, y: dem.at(x, z), strength: 3.8 }];
  const air = { ...fair, thermals };
  for (let i = 0; i < 250; i++) eagles.update(0.1, air);
  assert.ok(m.visible && m.position.y > start.y + 30 && Math.abs(m.rotation.z) > 0.1);
  const high = m.position.clone();
  thermals.sources = [];
  for (let i = 0; i < 80; i++) eagles.update(0.1, air);
  assert.ok(m.visible && m.position.y < high.y - 4 && m.position.distanceTo(high) > 40);
});
