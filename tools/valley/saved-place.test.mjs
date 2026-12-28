import assert from 'node:assert/strict';
import test from 'node:test';
import { address, cameraPlace, legacyPlace, parseAddress, placeActions, readPlace, storePlace } from '../../internal/valley/web/js/saved-place.js';

// A readwrite transaction owns its snapshot until completion. Queue two
// contenders so the test fails if either reads before starting its write.
function database() {
  let value, tail = Promise.resolve();
  return {
    close() {},
    transaction(name, mode) {
      const request = {}, tx = {
        objectStore: () => ({
          get: () => request,
          put: next => { assert.equal(mode, 'readwrite'); value = next; },
          delete: () => { assert.equal(mode, 'readwrite'); value = undefined; },
        }),
      };
      tail = tail.then(() => {
        request.result = value;
        request.onsuccess();
        tx.oncomplete();
      });
      return tx;
    },
  };
}

test('a secret place keeps the camera and mode in one browser, independently of the rounded address', async () => {
  const here = database(), elsewhere = database();
  const viewer = { camera: { position: { x: 13.25, z: -830.125 } }, clearance: 3.75, yaw: -Math.PI / 2, pitch: -Math.PI / 4 };
  const place = cameraPlace(viewer, 'fly');
  await storePlace(here, place);
  assert.equal(await readPlace(elsewhere), null);
  assert.deepEqual(await readPlace(here), { view: [13.25, -830.125, 3.75, 270, -45], mode: 'fly' });
  assert.equal(address(place), '#13,830,3.8,270,-45,fly');
  viewer.camera.position.z = 42;
  const walk = cameraPlace(viewer, 'walk');
  await storePlace(here, walk, place);
  assert.equal(address(await readPlace(here)), '#13,-42,3.8,270,-45');
  await storePlace(here, null, walk);
  assert.equal(await readPlace(here), null);
});

test('a low gliding view reopens hovering, even when rounding takes it down to 4 m', () => {
  for (const height of [3.3, 4, 4.04]) {
    const view = [200, 100, height, 0, 0];
    const hash = address({ view, mode: 'fly' });
    const rounded = Math.min(height, 4);
    assert.equal(hash, `#200,-100,${rounded},0,0,fly`);
    assert.deepEqual(parseAddress(hash), { view: [200, 100, rounded, 0, 0], mode: 'fly' });
    assert.equal(address(parseAddress(hash)), hash);
  }
  assert.equal(parseAddress('#200,-100,4,0,0').mode, 'walk');
  assert.equal(parseAddress('#200,-100,4,0,0,other').mode, 'walk');
  assert.equal(parseAddress('#200,-100,4.1,0,0').mode, 'fly');
  assert.equal(address({ view: [200, 100, 4.1, 0, 0], mode: 'fly' }), '#200,-100,4.1,0,0');
  assert.equal(parseAddress('#200,-100,3.3,0'), null);
  assert.equal(parseAddress('#200,-100,3.3,bad,0,fly'), null);
});

test('simultaneous saves cannot both claim an empty bookmark', async () => {
  const here = database();
  const first = { view: [10, 20, 3, 45, 0], mode: 'walk' };
  const second = { view: [20, 30, 4, 10, 0], mode: 'walk' };
  const results = await Promise.all([storePlace(here, first), storePlace(here, second)]);
  assert.deepEqual(results, [true, false]);
  assert.deepEqual(await readPlace(here), first);
});

test('a failed transaction never reports a successful save', async () => {
  const error = new Error('storage unavailable');
  const db = { transaction() {
    const tx = { error, objectStore: () => ({ get: () => ({}) }) };
    queueMicrotask(() => tx.onabort());
    return tx;
  } };
  await assert.rejects(storePlace(db, null), error);
});

test('a stale Places dialog cannot save over, replace or remove another tab’s bookmark', async () => {
  const here = database();
  const empty = await readPlace(here);
  const first = { view: [10.1, 20, 3, 45, 0], mode: 'walk' };
  const second = { view: [10.2, 20, 3, 45, 0], mode: 'walk' };
  await storePlace(here, first, empty);
  await storePlace(here, second, empty);
  assert.deepEqual(await readPlace(here), first);

  const shown = await readPlace(here);
  assert.equal(address(first), address(second)); // the displayed link rounds away this move
  assert.equal(await storePlace(here, second, shown), true);
  assert.equal(await storePlace(here, null, shown), false);
  assert.deepEqual(await readPlace(here), second);

  const flying = { ...second, mode: 'fly' };
  assert.equal(await storePlace(here, flying, second), true);
  assert.equal(await storePlace(here, first, second), false);
  assert.deepEqual(await readPlace(here), flying);
  assert.equal(await storePlace(here, null, flying), true);
  assert.equal(await storePlace(here, first, flying), false);
  assert.equal(await readPlace(here), null);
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
    assert.equal(legacyPlace({ getItem: () => data }), null);
  }
});

function placeDialog() {
  const db = database();
  const button = () => ({ focus() {} });
  const ui = { dialog: { open: true, close() { this.open = false; } }, save: button(), remove: button(), go: button(), status: {} };
  const camera = { x: 10, mode: 'walk' };
  const current = () => ({ view: [camera.x, 0, 1.7, 0, 0], mode: camera.mode });
  const visits = [];
  const act = placeActions(ui, current, place => visits.push(place), () => db);
  return { ...ui, act, camera, visits, db };
}

test('Save captures the view and mode before the tour advances during the read', async () => {
  const { act, save, camera, db } = placeDialog();
  await act();
  const saving = act(save);
  camera.x = 40;
  camera.mode = 'fly';
  await saving;
  assert.deepEqual(await readPlace(db), { view: [10, 0, 1.7, 0, 0], mode: 'walk' });
});

test('reopening Places refreshes the slot and cancels a delayed Visit', async () => {
  const { act, save, go, dialog, visits, db } = placeDialog();
  await act();
  await act(save);
  const shown = await readPlace(db);
  const visiting = act(go);
  dialog.close();
  dialog.open = true;
  const reopened = act();
  await Promise.all([visiting, reopened]);
  assert.equal(dialog.open, true);
  assert.deepEqual(visits, []);
  assert.equal(go.disabled, false);
  dialog.close();
  const changing = storePlace(db, null, shown);
  dialog.open = true;
  await Promise.all([changing, act()]);
  assert.equal(go.hidden, true);
  assert.equal(save.textContent, 'Save this view');
});
