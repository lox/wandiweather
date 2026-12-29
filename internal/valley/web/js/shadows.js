// Shadows at three scales: ridges (a field of shadow heights over the whole
// map), clouds (a sheet of transmittance) and nearby objects (cascades).
import { HEADER, THREE, dataTexture, draw, pass, target, unbounded, uniform, vec2, vec3, vec4 } from './gpu.js';
import { HEIGHT_GLSL } from './dem.js';
import { EARTH_RADIUS } from './frame.js';
import { smoothstep } from './maths.js';

// For a point on the ground, the field holds how far its line of sight to the
// Sun is blocked: metres the blocking ridge rises above the ray (negative when
// clear) and how far away that ridge is, which sets the width of the penumbra.
const MID = { size: 768, cell: 80 };
const CORE_REACH = 7; // doublings of 10 m the fine field covers before the coarse one takes over

const MARCH = /* glsl */ `
uniform sampler2D uField, uCoarse;
uniform vec4 uGrid, uCoarseGrid; // x0, z0, cell, reach
uniform vec2 uToSun;
uniform float uTan, uStep;
uniform int uMode;
layout(location = 0) out vec4 o;
vec2 fieldAt(sampler2D t, vec4 grid, vec2 xz) {
  ivec2 top = textureSize(t, 0) - 1;
  vec2 p = clamp((xz - grid.xy) / grid.z - 0.5, vec2(0.0), vec2(top));
  ivec2 i = ivec2(p), j = min(i + 1, top);
  vec2 f = p - vec2(i);
  return mix(mix(texelFetch(t, i, 0).rg, texelFetch(t, ivec2(j.x, i.y), 0).rg, f.x),
             mix(texelFetch(t, ivec2(i.x, j.y), 0).rg, texelFetch(t, j, 0).rg, f.x), f.y);
}
vec2 carry(vec2 far, float d) {
  float t = far.y + d;
  return vec2(far.x - d * uTan - (t * t - far.y * far.y) * ${(1 / (2 * EARTH_RADIUS)).toExponential(6)}, t);
}
void main() {
  vec2 xz = uGrid.xy + gl_FragCoord.xy * uGrid.z;
  if (uMode == 0) { // first step towards the Sun
    vec2 q = xz + uToSun * uStep;
    o = vec4(carry(vec2(demHeight(q), 0.0), uStep), 0.0, 1.0);
    return;
  }
  vec2 best = texelFetch(uField, ivec2(gl_FragCoord.xy), 0).rg;
  if (uMode == 1) {
    vec2 q = carry(fieldAt(uField, uGrid, xz + uToSun * uStep), uStep);
    if (q.x > best.x) best = q;
  } else { // relative to the ground, with the coarse field standing in for distant ridges
    if (uMode == 3) {
      vec2 q = carry(fieldAt(uCoarse, uCoarseGrid, xz + uToSun * uStep), uStep);
      if (q.x > best.x) best = q;
    }
    if (uMode != 4) best.x = clamp(best.x - demHeight(xz), -600.0, 600.0);
    best.y = min(best.y, 6e4); // half floats end at 65504, and what lies past that is endless on some GPUs
  }
  o = vec4(best, 0.0, 1.0);
}`;

export class TerrainShadow {
  constructor(renderer, demUniforms) {
    this.renderer = renderer;
    const core = demUniforms.uCoreGrid.value;
    const mid = demUniforms.uMidGrid.value;
    const float = { type: THREE.FloatType, format: THREE.RGFormat, filter: THREE.NearestFilter };
    this.fine = { size: [1024, 1792], grid: vec4(core.x, core.y, 10, 0), ping: target(1024, 1792, float), pong: target(1024, 1792, float), out: target(1024, 1792, { format: THREE.RGFormat }) };
    this.coarse = { size: [MID.size, MID.size], grid: vec4(mid.x, mid.y, MID.cell, 0), ping: target(MID.size, MID.size, float), pong: target(MID.size, MID.size, float), out: target(MID.size, MID.size, { format: THREE.RGFormat }) };
    this.uniforms = {
      ...demUniforms,
      uField: uniform(null), uCoarse: uniform(null), uGrid: uniform(vec4()), uCoarseGrid: uniform(this.coarse.grid),
      uToSun: uniform(vec2()), uTan: uniform(0), uStep: uniform(0), uMode: uniform(0),
    };
    this.material = pass({ uniforms: this.uniforms, fragment: HEIGHT_GLSL + MARCH });
    this.high = target(MID.size, MID.size, { format: THREE.RGFormat });
    this.top = uniform(this.high.texture); // the same shadow as a height above the sea
    this.shared = {
      uShadeCore: uniform(this.fine.out.texture),
      uShadeMid: uniform(this.coarse.out.texture),
    };
    this.last = null;
  }

