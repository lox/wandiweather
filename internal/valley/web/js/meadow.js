// Grass, ferns and fallen wood around the eye. Ground cells and creek reaches
// seed the growth, so it stays put as the eye moves over it.
import { THREE, HEADER, unbounded, uniform } from './gpu.js';
import { BROADLEAF, creekBanks, LIMB_RINGS, RUNNER_MAX, SHRUB, TWIG_REACH } from './creekbank.js';
import { HEIGHT_GLSL } from './dem.js';
import { CAMERA_GLSL, LAMP_GLSL, LIGHT_GLSL, NOISE_GLSL, pick } from './frame.js';
import { BRACKEN_GLSL, PAINT_GLSL, ROOT_GLSL } from './ground.js';
import { BRAMBLE, FERN, LEAF_LAYERS, TUSSOCK } from './leaves.js';
import { Litter } from './litter.js';
import { sedge } from './sedge.js';
import { CAST_GLSL, MOB_GLSL, SHADOW_GLSL } from './shadows.js';
import { LEAF_LIGHT_GLSL, WIND_GLSL } from './trees.js';

const STRIP = 4; // short runs keep fewer off-screen cells attached to visible ones
const SEDGE_BLEND = 1.5; // metres either side of a tuft's changeover distance

// Cover classes: 1 grass, 2 garden, 3 orchard, 4 vineyard, 5 soil, 6 clearfell, 7 pine,
// 8 dry forest, 9 damp forest, 10 riparian, 11 exotic, 12 shrub, 13 water, 14 built.
const SPOT_GLSL = /* glsl */ `${ROOT_GLSL}
in float stripStart;
uniform sampler2D uGroundMap, uAlbedo, uNormalCore;
uniform int uCount; uniform float uCell, uReach;
struct Spot { vec3 at; vec2 uv; vec3 r; vec3 tone; vec3 up; int kind; float canopy; float eye; float fade; float margin; float lift; };
// Unlike the jittered sample for breaking up cell edges, keep substantial
// new growth and fallen trunks strictly on wooded ground.
bool wooded(vec2 xz) {
  ivec2 cell = ivec2((xz - vec2(-5120.0, -7680.0)) / 10.0);
  int kind = int(texelFetch(uGroundMap, cell, 0).r * 255.0 + 0.5);
  return kind >= 6 && kind <= 12;
}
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
  #ifdef LOGS
  // An end may still be in view when the middle is well off screen.
  if (flat_ > 7.0 && (rough.w < -3.0 || abs(rough.x) > rough.w * 1.35 + 9.0)) return false;
  #else
  if (flat_ > 3.0 && (rough.w < 0.0 || abs(rough.x) > rough.w * 1.35 + 2.0)) return false;
  #endif
  vec4 m = texelFetch(uGroundMap, ivec2(uv * vec2(1024.0, 1792.0) + (vec2(hash2(cell + 77), hash2(cell + 131)) - 0.5) * 0.9), 0) * 255.0;
  s.kind = int(m.r + 0.5); s.canopy = m.b / 255.0;
  s.at = vec3(xz.x, 0.0, xz.y);
  s.uv = uv;
  return true;
}
// A bank can grow a tuft even when the surrounding grass is too short.
// Read the margin before testing grass height, but defer the elevation work.
bool paintSpot(inout Spot s) {
  s.margin = 0.0;
  s.lift = 0.0;
  float texel;
  vec2 p = paintUv(s.at.xz, texel);
  if (p.x >= 0.0) {
    vec4 k = textureLod(uPaintKind, p, 0.0), shape = textureLod(uPaintShape, p, 0.0);
    if (k.a > 0.08 + 0.35 * s.r.z * s.r.z || shape.b > 0.02) return false;
    if (s.kind == 1 || (s.kind >= 8 && s.kind <= 12)) s.margin = max(0.0, -shape.g);
    s.lift = shape.r;
  }
  return true;
}
// Only surviving plants need the sixteen elevation samples per vertex.
void placeSpot(inout Spot s) {
  s.at.y = demHeight(s.at.xz) + s.lift;
  s.eye = distance(s.at, uCamera);
  vec3 seen = textureLod(uAlbedo, s.uv, 0.0).rgb;
  s.tone = seen * seen * 0.5;
  s.tone *= min(1.0, 0.075 / dot(s.tone, vec3(0.3, 0.6, 0.1))); // where the ground is bare, it is no guide to how bright grass is
  vec2 n = textureLod(uNormalCore, s.uv, 0.0).rg;
  s.up = vec3(n.x, sqrt(max(0.05, 1.0 - dot(n, n))), n.y);
}
// Pasture height in metres. Stock keep paddocks short in patches.
float swardHeight(int kind, vec2 xz, float canopy) {
  float patchy = valueNoise(xz * 0.16) * 0.6 + valueNoise(xz * 0.7) * 0.4;
  float h = kind == 1 || kind == 0 ? 0.11 + 0.26 * patchy : kind == 2 ? 0.045 + 0.05 * patchy : kind == 3 || kind == 4 ? 0.10 + 0.12 * patchy
    : kind == 10 ? 0.20 + 0.40 * patchy : kind == 11 ? 0.12 + 0.30 * patchy : kind == 12 ? 0.16 + 0.24 * patchy : kind == 8 || kind == 9 ? 0.22 * smoothstep(0.45, 0.8, patchy) : kind == 5 || kind == 6 ? 0.28 * smoothstep(0.62, 0.85, patchy) : 0.0;
  if (h <= 0.0) return 0.0;
  float litter = rootCover(xz).r;
  if (litter > 0.0) litter = smoothstep(0.18, 0.88, litter + 0.42 * (valueNoise(xz * 3.2) - 0.5));
  return h * (1.0 - (kind == 10 ? 0.15 : 0.45) * smoothstep(0.4, 0.9, canopy)) * (1.0 - 0.95 * litter);
}
// Lower the rank pasture in the wash and break up the fringe in patches.
// Keep some finer grass along dry, wooded gullies even under the canopy.
float fringe(Spot s, float tall) {
  if (s.margin == 0.0) return tall;
  float clump = smoothstep(0.2, 0.82, valueNoise(s.at.xz * 1.7) + 0.19 * (s.r.y - 0.5));
  float tufts = (0.055 + 0.16 * clump) * (1.0 - rootCover(s.at.xz).r);
  return mix(tall, 0.28 * tall + tufts * (1.0 - 0.42 * s.canopy), s.margin);
}
vec3 bankTone(Spot s, vec3 tone) {
  vec3 grass = mix(vec3(0.024, 0.052, 0.015), vec3(0.061, 0.103, 0.034), s.r.z);
  return mix(tone, grass, 0.62 * s.margin);
}
// The cut into a steep bank can be deeper than a grass blade is tall.
// Follow it at each foot instead of tilting the whole tuft with the hill.
float bankStep(Spot s, vec2 xz) {
  if (s.margin <= 0.0) return 0.0;
  float texel;
  vec2 p = paintUv(xz, texel);
  return p.x < 0.0 ? 0.0 : textureLod(uPaintShape, p, 0.0).r - s.lift;
}
`;

