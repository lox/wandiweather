import assert from 'node:assert/strict';
import test from 'node:test';
import { THREE } from '../../internal/valley/web/js/gpu.js';
import { Thermals } from '../../internal/valley/web/js/thermals.js';
import { Updrafts } from '../../internal/valley/web/js/updrafts.js';

const eye = new THREE.Vector3(0, 600, 0);
const ground = { at: () => 300 };

function air() {
  const source = { x: 220, y: 300, z: -450, strength: 3.4 };
  const field = Object.assign(Object.create(Thermals.prototype), {
    sources: [source], sites: [], wind: [3, 0.5], base: 1050, dem: ground,
  });
  return { thermals: field, wind: field.wind };
}

test('colour follows the wind-bent core, fades at cloud base and stops when the climb dies', () => {
  const weather = air();
  const field = weather.thermals, s = field.sources[0];
  const wisps = new Updrafts();
  wisps.update(eye, weather, ground);
  const { geometry } = wisps.mesh;
  const { core, shape } = geometry.attributes;
  assert.ok(wisps.mesh.visible && geometry.instanceCount > 2);
  for (let i = 0; i < geometry.instanceCount; i++) {
    const y = core.getY(i);
    const { x, z } = field.centre(s, y);
    assert.ok(Math.hypot(x - core.getX(i), z - core.getZ(i)) < 0.001);
    assert.ok(y - shape.getW(i) >= s.y && y + shape.getW(i) <= field.base);
    assert.ok(Math.abs(core.getW(i) - field.lift(x, y, z)) < 0.001);
  }
  s.strength = 1;
  wisps.update(eye, weather, ground);
  assert.equal(wisps.mesh.visible, false, 'no hint when the wing sinks at trim');
  assert.equal(geometry.instanceCount, 0);
  s.strength = 4;
  wisps.update(new THREE.Vector3(10000, 300, 10000), weather, ground);
  assert.equal(wisps.mesh.visible, false);
  field.sources = [];
  wisps.update(eye, weather, ground);
  assert.equal(wisps.mesh.visible, false);
});

test('windward slopes show low wisps only while the wind can sustain a climb', () => {
  const weather = air();
  weather.thermals.sources = [];
  weather.thermals.sites = [{ x: 240, y: 300, z: -120, dx: 0.8, dz: 0 }];
  const dem = { at(x, z, slope) { slope[0] = 0.8; slope[1] = 0; return 300; } };
  const wisps = new Updrafts();
  wisps.update(eye, weather, dem);
  const { geometry, material } = wisps.mesh;
  assert.ok(wisps.mesh.visible && geometry.attributes.core.getY(0) < 450);
  assert.ok(material.transparent && material.depthTest && !material.depthWrite);
  assert.equal(material.blendSrcAlpha, THREE.ZeroFactor);
  assert.equal(material.blendDstAlpha, THREE.OneFactor, 'preserve scene lighting and motion tags');
  weather.wind = [-3, 0];
  wisps.update(eye, weather, dem);
  assert.equal(wisps.mesh.visible, false);
});

test('thermal trails share the rising core and never mark ridge lift, even in still air', () => {
  const weather = air(), field = weather.thermals;
  const wisps = new Updrafts();
  const ridge = { x: 100, y: 300, z: -350 };
  const dem = { at(x, z, slope) {
    slope[0] = x === ridge.x ? 0.8 : 0;
    slope[1] = 0;
    return 300;
  } };
  field.sites = [ridge];
  wisps.update(eye, weather, dem);
  const { mesh, trails } = wisps;
  assert.ok(mesh.children.includes(trails), 'the same Glide visibility switch covers both');
  const g = trails.geometry;
  assert.ok(g.instanceCount > 0);
  assert.equal(g.instanceCount, mesh.geometry.instanceCount - 1, 'exclude the windward slope');
  assert.equal(g.attributes.core, mesh.geometry.attributes.core);
  assert.equal(g.attributes.shape, mesh.geometry.attributes.shape);
  assert.ok(trails.material.depthTest && !trails.material.depthWrite);
  assert.equal(trails.material.blendSrcAlpha, THREE.ZeroFactor);
  assert.equal(trails.material.blendDstAlpha, THREE.OneFactor);
  weather.wind = field.wind = [0, 0];
  wisps.update(eye, weather, dem);
  assert.ok(g.instanceCount > 0 && g.instanceCount === mesh.geometry.instanceCount);
  field.base = 330;
  wisps.update(eye, weather, dem);
  assert.equal(g.instanceCount, 0, 'no usable air below cloud base');
  weather.wind = field.wind = [3, 0];
  field.base = 1050;
  field.sources[0].strength = 0.9;
  wisps.update(eye, weather, dem);
  assert.equal(mesh.geometry.instanceCount, 1, 'keep the low ridge wisp');
  assert.equal(g.instanceCount, 0, 'no thermal trails left');
});