  run(level, mode, step, output) {
    const u = this.uniforms;
    u.uGrid.value = level.grid;
    u.uMode.value = mode;
    u.uStep.value = step;
    u.uField.value = level.ping.texture;
    draw(this.renderer, this.material, output || level.pong);
    if (!output) [level.ping, level.pong] = [level.pong, level.ping];
  }

  // Rebuilds the field when the light has moved noticeably.
  update(dir, tolerance = 0.0006) {
    if (this.last && Math.hypot(dir[0] - this.last[0], dir[1] - this.last[1], dir[2] - this.last[2]) < tolerance) return false;
    this.last = [...dir];
    const flat = Math.hypot(dir[0], dir[2]) || 1e-6;
    this.uniforms.uToSun.value.set(dir[0] / flat, dir[2] / flat);
    this.uniforms.uTan.value = Math.max(dir[1] / flat, -0.02);
    this.run(this.coarse, 0, MID.cell);
    for (let k = 0; k < 10; k++) this.run(this.coarse, 1, MID.cell * 2 ** k);
    this.run(this.coarse, 2, 0, this.coarse.out);
    this.run(this.coarse, 4, 0, this.high);
    this.run(this.fine, 0, 10);
    for (let k = 0; k < CORE_REACH; k++) this.run(this.fine, 1, 10 * 2 ** k);
    this.uniforms.uCoarse.value = this.coarse.ping.texture;
    this.run(this.fine, 3, 10 * 2 ** CORE_REACH, this.fine.out);
    this.uniforms.uCoarse.value = null;
    return true;
  }
}

export const RIDGE_VISIBILITY_GLSL = /* glsl */ `
float ridgeVisibility(vec2 blocker, float up) {
  float w = 0.05 + 0.0055 * blocker.y;
  return smoothstep(-w, w, up - blocker.x);
}
`;

const RIDGE_GLSL = RIDGE_VISIBILITY_GLSL + /* glsl */ `
uniform sampler2D uShadeCore, uShadeMid;
// Share of the Sun's disc that clears the terrain, from a point up metres above the ground.
float ridgeSun(vec2 xz, float up) {
  vec2 a = (xz - vec2(-5120.0, -7680.0)) / vec2(10240.0, 17920.0);
  vec2 edge = min(a, 1.0 - a);
  vec2 s = textureLod(uShadeMid, (xz - vec2(-30720.0, -29720.0)) / 61440.0, 0.0).rg;
  if (min(edge.x, edge.y) > 0.0) s = mix(s, textureLod(uShadeCore, a, 0.0).rg, smoothstep(0.0, 0.02, min(edge.x, edge.y)));
  return ridgeVisibility(s, up);
}
`;

const RADII = [26, 95, 340, 1250]; // metres around the view covered by each cascade
const TALLEST = 46; // metres, no tree in the survey is higher

function shadowTarget(size, reversed) {
  const rt = target(size, size, { depth: true, filter: THREE.NearestFilter, format: THREE.RedFormat, type: THREE.UnsignedByteType });
  const depth = rt.depthTexture = new THREE.DepthTexture(size, size, THREE.FloatType);
  depth.format = THREE.DepthFormat;
  depth.minFilter = depth.magFilter = THREE.LinearFilter;
  depth.compareFunction = reversed ? THREE.GreaterEqualCompare : THREE.LessEqualCompare;
  return rt;
}