const PLANT_FRAGMENT_HEAD = /* glsl */ `${HEADER}${NOISE_GLSL}${LIGHT_GLSL}${LAMP_GLSL}${LEAF_LIGHT_GLSL}${SHADOW_GLSL}
${MOB_GLSL}
in vec3 vWorld, vNormal, vTone; in vec4 vCoord; // texture place and layer, shade
uniform vec3 uCamera; uniform float uFrame, uWet;
out vec4 o;
vec3 lit(vec3 albedo, vec3 n, float ao, float noise) {
  vec3 toEye = normalize(uCamera - vWorld);
  float cloud = cloudSun(vWorld), sun = ridgeSun(vWorld.xz, 0.2) * cloud;
  vec3 bounce = bounceAt(vWorld.xz, cloud, uWet);
  if (sun > 0.001) sun *= nearSun(vWorld, n, distance(uCamera, vWorld), noise) * (1.0 - mobShade(vWorld));
  return lightLeaf(albedo * (1.0 - 0.2 * uWet), n, toEye, sun, ao, vec2(0.25 + 0.6 * uWet, 0.55), bounce) + albedo * ao * lampLight(vWorld, n);
}
`;

// Three vec4s per animal in the nearest mob. Project the grass root into
// its pose once per vertex, so both card and blade detail stay in contact.
// Use the plant's unbent root to keep the effect steady in strong wind.
const GRAZE_GLSL = /* glsl */ `
uniform int uGrazerCount;
uniform vec4 uGrazers[15];
uniform vec3 uForage;
float graze(vec2 root, inout float tall, inout vec2 lean) {
  // Short turf at the feeding patch, including while the birds circle.
  // The existing sward noise still varies each clump and individual blade.
  if (uForage.z > 0.0) {
    vec2 d = root - uForage.xy;
    tall *= 1.0 - 0.71 * uForage.z * (1.0 - smoothstep(64.0, 225.0, dot(d, d)));
  }
  for (int i = 0; i < uGrazerCount; i++) {
    vec4 frame = uGrazers[3 * i];
    vec2 d = root - frame.xy;
    if (dot(d, d) > 3.0) continue;
    vec2 side = vec2(-frame.w, frame.z);
    float f = dot(d, frame.zw), w = dot(d, side);
    vec4 back = uGrazers[3 * i + 1], front = uGrazers[3 * i + 2];
    float foot = f - back.x, tail = f - back.z;
    vec2 toes = vec2(foot - clamp(foot, -0.13, 0.23), abs(w) - 0.114);
    vec2 rest = vec2(tail - clamp(tail, -1.19, -0.62), w);
    vec2 paw = vec2(f - front.x, abs(w) - 0.117);
    vec2 nose = vec2(f - front.z, w);
    float pressure = max(
      max(back.y * (1.0 - smoothstep(0.001, 0.031, dot(toes, toes))),
          back.w * (1.0 - smoothstep(0.001, 0.036, dot(rest, rest)))),
      max(front.y * (1.0 - smoothstep(0.001, 0.024, dot(paw, paw))),
          front.w * (1.0 - smoothstep(0.003, 0.048, dot(nose, nose)))));
    if (pressure <= 0.0) continue;
    lean += side * clamp(w * 16.0, -1.0, 1.0) * (pressure * tall * 0.48);
    tall *= 1.0 - 0.72 * pressure;
    return 1.0 - pressure * 0.48;
  }
  return 1.0;
}
`;

const BLADE_VERTEX = /* glsl */ `${HEADER}${CAMERA_GLSL}${NOISE_GLSL}${HEIGHT_GLSL}${PAINT_GLSL}${WIND_GLSL}${SPOT_GLSL}
${GRAZE_GLSL}
in vec3 position; // side, share of height, which blade
in vec4 blade; // offset in the cell, facing, height
uniform float uPerRadian; uniform vec4 uLeaf;
out vec3 vWorld, vNormal, vTone; out vec4 vCoord;
void main() {
  Spot s;
  gl_Position = vec4(0.0, 0.0, -9.0, 1.0);
  if (!spot(s) || !paintSpot(s)) return;
  // Blades thin out one by one towards the edge of their layer.
  float sward = swardHeight(s.kind, s.at.xz, s.canopy), edge = uReach * (0.5 + 0.5 * fract(blade.w * 13.0 + s.r.y));
  sward = fringe(s, sward);
  float tall = sward * (0.55 + 0.75 * blade.w) * smoothstep(edge, edge * 0.8, distance(s.at.xz, uCamera.xz));
  if (tall < 0.012) return;
  placeSpot(s);
  float a = (blade.z + s.r.z) * 6.2832, t = position.y, dry = fract(blade.w * 17.0 + s.r.x * 5.0);
  // Where stock have not grazed it down, some has run up to seed over summer.
  bool seed = fract(blade.w * 29.0 + s.r.z * 13.0) > 1.0 - 0.02 * uLeaf.x && sward > 0.17 && s.kind != 2;
  if (seed) { tall = tall * 1.2 + 0.17; dry = 0.0; t = t > 0.5 ? mix(0.6, 1.0, t) : t * 1.9; } // a bare stem, then the head
  vec2 lean = vec2(cos(a), sin(a));
  vec3 p = s.at + vec3(blade.x - 0.5, 0.0, blade.y - 0.5) * uCell * 1.25;
  p.y -= dot(p.xz - s.at.xz, s.up.xz) / s.up.y;
  p.y += bankStep(s, p.xz);
  float w = windAt(p.xz), gust = min(w * 0.055, 0.9), beat = sin(uTime * (3.0 + dry) + p.x * 1.7 + p.z * 1.3 + blade.z * 9.0);
  vec2 bend = lean * (0.22 + 0.35 * fract(blade.w * 7.0)) * (seed ? 0.5 : 1.0) + uWind.xy * gust * (0.8 + 0.35 * beat);
  float over = length(bend);
  bend *= tall / max(1.0, over * 0.9);
  float contact = graze(p.xz, tall, bend);
  p.xz += bend * t * t;
  p.y += tall * t * (1.0 - 0.32 * min(over * over, 1.4) * t);
  vec3 to = normalize(uCamera - p), side = normalize(mix(vec3(-lean.y, 0.0, lean.x), normalize(cross(vec3(0.0, 1.0, 0.0), to)), 0.55));
  float eye = distance(p, uCamera), wide = max(0.0030 + 0.0026 * s.r.y, 0.75 * eye / uPerRadian) * (seed ? t < 0.8 ? 0.22 : 0.85 * step(t, 0.95) : pow(1.0 - t, 0.62));
  wide *= 1.0 - 0.33 * s.margin;
  p += side * position.x * wide;
  vWorld = p;
  vNormal = normalize(s.up + 0.55 * vec3(lean.x, 0.0, lean.y) * (0.4 + t));
  // Green growth with last season's straw standing in it; more where the paddock is browner.
  float straw = smoothstep(0.86, 1.5, s.tone.r / max(s.tone.g, 1e-3));
  vec3 fresh = s.tone * mix(vec3(0.74, 1.10, 0.74), vec3(0.96, 1.16, 0.72), fract(blade.w * 5.0 + s.r.y * 3.0)), old = s.tone * vec3(1.26, 1.14, 0.84);
  vTone = mix(fresh, old, step(dry, 0.16 + 0.5 * straw)) * (0.80 + 0.45 * blade.w) * mix(1.35, 1.75, s.canopy);
  vTone = bankTone(s, vTone);
  if (seed) vTone = mix(vTone, mix(vec3(0.21, 0.155, 0.070), vec3(0.17, 0.110, 0.068), s.r.y), t < 0.7 ? 0.35 : 1.0);
  vCoord = vec4(0.0, t, 0.0, contact * mix(0.5, 1.0, t) * (1.0 - 0.35 * s.canopy));
  gl_Position = uViewProj * vec4(fromCamera(p), 1.0);
}`;

