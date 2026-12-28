import assert from 'node:assert/strict';
import test from 'node:test';
import { address, cameraPlace, loadPlace, storePlace } from '../../internal/valley/web/js/saved-place.js';

function storage() {
  const data = new Map();
  return { setItem: (k, v) => data.set(k, v), getItem: (k) => data.get(k) ?? null, removeItem: (k) => data.delete(k) };
}

test('a secret place keeps the camera and mode in one browser, independently of the rounded address', () => {
  const here = storage(), elsewhere = storage();
  const viewer = { camera: { position: { x: 13.25, z: -830.125 } }, clearance: 3.75, yaw: -Math.PI / 2, pitch: -Math.PI / 4 };
  const place = cameraPlace(viewer, 'fly');
  storePlace(here, place);
  assert.equal(loadPlace(elsewhere), null);
  assert.deepEqual(loadPlace(here), { view: [13.25, -830.125, 3.75, 270, -45], mode: 'fly' });
  assert.equal(address(place), '#13,830,3.8,270,-45');
  viewer.camera.position.z = 42;
  const walk = cameraPlace(viewer, 'walk');
  storePlace(here, walk, place);
  assert.equal(address(loadPlace(here)), '#13,-42,3.8,270,-45');
  storePlace(here, null, walk);
  assert.equal(loadPlace(here), null);
});

test('a stale Places dialog cannot save over, replace or remove another tab’s bookmark', () => {
  const here = storage();
  const empty = loadPlace(here);
  const first = { view: [10.1, 20, 3, 45, 0], mode: 'walk' };
  const second = { view: [10.2, 20, 3, 45, 0], mode: 'walk' };
  storePlace(here, first, empty);
  storePlace(here, second, empty);
  assert.deepEqual(loadPlace(here), first);

  const shown = loadPlace(here);
  assert.equal(address(first), address(second)); // the displayed link rounds away this move
  assert.equal(storePlace(here, second, shown), true);
  assert.equal(storePlace(here, null, shown), false);
  assert.deepEqual(loadPlace(here), second);

  const flying = { ...second, mode: 'fly' };
  assert.equal(storePlace(here, flying, second), true);
  assert.equal(storePlace(here, first, second), false);
  assert.deepEqual(loadPlace(here), flying);
  assert.equal(storePlace(here, null, flying), true);
  assert.equal(storePlace(here, first, flying), false);
  assert.equal(loadPlace(here), null);
});

test('a linked or revisited walking height survives the feet settling until the visitor moves', () => {
  const arrival = { view: [25, 70, 2.3, 90, 0], mode: 'walk' };
  const viewer = { camera: { position: { x: 25, z: 70 } }, clearance: 1.7, yaw: Math.PI / 2, pitch: 0 };
  assert.deepEqual(cameraPlace(viewer, 'walk', arrival), arrival);
  assert.equal(cameraPlace(viewer, 'fly', arrival).view[2], 1.7);
  viewer.camera.position.x++;
  assert.equal(address(cameraPlace(viewer, 'walk', arrival)), '#26,-70,1.7,90,0');
});

test('damaged bookmarks cannot move the camera to an invalid view', () => {
  for (const data of ['{', 'null', '{}', '{"view":[1,2,3,4,null],"mode":"walk"}', '{"view":[1,2],"mode":"fly"}']) {
    assert.equal(loadPlace({ getItem: () => data }), null);
  }
});