// Shadows of trees and buildings: four depth maps of growing reach in one texture,
// each redrawn only when the view or the Sun has moved enough to matter.
export class NearShadows {
  constructor(renderer, size, reversed) {
    this.renderer = renderer;
    this.size = size;
    this.reversed = reversed;
    this.scene = new THREE.Scene();
    this.scene.matrixWorldAutoUpdate = false;
    this.camera = new THREE.Camera();
    this.camera.updateProjectionMatrix = () => {};
    this.rt = shadowTarget(size, reversed);
    // At night no map is drawn, but a shadow sampler must still find a depth texture or nothing draws at all.
    renderer.initRenderTarget(this.rt);
    this.cascades = RADII.map((radius, k) => ({ radius, k, matrix: new THREE.Matrix4(), centre: vec3(NaN, 0, 0), sun: vec3(), on: false }));
    this.toLight = { uToLight: uniform(new THREE.Matrix4()), uLightDepth: uniform(reversed ? vec2(-1, 1) : vec2(2, -1)) };
    this.shared = {
      uNear: uniform(this.rt.depthTexture),
      uNearMatrix: uniform(this.cascades.map((c) => c.matrix)),
      uNearOn: uniform(vec4()),
      uNearReach: uniform(0),
      uNearSign: uniform(reversed ? -1 : 1),
    };
    this.mob = new MobShadow(this);
    this.moving = new MovingShadow(this);
  }

  // Redraw the affected maps next time the casters change.
  forget(count = this.cascades.length) {
    for (let i = 0; i < count; i++) this.cascades[i].centre.x = NaN;
  }

  // cast(cascade) prepares the casters for one map and returns how many there are.
  update(eye, forward, ground, clearance, dir, cast, budget = 2) {
    const sun = vec3(...dir);
    const right = vec3().crossVectors(Math.abs(sun.y) > 0.99 ? vec3(1, 0, 0) : vec3(0, 1, 0), sun).normalize();
    const up = vec3().crossVectors(sun, right);
    const ahead = vec3(forward.x, 0, forward.z);
    if (ahead.lengthSq() > 1e-6) ahead.normalize();
    let reach = 0;
    for (const c of this.cascades) {
      const { radius: r } = c;
      c.on = clearance < r * 1.6 && sun.y > 0.01;
      this.shared.uNearOn.value.setComponent(c.k, c.on ? 1 : 0);
      if (!c.on) {
        c.centre.x = NaN;
        continue;
      }
      reach = Math.max(reach, r * 1.4);
      const want = eye.clone().addScaledVector(ahead, r * 0.6);
      want.y = ground(want.x, want.z);
      const stale = !(c.centre.distanceTo(want) < r * 0.12) || c.sun.distanceTo(sun) > 0.0012;
      if (!stale || (budget <= 0 && !Number.isNaN(c.centre.x))) continue;
      budget--;
      const texel = (4 * r) / this.size;
      // Moving in whole texels keeps edges still.
      const a = Math.round(want.dot(right) / texel) * texel;
      const b = Math.round(want.dot(up) / texel) * texel;
      const back = Math.min(TALLEST / Math.max(sun.y, 0.05), 700) + r;
      const front = r * 1.3 + 30;
      const d = want.dot(sun);
      c.centre.copy(want);
      c.sun.copy(sun);
      c.right = right;
      c.up = up;
      c.a = a;
      c.b = b;
      const s = 0.5 / r;
      const t = -1 / (back + front);
      // World to the unit cube: across, up, and depth from the Sun's side.
      c.matrix.set(
        right.x * s, right.y * s, right.z * s, 0.5 - a * s,
        up.x * s, up.y * s, up.z * s, 0.5 - b * s,
        sun.x * t, sun.y * t, sun.z * t, -(d + back) * t,
        0, 0, 0, 1,
      );
      this.toLight.uToLight.value.copy(c.matrix);
      cast(c);
      const tile = this.size / 2;
      this.rt.viewport.set((c.k & 1) * tile, (c.k >> 1) * tile, tile, tile);
      this.rt.scissor.copy(this.rt.viewport);
      this.rt.scissorTest = true;
      this.renderer.setRenderTarget(this.rt);
      this.renderer.clear(false, true, false);
      this.renderer.render(this.scene, this.camera);
    }
    this.shared.uNearReach.value = reach;
  }
}

// Vertex shaders of shadow casters end with this.
export const CAST_GLSL = /* glsl */ `
uniform mat4 uToLight;
uniform vec2 uLightDepth;
vec4 castPosition(vec3 world) {
  vec3 p = (uToLight * vec4(world, 1.0)).xyz;
  return vec4(p.xy * 2.0 - 1.0, clamp(p.z, 0.0, 1.0) * uLightDepth.x + uLightDepth.y, 1.0);
}
`;