// Complementary pixel masks keep both silhouettes at full size. The colour
// pass averages over frames, while the cached shadow map uses a fixed pattern.
const SEDGE_MASK = /* glsl */ `
#if defined(BANK_BLADES) || defined(BANK_CARDS)
flat in float vBlades;
#endif
void sedgeMask(float noise) {
  #ifdef BANK_BLADES
    if (noise >= vBlades) discard;
  #endif
  #ifdef BANK_CARDS
    if (noise < vBlades) discard;
  #endif
}`;

const BLADE_FRAGMENT = `${PLANT_FRAGMENT_HEAD}${SEDGE_MASK}
void main() {
  float noise = dither(gl_FragCoord.xy, uFrame);
  sedgeMask(noise);
  o = vec4(lit(vTone * mix(0.72, 1.12, vCoord.y), normalize(vNormal), vCoord.w, noise), 1.0);
}`;

const CARD_FRAGMENT = `${PLANT_FRAGMENT_HEAD}${SEDGE_MASK}
uniform sampler2DArray uLeafInk, uLeafTilt; uniform vec3 uLeafMean[${LEAF_LAYERS}];
void main() {
  float noise = dither(gl_FragCoord.xy, uFrame);
  vec4 t = texture(uLeafInk, vCoord.xyz, -1.0);
  if (t.a < 0.42 || fract(noise + 0.37) > smoothstep(0.5, 1.9, distance(uCamera, vWorld))) discard;
  sedgeMask(noise);
  vec3 c = pow(t.rgb, vec3(2.2)) / uLeafMean[int(vCoord.z + 0.5)];
  if (vTone.r > vTone.g) c = vec3(dot(c, vec3(0.25, 0.65, 0.1))); // dead growth keeps the shape, not the green
  vec3 n = normalize(vNormal);
  float ao = vCoord.w;
  if (vCoord.z != ${TUSSOCK}.0) {
    // Each leaf catches its own light, even in a mass of overlapping sprays.
    vec3 tilt = texture(uLeafTilt, vCoord.xyz, -1.0).rgb;
    vec3 right = normalize(vec3(n.z, 0.0, -n.x) + 1e-4);
    n = normalize(n + (tilt.x - 0.5) * right + (tilt.y - 0.5) * cross(n, right));
    ao *= 0.35 + 0.65 * tilt.b;
  }
  o = vec4(lit(vTone * c, n, ao, noise), 1.0);
}`;

const BANK_GLSL = /* glsl */ `${HEADER}${CAMERA_GLSL}${NOISE_GLSL}${HEIGHT_GLSL}${PAINT_GLSL}${ROOT_GLSL}
in vec3 position;
#ifdef CAST
${CAST_GLSL}
vec4 bankPosition(vec3 p) { return castPosition(p); }
#else
vec4 bankPosition(vec3 p) { return uViewProj * vec4(fromCamera(p), 1.0); }
#endif
in vec4 root, bank; // x, water level, z, seed or wet tip level; plant or limb parameters
uniform sampler2D uGroundMap;
uniform float uReach;
out vec3 vWorld, vNormal, vTone; out vec4 vCoord;
bool bankRoot(out vec3 at, out float fade, bool wood) {
  float d = distance(root.xz, uCamera.xz);
  float reach = wood && bank.w < 0.0 ? min(uReach, ${TWIG_REACH}.0) : uReach;
  if (d >= reach) return false;
  fade = 1.0 - smoothstep(0.72 * reach, reach, d);
  // The CPU already checked submerged wood against the wet channel. A
  // coarse land-cover cell on shore must not hide it and leave just a wake.
  if (wood && bank.w > 0.0) { at = root.xyz; return true; }
  vec2 uv = (root.xz - vec2(-5120.0, -7680.0)) / vec2(10240.0, 17920.0);
  if (any(lessThan(uv, vec2(0.0))) || any(greaterThanEqual(uv, vec2(1.0)))) return false;
  int kind = int(texelFetch(uGroundMap, ivec2(uv * vec2(1024.0, 1792.0)), 0).r * 255.0 + 0.5);
  bool cleared = kind == 2 || kind == 3 || kind == 4 || kind == 14;
  if (cleared && !wood) return false;
  float texel;
  vec2 p = paintUv(root.xz, texel);
  if (p.x < 0.0) return false;
  vec4 paint = textureLod(uPaintKind, p, 0.0);
  bool road = max(max(paint.r, paint.g), paint.b) > 0.06;
  if (!wood && (road || paint.a > 0.52)) return false;
  vec4 shape = textureLod(uPaintShape, p, 0.0);
  at = vec3(root.x, demHeight(root.xz) + shape.r, root.z);
  if (wood) {
    if (bank.w < 0.0) return !road && paint.a > 0.15 && shape.b < -0.005;
    // Where the bank is cleared, bury the butt but keep the tip in the water.
    if (road || cleared) at.y = min(at.y, root.y - 0.45);
    return true;
  }
  return shape.b < 0.02 && at.y >= root.y - 0.04;
}`;

// Both shapes measure the distance to the same painted root. Only submit
// both shapes within the transition, staggered from tuft to tuft.
const BANK_PLANT = /* glsl */ `${BANK_GLSL}${WIND_GLSL}
uniform float uBlades;
uniform vec4 uLeaf;
flat out float vBlades;
bool growing(out vec3 at, out float fade, bool blades) {
  if (!bankRoot(at, fade, false)) return false;
  vBlades = 0.0;
  if (bank.w == ${TUSSOCK}.0) {
    float edge = uBlades * (0.72 + 0.28 * root.w);
    vBlades = 1.0 - smoothstep(edge - ${SEDGE_BLEND}, edge + ${SEDGE_BLEND}, distance(uCamera, at));
  }
  if (blades ? vBlades <= 0.0 : vBlades >= 1.0) return false;
  fade *= 1.0 - smoothstep(0.55 + 0.29 * root.w, 0.99, rootCover(at.xz).r);
  return fade > 0.0;
}`;

