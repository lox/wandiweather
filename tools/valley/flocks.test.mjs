import assert from 'node:assert/strict';
import test from 'node:test';
import { Birds } from '../../internal/valley/web/js/birds.js';

const field = { galah: [75, -295], ganggang: [-235, -1225], sulphur: [105, -2255], yellowtail: [105, -3435] };
const clear = { wind: [0, 0], speed: 0, gust: 2, rain: 0, temp: 20 };

function paddock(species, options, cover = 1) {
  const [x, z] = field[species];
  const eye = { x, y: 1.7, z };
  const trees = {
    tiles: [1], shapes: [{ height: 12, perches: [[1, 3, 0, 0.06], [-2, 4, 0, 0.04], [0, 5, -2, 0.04]] }],
    around(cx, cz, r, visit) {
      if (!this.tiles.length) return;
      const tree = { x: x + 45, y: 0, height: 12, turn: 0, wide: 1, hash: 0.4, shape: 0 };
      for (let i = -5; i <= 5; i++) {
        tree.z = z + i * 4;
        if (Math.abs(cx - tree.x) < r && Math.abs(cz - tree.z) < r) visit(tree);
      }
    },
  };
  const viewer = { camera: { position: eye }, dem: { at: () => 0 }, trees };
  const birds = new Birds(viewer, { cover: () => cover, posts: () => [] }, options);
  const tick = (env = {}) => birds.update(0.05, { sun: { altitude: 24 }, weather: clear, month: 2, reaches: [], ...env });
  return { eye, trees, birds, tick };
}

test('gang-gangs share a gum as a pair and leave the residents their own branches', () => {
  const { eye, trees, birds, tick } = paddock('ganggang');
  trees.tiles.length = 0;
  tick();
  assert.deepEqual(birds.cockatoos, []);
  trees.tiles.push(1);
  tick();
  const pair = birds.cockatoos;
  assert.deepEqual(pair.map(b => b.female), [false, true]);
  for (const b of pair) {
    assert.equal(b.species, 'ganggang');
    assert.equal(b.site.tree.height, 12);
    for (const resident of birds.flock) {
      assert.notDeepEqual(resident.site, b.site);
      assert.notDeepEqual(resident.other, b.site);
    }
  }
  eye.x += 32;
  tick();
  assert.equal(birds.cockatoos[0], pair[0]);
  assert.ok(birds.singer('ganggang'));
  tick({ sun: { altitude: -12 } });
  assert.equal(birds.singer('ganggang'), undefined);
});

test('galahs forage on pasture and skip bare ground', () => {
  const { birds, tick } = paddock('galah');
  let feeding = false;
  for (let i = 0; i < 60; i++) {
    tick();
    feeding ||= birds.cockatoos.some(b => b.site.grass && b.y === 0 && b.peck > 0.8);
  }
  assert.ok(feeding);
  const bare = paddock('galah', {}, 0);
  bare.tick();
  assert.ok(bare.birds.cockatoos.every(b => b.site.tree));
});

test('a close approach starts one staggered, audible departure and all thirty land on their own sites', () => {
  const { birds, eye, tick } = paddock('sulphur');
  tick();
  const flock = birds.cockatoos;
  assert.equal(flock.length, 30);
  assert.ok(flock.some(b => b.site.tree) && flock.some(b => b.site.grass));
  const first = flock[0];
  eye.x = first.x;
  eye.y = first.y;
  eye.z = first.z + 1;
  for (let i = 0; i < 80; i++) tick({ reduced: true });
  assert.equal(birds.takeoff, null);
  assert.ok(flock.every(b => b.spread === 0));
  let departures = 0, staggered = false, airborne = false, banked = false, singer;
  for (let i = 0; i < 560; i++) {
    const prev = flock.map(b => [b.x, b.y, b.z]);
    tick();
    if (birds.takeoff) {
      if (!singer) departures++;
      singer = birds.takeoff;
      assert.equal(birds.singer('sulphur'), singer);
      assert.ok(singer.spread > 0);
    } else singer = null;
    if (i === 30) eye.x -= 25;
    const up = flock.filter(b => b.spread > 0.1);
    staggered ||= up.length > 0 && up.length < 30;
    airborne ||= flock.every(b => b.y > 12 && b.spread > 0.9);
    banked ||= flock.some(b => Math.abs(b.bank) > 0.25);
    for (const [j, b] of flock.entries()) {
      const [x, y, z] = prev[j];
      assert.ok(Math.hypot(b.x - x, b.y - y, b.z - z) < 1.5);
      assert.ok(b.y >= 0 && Number.isFinite(b.heading + b.pitch + b.tail + b.stroke));
    }
  }
  assert.equal(departures, 1);
  assert.ok(staggered && airborne && banked);
  for (const b of flock) assert.deepEqual([b.x, b.y, b.z, b.spread], [b.site.x, b.site.y, b.site.z, 0]);
});