// Snap the light projection to whole texels so the shadow stays still
// between steps. Leave room above the subject for a canopy and below it
// for a long run down a slope at sunset.
function drawShadow({ near, scene, rt }, matrix, centre, sun, span, depth) {
  const right = vec3().crossVectors(sun.y > 0.99 ? vec3(1, 0, 0) : vec3(0, 1, 0), sun).normalize();
  const up = vec3().crossVectors(sun, right);
  const snap = axis => Math.round(centre.dot(axis) * rt.width / span) / rt.width;
  matrix.set(
    right.x / span, right.y / span, right.z / span, 0.5 - snap(right),
    up.x / span, up.y / span, up.z / span, 0.5 - snap(up),
    -sun.x / depth, -sun.y / depth, -sun.z / depth, (centre.dot(sun) + 12) / depth,
    0, 0, 0, 1,
  );
  const { renderer, camera } = near;
  renderer.setRenderTarget(rt);
  renderer.clear(false, true, false);
  renderer.render(scene, camera);
}

// Grazing mobs are hundreds of metres apart. Fit one small moving map
// around the nearest, keeping all four forest cascades cached as we walk.
class MobShadow {
  constructor(near) {
    this.near = near;
    this.shared = {
      // Bind a valid comparison texture until we first meet a mob.
      uMobDepth: uniform(near.rt.depthTexture), uMobMatrix: uniform(new THREE.Matrix4()),
      uMobStrength: uniform(0), uMobReversed: uniform(near.reversed),
    };
  }

  create() {
    this.rt = shadowTarget(this.near.size / 8, this.near.reversed);
    this.shared.uMobDepth.value = this.rt.depthTexture;
    this.scene = new THREE.Scene();
    this.geometry = unbounded(new THREE.BufferGeometry());
    const caster = new THREE.Mesh(this.geometry, new THREE.RawShaderMaterial({
      glslVersion: THREE.GLSL3, side: THREE.DoubleSide, colorWrite: false,
      uniforms: { uToLight: this.shared.uMobMatrix, uLightDepth: this.near.toLight.uLightDepth },
      vertexShader: `${HEADER}${CAST_GLSL}
        in vec3 position;
        void main() { gl_Position = castPosition(position); }`,
      fragmentShader: `${HEADER}\nout vec4 o; void main() { o = vec4(1.0); }`,
    }));
    caster.frustumCulled = false;
    this.scene.add(caster);
  }

  update({ batch, kangaroos }, eye, sun) {
    const { uMobMatrix, uMobStrength } = this.shared;
    uMobStrength.value = 0;
    if (!batch.kangarooCount || !sun || sun.y <= 0.01) return;
    let nearest, range = 72;
    for (const mob of kangaroos.mobs) for (const a of mob) {
      const d = Math.hypot(a.x - eye.x, a.y - eye.y, a.z - eye.z);
      if (d < range) { range = d; nearest = mob; }
    }
    if (!nearest) return;
    if (!this.rt) this.create();
    uMobStrength.value = smoothstep(72, 48, range);
    // Share animated world-space vertices without changing the main draw
    // range, which also includes birds. No second pose or GPU upload.
    const skin = batch.skin.mesh.geometry;
    this.geometry.setAttribute('position', skin.attributes.position);
    this.geometry.setIndex(skin.index);
    this.geometry.setDrawRange(0, batch.kangarooCount);

    const centre = vec3();
    for (const a of nearest) centre.add(a);
    centre.multiplyScalar(1 / nearest.length);
    drawShadow(this, uMobMatrix.value, centre, sun, 20, 64);
  }
}

export const MOB_GLSL = /* glsl */ `
uniform highp sampler2DShadow uMobDepth;
uniform mat4 uMobMatrix;
uniform float uMobStrength;
uniform bool uMobReversed;
float mobShade(vec3 p) {
  if (uMobStrength == 0.0) return 0.0;
  vec3 q = (uMobMatrix * vec4(p, 1.0)).xyz;
  if (any(lessThan(q, vec3(0.0))) || any(greaterThan(q, vec3(1.0)))) return 0.0;
  q.z -= 0.03 / 64.0;
  if (uMobReversed) q.z = 1.0 - q.z;
  return uMobStrength * (1.0 - texture(uMobDepth, q));
}
`;