const SEDGE_VERTEX = /* glsl */ `${BANK_PLANT}
in vec3 normal, blade;
void main() {
  gl_Position = vec4(0.0, 0.0, -9.0, 1.0);
  vec3 at; float fade;
  if (!growing(at, fade, true)) return;
  float angle = root.w * 6.2832, t = blade.x;
  mat2 turn = mat2(cos(angle), sin(angle), -sin(angle), cos(angle));
  float size = bank.z * fade;
  vec3 p = position;
  p.xz = turn * p.xz * (1.0 + 0.38 * t) + bank.xy * t * (0.035 + 0.19 * root.w);
  p.y *= 0.8 + 0.24 * fract(14.7 * root.w);
  float gust = min(0.21, 0.014 * windAt(at.xz)) * (0.74 + 0.26 * sin(3.1 * uTime + angle));
  p.xz += uWind.xy * gust * t * t;
  vWorld = at + p * size;
  vNormal = normal;
  vNormal.xz = turn * normal.xz;
  vNormal = normalize(vNormal + vec3(0.0, 0.38, 0.0));
  float hue = 0.7 * blade.z + 0.3 * root.w;
  vec3 live = mix(vec3(0.023, 0.042, 0.015), vec3(0.083, 0.114, 0.049), hue);
  vec3 straw = mix(vec3(0.084, 0.061, 0.032), vec3(0.21, 0.186, 0.123), hue);
  vTone = mix(live, straw, blade.y * blade.y + 0.09 * (1.0 - uLeaf.x)) * mix(0.48, 1.0, t);
  vCoord = vec4(0.0, t, 0.0, mix(0.25, 0.95, sqrt(t)));
  gl_Position = bankPosition(vWorld);
}`;

const BANK_VERTEX = /* glsl */ `${BANK_PLANT}
void main() {
  gl_Position = vec4(0.0, 0.0, -9.0, 1.0);
  vec3 at; float fade;
  if (!growing(at, fade, false)) return;
  float k = position.z, t = position.y, seed = root.w;
  vec3 r = hash23(ivec2(int(seed * 65536.0), int(k)));
  bool fern = bank.w == ${FERN}.0, sedge = bank.w == ${TUSSOCK}.0;
  bool cane = bank.w == ${BRAMBLE}.0;
  if (cane && r.z > 0.44 + 0.56 * uLeaf.x) return;
  bool runner = bank.z <= ${RUNNER_MAX};
  if (runner) {
    if (k > 3.0) return;
    fade *= 1.0 - smoothstep(12.0, 23.0, distance(uCamera, at));
    if (fade <= 0.0) return;
  }
  // Outer stems bow towards the light over the channel. A few tips trail
  // down the bank. The short, upright shoots fill in beneath their arch.
  float a = 6.2832 * seed + 2.4 * k + 0.55 * r.x;
  vec2 dir = vec2(cos(a), sin(a)), side = vec2(-dir.y, dir.x);
  float arch = fern ? 0.58 + 0.40 * r.y : sedge ? 0.09 + 0.23 * r.y : 0.04 + 0.89 * r.y;
  float size = bank.z * fade * (0.51 + 0.74 * r.x) * (fern ? 0.68 : sedge ? 0.63 : 1.0);
  float over = max(0.0, dot(dir, bank.xy));
  vec2 lean = dir * (0.17 + 0.77 * arch) + bank.xy * (0.17 + 0.51 * over);
  float drop = arch * (0.9 + 0.84 * over);
  if (cane) {
    // Upright shoots in the centre, trailing canes on the water side.
    arch = 0.47 + 0.48 * r.y;
    drop = arch * (0.79 + 1.06 * over);
    lean = dir * (0.31 + 0.46 * arch) + bank.xy * (0.13 + 0.49 * over);
  }
  float gust = min(0.32, windAt(at.xz) * 0.014) * (0.7 + 0.3 * sin(3.1 * uTime + k + seed * 40.0));
  if (runner) {
    // Half buried at the root, then scrambling sideways through the grass.
    arch = 0.8;
    lean = dir * 0.92 + bank.xy * 0.69;
    drop = 0.93 + 0.35 * over;
    gust *= 0.23;
  }
  vec3 p = at;
  float twist = r.z - 0.5;
  float width = fern ? 0.32 : sedge ? 0.43 : 0.34 + 0.17 * r.x;
  p.xz += size * (lean * t * (0.4 + 0.6 * t) + uWind.xy * gust * t * t + side * (position.x * width + twist * t * (0.87 - 1.28 * t)));
  p.y += size * (t * (1.0 + 0.58 * arch - drop * t) + 0.42 * twist * position.x * t) - (runner ? 0.015 : 0.045);
  vWorld = p;
  vNormal = normalize(vec3(dir.x, 0.3 + t * arch * 2.0, dir.y) + 0.38 * position.x * vec3(side.x, 0.0, side.y));
  vTone = mix(vec3(0.016, 0.032, 0.015), vec3(0.073, 0.098, 0.029), fract(seed * 23.0));
  if (sedge) vTone = mix(vec3(0.034, 0.053, 0.02), vec3(0.071, 0.103, 0.042), seed);
  if (cane) {
    vTone = mix(vec3(0.016, 0.037, 0.018), vec3(0.060, 0.094, 0.046), 0.44 * seed + 0.56 * r.x);
    vTone *= mix(vec3(1.45, 0.78, 0.68), vec3(1.0), uLeaf.x);
  }
  if (runner) vTone = mix(vec3(0.009, 0.036, 0.014), vec3(0.041, 0.087, 0.026), t * t);
  float openSky = smoothstep(0.04, 0.88, t);
  vTone *= (0.71 + 0.48 * r.z) * mix(0.24, 1.08, openSky);
  vCoord = vec4(0.5 + 0.5 * position.x, 1.0 - t, bank.w, mix(0.15, 1.0, openSky));
  gl_Position = bankPosition(p);
}`;

const LIMB_VERTEX = /* glsl */ `${BANK_GLSL}
void main() {
  gl_Position = vec4(0.0, 0.0, -9.0, 1.0);
  vec3 at; float fade;
  // bank holds the tip xz, butt radius and kind of wood.
  bool stick = bank.w > 0.5, stranded = bank.w < 0.0;
  if (stranded && position.z > 0.0) return; // no forks on the little twigs
  if (!bankRoot(at, fade, true)) return;
  float seed = hash2(ivec2(floor(root.xz * 100.0))), t = position.y, k = position.z;
  vec2 span = bank.xy - root.xz;
  float len = length(span);
  vec2 dir = span / max(len, 0.01);
  vec2 side = vec2(-dir.y, dir.x);
  // Each fork starts on a ring of the bent trunk. Some are snapped off near
  // the joint and others twist right back up out of the water.
  vec3 r = hash23(ivec2(int(seed * 65536.0), int(k)));
  float start = k == 1.0 ? 0.18 : k == 2.0 ? 0.36 : k == 3.0 ? 0.68 : 0.85;
  bool split = k == 2.0 && bank.z > 0.12;
  float twig = k == 0.0 ? 0.0 : t * (split ? 0.58 : 0.06 + 0.27 * r.x);
  float s = k == 0.0 ? t : start + twig * (0.18 + 0.66 * r.y);
  // Match wetStem in creekbank.js, including the bend between contacts.
  float bow = sin(s * PI), phase = 43.0 * bank.z;
  float turn = bow * (sin(s * 5.0 + phase * 7.0) * 0.034 + sin(s * 17.0 + phase * 12.0) * 0.009);
  turn += twig * (mod(k, 2.0) - 0.5) * (0.76 + 0.9 * r.z - 0.44 * t);
  vec3 p = at;
  p.xz += span * s + side * len * turn;
  float lift = mix(stick ? -0.33 : 2.5, -0.16, s) + bow * (1.0 + sin(13.0 * s + phase * 8.0));
  p.y = mix(root.y, root.w, s) + bank.z * lift;
  if (!stick) p.y += (1.0 - smoothstep(0.0, 0.53, s)) * (at.y - root.y - 3.5 * bank.z);
  p.y += len * twig * ((split ? -0.29 : 0.66 - r.z) + 0.22 * sin(t * 3.0));
  float a = position.x * 2.0 * PI;
  vNormal = vec3(side.x * cos(a), sin(a), side.y * cos(a));
  float radius = bank.z * (k == 0.0 ? 1.0 - 0.58 * t : (split ? 0.55 : 0.18 + 0.22 * r.x) * (1.0 - 0.83 * t));
  if (stranded) {
    float texel; vec2 uv = paintUv(p.xz, texel);
    p.y = demHeight(p.xz) + textureLod(uPaintShape, uv, 0.0).r + 0.42 * radius * fade;
  }
  p += vNormal * radius * fade * step(0.005, min(t, 1.0 - t));
  vWorld = p;
  float dry = smoothstep(0.0, 0.18, p.y - mix(root.y, root.w, s));
  vTone = vec3(0.082, 0.057, 0.038) * mix(0.36, 1.0, dry);
  vCoord = vec4(position.x, s * len, seed, (0.49 + 0.33 * vNormal.y) * mix(0.52, 1.0, dry));
  gl_Position = bankPosition(p);
}`;

