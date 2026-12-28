import assert from 'node:assert/strict';
import test from 'node:test';
import { FlightSound, WingLoad, passingWing } from '../../internal/valley/web/js/flight-sound.js';
import { BANK, Paraglider } from '../../internal/valley/web/js/paraglider.js';
import { Thermals } from '../../internal/valley/web/js/thermals.js';

const pilot = (fields = {}) => ({ x: 0, y: 100, z: 0, height: 100, heading: 0, bank: 0, speed: 10, lift: 0, ...fields });
const viewer = { camera: { position: { x: 0, y: 101, z: 0 } }, yaw: 0, pitch: 0 };
function cruise(p, distance = 1.2) {
  return new WingLoad(p).sample(p, distance, 0.04);
}

test('air rushing by and the hiss of the lines follow airspeed and camera distance', () => {
  const slow = cruise(pilot({ speed: 6 })), trim = cruise(pilot()), fast = cruise(pilot({ speed: 14 }));
  assert.ok(slow.air < trim.air && trim.air < fast.air);
  assert.ok(slow.hiss < trim.hiss && trim.hiss < fast.hiss);
  assert.ok(slow.lineHz < trim.lineHz && trim.lineHz < fast.lineHz);
  assert.deepEqual(cruise(pilot({ x: 120, z: -500 })), trim);
  const chase = cruise(pilot(), 24);
  assert.ok(chase.air < trim.air * 0.5 && chase.gear < trim.gear * 0.3);
  assert.ok(chase.fabric > 0 && chase.fabric < trim.fabric);
});

test('the outside ear catches the turn and the harness loads when changing bank', () => {
  const right = new WingLoad(pilot()).sample(pilot({ bank: BANK }), 1, 0.04);
  const left = new WingLoad(pilot()).sample(pilot({ bank: -BANK }), 1, 0.04);
  assert.ok(right.pan < 0 && left.pan === -right.pan);
  assert.ok(right.shift > 0 && left.shift > 0);
  const steady = cruise(pilot({ bank: BANK }));
  assert.equal(steady.shift, 0);
  assert.ok(steady.lineHz > cruise(pilot()).lineHz);
});

test('the wing reacts to both edges of a thermal and settles inside steady lift at different frame rates', () => {
  for (const hz of [10, 30, 60]) {
    const p = pilot(), wing = new WingLoad(p);
    const calm = wing.sample(p, 1, 1 / hz);
    p.lift = 3;
    const entry = wing.sample(p, 1, 1 / hz);
    assert.ok(entry.buffet > 0.5 && entry.fabric > calm.fabric);
    let held;
    for (let i = 0; i < 4 * hz; i++) held = wing.sample(p, 1, 1 / hz);
    assert.ok(held.buffet < 0.05);
    p.lift = -0.4;
    assert.ok(wing.sample(p, 1, 1 / hz).buffet > 0.5);
  }
});

test('nearby wings cross the listener in three dimensions and fall out of earshot', () => {
  const left = passingWing(viewer, pilot({ x: -23 }));
  const near = passingWing(viewer, pilot({ x: 4 }));
  const right = passingWing(viewer, pilot({ x: 23 }));
  assert.ok(left.pan < 0 && right.pan > 0);
  assert.ok(near.amount > left.amount && near.amount > right.amount);
  assert.equal(passingWing(viewer, pilot({ y: 300 })), null);
  assert.equal(passingWing(viewer, pilot({ z: -300 })), null);
});