test('black cockatoos lift above the canopy for a low flyover and stop calling in a downpour', () => {
  const { birds, eye, tick } = paddock('yellowtail');
  eye.y = 36;
  for (let i = 0; i < 100; i++) tick();
  const b = birds.singer('yellowtail');
  assert.ok(b && b.y > 12 && b.spread > 0.9);
  tick({ weather: { ...clear, rain: 12 } });
  assert.equal(birds.takeoff, null);
  assert.equal(birds.singer('yellowtail'), undefined);
});

test('the takeoff preview waits for the observer and the moving flock banks into its turn', () => {
  const { birds, eye, tick } = paddock('sulphur', { preview: 'flock' });
  eye.y = 23;
  for (let i = 0; i < 40; i++) tick();
  assert.equal(birds.takeoff, null);
  for (let i = 0; i < 25; i++) tick();
  const b = birds.takeoff;
  assert.ok(b);
  for (let i = 0; i < 170; i++) tick();
  const before = b.heading;
  tick();
  assert.ok(Math.sin(b.heading - before) * b.bank > 0 && Math.abs(b.bank) > 0.3);
});

test('a resting bird portrait stays put through a cycle and the crest can fold between calls', () => {
  const { birds, eye, tick } = paddock('sulphur', { preview: 'sulphur' });
  tick();
  const b = birds.cockatoos[0];
  eye.x = b.x + 2.5;
  eye.y = b.y;
  eye.z = b.z;
  let high = 0, low = 1;
  for (let i = 0; i < 1200; i++) {
    tick();
    assert.equal(b.spread, 0);
    high = Math.max(high, b.crest);
    if (i > 80) low = Math.min(low, b.crest);
  }
  assert.ok(high > 0.9 && low < 0.3);
});

test('the pasture stays cropped around feeding galahs and recovers when the layer is hidden', async () => {
  const { Wildlife } = await import('../../internal/valley/web/js/wildlife.js');
  const { THREE } = await import('../../internal/valley/web/js/gpu.js');
  const { birds } = paddock('galah');
  const viewer = { ...birds.viewer, scene: new THREE.Scene(), time: Date.UTC(2026, 11, 27),
    habitat: { ...birds.habitat, reaches: () => [] } };
  const w = new Wildlife(viewer, {});
  const draw = wildlife => w.update(0.05, { altitude: 30 }, { ...clear, wildlife }, true);
  draw(true);
  const patch = w.grazing.uForage.value;
  assert.equal(patch.z, 1);
  for (const b of w.birds.cockatoos) {
    if (b.site.grass) assert.ok(Math.hypot(b.x - patch.x, b.z - patch.y) < 10);
  }
  draw(false);
  assert.equal(patch.z, 0);
});

test('a tight flock passing a grazing mob fits the shared wildlife buffers', async () => {
  const { Wildlife } = await import('../../internal/valley/web/js/wildlife.js');
  const { THREE } = await import('../../internal/valley/web/js/gpu.js');
  const { birds, tick } = paddock('sulphur');
  tick();
  const camera = new THREE.PerspectiveCamera(68, 1.5);
  const w = new Wildlife({ ...birds.viewer, camera, scene: new THREE.Scene(), pitch: 0, yaw: 0 }, {});
  w.birds.cockatoos = birds.cockatoos;
  for (const [i, b] of birds.cockatoos.entries()) {
    Object.assign(b, { x: i % 5 - 2, y: 0, z: -4 - Math.floor(i / 5) });
    b.distance = Math.hypot(b.x, b.z);
  }
  const { skin, bodies, sheets } = w.batch;
  // Reserve five close kangaroos and room for the other birds and insects.
  skin.used = 17000;
  bodies.used = 475 * bodies.buffer.stride;
  sheets.used = 200 * sheets.buffer.stride;
  w.drawBirds();
  assert.ok(skin.used > 21000 && skin.used < skin.vertices.count - 100);
  assert.ok(bodies.used < bodies.buffer.array.length && sheets.used < sheets.buffer.array.length);
});

