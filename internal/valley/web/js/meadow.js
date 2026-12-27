// Grass, ferns and fallen wood around the eye. Nothing is stored: the place, size
// and kind of each come from hashing the ground cell it lies in, so they stay put
// as the eye moves over them, and the land-cover map says what grows where.
import { THREE, HEADER, unbounded, uniform } from './gpu.js';
import { HEIGHT_GLSL } from './dem.js';
import { CAMERA_GLSL, LAMP_GLSL, LIGHT_GLSL, NOISE_GLSL, pick } from './frame.js';
import { BRACKEN_GLSL, PAINT_GLSL } from './ground.js';
import { FERN, TUSSOCK } from './leaves.js';
import { SHADOW_GLSL } from './shadows.js';
import { LEAF_LIGHT_GLSL, WIND_GLSL } from './trees.js';

const STRIP = 16; // cells drawn together in a row, preserving the original draw order

// Cover classes: 1 grass, 2 garden, 3 orchard, 4 vineyard, 5 soil, 6 clearfell, 7 pine,
// 8 dry forest, 9 damp forest, 10 riparian, 11 exotic, 12 shrub, 13 water, 14 built.
const SPOT_GLSL = /* glsl */ `
in float stripStart;
uniform sampler2D uGroundMap, uAlbedo, uNormalCore;
uniform int uCount; uniform float uCell, uReach;
struct Spot { vec3 at; vec3 r; vec3 tone; vec3 up; int kind; float canopy; float eye; float fade; };
bool spot(out Spot s) {
  int index = int(stripStart) + gl_InstanceID % ${STRIP};
  ivec2 id = ivec2(index % uCount, index / uCount), cell = ivec2(floor(uCamera.xz / uCell)) + id - uCount / 2;
  s.r = hash23(cell);
  vec2 xz = (vec2(cell) + s.r.xy) * uCell, uv = (xz - vec2(-5120.0, -7680.0)) / vec2(10240.0, 17920.0);
  if (any(lessThan(uv, vec2(0.002))) || any(greaterThan(uv, vec2(0.998)))) return false;
  float flat_ = distance(xz, uCamera.xz);
  s.fade = smoothstep(uReach, uReach * 0.78, flat_);
  if (s.fade <= 0.0) return false;
  // Skip what is plainly behind the eye before the costly lookups.
  vec4 rough = uViewProj * vec4(xz.x - uCamera.x, -1.5, xz.y - uCamera.z, 1.0);
  if (flat_ > 3.0 && (rough.w < 0.0 || abs(rough.x) > rough.w * 1.35 + 2.0)) return false;
  vec4 m = texelFetch(uGroundMap, ivec2(uv * vec2(1024.0, 1792.0) + (vec2(hash2(cell + 77), hash2(cell + 131)) - 0.5) * 0.9), 0) * 255.0;
  s.kind = int(m.r + 0.5); s.canopy = m.b / 255.0;
  float h = demHeight(xz), texel; vec2 p = paintUv(xz, texel);
  if (p.x >= 0.0) {
    vec4 k = textureLod(uPaintKind, p, 0.0), shape = textureLod(uPaintShape, p, 0.0);
    if (k.a > 0.08 + 0.35 * s.r.z * s.r.z || shape.b > 0.02) return false;
    h += shape.r;
  }
  s.at = vec3(xz.x, h, xz.y);
  s.eye = distance(s.at, uCamera);
  vec3 seen = textureLod(uAlbedo, uv, 0.0).rgb;
  s.tone = seen * seen * 0.5;
  s.tone *= min(1.0, 0.075 / dot(s.tone, vec3(0.3, 0.6, 0.1))); // where the ground is bare, it is no guide to how bright grass is
  vec2 n = textureLod(uNormalCore, uv, 0.0).rg;
  s.up = vec3(n.x, sqrt(max(0.05, 1.0 - dot(n, n))), n.y);
  return true;
}
// Pasture height in metres. Stock keep paddocks short in patches.
float swardHeight(int kind, vec2 xz, float canopy) {
  float patchy = valueNoise(xz * 0.16) * 0.6 + valueNoise(xz * 0.7) * 0.4;
  float h = kind == 1 || kind == 0 ? 0.11 + 0.26 * patchy : kind == 2 ? 0.045 + 0.05 * patchy : kind == 3 || kind == 4 ? 0.10 + 0.12 * patchy
    : kind == 10 ? 0.20 + 0.40 * patchy : kind == 11 ? 0.12 + 0.30 * patchy : kind == 12 ? 0.16 + 0.24 * patchy : kind == 8 || kind == 9 ? 0.22 * smoothstep(0.45, 0.8, patchy) : kind == 5 || kind == 6 ? 0.28 * smoothstep(0.62, 0.85, patchy) : 0.0;
  return h * (1.0 - (kind == 10 ? 0.15 : 0.45) * smoothstep(0.4, 0.9, canopy));
}
`;