const TUFT_VERTEX = /* glsl */ `${HEADER}${CAMERA_GLSL}${NOISE_GLSL}${HEIGHT_GLSL}${PAINT_GLSL}${WIND_GLSL}${SPOT_GLSL}
${GRAZE_GLSL}
in vec3 position; // side, up, which card
uniform float uInner; // nothing nearer than this
out vec3 vWorld, vNormal, vTone; out vec4 vCoord;
void main() {
  Spot s;
  gl_Position = vec4(0.0, 0.0, -9.0, 1.0);
  if (!spot(s) || s.kind == 2 || !paintSpot(s)) return;
  float tall = swardHeight(s.kind, s.at.xz, s.canopy);
  tall = fringe(s, tall);
  if (tall < 0.06) return;
  placeSpot(s);
  // Clumps of taller, tougher grass stand above the sward.
  float rank_ = smoothstep(0.5, 0.95, s.r.z) * (1.0 - 0.78 * s.margin);
  float steep = (uCamera.y - s.at.y) / s.eye; // from above, crossed cards would show as an X
  tall = (tall * 1.05 + 0.09 * rank_) * (0.7 + 0.6 * s.r.y) * s.fade * smoothstep(uInner, uInner * 1.5, s.eye + 6.0 * rank_) * smoothstep(0.5, 0.25, steep);
  if (tall < 0.03) return;
  float a = s.r.x * 6.2832 + position.z * 1.5708;
  vec2 dir = vec2(cos(a), sin(a));
  float w = windAt(s.at.xz), lean = min(w * 0.05, 0.8) * (0.85 + 0.3 * sin(uTime * 3.1 + s.at.x * 1.3 + s.at.z)) * tall;
  vec2 wind = uWind.xy * lean;
  float contact = graze(s.at.xz, tall, wind);
  vec3 p = s.at + vec3(dir.x, 0.0, dir.y) * position.x * (tall * 0.7 + 0.16 + 0.42 * (uCell - 0.42)) * (s.kind >= 5 && s.kind < 10 ? 0.6 : 1.0) + vec3(0.0, position.y * tall * 1.08 - 0.02, 0.0);
  p.y += bankStep(s, p.xz);
  p.xz += wind * position.y * position.y;
  p.y -= dot(p.xz - s.at.xz, s.up.xz) / s.up.y * (1.0 - position.y);
  vWorld = p; vNormal = normalize(s.up + 0.3 * vec3(-dir.y, 0.0, dir.x));
  float straw = smoothstep(0.86, 1.5, s.tone.r / max(s.tone.g, 1e-3));
  vTone = s.tone * mix(vec3(0.88, 1.10, 0.80), vec3(1.14, 1.08, 0.82), step(fract(s.r.y * 7.0), 0.12 + 0.5 * straw)) * mix(1.3, 1.7, s.canopy);
  vTone = bankTone(s, vTone);
  vCoord = vec4(position.x * 0.5 + 0.5, 1.0 - position.y, ${TUSSOCK}.0, contact * mix(0.55, 1.0, position.y) * (1.0 - 0.35 * s.canopy));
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
  if (share == 0.0) return;
  bool damp = s.kind == 9 || s.kind == 10;
  // A lower tangle of woody stems takes over in patches beside the bracken.
  // Use the same cells and blades, keeping gaps between stands.
  float bed = bracken(s.at.xz, share);
  float scrub = s.kind < 8 ? 0.0 : smoothstep(0.36, 0.79, valueNoise(s.at.xz * 0.19 - 81.0)) * (damp ? 0.88 : 0.51);
  if (s.r.z >= max(1.25 * bed, scrub) || !wooded(s.at.xz)) return;
  s.fade *= 1.0 - smoothstep(0.43 + 0.39 * s.r.x, 0.99, rootCover(s.at.xz).r);
  if (s.fade <= 0.0 || !paintSpot(s)) return;
  placeSpot(s);
  bool bush = scrub > 0.1 + 0.71 * bed && s.r.z < scrub;
  // Each frond stands on its own stalk, rises, and lies over towards the light.
  float k = position.z, own = fract(s.r.x * 9.0 + k * 0.618), a = (k + 0.7 * own) / 6.0 * 6.2832 + s.r.y * 6.0, t = position.y;
  float tall = (0.34 + 0.5 * hash2(ivec2(floor(s.at.xz * 7.0)))) * (0.6 + 0.6 * own) * s.fade;
  if (bush) tall *= 0.68 + 0.9 * scrub;
  vec2 dir = vec2(cos(a), sin(a)), side = vec2(-dir.y, dir.x);
  float wind = min(windAt(s.at.xz) * 0.017, 0.19) * t * t;
  float bob = sin(uTime * (1.7 + 0.2 * k) + s.r.x * 40.0 + k) * wind;
  float over = fract(own * 7.0), blade = smoothstep(0.2, 0.45, t);
  float reach = bush ? 0.15 + 0.68 * over : 0.42 + 0.54 * over;
  float droop = bush ? 0.28 + 0.45 * over : 0.56 + 0.39 * over;
  float twist = fract(own * 15.0) - 0.5;
  vec3 p = s.at;
  p.xz += dir * (0.05 + 0.17 * own + tall * t * (0.16 + reach * t));
  p.xz += tall * (side * twist * t * (1.0 - 1.42 * t) + uWind.xy * wind);
  p.y += tall * (t * (1.42 - droop * t) + bob * 0.59) - 0.018;
  p.y -= dot(p.xz - s.at.xz, s.up.xz) / s.up.y * (1.0 - 0.58 * t);
  p.xz += side * position.x * tall * (bush ? 0.43 : 0.33);
  // Leaflets hang off a twisting midrib. Upright tips can unfurl in a gust.
  p.y += position.x * tall * blade * (twist * (0.42 * t + bob) - 0.13 * position.x);
  vWorld = p;
  float slope = (1.42 - 2.0 * droop * t) / (0.16 + 2.0 * reach * t);
  vec2 facing = -dir * slope * 0.6 + side * (0.45 * position.x - twist * t);
  vNormal = normalize(vec3(facing.x, 1.0, facing.y));
  // Some have browned off, more of them on dry ground.
  float brown = step(damp ? 0.95 : 0.84, fract(own * 23.0));
  vec3 green = mix(vec3(0.014, 0.038, 0.012), vec3(0.056, 0.080, 0.019), fract(own * 5.0));
  if (bush) green = mix(vec3(0.012, 0.028, 0.014), green, t * t);
  vTone = mix(green, vec3(0.095, 0.058, 0.028), brown) * (0.8 + 0.4 * s.r.y);
  float layer = bush ? (damp ? ${BROADLEAF}.0 : ${SHRUB}.0) : ${FERN}.0;
  vCoord = vec4(position.x * 0.5 + 0.5, 1.0 - t, layer, mix(0.3, 1.0, t) * (1.0 - 0.45 * s.canopy));
  gl_Position = uViewProj * vec4(fromCamera(p), 1.0);
}`;