// Project the same animated vertices from the camera and from the Sun.
export const SUBJECT_GLSL = /* glsl */ `
#ifdef CASTING
${CAST_GLSL}
vec4 subjectPosition(vec3 p) { return castPosition(p); }
#else
vec4 subjectPosition(vec3 p) { return uViewProj * vec4(fromCamera(p), 1.0); }
#endif
`;

// One small depth map follows the active mesh without invalidating
// the cached forest cascades on every frame.
class MovingShadow {
  constructor(near) {
    this.near = near;
    this.scene = new THREE.Scene();
    this.scene.matrixWorldAutoUpdate = false;
    this.casters = new WeakMap();
    this.shared = {
      // Bind a valid shadow sampler even before the first flight.
      uMovingDepth: uniform(near.rt.depthTexture), uMovingMatrix: uniform(new THREE.Matrix4()),
      uMovingStrength: uniform(0), uMovingScale: uniform(0), uMovingReversed: uniform(near.reversed),
    };
  }

  caster(mesh) {
    if (this.casters.has(mesh)) return this.casters.get(mesh);
    // The camera can hide or crop the subject in first person. Give the
    // shadow its own draw range, sharing all buffers and animation.
    const geometry = new THREE.BufferGeometry();
    geometry.boundingSphere = mesh.geometry.boundingSphere;
    for (const [name, attribute] of Object.entries(mesh.geometry.attributes)) geometry.setAttribute(name, attribute);
    geometry.setIndex(mesh.geometry.index);
    const caster = new THREE.Mesh(geometry, new THREE.RawShaderMaterial({
      glslVersion: THREE.GLSL3, side: THREE.DoubleSide, colorWrite: false,
      defines: { ...mesh.material.defines, CASTING: 1 },
      uniforms: { ...mesh.material.uniforms, uToLight: this.shared.uMovingMatrix, uLightDepth: this.near.toLight.uLightDepth },
      vertexShader: mesh.material.vertexShader,
      fragmentShader: mesh.userData.shadowFragment ?? `${HEADER}out vec4 o; void main() { o = vec4(1.0); }`,
    }));
    caster.frustumCulled = false;
    this.casters.set(mesh, caster);
    return caster;
  }

  update(subject, sun) {
    const { uMovingMatrix, uMovingStrength, uMovingScale } = this.shared;
    uMovingStrength.value = 0;
    if (!subject || !sun || sun.y <= 0.01 || subject.height >= 120) return;
    const { mesh, span, height } = subject;
    const { size, reversed } = this.near;
    if (!this.rt) {
      this.rt = shadowTarget(size / 8, reversed);
      this.shared.uMovingDepth.value = this.rt.depthTexture;
    }
    const caster = this.caster(mesh);
    if (this.scene.children[0] !== caster) {
      this.scene.clear();
      this.scene.add(caster);
    }
    caster.matrixWorld.copy(mesh.matrixWorld);
    uMovingScale.value = 1 / span;
    uMovingStrength.value = smoothstep(120, 55, height) * smoothstep(0.01, 0.08, sun.y);
    drawShadow(this, uMovingMatrix.value, mesh.position, sun, span, 192);
  }
}

export const MOVING_GLSL = /* glsl */ `
uniform highp sampler2DShadow uMovingDepth;
uniform mat4 uMovingMatrix;
uniform float uMovingStrength, uMovingScale;
uniform bool uMovingReversed;
float movingShade(vec3 p) {
  vec3 q = (uMovingMatrix * vec4(p, 1.0)).xyz;
  if (any(lessThan(q, vec3(0.0))) || any(greaterThan(q, vec3(1.0)))) return 0.0;
  // The Sun's angular radius spreads the penumbra about 5 mm per
  // metre. Keep contact sharp and merge fine lines at altitude.
  float travel = max(0.0, q.z * 192.0 - 12.0);
  float texel = 1.0 / float(textureSize(uMovingDepth, 0).x);
  float spread = max(texel, 0.0047 * travel * uMovingScale);
  q.z -= 0.015 / 192.0;
  if (uMovingReversed) q.z = 1.0 - q.z;
  float lit = 0.0;
  // Keep the four comparisons in each patch one texel apart, even
  // when the penumbra widens. This integrates the sail's transmission.
  vec2 offset = vec2(0.85, 0.4) * spread;
  for (int i = 0; i < 4; i++) {
    for (int j = 0; j < 4; j++) {
      vec2 cell = (vec2(j & 1, j >> 1) - 0.5) * texel;
      lit += texture(uMovingDepth, vec3(q.xy + offset + cell, q.z));
    }
    offset = vec2(-offset.y, offset.x);
  }
  return uMovingStrength * (1.0 - smoothstep(65.0, 175.0, travel)) * (1.0 - lit / 16.0);
}
`;

