import assert from 'node:assert/strict';
import test from 'node:test';
import { THREE } from '../../internal/valley/web/js/gpu.js';
import { drawBird } from '../../internal/valley/web/js/plumage.js';
import { Post } from '../../internal/valley/web/js/post.js';
import { Wildlife } from '../../internal/valley/web/js/wildlife.js';

function wildlife() {
  const viewer = {
    scene: new THREE.Scene(), camera: new THREE.PerspectiveCamera(62, 1.5), size: new THREE.Vector2(1620, 1080),
    pitch: 0, yaw: 0, time: Date.UTC(2026, 11, 27), dem: { at: () => 0 }, trees: { tiles: [], around() {} },
    habitat: { posts: () => [], reaches: () => [], cover: () => 1 },
  };
  return new Wildlife(viewer, {});
}

test('a long lens and a larger render target resolve finer feathers without moving the singer', () => {
  for (const species of ['sulphur', 'kookaburra']) {
    const w = wildlife();
    const b = { species, scale: 1, x: 0, y: 0, z: -18, distance: 18 };
    w.birds.active = true;
    (species === 'sulphur' ? w.birds.cockatoos : w.birds.flock).push(b);
    function draw(fov, height) {
      w.viewer.camera.fov = fov;
      w.viewer.size.y = height;
      w.drawBirds();
      const count = w.batch.skin.used;
      w.batch.flush();
      assert.equal(b.distance, 18);
      assert.equal(w.birds.singer(species), b);
      assert.equal(w.focus(species), 0, 'the subject remains outside portrait focus range');
      return count;
    }
    const normal = draw(62, 1080);
    assert.ok(normal > draw(62, 540));
    assert.ok(draw(12, 1080) > normal && w.batch.pelt.visible);
    assert.equal(draw(62, 2160), draw(12, 1080));
  }
});

test('a zoomed flock spends its four finest meshes on the largest projected birds', () => {
  const w = wildlife();
  w.viewer.camera.fov = 8;
  const flock = Array.from({ length: 30 }, (_, i) => ({
    species: 'sulphur', scale: i < 4 ? 0.94 : 1.05, distance: 18 + i / 10,
    x: 0, y: 0, z: -18 - i / 10, spread: 1,
  }));
  w.birds.cockatoos = flock.slice();
  const { skin, bodies, sheets } = w.batch;
  skin.used = 17000;
  bodies.used = 475 * bodies.buffer.stride;
  sheets.used = 200 * sheets.buffer.stride;
  w.drawBirds();
  assert.deepEqual(w.visibleBirds.slice(0, 4), flock.slice(4, 8));
  assert.deepEqual(w.birds.cockatoos, flock, 'preserve departure order');
  assert.ok(skin.used < skin.vertices.count && bodies.used < bodies.buffer.array.length);
  assert.ok(sheets.used < sheets.buffer.array.length);
  assert.equal(sheets.used / sheets.buffer.stride - 200, 4 * 48 + 6 * 20 + 20 * 16);
});

test('zooming onto the mob adds guard hairs but leaves distant grass undisturbed', () => {
  const w = wildlife();
  w.viewer.camera.position.set(75, 1.5, -355);
  const draw = fov => {
    w.viewer.camera.fov = fov;
    w.update(0, { altitude: 5 }, { rain: 0, gust: 3, wind: [0, 0], speed: 0, temp: 19 }, true);
    assert.equal(w.grazing.uGrazerCount.value, 0);
    return w.batch.kangarooCount;
  };
  const far = draw(62);
  assert.ok(far && !w.batch.pelt.visible);
  assert.ok(draw(12) > far && w.batch.pelt.visible);
});

test('the temporal pass discards old animal colour only after the silhouette moves off a pixel', () => {
  const { fragmentShader } = new Post().temporal;
  assert.match(fragmentShader, /bool moving = tracked \|\| soaring;/);
  assert.match(fragmentShader, /float cloud = moving \? -2\.0/);
  assert.match(fragmentShader, /if \(!moving && recentCloud < -1\.5\) k = 1\.0;/);
});

test('crowding a full flock and grazing mob retains complete resident birds on a long lens', () => {
  const w = wildlife();
  w.viewer.camera.fov = 12;
  w.viewer.size.y = 2160;
  const { skin, bodies, sheets } = w.batch;
  // Five kangaroos including a pouch joey, plus insects and falling leaves.
  skin.used = 12600;
  bodies.used = 400 * bodies.buffer.stride;
  sheets.used = 120 * sheets.buffer.stride;
  const bird = (species, i) => ({ species, scale: 1, x: 0, y: 0, z: -i, distance: i });
  w.birds.cockatoos = Array.from({ length: 30 }, (_, i) => ({ ...bird('sulphur', i + 1), spread: 1 }));
  w.birds.flock = Array.from({ length: 7 }, (_, i) => bird('kookaburra', 8 - i));
  w.birds.flock.push(bird('rosella', 9), bird('rosella', 10));
  w.drawBirds();
  // Inspect vertices unique to the residents, leaving cockatoos out of the count.
  const { coat, position } = skin.mesh.geometry.attributes;
  const residents = new Map();
  for (let i = 12600; i < skin.used; i++) {
    if (coat.getW(i) < 0) continue;
    const distance = Math.round(-position.getZ(i));
    residents.set(distance, (residents.get(distance) ?? 0) + 1);
  }
  assert.ok(skin.used < skin.vertices.count);
  assert.ok(bodies.used < bodies.buffer.array.length && sheets.used < sheets.buffer.array.length);
  // Compare each bird with a complete standalone mesh at one of the tiers.
  const reference = wildlife().batch;
  for (const b of w.birds.flock) {
    const complete = [0, 14, 32].some(distance => {
      drawBird(reference, b, distance);
      const count = reference.skin.used;
      reference.flush();
      return count === residents.get(b.distance);
    });
    assert.ok(complete, b.species);
  }
  assert.ok(residents.get(2) > residents.get(8));
});