const WOOD_HEAD = /* glsl */ `${HEADER}${CAMERA_GLSL}${NOISE_GLSL}${HEIGHT_GLSL}${PAINT_GLSL}${SPOT_GLSL}
in vec3 position; // round it, along it from -1 to 1, piece
out vec3 vWorld, vNormal, vTone; out vec4 vCoord;
float fallenWood(int kind) {
  return kind == 8 ? 0.62 : kind == 9 ? 0.6 : kind == 10 ? 0.34 : kind == 6 ? 0.8 : kind == 7 ? 0.45 : kind == 11 ? 0.2 : 0.0;
}`;

const WOOD_VERTEX = /* glsl */ `${WOOD_HEAD}
void main() {
  Spot s;
  gl_Position = vec4(0.0, 0.0, -9.0, 1.0);
  if (!spot(s)) return;
  // Keep the twigs and branches in place. The largest pieces now grow
  // separately, so the detail on a log never costs a vertex on a twig.
  float share = fallenWood(s.kind);
  if (s.r.z > share || s.r.z <= 0.02 * share || !paintSpot(s)) return;
  placeSpot(s);
  float own = hash2(ivec2(floor(s.at.xz * 11.0))), branch = step(s.r.z, 0.2 * share);
  float long_ = mix(0.16 + 0.5 * own, 0.7 + 1.6 * own, branch) * 0.5;
  float thick = mix(0.007 + 0.006 * own, 0.018 + 0.026 * own, branch) * smoothstep(0.0, 0.4, s.fade);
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

const LOG_VERTEX = /* glsl */ `${WOOD_HEAD}
out vec4 vDecay; // moss cover, broken end, trunk axis
float bow(float t, float phase) { return (sin(t * 2.4 + phase) - sin(phase)) * 0.085; }
void main() {
  gl_Position = vec4(0.0, 0.0, -9.0, 1.0);
  Spot s;
  if (!spot(s) || s.r.z >= fallenWood(s.kind) || !paintSpot(s)) return;
  placeSpot(s);
  float k = position.z, own = hash2(ivec2(floor(s.at.xz * 11.0)));
  float damp = s.kind == 9 || s.kind == 10 ? 1.0 : 0.22 * s.canopy;
  float age = fract(own * 43.0), fade = s.fade * (1.0 - smoothstep(14.0, 20.0, abs(s.at.y - uCamera.y)));
  if (fade <= 0.0 || (k > 0.0 && (s.eye >= 15.0 || age < 0.88 - 0.32 * damp))) return;
  float a = s.r.x * 2.0 * PI, span = 1.1 + 1.7 * own, phase = s.r.y * 9.0;
  vec2 dir = vec2(cos(a), sin(a)), side = vec2(-dir.y, dir.x);
  // Reject the whole piece if the bent centreline crosses a track, a
  // cleared patch, a standing trunk or a creek. All rings must agree.
  float roots = 0.0;
  for (int i = -2; i <= 2; i++) {
    float t = 0.5 * float(i);
    vec2 xz = s.at.xz + span * (dir * t + side * bow(t, phase));
    if (!wooded(xz)) return;
    roots = max(roots, rootCover(xz).r);
    float texel; vec2 uv = paintUv(xz, texel);
    if (uv.x >= 0.0 && (textureLod(uPaintKind, uv, 0.0).a > 0.05 || textureLod(uPaintShape, uv, 0.0).b > 0.0)) return;
  }
  fade *= 1.0 - smoothstep(0.59, 0.94, roots);
  if (fade <= 0.0) return;
  // Three overlapping brackets on one side of an older trunk. Their roots
  // sit in the same bent, tapering wood regardless of the slope.
  float y = position.y, angle = (position.x - 0.25) * 2.0 * PI;
  float t = k == 0.0 ? y : (s.r.y - 0.5) + (k - 2.0) * 0.09 / span;
  vec3 p = s.at;
  p.xz += span * (dir * t + side * bow(t, phase));
  float radius = fade * (0.10 + 0.14 * own) * (1.0 - 0.35 * smoothstep(-0.7, 1.0, t));
  float texel; vec2 uv = paintUv(p.xz, texel);
  p.y = demHeight(p.xz) + (uv.x < 0.0 ? 0.0 : textureLod(uPaintShape, uv, 0.0).r) + 0.4 * radius;
  if (k == 0.0) {
    float end = step(0.999, abs(t));
    vec3 n = vec3(side.x * cos(angle), sin(angle), side.y * cos(angle));
    float rib = 1.0 + 0.096 * sin(3.0 * angle + t + phase) + 0.064 * cos(5.0 * angle + t * 4.0);
    p += n * (radius * rib * (1.0 - end));
    // Splinters run past the rotten heartwood at either broken end.
    float split = 0.23 + 0.71 * sin(angle * 3.0 + phase + t);
    p.xz += dir * t * radius * step(0.95, abs(t)) * mix(split, -0.83, end);
    vNormal = mix(n, vec3(dir.x, 0.0, dir.y) * t, end);
    vTone = mix(vec3(0.16, 0.128, 0.093), vec3(0.057, 0.034, 0.022), age);
    vCoord = vec4(position.x, t * span + own * 7.0, own, (0.68 + 0.31 * n.y) * (1.0 - 0.4 * s.canopy));
    vDecay = vec4(0.4 * age + 0.25 * damp, end, dir);
  } else {
    float flank = s.r.x > 0.5 ? 1.0 : -1.0;
    float cap = (1.0 - smoothstep(8.0, 15.0, s.eye)) * fade;
    float width = cap * (0.045 + 0.039 * fract(own * 13.0 + k * 0.618) + 0.16 * radius);
    float r = sqrt(max(0.0, 1.0 - y * y));
    vec2 edge = dir * cos(angle) + side * sin(angle);
    p.xz += side * flank * radius * 0.70 + width * r * edge * (1.0 + 0.11 * sin(3.0 * angle + k));
    p.y += radius * (0.27 + 0.17 * (k - 2.0)) + width * (0.19 * y + 0.12 * r * sin(angle));
    vNormal = normalize(vec3(edge.x * r, y * 4.0, edge.y * r));
    vTone = mix(vec3(0.122, 0.044, 0.010), vec3(0.35, 0.155, 0.038), fract(phase + k * 0.3));
    vCoord = vec4(r, y, -1.0, 0.56 + 0.35 * y);
    vDecay = vec4(0.0);
  }
  vWorld = p;
  gl_Position = uViewProj * vec4(fromCamera(p), 1.0);
}`;

const WOOD_FRAGMENT = `${PLANT_FRAGMENT_HEAD}
uniform sampler2DArray uBarkA;
#ifdef LOGS
in vec4 vDecay;
uniform sampler2DArray uBarkN;
#endif
void main() {
  vec3 uv = vec3(vCoord.xy, vCoord.z > 0.5 ? 0.0 : 1.0);
  vec3 n = normalize(vNormal), scan = pow(texture(uBarkA, uv).rgb, vec3(2.2));
  // Grey where the bark has gone, and dark with damp underneath.
  float grain = dot(scan, vec3(0.3, 0.5, 0.2)), bare = smoothstep(0.45, 0.6, valueNoise(vCoord.xy * vec2(4.0, 1.3) + vCoord.z * 50.0));
  float crack = smoothstep(0.30, 0.48, valueNoise(vec2(vCoord.x * 11.0, vCoord.y * 1.4)) * 0.6 + valueNoise(vec2(vCoord.x * 29.0, vCoord.y * 3.7)) * 0.4);
  vec3 albedo = mix(vTone * (0.4 + 7.5 * grain), vec3(0.195, 0.172, 0.142) * (0.7 + 3.0 * grain), bare * 0.7) * (1.0 - 0.45 * uWet) * mix(0.55, 1.0, vCoord.w) * mix(0.42, 1.0, crack);
  #ifdef LOGS
    if (vCoord.z < 0.0) {
      // Pale new growth along a scalloped lip, rust bands further in.
      float r = vCoord.x;
      albedo = mix(vTone * (0.79 + 0.21 * sin(31.0 * r)), vec3(0.57, 0.414, 0.225), smoothstep(0.86, 0.97, r));
      albedo = mix(vec3(0.27, 0.185, 0.105), albedo, smoothstep(-0.48, -0.1, vCoord.y));
    } else {
      // Moss spreads in islands up the damp side. Fine tufts catch light
      // against the dark bark where the colony breaks up.
      float green = fbm(vCoord.xy * vec2(6.0, 3.7));
      float moss = smoothstep(0.67, 0.83, green + vDecay.x + 0.17 * n.y - 0.16);
      vec3 tuft = mix(vec3(0.026, 0.039, 0.007), vec3(0.092, 0.119, 0.026), smoothstep(0.18, 0.64, green));
      albedo = mix(albedo, tuft * (0.65 + 4.0 * grain) * (1.0 - 0.33 * uWet), moss);
      albedo = mix(albedo, vec3(0.135, 0.078, 0.039) * (1.0 - vDecay.y) * crack, smoothstep(0.0, 0.1, vDecay.y));
      // Fibres run along the trunk, softened where the moss has grown in.
      vec3 bump = texture(uBarkN, uv).rgb, axis = vec3(vDecay.z, 0.0, vDecay.w);
      float relief = (1.0 - vDecay.y) * (0.86 - 0.56 * moss);
      n = normalize(n + (cross(n, axis) * (2.0 * bump.x - 1.0) - axis * (2.0 * bump.y - 1.0)) * relief);
      albedo *= 0.6 + 0.4 * bump.z;
    }
  #endif
  float cloud = cloudSun(vWorld), sun = ridgeSun(vWorld.xz, 0.2) * cloud;
  vec3 bounce = bounceAt(vWorld.xz, cloud, uWet);
  if (sun > 0.001) sun *= nearSun(vWorld, n, distance(uCamera, vWorld), dither(gl_FragCoord.xy, uFrame));
  // Skylight has come down through leaves, which keep the blue.
  vec3 direct = albedo * uSunLight / PI * max(dot(n, uSunDir), 0.0) * sun;
  vec3 sky = albedo * skyLight(n, bounce) * vCoord.w * vec3(1.0, 0.94, 0.76);
  o = contactLight(sky + direct, sky, direct);
}`;

// Keep one bit per cover cell after the ground texture leaves the CPU.
// The shader still decides which individual plants can grow.
function woodland({ map, width, height, x0, y1, cell }) {
  const bits = new Uint8Array(Math.ceil(width * height / 8));
  for (let i = 0; i < width * height; i++) {
    const kind = map[i * 4];
    if (kind >= 6 && kind <= 12) bits[i >> 3] |= 1 << (i & 7);
  }
  return (x, z, rx, rz) => {
    const left = Math.max(0, Math.floor((x - rx - x0) / cell)), right = Math.min(width - 1, Math.floor((x + rx - x0) / cell));
    const top = Math.max(0, Math.floor((z - rz + y1) / cell)), bottom = Math.min(height - 1, Math.floor((z + rz + y1) / cell));
    for (let j = top; j <= bottom; j++) {
      for (let i = j * width + left; i <= j * width + right; i++) if (bits[i >> 3] & (1 << (i & 7))) return true;
    }
    return false;
  };
}

export class Meadow {
  constructor(shared, water, terrain, cover, habitat) {
    this.wooded = cover && woodland(cover);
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
    this.logs = make(LOG_VERTEX, WOOD_FRAGMENT, ...sheets(4, [0, 0.125, 0.25, 0.375, 0.5, 0.625, 0.75, 0.875, 1], [-1, -0.97, -0.6, -0.3, 0, 0.3, 0.6, 0.97, 1]));
    this.logs.mesh.material.defines = { LOGS: 1 };
    this.water = water;
    this.habitat = habitat;
    const fan = sedge();
    const uBlades = uniform(0);
    this.plants = make(BANK_VERTEX, CARD_FRAGMENT, ...sheets(7, [-1, 1], [0, 0.37, 0.72, 1]), { uBlades });
    this.sedges = make(SEDGE_VERTEX, BLADE_FRAGMENT,
      [['position', fan.position, 3], ['normal', fan.normal, 3], ['blade', fan.blade, 3]], fan.index, { uBlades, uReach: this.plants.uniforms.uReach });
    this.plants.mesh.material.defines = { BANK_CARDS: 1 };
    this.sedges.mesh.material.defines = { BANK_BLADES: 1 };
    this.limbs = make(LIMB_VERTEX, WOOD_FRAGMENT, ...sheets(5, [0, 0.167, 0.333, 0.5, 0.667, 0.833, 1], LIMB_RINGS));
    // Reuse the same roots and leaves when the nearest sun map refreshes.
    this.casters = new THREE.Group();
    this.bankMeshes = [this.plants.mesh, this.limbs.mesh, this.sedges.mesh];
    for (const mesh of this.bankMeshes) {
      const caster = new THREE.Mesh(mesh.geometry, new THREE.RawShaderMaterial({
        colorWrite: false,
        glslVersion: THREE.GLSL3, side: THREE.DoubleSide, uniforms: mesh.material.uniforms,
        vertexShader: mesh.material.vertexShader, defines: { ...mesh.material.defines, CAST: 1 },
        fragmentShader: `${HEADER}${NOISE_GLSL}${SEDGE_MASK}