const PLANT_FRAGMENT_HEAD = /* glsl */ `${HEADER}${NOISE_GLSL}${LIGHT_GLSL}${LAMP_GLSL}${LEAF_LIGHT_GLSL}${SHADOW_GLSL}
in vec3 vWorld, vNormal, vTone; in vec4 vCoord; // texture place and layer, shade
uniform vec3 uCamera; uniform float uFrame, uWet;
out vec4 o;
vec3 lit(vec3 albedo, vec3 n, float ao, float noise) {
  vec3 toEye = normalize(uCamera - vWorld);
  float sun = ridgeSun(vWorld.xz, 0.2) * cloudSun(vWorld);
  if (sun > 0.001) sun *= nearSun(vWorld, n, distance(uCamera, vWorld), noise);
  return lightLeaf(albedo * (1.0 - 0.2 * uWet), n, toEye, sun, ao, vec2(0.25 + 0.6 * uWet, 0.55)) + albedo * ao * lampLight(vWorld, n);
}
`;

const BLADE_VERTEX = /* glsl */ `${HEADER}${CAMERA_GLSL}${NOISE_GLSL}${HEIGHT_GLSL}${PAINT_GLSL}${WIND_GLSL}${SPOT_GLSL}
in vec3 position; // side, share of height, which blade
in vec4 blade; // offset in the cell, facing, height
uniform float uPerRadian; uniform vec4 uLeaf;
out vec3 vWorld, vNormal, vTone; out vec4 vCoord;
void main() {
  Spot s;
  gl_Position = vec4(0.0, 0.0, -9.0, 1.0);
  if (!spot(s)) return;
  // Blades thin out one by one towards the edge of their layer.
  float sward = swardHeight(s.kind, s.at.xz, s.canopy), edge = uReach * (0.5 + 0.5 * fract(blade.w * 13.0 + s.r.y));
  float tall = sward * (0.55 + 0.75 * blade.w) * smoothstep(edge, edge * 0.8, distance(s.at.xz, uCamera.xz));
  if (tall < 0.012) return;
  float a = (blade.z + s.r.z) * 6.2832, t = position.y, dry = fract(blade.w * 17.0 + s.r.x * 5.0);
  // Where stock have not grazed it down, some has run up to seed over summer.
  bool seed = fract(blade.w * 29.0 + s.r.z * 13.0) > 1.0 - 0.02 * uLeaf.x && sward > 0.17 && s.kind != 2;
  if (seed) { tall = tall * 1.2 + 0.17; dry = 0.0; t = t > 0.5 ? mix(0.6, 1.0, t) : t * 1.9; } // a bare stem, then the head
  vec2 lean = vec2(cos(a), sin(a));
  vec3 p = s.at + vec3(blade.x - 0.5, 0.0, blade.y - 0.5) * uCell * 1.25;
  p.y -= dot(p.xz - s.at.xz, s.up.xz) / s.up.y;
  float w = windAt(p.xz), gust = min(w * 0.055, 0.9), beat = sin(uTime * (3.0 + dry) + p.x * 1.7 + p.z * 1.3 + blade.z * 9.0);
  vec2 bend = lean * (0.22 + 0.35 * fract(blade.w * 7.0)) * (seed ? 0.5 : 1.0) + uWind.xy * gust * (0.8 + 0.35 * beat);
  float over = length(bend);
  bend *= tall / max(1.0, over * 0.9);
  p.xz += bend * t * t;
  p.y += tall * t * (1.0 - 0.32 * min(over * over, 1.4) * t);
  vec3 to = normalize(uCamera - p), side = normalize(mix(vec3(-lean.y, 0.0, lean.x), normalize(cross(vec3(0.0, 1.0, 0.0), to)), 0.55));
  float eye = distance(p, uCamera), wide = max(0.0030 + 0.0026 * s.r.y, 0.75 * eye / uPerRadian) * (seed ? t < 0.8 ? 0.22 : 0.85 * step(t, 0.95) : pow(1.0 - t, 0.62));
  p += side * position.x * wide;
  vWorld = p;
  vNormal = normalize(s.up + 0.55 * vec3(lean.x, 0.0, lean.y) * (0.4 + t));
  // Green growth with last season's straw standing in it; more where the paddock is browner.
  float straw = smoothstep(0.86, 1.5, s.tone.r / max(s.tone.g, 1e-3));
  vec3 fresh = s.tone * mix(vec3(0.74, 1.10, 0.74), vec3(0.96, 1.16, 0.72), fract(blade.w * 5.0 + s.r.y * 3.0)), old = s.tone * vec3(1.26, 1.14, 0.84);
  vTone = mix(fresh, old, step(dry, 0.16 + 0.5 * straw)) * (0.80 + 0.45 * blade.w) * mix(1.35, 1.75, s.canopy);
  if (seed) vTone = mix(vTone, mix(vec3(0.21, 0.155, 0.070), vec3(0.17, 0.110, 0.068), s.r.y), t < 0.7 ? 0.35 : 1.0);
  vCoord = vec4(0.0, t, 0.0, mix(0.5, 1.0, t) * (1.0 - 0.35 * s.canopy));
  gl_Position = uViewProj * vec4(fromCamera(p), 1.0);
}`;