test('the birds blink independently and ease off their branches without spinning on return', () => {
  const { birds, tick } = paddock('sulphur', { preview: 'flock' });
  let blink = false, firstSpeed, yaw = 0;
  tick();
  const flock = birds.cockatoos;
  for (let i = 0; i < 510; i++) {
    const prev = flock.map(b => [b.x, b.y, b.z, b.heading]);
    tick();
    blink ||= flock.some(b => b.blink > 0.7) && flock.some(b => b.blink === 0);
    for (const [j, b] of flock.entries()) {
      const [x, y, z, h] = prev[j];
      if (b.spread && !firstSpeed) firstSpeed = Math.hypot(b.x - x, b.y - y, b.z - z) / 0.05;
      const turn = b.heading - h;
      yaw = Math.max(yaw, Math.abs(Math.atan2(Math.sin(turn), Math.cos(turn))));
    }
  }
  assert.ok(firstSpeed > 0 && firstSpeed < 5, 'speed leaving perch ' + firstSpeed);
  assert.ok(yaw < 0.68, 'turn in one frame ' + yaw);
  assert.ok(blink);
});

test('a late neighbouring tree tile can complete a roost without distant planting resetting it', () => {
  const { birds, trees, tick } = paddock('ganggang');
  const around = trees.around;
  trees.around = function (cx, cz, r, visit) {
    around.call(this, cx, cz, r, t => { if (t.z === -1209 || this.near) visit(t); });
  };
  tick();
  assert.equal(birds.cockatoos.length, 2);
  const original = birds.cockatoos[0];
  trees.tiles.push({ x: 500, z: 500 });
  tick();
  assert.equal(birds.cockatoos[0], original);
  trees.near = true;
  trees.tiles.push({ x: -256, z: -1280 });
  tick();
  assert.notEqual(birds.cockatoos[0].site.tree.z, original.site.tree.z);
  assert.equal(birds.cockatoos.length, 2);
});

test('a second twig against a resident would put the two birds on top of each other', () => {
  const { trees, birds, tick } = paddock('ganggang');
  trees.shapes[0].perches = [[1, 3, 0, 0.05], [1.05, 3, 0, 0.05]];
  tick();
  for (const b of birds.cockatoos) {
    for (const local of birds.flock) for (const p of [local.site, local.other]) {
      if (p) assert.ok(Math.hypot(b.x - p.x, b.y - p.y, b.z - p.z) > 0.35);
    }
  }
});

test('reduced motion immediately grounds an airborne flock, even during a downpour', () => {
  const { birds, tick, eye } = paddock('yellowtail');
  eye.y = 34;
  for (let i = 0; i < 80; i++) tick();
  const flock = birds.cockatoos;
  assert.ok(flock.some(b => b.spread));
  tick({ weather: { ...clear, rain: 10 }, reduced: true });
  assert.ok(birds.active, 'perched birds stay visible in a downpour');
  assert.equal(birds.singer('yellowtail'), undefined);
  assert.equal(birds.takeoff, null);
  assert.ok(flock.every(b => !b.bank && !b.spread && !b.stroke && !b.pitch && b.y === b.site.y));
  tick({ reduced: true });
  assert.ok(flock.every(b => !b.spread));
});

test('a shower mid-takeoff lets flying birds land but keeps the rest on their branches', () => {
  const { birds, eye, tick } = paddock('sulphur');
  eye.y = 26;
  for (let i = 0; i < 11; i++) tick();
  const up = birds.cockatoos.filter(b => b.spread);
  assert.ok(up.length > 0 && up.length < 30);
  for (let i = 0; i < 540; i++) {
    tick({ weather: { ...clear, rain: 4 } });
    assert.ok(birds.active && !birds.takeoff);
    assert.ok(birds.cockatoos.every(b => !b.spread || up.includes(b)));
  }
  assert.ok(birds.cockatoos.every(b => !b.spread && b.y === b.site.y));
});

test('feeding galahs take alternating steps and stay in their own patch', () => {
  const { birds, tick } = paddock('galah');
  tick();
  const feeding = birds.cockatoos.filter(b => b.site.grass);
  const initial = feeding.map(b => ({ x: b.x, z: b.z }));
  let left = false, right = false;
  for (let i = 0; i < 300; i++) {
    tick();
    for (const [j, b] of feeding.entries()) {
      const d = Math.hypot(initial[j].x - b.x, initial[j].z - b.z);
      assert.ok(d <= 0.45);
      if (d > 0.1) {
        left ||= b.step > 0.5;
        right ||= b.step < -0.5;
      }
    }
  }
  assert.ok(left && right);
});