in vec4 vCoord; uniform sampler2DArray uLeafInk; out vec4 o;
void main() {
  #ifdef BANK_CARDS
    if (texture(uLeafInk, vCoord.xyz).a < 0.42) discard;
  #endif
  sedgeMask(dither(gl_FragCoord.xy, 0.0));
  o = vec4(1.0);
}`,
      }));
      caster.frustumCulled = false;
      this.casters.add(caster);
    }
    this.litter = new Litter(common, terrain);
    this.group.add(this.litter.group);
    this.setDetail(1);
  }

  // Detail 1 is some 20,000 clumps of blades; lower thins and draws in the grass.
  setDetail(detail) {
    this.litter.setDetail(detail);
    const set = (layer, cell, reach) => {
      const { mesh, uniforms } = layer;
      layer.view = null;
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
    set(this.logs, 5, 32 * Math.sqrt(detail));
    this.inner.value = 5.5 * Math.sqrt(detail);
    this.beyond.value = 24 * Math.sqrt(detail);
    this.plants.uniforms.uReach.value = this.limbs.uniforms.uReach.value = 52 * Math.sqrt(detail);
    this.sedges.uniforms.uBlades.value = 18 * Math.sqrt(detail);
    this.bankEye = null;
  }

  cast({ k }) {
    this.casters.visible = k === 0 && (this.plants.mesh.visible || this.limbs.mesh.visible);
    this.bankMeshes.forEach((m, i) => { this.casters.children[i].visible = m.visible; });
  }

  // Return whether the nearest shadow map needs a refresh, even when
  // only the camera height or the selected detail changes.
  select(clearance, perRadian, view, width) {
    this.litter.select(clearance, perRadian, view, width);
    this.perRadian.value = perRadian;
    // Grass follows the eye in the shader. Forest strips also depend on
    // the ground below them, so refresh those at metre intervals.
    const { x, z } = this.plants.uniforms.uCamera.value;
    const px = Math.round(x), pz = Math.round(z);
    const show = (layer, limit, margin) => {
      layer.mesh.visible = clearance < limit;
      if (!layer.mesh.visible) return;
      const woods = margin != null && this.wooded;
      const moved = woods && (layer.x !== px || layer.z !== pz);
      if (moved || layer.width !== width || !layer.view?.equals(view)) {
        // Allow half a metre for rounding the eye plus 10 cm for float error.
        const keep = woods && ((dx, dz, rx, rz) => woods(px + dx, pz + dz, rx + margin + 0.6, rz + margin + 0.6));
        selectStrips(layer.mesh, view.elements, width, keep);
        layer.x = px;
        layer.z = pz;
        layer.width = width;
        (layer.view ??= new THREE.Matrix4()).copy(view);
      }
      layer.mesh.visible = layer.mesh.geometry.instanceCount > 0;
    };
    show(this.close, 4);
    show(this.blades, 9);
    show(this.tufts, 30);
    show(this.sward, 60);
    // Ferns and log centres must pass wooded(). Twigs use spot()'s
    // cover sample shifted by up to 0.45 of a ten-metre cell.
    show(this.ferns, 30, 0);
    show(this.wood, 20, 4.5);
    show(this.logs, 20, 0);
    const near = !!this.water && clearance < 30;
    if (near && (!this.bankEye || Math.hypot(this.bankEye.x - x, this.bankEye.z - z) > 8)) {
      // Leave a margin for the next eight metres of travel.
      const { plants, limbs, segments } = creekBanks(this.water, x, z, this.plants.uniforms.uReach.value + 8, this.habitat);
      const close = [], reach = this.sedges.uniforms.uBlades.value + SEDGE_BLEND + 8;
      for (let i = 0; i < plants.length; i += 8) {
        if (plants[i + 7] === TUSSOCK && Math.hypot(x - plants[i], z - plants[i + 2]) < reach) close.push(...plants.slice(i, i + 8));
      }
      setRoots(this.plants.mesh.geometry, plants);
      setRoots(this.sedges.mesh.geometry, close);
      setRoots(this.limbs.mesh.geometry, limbs);
      this.bankEye = { x, z, segments };
    }
    if (!near) this.bankEye = null;
    for (const mesh of this.bankMeshes) mesh.visible = near && mesh.geometry.instanceCount > 0;
    const reach = this.plants.mesh.visible || this.limbs.mesh.visible ? this.plants.uniforms.uReach.value : 0;
    const changed = reach !== (this.castReach ?? 0);
    this.castReach = reach;
    return changed;
  }
}

function setRoots(geometry, roots) {
  geometry.instanceCount = roots.length / 8;
  if (!roots.length) return;
  let buffer = geometry.attributes.root?.data;
  if (!buffer || buffer.array.length < roots.length) {
    if (buffer) geometry.dispose();
    buffer = new THREE.InstancedInterleavedBuffer(new Float32Array(roots.length * 2), 8).setUsage(THREE.DynamicDrawUsage);
    geometry.setAttribute('root', new THREE.InterleavedBufferAttribute(buffer, 4, 0));
    geometry.setAttribute('bank', new THREE.InterleavedBufferAttribute(buffer, 4, 4));
  }
  buffer.array.set(roots);
  buffer.clearUpdateRanges();
  buffer.addUpdateRange(0, roots.length);
  buffer.needsUpdate = true;
}

// Skip a strip only when every cell would fail a distance, view or cover test.
// Expand by a cell for the eye's position within it and a pixel for camera jitter.
function selectStrips({ geometry, material }, m, width, keep) {
  const { uCount, uCell, uReach } = material.uniforms;
  if (keep && !keep(0, 0, uReach.value, uReach.value)) {
    geometry.instanceCount = 0;
    return;
  }
  const count = uCount.value, cell = uCell.value;
  const half = (STRIP / 2 + 1) * cell;
  const radius = Math.hypot(half, cell);
  const reach2 = (uReach.value + radius) ** 2;
  const logs = material.defines.LOGS;
  const close2 = ((logs ? 7 : 3) + radius) ** 2;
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
        if (w < (logs ? -3 : 0) || Math.abs(side) > 1.35 * w + Math.abs(w) / width + (logs ? 9 : 2) + padX) continue;
      }
      if (keep && !keep(x - cell / 2, z, half - cell / 2, cell)) continue;
    }
    starts.array[n++] = start;
  }
  // An incomplete final strip always passes the wrap check above.
  geometry.instanceCount = n * STRIP - (STRIP - cells % STRIP) % STRIP;
  starts.clearUpdateRanges();
  starts.addUpdateRange(0, n);
  starts.needsUpdate = true;
}