const BLADE_FRAGMENT = `${PLANT_FRAGMENT_HEAD}
void main() {
  float noise = dither(gl_FragCoord.xy, uFrame);
  o = vec4(lit(vTone * mix(0.72, 1.12, vCoord.y), normalize(vNormal), vCoord.w, noise), 1.0);
}`;

const CARD_FRAGMENT = `${PLANT_FRAGMENT_HEAD}
uniform sampler2DArray uLeafInk; uniform vec3 uLeafMean[20];
void main() {
  float noise = dither(gl_FragCoord.xy, uFrame);
  vec4 t = texture(uLeafInk, vCoord.xyz, -1.0);
  if (t.a < 0.42 || fract(noise + 0.37) > smoothstep(0.5, 1.9, distance(uCamera, vWorld))) discard;
  vec3 c = pow(t.rgb, vec3(2.2)) / uLeafMean[int(vCoord.z + 0.5)];
  if (vTone.r > vTone.g) c = vec3(dot(c, vec3(0.25, 0.65, 0.1))); // dead growth keeps the shape, not the green
  o = vec4(lit(vTone * c, normalize(vNormal), vCoord.w, noise), 1.0);
}`;

const TUFT_VERTEX = /* glsl */ `${HEADER}${CAMERA_GLSL}${NOISE_GLSL}${HEIGHT_GLSL}${PAINT_GLSL}${WIND_GLSL}${SPOT_GLSL}
in vec3 position; // side, up, which card
uniform float uInner; // nothing nearer than this
out vec3 vWorld, vNormal, vTone; out vec4 vCoord;
void main() {
  Spot s;
  gl_Position = vec4(0.0, 0.0, -9.0, 1.0);
  if (!spot(s)) return;
  float tall = swardHeight(s.kind, s.at.xz, s.canopy);
  // Clumps of taller, tougher grass stand above the sward.
  float rank_ = smoothstep(0.5, 0.95, s.r.z);
  if (s.kind == 2 || tall < 0.06) return;
  float steep = (uCamera.y - s.at.y) / s.eye; // from above, crossed cards would show as an X
  tall = (tall * 1.05 + 0.09 * rank_) * (0.7 + 0.6 * s.r.y) * s.fade * smoothstep(uInner, uInner * 1.5, s.eye + 6.0 * rank_) * smoothstep(0.5, 0.25, steep);
  if (tall < 0.03) return;
  float a = s.r.x * 6.2832 + position.z * 1.5708;
  vec2 dir = vec2(cos(a), sin(a));
  float w = windAt(s.at.xz), lean = min(w * 0.05, 0.8) * (0.85 + 0.3 * sin(uTime * 3.1 + s.at.x * 1.3 + s.at.z)) * tall;
  vec3 p = s.at + vec3(dir.x, 0.0, dir.y) * position.x * (tall * 0.7 + 0.16 + 0.42 * (uCell - 0.42)) * (s.kind >= 5 && s.kind < 10 ? 0.6 : 1.0) + vec3(0.0, position.y * tall * 1.08 - 0.02, 0.0);
  p.xz += uWind.xy * lean * position.y * position.y;
  p.y -= dot(p.xz - s.at.xz, s.up.xz) / s.up.y * (1.0 - position.y);
  vWorld = p; vNormal = normalize(s.up + 0.3 * vec3(-dir.y, 0.0, dir.x));
  float straw = smoothstep(0.86, 1.5, s.tone.r / max(s.tone.g, 1e-3));
  vTone = s.tone * mix(vec3(0.88, 1.10, 0.80), vec3(1.14, 1.08, 0.82), step(fract(s.r.y * 7.0), 0.12 + 0.5 * straw)) * mix(1.3, 1.7, s.canopy);
  vCoord = vec4(position.x * 0.5 + 0.5, 1.0 - position.y, ${TUSSOCK}.0, mix(0.55, 1.0, position.y) * (1.0 - 0.35 * s.canopy));
  gl_Position = uViewProj * vec4(fromCamera(p), 1.0);
}`;