test('a pass has a pitch shift and close fabric, then releases both sources even if the pilot disappears', () => {
  const param = () => ({ setTargetAtTime(value) { this.value = value; } });
  const connect = next => next;
  const ctx = {
    currentTime: 0,
    createBufferSource: () => ({ connect, playbackRate: param(), start() {}, stop(time) { this.end = time; } }),
    createGain: () => ({ connect, gain: param() }),
    createStereoPanner: () => ({ connect, pan: param() }),
    createBiquadFilter: () => ({ connect, frequency: param(), Q: {} }),
  };
  const recordings = new Map(['slipstream', 'ripstop'].map(name => [name, { buffer: name, loop: { start: 1, end: 8 } }]));
  const mix = new FlightSound(ctx, {}, recordings);
  const wing = { p: pilot({ x: -45 }) };
  const tick = () => {
    ctx.currentTime += 0.1;
    mix.update(viewer, { pilot: null }, [wing]);
  };
  tick();
  assert.equal(mix.loops.size, 1);
  const [air] = mix.loops.values();
  const normal = air.source.playbackRate.value;
  for (let i = 0; i < 35; i++) {
    wing.p.x++;
    tick();
  }
  assert.ok(air.source.playbackRate.value > normal && air.pan.pan.value < 0);
  assert.deepEqual([...mix.loops.values()].map(v => v.source.buffer), ['slipstream', 'ripstop']);
  for (let i = 0; i < 20; i++) {
    wing.p.x++;
    tick();
  }
  assert.ok(air.source.playbackRate.value < normal && air.pan.pan.value > 0);
  const sources = [...mix.loops.values()];
  wing.p = null;
  tick();
  assert.equal(mix.loops.size, 0);
  assert.ok(sources.every(v => v.level.gain.value === 0 && v.source.end > ctx.currentTime));
});

function listen(loaded = ['paddock', 'billow']) {
  const ctx = { currentTime: 0 };
  const mix = new FlightSound(ctx, null, new Map(loaded.map(name => [name, {}])));
  const cues = [];
  mix.shot = name => cues.push(name);
  mix.loop = () => {};
  const scene = { ...viewer, dem: { at: () => 0 }, ground: { paint: { lift: () => 0 } },
    current: { water: { data: [], index: [] } } };
  const explorer = { mode: 'glide', pilot: null, glideView: { elapsed: 0 } };
  function tick() {
    ctx.currentTime += 0.05;
    mix.update(scene, explorer, []);
    explorer.glideView.elapsed += 0.05;
  }
  return { cues, explorer, tick, mix };
}

test('an actual glide through a thermal flutters once on each edge, then a speed bar input loads the harness', () => {
  const { explorer, tick, cues } = listen();
  const wind = [0, 0];
  const thermals = Object.assign(Object.create(Thermals.prototype), {
    wind, base: 1500, sources: [{ x: 0, y: 0, z: 0, strength: 3.5 }],
  });
  const p = explorer.pilot = new Paraglider({
    viewer: { dem: { at: () => 0 } }, floor: () => 0,
  }, { x: 0, y: 200, z: 180, heading: 0 });
  explorer.glideView.elapsed = 1;
  tick();
  for (const bar of [0, 0, 1]) {
    for (let i = 0; i < 360; i++) {
      p.fly(0.05, 0, bar, { wind, thermals });
      tick();
    }
    assert.deepEqual(cues.splice(0), [bar ? 'webbing' : 'ripstop']);
  }
});

const groundStart = { x: 0, y: 1.7, z: 0, height: 1.7 };

test('launch clips can finish decoding separately during deployment, never later in flight', () => {
  const { explorer, mix, tick, cues } = listen([]);
  explorer.pilot = pilot({ ...groundStart, groundStart });
  explorer.launch = { elapsed: 0.05 };
  tick();
  assert.deepEqual(cues, []);
  mix.recordings.set('billow', {});
  tick();
  mix.recordings.set('paddock', {});
  tick();
  tick();
  assert.deepEqual(cues, ['billow', 'paddock', 'paddock']);
  mix.recordings.clear();
  explorer.pilot = pilot();
  tick();
  explorer.glideView.elapsed = 1;
  mix.recordings.set('billow', {});
  tick();
  assert.equal(cues.length, 3);
});

