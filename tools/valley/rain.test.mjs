import assert from 'node:assert/strict';
import test from 'node:test';
import { frame } from '../../internal/valley/web/js/frame.js';
import { Habitat } from '../../internal/valley/web/js/habitat.js';
import { Rain } from '../../internal/valley/web/js/rain.js';

test('drizzle submits fewer streaks than a downpour, with none when dry', () => {
  const rain = new Rain();
  const count = rate => {
    rain.set(rate);
    return rain.mesh.geometry.instanceCount;
  };
  const shower = count(2), downpour = count(13);
  assert.equal(count(0), 0);
  assert.equal(count(0.02), 0);
  assert.ok(count(0.1) > 0 && count(0.1) < shower && shower < downpour);
  assert.equal(count(2), shower, 'the same drops return after a change of weather');
});

test('streaks stop at a sloping veranda while rain falls just outside and above it', () => {
  const rain = new Rain(new Habitat({
    current: { water: { data: [], index: [] } },
    verandas: [124, 24, -4, 132, 24, -4, 132, 26, 0, 124, 26, 0],
    roofs: [124, 27, -4, 127, 27, -4, 124, 27, -1, 124, 27, -1],
    footprints: [138, -2, 6, 1, Math.PI / 2, 25],
  }));
  rain.set(13);
  const gpu = { setRenderTarget() {}, render() {} };
  const draw = (x, z) => {
    frame.uCamera.value.set(x, 22, z);
    rain.draw(gpu, { width: 640, height: 360 }, null, 300);
  };
  const { uRoofGrid, uRoof } = rain.mesh.material.uniforms;
  const height = (x, z) => {
    const grid = uRoofGrid.value;
    if (!grid.z) return 0;
    const { width, data } = uRoof.value.image;
    const cell = d => Math.floor((0.5 + d * grid.z) * width);
    return data[cell(x - grid.x) + width * cell(z - grid.y)];
  };
  draw(125, -2);
  const pitch = height(128, -2);
  assert.ok(Math.abs(pitch - 25) < 0.05, 'midway between 24 and 26 m');
  assert.equal(height(125, -3), 27, 'highest overlapping face catches the drop');
  assert.ok(height(126, -2) < 26, 'outside the triangular face');
  assert.ok(height(128, -3.9) >= 24);
  assert.equal(height(128, -4.1), 0, 'rain continues past the eave');
  assert.equal(height(138, 2), 25, 'rotated main roof');
  assert.equal(height(140, -2), 0);
  const version = uRoof.value.version;
  draw(125, -2);
  assert.equal(uRoof.value.version, version, 'no texture upload while looking around');
  draw(136, -6);
  assert.equal(height(128, -2), pitch, 'walking past a tile edge keeps the roof in place');
  draw(-700, 300);
  assert.equal(height(-700, 300), 0, 'no stale roof after flying into open country');
});