const FERN_VERTEX = /* glsl */ `${HEADER}${CAMERA_GLSL}${NOISE_GLSL}${HEIGHT_GLSL}${PAINT_GLSL}${BRACKEN_GLSL}${WIND_GLSL}${SPOT_GLSL}
in vec3 position; // side, along the frond, which frond
out vec3 vWorld, vNormal, vTone; out vec4 vCoord;
void main() {
  Spot s;
  gl_Position = vec4(0.0, 0.0, -9.0, 1.0);
  if (!spot(s)) return;
  float share = s.kind == 9 ? 0.95 : s.kind == 10 ? 0.22 : s.kind == 8 ? 0.4 : s.kind == 12 ? 0.35 : s.kind == 6 ? 0.25 : s.kind == 7 ? 0.12 : 0.0;
  if (s.r.z > 1.25 * bracken(s.at.xz, share)) return;
  // Each frond stands on its own stalk, rises, and lies over towards the light.
  float k = position.z, own = fract(s.r.x * 9.0 + k * 0.618), a = (k + 0.7 * own) / 6.0 * 6.2832 + s.r.y * 6.0, t = position.y;
  float tall = (0.34 + 0.5 * hash2(ivec2(floor(s.at.xz * 7.0)))) * (0.6 + 0.6 * own) * s.fade;
  vec2 dir = vec2(cos(a), sin(a)), side = vec2(-dir.y, dir.x);
  float w = windAt(s.at.xz), bob = sin(uTime * (1.7 + 0.2 * k) + s.r.x * 40.0 + k) * 0.012 * w * t * t;
  float over = 0.5 + 0.35 * fract(own * 7.0), blade = smoothstep(0.2, 0.45, t);
  vec3 p = s.at + vec3(dir.x, 0.0, dir.y) * (0.10 + 0.12 * own + tall * (0.16 * t + over * t * t)) + vec3(0.0, tall * (1.42 * t - 0.72 * t * t) + bob, 0.0);
  p.y -= dot(p.xz - s.at.xz, s.up.xz) / s.up.y;
  p.xz += side * position.x * tall * 0.36;
  p.y -= abs(position.x) * abs(position.x) * 0.13 * tall * blade; // the arms hang from the rib
  vWorld = p;
  float slope = (1.42 - 1.44 * t) / (0.16 + 2.0 * over * t);
  vNormal = normalize(vec3(-dir.x * slope, 1.0, -dir.y * slope) * vec3(0.6, 1.0, 0.6) + 0.45 * position.x * vec3(side.x, 0.0, side.y));
  // Some have browned off, more of them on dry ground.
  float brown = step(s.kind == 9 || s.kind == 10 ? 0.95 : 0.84, fract(own * 23.0));
  vTone = mix(mix(vec3(0.026, 0.044, 0.013), vec3(0.044, 0.060, 0.018), fract(own * 5.0)), vec3(0.095, 0.058, 0.028), brown) * (0.8 + 0.4 * s.r.y);
  vCoord = vec4(position.x * 0.5 + 0.5, 1.0 - t, ${FERN}.0, mix(0.3, 1.0, t) * (1.0 - 0.45 * s.canopy));
  gl_Position = uViewProj * vec4(fromCamera(p), 1.0);
}`;