const NEAR_MAP = /* glsl */ `
uniform highp sampler2DShadow uNear;
uniform mat4 uNearMatrix[4];
uniform vec4 uNearOn;
uniform float uNearReach, uNearSign;
`;

// Fog only needs a single filtered comparison. The second cascade covers the
// nearby canopy without paying for surface penumbrae at every step in the air.
export const CANOPY_GLSL = /* glsl */ `${NEAR_MAP}
float canopySun(vec3 p, float eye) {
  if (uNearOn.y < 0.5 || eye >= 120.0) return 1.0;
  vec3 q = (uNearMatrix[1] * vec4(p, 1.0)).xyz;
  vec3 edge = min(q, 1.0 - q);
  float inside = min(min(edge.x, edge.y), edge.z);
  if (inside <= 0.002) return 1.0;
  float ref = uNearSign > 0.0 ? q.z : 1.0 - q.z;
  float light = texture(uNear, vec3((q.xy + vec2(1.0, 0.0)) * 0.5, ref));
  return mix(1.0, light, smoothstep(0.002, 0.12, inside) * (1.0 - smoothstep(75.0, 120.0, eye)));
}
`;

const NEAR_GLSL = /* glsl */ `${NEAR_MAP}
float nearSun(vec3 p, vec3 n, float eye, float noise) {
  float light = 1.0;
  for (int k = 0; k < 4; k++) {
    if (uNearOn[k] < 0.5) continue;
    float texel = 2.0 / (uNearMatrix[k][0][0] == 0.0 ? 1.0 : length(vec3(uNearMatrix[k][0][0], uNearMatrix[k][1][0], uNearMatrix[k][2][0]))) / float(textureSize(uNear, 0).x);
    vec3 q = (uNearMatrix[k] * vec4(p + n * texel * 1.5 + uSunDir * texel, 1.0)).xyz;
    vec2 e = min(q.xy, 1.0 - q.xy);
    float inside = min(e.x, e.y);
    if (inside < 0.03 + 0.06 * noise || q.z < 0.0 || q.z > 1.0) continue;
    float ref = uNearSign > 0.0 ? q.z : 1.0 - q.z, sum = 0.0, turn = noise * 6.2832;
    vec2 tile = vec2(k & 1, k >> 1);
    float spread = (k == 0 ? 3.0 : 1.7) * 2.0 / float(textureSize(uNear, 0).x);
    for (int i = 0; i < 6; i++) {
      float a = turn + float(i) * 2.39996, r = sqrt((float(i) + 0.5) / 6.0) * spread;
      sum += texture(uNear, vec3((clamp(q.xy + vec2(cos(a), sin(a)) * r, 0.002, 0.998) + tile) * 0.5, ref)); // textureLod does not compile on Direct3D
    }
    light = sum / 6.0;
    return mix(light, 1.0, k == 3 || uNearOn[min(k + 1, 3)] < 0.5 ? smoothstep(0.10, 0.02, inside) : 0.0);
  }
  return light;
}
`;

// Sunlight getting through the clouds, on a sheet at cloud base.
export const CLOUD_SUN_GLSL = /* glsl */ `
uniform sampler2D uCloudShade;
uniform vec4 uCloudSheet; // x0, z0, 1 / extent, height of the sheet
float cloudSun(vec3 p) {
  float rise = max(uCloudSheet.w - p.y, 0.0);
  vec2 uv = (p.xz + uSunDir.xz / max(uSunDir.y, 0.05) * rise - uCloudSheet.xy) * uCloudSheet.z;
  return textureLod(uCloudShade, uv, 0.0).r;
}
`;

export const SHADOW_GLSL = RIDGE_GLSL + NEAR_GLSL + CLOUD_SUN_GLSL;

export const noClouds = () => ({
  uCloudShade: uniform(dataTexture(new Uint8Array([255]), 1, 1, { format: THREE.RedFormat })),
  uCloudSheet: uniform(vec4(0, 0, 1e-5, 2000)),
});