test('a running start and genuine touchdown get steps, opening in midair and leaving with Fly do not', () => {
  const { cues, explorer, tick } = listen();
  tick();
  explorer.pilot = pilot({ ...groundStart, groundStart });
  explorer.launch = { elapsed: 0.05 };
  tick();
  assert.equal(cues.filter(n => n === 'billow').length, 1);
  assert.ok(cues.includes('paddock'));
  cues.length = 0;
  explorer.launch = null;
  explorer.pilot = null;
  tick();
  assert.deepEqual(cues, []);
  explorer.pilot = pilot();
  tick();
  assert.ok(cues.includes('billow'));
  assert.ok(!cues.includes('paddock'));
  cues.length = 0;
  Object.assign(explorer.pilot, { result: 'landed', y: 0, height: 0 });
  explorer.pilot = null;
  explorer.mode = 'walk';
  tick();
  tick();
  assert.equal(cues.filter(n => n === 'settle').length, 1);
  assert.ok(cues.filter(n => n === 'paddock').length >= 2);
});

test('landing sounds start on the first stride, at touchdown speed, and do not replay in Walk', () => {
  const { cues, explorer, tick } = listen();
  const air = { wind: [0, 0] };
  const p = explorer.pilot = new Paraglider({
    viewer: { dem: { at: () => 0 }, trees: { top: () => -Infinity } },
    floor: () => 0, bump() {},
  }, { x: 0, y: 0.04, z: 0, heading: 0 });
  explorer.glideView.elapsed = 3;
  tick();
  p.fly(0.05, 0, 0, air);
  assert.equal(p.result, 'landed');
  assert.equal(p.runOut(0.05, air), false);
  tick();
  assert.deepEqual(cues, ['paddock', 'paddock', 'paddock', 'paddock', 'settle']);
  cues.length = 0;
  for (let i = 0; i < 30; i++) {
    if (p.runOut(0.05, air)) {
      explorer.mode = 'walk';
      explorer.pilot = null;
    }
    tick();
  }
  assert.equal(explorer.mode, 'walk');
  assert.deepEqual(cues, []);
});

test('enabling sound in flight skips launch and a held turn does not repeat gear noises', () => {
  const { cues, explorer, tick } = listen();
  const p = explorer.pilot = pilot();
  explorer.glideView.elapsed = 20;
  tick();
  assert.deepEqual(cues, []);
  p.bank = BANK;
  for (let i = 0; i < 110; i++) tick();
  assert.equal(cues.filter(n => n === 'webbing').length, 1);
  p.lift = 3;
  tick();
  assert.ok(cues.includes('ripstop'));
  cues.length = 0;
  p.result = 'trees';
  explorer.pilot = null;
  tick();
  assert.ok(!cues.includes('paddock'));
});

test('leaving Walk for Fly fades and stops the queued landing sounds', () => {
  const { explorer, mix, tick } = listen();
  explorer.pilot = pilot();
  explorer.glideView.elapsed = 5;
  tick();
  const stopped = [];
  mix.shot = name => {
    const gain = { value: 1, cancelScheduledValues() {}, setValueAtTime() {}, linearRampToValueAtTime() {} };
    mix.shots.add({ level: { gain }, source: { stop: at => stopped.push({ name, at }) } });
  };
  Object.assign(explorer.pilot, { y: 0, height: 0, result: 'landed' });
  explorer.pilot = null;
  explorer.mode = 'walk';
  tick();
  tick();
  assert.equal(mix.shots.size, 5);
  assert.deepEqual(stopped, []);
  explorer.mode = 'fly';
  tick();
  assert.equal(mix.shots.size, 0);
  assert.deepEqual(stopped.map(s => s.name), ['paddock', 'paddock', 'paddock', 'paddock', 'settle']);
  assert.ok(stopped.every(s => s.at > mix.ctx.currentTime && s.at < mix.ctx.currentTime + 0.1));
});

test('switching to Fly before the next sound update skips the landing cues entirely', () => {
  const { explorer, cues, tick } = listen();
  explorer.pilot = pilot();
  explorer.glideView.elapsed = 5;
  tick();
  Object.assign(explorer.pilot, { y: 0, height: 0, result: 'landed' });
  explorer.pilot = null;
  explorer.mode = 'fly';
  tick();
  assert.deepEqual(cues, []);
});