const WOOD_VERTEX = /* glsl */ `${HEADER}${CAMERA_GLSL}${NOISE_GLSL}${HEIGHT_GLSL}${PAINT_GLSL}${WIND_GLSL}${SPOT_GLSL}
in vec3 position; // round it, along it from -1 to 1, unused
out vec3 vWorld, vNormal, vTone; out vec4 vCoord;
void main() {
  Spot s;
  gl_Position = vec4(0.0, 0.0, -9.0, 1.0);
  if (!spot(s)) return;
  // Twigs everywhere under gums, a branch here and there, and the odd whole log.
  float share = s.kind == 8 ? 0.62 : s.kind == 9 ? 0.6 : s.kind == 10 ? 0.34 : s.kind == 6 ? 0.8 : s.kind == 7 ? 0.45 : s.kind == 11 ? 0.2 : 0.0;
  if (s.r.z > share) return;
  float size = s.r.z / share, own = hash2(ivec2(floor(s.at.xz * 11.0))), log_ = step(size, 0.02), branch = step(size, 0.2) * (1.0 - log_);
  float long_ = mix(0.16 + 0.5 * own, mix(0.7 + 1.6 * own, 2.2 + 3.4 * own, log_), max(log_, branch)) * 0.5;
  float thick = mix(0.007 + 0.006 * own, mix(0.018 + 0.026 * own, 0.08 + 0.12 * own, log_), max(log_, branch)) * smoothstep(0.0, 0.4, s.fade);
  thick = max(thick, 0.0004 * s.eye * step(s.eye, 40.0));
  float a = s.r.x * 6.2832, t = position.y, around = position.x * 6.2832;
  vec2 dir = vec2(cos(a), sin(a)), side = vec2(-dir.y, dir.x);
  for (float e = -1.0; e < 2.0; e += 2.0) { // whoever cleared the track moved these too
    float texel; vec2 end = paintUv(s.at.xz + dir * e * (long_ + 0.3), texel);
    if (end.x >= 0.0 && textureLod(uPaintKind, end, 0.0).a > 0.05) return;
  }
  // Nothing falls straight.
  float bend = (sin(t * 2.4 + own * 9.0) - sin(own * 9.0)) * 0.09 * long_, round_ = thick * (1.0 - 0.45 * smoothstep(-0.6, 1.0, t)) * step(abs(t), 0.999);
  vec3 out_ = vec3(side.x, 0.0, side.y) * cos(around) + vec3(0.0, sin(around), 0.0);
  vec3 p = s.at + vec3(dir.x, 0.0, dir.y) * t * long_ + vec3(side.x, 0.0, side.y) * bend + out_ * round_;
  p.y += thick * 0.45 - dot(p.xz - s.at.xz, s.up.xz) / s.up.y;
  vWorld = p;
  vNormal = out_;
  vTone = mix(vec3(0.150, 0.132, 0.112), vec3(0.085, 0.062, 0.045), fract(own * 7.0)) * (0.75 + 0.5 * s.r.y);
  vCoord = vec4(position.x * max(1.0, floor(thick * 7.0)), t * long_ / 0.9 + own * 7.0, own, mix(0.35, 1.0, sin(around) * 0.5 + 0.5) * (1.0 - 0.4 * s.canopy));
  gl_Position = uViewProj * vec4(fromCamera(p), 1.0);
}`;

const WOOD_FRAGMENT = `${PLANT_FRAGMENT_HEAD}
uniform sampler2DArray uBarkA;
void main() {
  vec3 n = normalize(vNormal), scan = pow(texture(uBarkA, vec3(vCoord.xy, vCoord.z > 0.5 ? 0.0 : 1.0)).rgb, vec3(2.2));
  // Grey where the bark has gone, and dark with damp underneath.
  float grain = dot(scan, vec3(0.3, 0.5, 0.2)), bare = smoothstep(0.45, 0.6, valueNoise(vCoord.xy * vec2(4.0, 1.3) + vCoord.z * 50.0));
  float crack = smoothstep(0.30, 0.48, valueNoise(vec2(vCoord.x * 11.0, vCoord.y * 1.4)) * 0.6 + valueNoise(vec2(vCoord.x * 29.0, vCoord.y * 3.7)) * 0.4);
  vec3 albedo = mix(vTone * (0.4 + 7.5 * grain), vec3(0.195, 0.172, 0.142) * (0.7 + 3.0 * grain), bare * 0.7) * (1.0 - 0.45 * uWet) * mix(0.55, 1.0, vCoord.w) * mix(0.42, 1.0, crack);
  float sun = ridgeSun(vWorld.xz, 0.2) * cloudSun(vWorld);
  if (sun > 0.001) sun *= nearSun(vWorld, n, distance(uCamera, vWorld), dither(gl_FragCoord.xy, uFrame));
  // Skylight has come down through leaves, which keep the blue.
  o = vec4(albedo * (uSunLight / PI * max(dot(n, uSunDir), 0.0) * sun + skyLight(n) * vCoord.w * vec3(1.0, 0.94, 0.76)), 1.0);
}`;

export class Meadow {
  constructor(shared) {
    this.group = new THREE.Group();
    this.perRadian = uniform(1000);
    const common = { ...shared, ...pick('uViewProj', 'uCamera', 'uSunDir', 'uSunLight', 'uSH', 'uWind', 'uGusts', 'uTime', 'uFrame', 'uWet', 'uLeaf', 'uNightLights', 'uLamps'), uPerRadian: this.perRadian };
    const make = (vertexShader, fragmentShader, attributes, index, extra) => {
      const g = unbounded(new THREE.InstancedBufferGeometry());
      for (const [name, data, size] of attributes) g.setAttribute(name, new THREE.BufferAttribute(new Float32Array(data), size));
      g.setIndex(index);
      const uniforms = { ...common, uCount: uniform(1), uCell: uniform(1), uReach: uniform(1), ...extra };
      const mesh = new THREE.Mesh(g, new THREE.RawShaderMaterial({ glslVersion: THREE.GLSL3, side: THREE.DoubleSide, vertexShader, fragmentShader, uniforms }));
      mesh.frustumCulled = false;
      mesh.renderOrder = 3;
      this.group.add(mesh);
      return { mesh, uniforms };
    };

    // Eight blades to a cell, each a strip of three narrowing pieces.
    const position = [];
    const blade = [];
    const index = [];
    for (let k = 0; k < 8; k++) {
      const h = [0.754877, 0.569840, 0.381966, 0.618034].map((v) => (v * (k + 1) * 1.37) % 1);
      const first = position.length / 3;
      for (const t of [0, 0.4, 0.75]) for (const s of [-1, 1]) position.push(s, t, k);
      position.push(0, 1, k);
      for (let i = 0; i < 7; i++) blade.push(...h);
      for (const f of [0, 1, 2, 1, 3, 2, 2, 3, 4, 3, 5, 4, 4, 5, 6]) index.push(first + f);
    }
    this.blades = make(BLADE_VERTEX, BLADE_FRAGMENT, [['position', position, 3], ['blade', blade, 4]], index);
    this.close = make(BLADE_VERTEX, BLADE_FRAGMENT, [['position', position, 3], ['blade', blade, 4]], index); // set closer, underfoot

    const cards = [];
    for (const k of [0, 1]) cards.push(-1, 0, k, 1, 0, k, -1, 1, k, 1, 1, k);
    this.inner = uniform(5);
    this.tufts = make(TUFT_VERTEX, CARD_FRAGMENT, [['position', cards, 3]], [0, 1, 2, 1, 3, 2, 4, 5, 6, 5, 7, 6], { uInner: this.inner });

    // The same again in bigger pieces, out to where grass is only a colour.
    this.beyond = uniform(30);
    this.sward = make(TUFT_VERTEX, CARD_FRAGMENT, [['position', cards, 3]], [0, 1, 2, 1, 3, 2, 4, 5, 6, 5, 7, 6], { uInner: this.beyond });

    // A sheet of points across by down, for each of a number of strips.
    const sheets = (strips, across, down) => {
      const position = [];
      const index = [];
      for (let k = 0; k < strips; k++) {
        const first = position.length / 3;
        for (const t of down) for (const s of across) position.push(s, t, k);
        for (let j = 0; j + 1 < down.length; j++) for (let i = 0; i + 1 < across.length; i++) for (const f of [0, 1, across.length, 1, across.length + 1, across.length]) index.push(first + j * across.length + i + f);
      }
      return [[['position', position, 3]], index];
    };
    this.ferns = make(FERN_VERTEX, CARD_FRAGMENT, ...sheets(6, [-1, 0, 1], [0, 0.25, 0.45, 0.65, 0.83, 1]));
    this.wood = make(WOOD_VERTEX, WOOD_FRAGMENT, ...sheets(1, [0, 0.2, 0.4, 0.6, 0.8, 1], [-1, -0.99, -0.5, 0, 0.5, 0.99, 1]));
    this.setDetail(1);
  }

  // Detail 1 is some 20,000 clumps of blades; lower thins and draws in the grass.
  setDetail(detail) {
    const set = ({ mesh, uniforms }, cell, reach) => {
      const count = Math.ceil((2 * reach) / cell);
      uniforms.uCell.value = cell;
      uniforms.uReach.value = reach;
      uniforms.uCount.value = count;
      // The first call is at full detail, so this holds every smaller grid too.
      if (!mesh.geometry.hasAttribute('stripStart')) {
        const capacity = Math.ceil(count * count / STRIP);
        const starts = new THREE.InstancedBufferAttribute(new Float32Array(capacity), 1, false, STRIP);
        mesh.geometry.setAttribute('stripStart', starts.setUsage(THREE.DynamicDrawUsage));
      }
    };
    set(this.close, 0.115 / Math.sqrt(detail), 5 * Math.sqrt(detail));
    set(this.blades, 0.2 / Math.sqrt(detail), 11 * Math.sqrt(detail));
    set(this.tufts, 0.42 / Math.sqrt(detail), 40 * Math.sqrt(detail));
    set(this.sward, 1.1 / Math.sqrt(detail), 130 * Math.sqrt(detail));
    set(this.ferns, 1.15, 50 * Math.sqrt(detail));
    set(this.wood, 0.75, 34 * Math.sqrt(detail));
    this.inner.value = 5.5 * Math.sqrt(detail);
    this.beyond.value = 24 * Math.sqrt(detail);
  }

  select(clearance, perRadian, view, width) {
    this.perRadian.value = perRadian;
    this.close.mesh.visible = clearance < 4;
    this.blades.mesh.visible = clearance < 9;
    this.tufts.mesh.visible = clearance < 30;
    this.sward.mesh.visible = clearance < 60;
    this.ferns.mesh.visible = clearance < 30;
    this.wood.mesh.visible = clearance < 20;
    for (const mesh of this.group.children) {
      if (mesh.visible) selectStrips(mesh, view.elements, width);
    }
  }
}

// Skip a strip only when every cell would fail spot()'s distance or view test.
// Expand by a cell for the eye's position within it and a pixel for camera jitter.
function selectStrips({ geometry, material }, m, width) {
  const { uCount, uCell, uReach } = material.uniforms;
  const count = uCount.value, cell = uCell.value;
  const half = (STRIP / 2 + 1) * cell;
  const radius = Math.hypot(half, cell);
  const reach2 = (uReach.value + radius) ** 2;
  const close2 = (3 + radius) ** 2;
  const padX = half * Math.abs(m[0]) + cell * Math.abs(m[8]);
  const padW = half * Math.abs(m[3]) + cell * Math.abs(m[11]);
  const starts = geometry.attributes.stripStart;
  let n = 0;
  const cells = count * count;
  for (let start = 0; start < cells; start += STRIP) {
    const col = start % count;
    // Keep strips that wrap to the next row. Their cells are far apart.
    if (col + STRIP <= count) {
      const x = (col + STRIP / 2 - (count >> 1)) * cell;
      const z = (Math.floor(start / count) - (count >> 1)) * cell;
      const d2 = x * x + z * z;
      if (d2 > reach2) continue;
      if (d2 > close2) {
        const w = m[3] * x - 1.5 * m[7] + m[11] * z + m[15] + padW;
        const side = m[0] * x - 1.5 * m[4] + m[8] * z + m[12];
        if (w < 0 || Math.abs(side) > w * (1.35 + 1 / width) + 2 + padX) continue;
      }
    }
    starts.array[n++] = start;
  }
  // An incomplete final strip always passes the wrap check above.
  geometry.instanceCount = n * STRIP - (STRIP - cells % STRIP) % STRIP;
  starts.clearUpdateRanges();
  starts.addUpdateRange(0, n);
  starts.needsUpdate = true;
}
