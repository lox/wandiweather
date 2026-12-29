// Draws the forest: full meshes near the eye, then flat pictures of the same
// meshes baked from 32 directions, relit every frame. Beyond those, ground.js
// shades the canopy as a surface.
import { THREE, HEADER, arrayTexture, loadArray, target, unbounded, uniform, vec2, vec3, vec4 } from './gpu.js';
import { CAMERA_GLSL, LIGHT_GLSL, NOISE_GLSL, frame, pick } from './frame.js';
import { CLUSTER, FORM, PACK, WOOD } from './forest.js';
import { LEAF_LAYERS } from './leaves.js';
import { OBJECT_BOUNCE_GLSL } from './bounce.js';
import { CANOPY_SUN_GLSL, TREETOP_GLSL } from './ground.js';
import { CAST_GLSL, SHADOW_GLSL } from './shadows.js';

const AZIMUTHS = 8;
const ELEVATIONS = 4;
const ELEVATION_STEP = (25 * Math.PI) / 180;
const COLUMNS = 4; // tree shapes across the picture atlas

// Foliage reflectance by form, and how the satellite sees a closed stand of it.
const FOLIAGE = [
  // summer leaf, stand as seen from above, gloss, thinness
  { leaf: [0.082, 0.088, 0.048], seen: [0.0307, 0.0310, 0.0131], gloss: 0.55, thin: 0.28 }, // dry gum
  { leaf: [0.067, 0.079, 0.042], seen: [0.0270, 0.0281, 0.0112], gloss: 0.65, thin: 0.28 }, // tall gum
  { leaf: [0.076, 0.087, 0.047], seen: [0.0340, 0.0328, 0.0129], gloss: 0.6, thin: 0.3 }, // open gum
  { leaf: [0.040, 0.057, 0.027], seen: [0.0240, 0.0255, 0.0097], gloss: 0.25, thin: 0.2 }, // pine
  { leaf: [0.062, 0.094, 0.030], seen: [0.0360, 0.0360, 0.0125], gloss: 0.35, thin: 0.6 }, // broadleaf
  { leaf: [0.076, 0.110, 0.036], seen: [0.0360, 0.0360, 0.0125], gloss: 0.4, thin: 0.6 }, // poplar
  { leaf: [0.044, 0.060, 0.028], seen: [0.0600, 0.0550, 0.0280], gloss: 0.15, thin: 0.15 }, // cypress
  { leaf: [0.074, 0.092, 0.042], seen: [0.0455, 0.0440, 0.0200], gloss: 0.3, thin: 0.5 }, // shrub
  { leaf: [0.064, 0.092, 0.033], seen: [0.0580, 0.0565, 0.0240], gloss: 0.35, thin: 0.55 }, // apple
  { leaf: [0.062, 0.096, 0.029], seen: [0.0550, 0.0530, 0.0220], gloss: 0.35, thin: 0.6 }, // nut
  { leaf: [0.051, 0.071, 0.033], seen: [0.0300, 0.0310, 0.0120], gloss: 0.25, thin: 0.3 }, // young pine
  { leaf: [0.082, 0.094, 0.048], seen: [0.0290, 0.0295, 0.0120], gloss: 0.6, thin: 0.35 }, // snow gum
  { leaf: [0.060, 0.076, 0.035], seen: [0.0340, 0.0328, 0.0129], gloss: 0.4, thin: 0.35 }, // wattle
  { leaf: [0.063, 0.096, 0.060], seen: [0.0360, 0.0360, 0.0125], gloss: 0.49, thin: 0.55 }, // willow
];
const DECIDUOUS = [FORM.broadleaf, FORM.poplar, FORM.apple, FORM.nut, FORM.willow];

const TREE_GLSL = /* glsl */ `
uniform vec3 uLeafColour[${FOLIAGE.length}], uSeen[${FOLIAGE.length}];
uniform vec2 uLeafLook[${FOLIAGE.length}]; // gloss, thinness
uniform vec4 uLeaf; // leaf cover, autumn, fresh spring growth
uniform sampler2D uAlbedo;
vec2 spin(vec2 v, float a) { float c = cos(a), s = sin(a); return vec2(v.x * c - v.y * s, v.x * s + v.y * c); }
bool sheds(int form) { return ${DECIDUOUS.map(f => 'form == ' + f).join(' || ')}; }
// A broad spray turns more readily than a stiff cluster of needles.
float leafTurn(int form, float wind) {
  bool needles = form == ${FORM.pine} || form == ${FORM.youngPine} || form == ${FORM.cypress};
  return (needles ? 0.13 : 0.32) * smoothstep(1.0, 13.0, wind);
}
// Leaf colour of one tree: its species, nudged by what the satellite saw there.
vec3 leafColour(int form, vec2 xz, float h) {
  vec3 seen = textureLod(uAlbedo, (xz - vec2(-5120.0, -7680.0)) / vec2(10240.0, 17920.0), 1.0).rgb;
  // Mostly its brightness: soil between small trees would otherwise turn them brown.
  vec3 ratio = clamp(seen * seen * 0.5 / uSeen[form], 0.55, 1.8);
  // Let the satellite set the tone of a whole stand. Separate neighbouring
  // crowns with the same tree hash on both sides of the mesh transition.
  bool pine = form == 3 || form == 10;
  float stand = pine ? 0.75 : (form < 3 || form == 11 ? 0.6 : 0.2);
  vec3 c = uLeafColour[form] * mix(vec3(1.0), mix(vec3(ratio.g), ratio, 0.35), stand);
  if (form == 12 && fract(h * 9.1) > 0.6) c = vec3(0.074, 0.092, 0.054); // silver wattle among the blackwoods
  c *= 1.0 + (pine ? 0.62 : 0.40) * (fract(h * 19.7) - 0.5);
  c.r *= 0.93 + 0.14 * fract(h * 3.7);
  if (sheds(form)) {
    c *= mix(vec3(0.70, 0.76, 0.92), vec3(1.22, 1.10, 0.86), fract(h * 13.7)); // from oak and elm to lime and ash
    c = mix(c, vec3(0.105, 0.165, 0.036), uLeaf.z * 0.8);
    float turn = clamp(uLeaf.y * 1.7 - 0.7 * fract(h * 5.3), 0.0, 1.0), pickHue = fract(h * 11.7);
    vec3 fall = (form == 5 || form == ${FORM.willow}) ? vec3(0.46, 0.30, 0.035) : pickHue < 0.45 ? vec3(0.44, 0.24, 0.03) : pickHue < 0.75 ? vec3(0.36, 0.11, 0.022) : vec3(0.21, 0.035, 0.02);
    c = mix(c, fall, turn);
  }
  return c;
}
`;

export const LEAF_LIGHT_GLSL = /* glsl */ `${OBJECT_BOUNCE_GLSL}
vec4 lightLeaf(vec3 albedo, vec3 n, vec3 toEye, float sun, float ao, vec2 look, vec3 bounce, vec3 extra) {
  float nl = dot(n, uSunDir);
  float front = clamp((nl + 0.1) / 1.1, 0.0, 1.0), back = clamp((0.1 - nl) / 1.1, 0.0, 1.0);
  float glow = pow(clamp(-dot(toEye, uSunDir), 0.0, 1.0), 4.0);
  // Light coming through a leaf is yellower and more saturated than light off it.
  vec3 through = pow(albedo, vec3(0.88)) * vec3(1.05, 1.15, 0.55) * look.y;
  vec3 direct = uSunLight / PI * sun * (albedo * front + through * (back + 0.75 * glow));
  vec3 sky = (albedo * skyLight(normalize(n + vec3(0.0, 0.35, 0.0)), bounce) + through * skyLight(normalize(vec3(0.0, 0.35, 0.0) - n), bounce)) * ao;
  vec3 h = normalize(toEye + uSunDir);
  float nh = max(dot(n, h), 0.0), f = 0.04 + 0.96 * pow(1.0 - max(dot(h, toEye), 0.0), 5.0);
  direct += uSunLight * sun * look.x * f * (pow(nh, 22.0) * 0.62) * max(nl, 0.0) * ao;
  vec3 L = direct + sky + extra;
  // Leaves receive the moving shadow but not screen-space contacts.
  // Store their beam share between opaque (1) and tracked geometry (>1.5).
  const vec3 luma = vec3(0.25, 0.60, 0.15);
  return vec4(L, 1.0 + 0.5 * saturate(dot(direct, luma) / max(dot(L, luma), 1e-9)));
}
`;

export const BARK_GLSL = /* glsl */ `
// Noise that meets across the texture seam. Only the circumferential
// coordinate repeats, so no two sections up the trunk shed the same pattern.
float barkNoise(float turn, float along, int ribs) {
  vec2 p = vec2(fract(turn) * float(ribs), along);
  ivec2 a = ivec2(floor(p));
  ivec2 b = ivec2(a.x + 1 == ribs ? 0 : a.x + 1, a.y);
  vec2 f = smoothstep(vec2(0.0), vec2(1.0), fract(p));
  return mix(mix(hash2(a), hash2(b), f.x), mix(hash2(a + ivec2(0, 1)), hash2(b + ivec2(0, 1)), f.x), f.y);
}
// Bark by species, in place of the scans' own colours. at is turns around the
// trunk and height, both in 0.9 m tiles.
vec3 barkColour(vec3 at, vec3 scan, float h) {
  float grain = dot(scan, vec3(0.3, 0.5, 0.2));
  float along = at.y + h * 17.0;
  if (at.z < 0.5) { // smooth gum: a skirt of old bark, curling away to show cream, pink and silver patches
    float patchiness = barkNoise(at.x + h, along * 0.83, 4);
    float turn = at.x + 0.073 * patchiness + h;
    float ribbon = barkNoise(turn, along * 0.55, 9) * 0.72 + barkNoise(turn, along * 2.6, 29) * 0.28;
    float skirt = 1.0 - smoothstep(1.5, 4.5 + h * 3.0, at.y);
    float edge = ribbon + 0.30 * skirt + 0.19 * fract(h * 5.7) - 0.75 + 0.5 * grain;
    vec3 fresh = mix(vec3(0.37, 0.325, 0.255), vec3(0.22, 0.235, 0.214), smoothstep(0.45, 0.54, patchiness));
    fresh = mix(fresh, vec3(0.31, 0.185, 0.122), 1.0 - smoothstep(0.25, 0.33, patchiness));
    vec3 old = mix(vec3(0.17, 0.136, 0.107), vec3(0.072, 0.049, 0.034), skirt);
    vec3 bark = mix(fresh, old, smoothstep(-0.035, 0.025, edge));
    return bark * (0.52 + 4.3 * grain) * (0.52 + 0.48 * smoothstep(0.0, 0.05, abs(edge)));
  }
  if (at.z < 1.5) { // stringybark: long furrows between grey ribs of fibre
    float turn = at.x + 0.048 * barkNoise(at.x, along * 1.3, 5);
    float rib = barkNoise(turn, along * 1.2, 17) * 0.62 + barkNoise(turn, along * 4.6, 51) * 0.38;
    vec3 fibre = mix(vec3(0.142, 0.094, 0.068), vec3(0.185, 0.171, 0.15), fract(h * 8.3));
    return fibre * mix(0.29, 1.22, smoothstep(0.28, 0.57, rib)) * (0.42 + 8.5 * grain);
  }
  if (at.z < 2.5) return mix(vec3(grain), scan, 0.6) * vec3(1.15, 1.0, 0.95); // pine
  return vec3(0.165, 0.150, 0.128) * (0.5 + 4.8 * grain);
}
vec3 damagedBark(vec3 bark, float bare) {
  vec3 wood = mix(vec3(0.235, 0.206, 0.17), vec3(0.35, 0.21, 0.115), smoothstep(0.56, 0.74, bare));
  return mix(bark, wood, smoothstep(0.06, 0.75, bare));
}
`;

export const WIND_GLSL = /* glsl */ `
uniform vec4 uWind; // direction it blows towards (x, z), speed, gust
uniform vec2 uGusts;
uniform float uTime;
float windAt(vec2 xz) { return mix(uWind.z * 0.55, uWind.w, smoothstep(0.3, 0.8, valueNoise((xz - uGusts) * 0.022))); }
vec3 sway(vec3 p, float w, float tall, vec4 bend, float h) {
  float lean = 0.00022 * w * w * tall, rate = 5.4 / sqrt(max(tall, 2.0));
  float beat = sin(uTime * rate + h * 40.0) + 0.5 * sin(uTime * rate * 1.73 + h * 90.0);
  p.xz += uWind.xy * lean * bend.x * (1.0 + 0.45 * beat);
  p.xz += vec2(-uWind.y, uWind.x) * lean * 0.3 * bend.x * sin(uTime * rate * 1.3 + h * 70.0);
  float t = uTime * (3.0 + 2.0 * bend.w) + bend.w * 60.0 + h * 20.0;
  p += vec3(sin(t), 0.6 * sin(t * 1.31 + 1.0), cos(t * 0.87)) * 0.011 * w * bend.y;
  return p;
}
`;

// Wind lifts hanging sprays broadside to the flow, exposing more of
// their surface to the sky. Edge-on sprays catch very little of it.
const LEAF_TURN_GLSL = /* glsl */ `
uniform vec4 uWind;
vec3 turnLeaf(vec3 n, float turn) {
  n.y += turn * abs(dot(n.xz, uWind.xy));
  return normalize(n);
}
`;

// grow.js stores a leaf card number in the upper half of a normalised byte.
const CARD_SCALE = 2.008, CARD_OFFSET = 1.008;
const CARD_NUMBER_GLSL = `float cardNumber(vec4 bend) { return bend.z * ${CARD_SCALE} - ${CARD_OFFSET}; }\n`;
const CAST_COVER = 0.7;

// Pine branches and leaf sprays can be interleaved. Give each its own
// draw range while leaving the original order for the picture atlas.
function visibleIndex({ attributes: { bend }, index }) {
  const wood = [], leaves = [];
  for (let i = 0; i < index.count; i += 3) {
    const first = index.getX(i);
    const part = bend.getZ(first) > 0.5 ? leaves : wood;
    part.push(first, index.getX(i + 1), index.getX(i + 2));
  }
  return { index: new THREE.BufferAttribute(new Uint16Array(wood.concat(leaves)), 1), split: wood.length };
}

// Each leaf triangle has one card number. Keep the vertex buffers shared
// with the visible mesh, but omit sprays that never cast, even in summer.
function shadowIndex({ attributes: { bend }, index }) {
  const kept = [];
  for (let i = 0; i < index.count; i += 3) {
    const first = index.getX(i);
    if (bend.getZ(first) * CARD_SCALE - CARD_OFFSET <= CAST_COVER) kept.push(first, index.getX(i + 1), index.getX(i + 2));
  }
  return new THREE.BufferAttribute(new Uint16Array(kept), 1);
}

const INSTANCE = /* glsl */ `${CARD_NUMBER_GLSL}
in vec4 place; // x, y, z, height
in vec4 build; // width scale, turn, hash, form
uniform float uNominal; // height the mesh was grown at
// Stretches a mesh to the surveyed height and crown. Limbs stay round, and as
// thick as a tree that tall needs them: a wide crown does not make a stout trunk.
vec3 grown(vec3 p, vec3 n, vec4 bend, out vec3 round_) {
  float tall = place.w / uNominal;
  vec3 size = vec3(build.x, tall, build.x);
  round_ = vec3(0.0);
  if (bend.z > 0.5) return p * size;
  vec3 out_ = n * bend.y * ${WOOD.toFixed(2)};
  round_ = out_ * pow(tall, 1.1) * pow(build.x / tall, 0.35); // from the middle of the limb to its bark
  return (p - out_) * size + round_;
}
`;

// Leaves overlap many times over, so a first pass masks out all but the nearest and
// a second lights only that. Both must place a leaf alike to the last bit, or trees
// turn black. invariant sees to that, but browsers on Windows ignore it, so the
// two passes also share one program.
const MESH_VERTEX = /* glsl */ `${HEADER}${CAMERA_GLSL}${NOISE_GLSL}${TREE_GLSL}${WIND_GLSL}${TREETOP_GLSL}
in vec3 position; in vec4 normal; in vec3 coord; in vec4 bend;
${INSTANCE}
uniform vec4 uRange; // this level of detail comes in over x..y and goes over z..w
uniform bool uMask;
invariant gl_Position;
out vec3 vWorld, vCoord; flat out int vLeaf;
out vec4 vNormal; out vec3 vTone; flat out vec4 vLook; flat out float vHash; // gloss, thinness, height, leaf turn
void main() {
  int form = int(build.w + 0.5);
  bool leaf = bend.z > 0.5;
  // Cards come and go one by one. Fading whole trees leaves ghosts of the parts that
  // differ between one level of detail and the next.
  float away = distance(uCamera, place.xyz + vec3(0.0, place.w * 0.5, 0.0)), own = leaf ? cardNumber(bend) : 0.5;
  if (own >= smoothstep(uRange.x, uRange.y, away) || own < smoothstep(uRange.z, uRange.w, away) || (leaf && sheds(form) && own > uLeaf.x)) {
    gl_Position = vec4(0.0, 0.0, -9.0, 1.0);
    return;
  }
  vec3 round_, p = grown(position, normal.xyz, bend, round_);
  // Leaves at the eye give way, and twigs with them, or they would stand there bare.
  float near = distance(uCamera, place.xyz + vec3(spin(p.xz, build.y), p.y).xzy);
  p -= round_ * (1.0 - smoothstep(1.3, 3.4, near)) * (1.0 - smoothstep(0.03, 0.08, length(round_)));
  p.xz = spin(p.xz, build.y);
  float w = windAt(place.xz);
  p = sway(p, w, place.w, vec4(bend.x, leaf ? bend.y : bend.z, bend.zw), build.z);
  vWorld = place.xyz + p;
  gl_Position = uViewProj * vec4(fromCamera(vWorld), 1.0);
  vCoord = coord;
  vLeaf = leaf ? 1 : 0;
  if (uMask) return;
  vec3 n = normalize(leaf ? normal.xyz / vec3(build.x, place.w / uNominal, build.x) : normal.xyz);
  // Sky hidden by the crowns around: most near the ground in closed forest.
  float roof = treetop(place.xz, 3.0);
  float under = smoothstep(2.0, 13.0, roof) * (1.0 - smoothstep(0.15, 1.0, p.y / max(roof, 1.0)));
  vNormal = vec4(vec3(spin(n.xz, build.y), n.y).xzy, normal.w * (1.0 - 0.68 * under));
  vHash = build.z;
  vLook = vec4(uLeafLook[form], place.w, leafTurn(form, w));
  vTone = leaf ? leafColour(form, place.xz, build.z) : vec3(bend.w, p.y, 0.0);
}`;

const MESH_FRAGMENT = /* glsl */ `${HEADER}${NOISE_GLSL}${LIGHT_GLSL}${LEAF_LIGHT_GLSL}${LEAF_TURN_GLSL}${BARK_GLSL}${SHADOW_GLSL}
in vec3 vWorld, vCoord, vTone; in vec4 vNormal; flat in vec4 vLook; flat in int vLeaf; flat in float vHash;
uniform sampler2DArray uLeafShape, uLeafInk, uLeafTilt, uBarkA, uBarkN;
uniform vec3 uLeafMean[${LEAF_LAYERS}], uCamera;
uniform float uFrame, uWet; uniform bool uMask;
out vec4 o;
const float SHARP = -1.5; // finer texture than the pixels need: temporal filtering sees to the rest
void mask() {
  if (vLeaf == 0) return;
  // Leaves at the eye would fill the view, and a spray seen edge on is a spear, so
  // they go one at a time: fading them together leaves ghosts of whole sprays.
  float eye = distance(uCamera, vWorld), facing = abs(dot(normalize(cross(dFdx(vWorld), dFdy(vWorld))), (uCamera - vWorld) / eye));
  vec2 leaf = texture(uLeafShape, vCoord, SHARP).rg; // cover, and the leaf's own number
  if (leaf.g > smoothstep(0.4, 2.2, eye) * smoothstep(0.08, 0.45, facing) || leaf.r < mix(0.42, 0.12 + 0.6 * leaf.g, smoothstep(8.0, 50.0, eye))) discard;
}
void main() {
  o = vec4(0.0);
  if (uMask) { mask(); return; }
  float noise = dither(gl_FragCoord.xy, uFrame);
  vec3 n = normalize(vNormal.xyz), toEye = normalize(uCamera - vWorld), albedo;
  float eye = distance(uCamera, vWorld), ao = vNormal.w, within = 1.0;
  if (vLeaf == 1) {
    vec4 t = texture(uLeafInk, vCoord, SHARP);
    vec3 tilt = texture(uLeafTilt, vCoord, SHARP).rgb;
    vec3 right = normalize(cross(vec3(0.0, 1.0, 0.0), n) + 1e-4), up = cross(n, right);
    n += ((tilt.x - 0.5) * right + (tilt.y - 0.5) * up) * (vCoord.z > ${CLUSTER - 0.5} ? 3.4 : 2.6);
    n = turnLeaf(n, vLook.w);
    albedo = pow(t.rgb, vec3(2.2)) / uLeafMean[int(vCoord.z + 0.5)] * vTone;
    ao = 0.12 + 0.88 * ao * (0.4 + 0.6 * tilt.b);
    within = mix(0.25, 1.0, smoothstep(0.3, 0.85, tilt.b)); // leaves behind stand in the shade of those in front
  } else {
    albedo = barkColour(vCoord, pow(texture(uBarkA, vCoord).rgb, vec3(2.2)), vHash);
    albedo = damagedBark(albedo, vTone.x);
    vec3 k = texture(uBarkN, vCoord).rgb;
    vec3 dx = dFdx(vWorld), dy = dFdy(vWorld); vec2 ux = dFdx(vCoord.xy), uy = dFdy(vCoord.xy);
    vec3 t = dx * uy.y - dy * ux.y, b = dy * ux.x - dx * uy.x;
    float s = inversesqrt(max(max(dot(t, t), dot(b, b)), 1e-12));
    n = normalize(n + (t * (k.x * 2.0 - 1.0) - b * (k.y * 2.0 - 1.0)) * s * 0.9);
    // The lower bole keeps a rough stocking of old bark. Split it into
    // narrow fibres where the trunk is close enough to resolve them.
    if (eye < 22.0 && vCoord.z < 1.5) {
      float rough = (1.0 - smoothstep(7.0, 22.0, eye)) * (1.0 - smoothstep(1.0, 5.5, vTone.y));
      float warp = barkNoise(vCoord.x, vCoord.y * 3.6 + vHash, 16);
      float turn = vCoord.x + vHash + 0.031 * warp;
      float rib = barkNoise(turn, vCoord.y * 4.8, 53);
      float fibre = barkNoise(turn + 0.006 * rib, vCoord.y * 13.2, 127);
      float crack = smoothstep(0.20, 0.48, 0.67 * rib + 0.33 * fibre);
      float stain = 1.0 - smoothstep(0.19, 1.08, vTone.y + 0.45 * (warp - 0.5));
      albedo = mix(albedo, albedo * (0.35 + 0.76 * crack) * (0.68 + 0.63 * fibre) * (1.0 - 0.42 * stain), rough);
      n = normalize(n + t * s * rough * (rib + 0.45 * fibre - 0.72));
    }
    ao *= 0.6 + 0.4 * k.z;
    albedo *= 1.0 - 0.45 * uWet;
  }
  float cloud = cloudSun(vWorld), sun = ridgeSun(vWorld.xz, vLook.z * 0.5) * cloud;
  vec3 bounce = bounceAt(vWorld.xz, cloud, uWet);
  if (sun > 0.001) {
    // Some light finds its way through the crown above, as the sky's does.
    float near = nearSun(vWorld, n, eye, noise);
    sun *= vLeaf == 1 ? within * mix(0.5 * vNormal.w, 1.0, near) : near;
  }
  if (vLeaf == 1) o = lightLeaf(albedo, n, toEye, sun, ao, vLook.xy * vec2(1.0 + uWet, 1.0), bounce, vec3(0.0));
  else {
    vec3 direct = uSunLight / PI * max(dot(n, uSunDir), 0.0) * sun, sky = skyLight(n, bounce) * ao;
    o = contactLight(albedo * (direct + sky), albedo * sky, albedo * direct);
  }
}`;

const CARD_VERTEX_COMMON = /* glsl */ `
in vec2 position;
in vec4 tree; // packed, see forest.js
uniform vec4 uShape[32]; // nominal height, nominal crown radius, widest reach, and reach above the middle as a share of the height
uniform vec4 uFormShapes[${FOLIAGE.length}]; // first shape, how many are full and how many slim, and the crown ratio that divides them
const float STEP = ${ELEVATION_STEP.toFixed(6)};
struct Tree { vec3 at; float tall; float wide; float turn; float h; int form; int shape; };
Tree unpackTree() {
  Tree t;
  float kind = floor(tree.w / 256.0);
  t.at = vec3(tree.x / ${PACK.xs.toFixed(1)} + ${PACK.x0.toFixed(1)}, tree.z / ${PACK.ys.toFixed(1)} + ${PACK.y0.toFixed(1)}, tree.y / ${PACK.zs.toFixed(1)} + ${PACK.z0.toFixed(1)});
  t.tall = mod(tree.w, 256.0) * 0.25;
  t.form = int(mod(kind, 16.0));
  t.h = mod(tree.x * 7.0 + tree.y * 13.0, 1021.0) / 1021.0;
  t.turn = mod(tree.x * 11.0 + tree.y * 5.0, 509.0) / 509.0 * 6.28318;
  vec4 s = uFormShapes[t.form];
  float ratio = 0.05 + 0.05 * floor(kind / 16.0), slim = step(ratio, s.w - 0.01);
  t.shape = int(s.x + slim * s.y + mod(tree.x + tree.y * 3.0, mix(s.y, s.z, slim)));
  t.wide = ratio * t.tall / uShape[t.shape].y;
  return t;
}
// Corner of a picture facing a direction, and which baked views lie around it.
vec3 pictureCorner(Tree t, vec3 to, out vec2 uv, out vec4 view) {
  float el = clamp(atan(to.y, length(to.xz)), 0.0, STEP * ${(ELEVATIONS - 1).toFixed(1)});
  vec2 flat_ = normalize(to.xz + vec2(1e-5, 0.0));
  vec3 d = vec3(flat_.x * cos(el), sin(el), flat_.y * cos(el)), right = vec3(flat_.y, 0.0, -flat_.x), up = cross(d, right);
  float hh = t.tall * uShape[t.shape].w * cos(el) + uShape[t.shape].z * t.wide * sin(el);
  vec2 local = spin(flat_, -t.turn);
  view = vec4(atan(local.x, local.y) / 6.28318 * ${AZIMUTHS}.0 + ${AZIMUTHS}.0, el / STEP, 0.0, 0.0);
  uv = position * 0.5 + 0.5;
  return t.at + vec3(0.0, t.tall * 0.5, 0.0) + right * position.x * uShape[t.shape].z * t.wide + up * position.y * hh;
}
`;

const CARD_FRAGMENT_COMMON = /* glsl */ `
uniform sampler2D uPictureA, uPictureB;
uniform vec2 uAtlas; // shapes across and down
vec2 pictureUv(vec2 uv, vec2 view, float shape, vec2 pick_, out vec2 size) {
  vec2 cell = vec2(mod(floor(view.x + pick_.x), ${AZIMUTHS}.0), min(floor(view.y + pick_.y), ${ELEVATIONS - 1}.0));
  vec2 at = (cell + clamp(uv, 0.02, 0.98)) / vec2(${AZIMUTHS}.0, ${ELEVATIONS}.0);
  size = 1.0 / (uAtlas * vec2(${AZIMUTHS}.0, ${ELEVATIONS}.0));
  return (vec2(mod(shape, uAtlas.x), floor(shape / uAtlas.x)) + at) / uAtlas;
}
`;

const CARD_VERTEX = /* glsl */ `${HEADER}${CAMERA_GLSL}${NOISE_GLSL}${LIGHT_GLSL}${TREE_GLSL}${WIND_GLSL}${TREETOP_GLSL}${CANOPY_SUN_GLSL}${CARD_VERTEX_COMMON}
uniform sampler2D uNormalCore;
uniform vec2 uCardRange, uShell;
uniform float uNearReach;
out vec3 vWorld, vTone; out vec2 vUv; out vec4 vView; out vec2 vShade; flat out vec4 vTree; flat out vec2 vLook;
void main() {
  Tree t = unpackTree();
  vec3 mid = t.at + vec3(0.0, t.tall * 0.5, 0.0), to = uCamera - mid;
  float eye = length(to);
  if (eye < uCardRange.x || eye > uShell.y) { gl_Position = vec4(0.0, 0.0, -9.0, 1.0); return; }
  vWorld = pictureCorner(t, to, vUv, vView);
  float w = windAt(t.at.xz);
  vWorld.xz += uWind.xy * 0.00022 * w * w * t.tall * vUv.y * vUv.y * (1.0 + 0.45 * sin(uTime * 5.4 / sqrt(max(t.tall, 2.0)) + t.h * 40.0));
  vTone = leafColour(t.form, t.at.xz, t.h);
  vLook = uLeafLook[t.form];
  vTree = vec4(float(t.shape), t.turn, eye, t.tall);
  // Fade the gust before the continuous canopy takes over from individual trees.
  vShade = vec2(1.0, leafTurn(t.form, w) * (1.0 - smoothstep(1250.0, uShell.x, eye)));
  // Shade from neighbours, at the crown's foot and top, where no shadow map reaches.
  if (eye > uNearReach * 0.75) {
    vec2 g = textureLod(uNormalCore, (t.at.xz - vec2(-5120.0, -7680.0)) / vec2(10240.0, 17920.0), 0.0).rg;
    vShade.x = canopySun(t.at.xz, t.tall * mix(0.35, 1.0, vUv.y), -g / sqrt(max(0.05, 1.0 - dot(g, g))), 0.5);
  }
  gl_Position = uViewProj * vec4(fromCamera(vWorld), 1.0);
}`;

const CARD_FRAGMENT = /* glsl */ `${HEADER}${NOISE_GLSL}${LIGHT_GLSL}${LEAF_LIGHT_GLSL}${LEAF_TURN_GLSL}${SHADOW_GLSL}${CARD_FRAGMENT_COMMON}
in vec3 vWorld, vTone; in vec2 vUv; in vec4 vView; in vec2 vShade; flat in vec4 vTree; flat in vec2 vLook;
uniform vec3 uCamera;
uniform vec2 uCardRange, uShell;
uniform float uFrame, uWet;
out vec4 o;
vec2 spin(vec2 v, float a) { float c = cos(a), s = sin(a); return vec2(v.x * c - v.y * s, v.x * s + v.y * c); }
void main() {
  // Every tree has noise of its own. If all shared it, ten thin trees in a row would hide no more sky than one.
  float noise = fract(dither(gl_FragCoord.xy, uFrame) + vTree.y), noise2 = fract(noise * 7.13 + 0.31), eye = vTree.z;
  if (noise > smoothstep(uCardRange.x, uCardRange.y, eye) || noise < smoothstep(mix(uShell.x, uShell.y, 0.35), uShell.y, eye)) discard;
  vec2 size; // choose one of the four nearest baked views; temporal filtering blends them
  vec2 uv = pictureUv(vUv, vView.xy, vTree.x, vec2(step(noise2, fract(vView.x)), step(fract(noise * 3.7 + 0.71), fract(vView.y))), size);
  vec2 gx = dFdx(vUv) * size, gy = dFdy(vUv) * size;
  vec4 a = textureGrad(uPictureA, uv, gx, gy);
  if (a.a < 0.1 + 0.75 * fract(noise + 0.37)) discard;
  // Shrunken pictures average in the empty background; take it back out.
  vec4 b = textureGrad(uPictureB, uv, gx, gy) / max(a.a, 0.04);
  a.rgb /= max(a.a, 0.04);
  vec2 e = b.xy * 2.0 - 1.0;
  vec3 n = vec3(e, 1.0 - abs(e.x) - abs(e.y));
  if (n.z < 0.0) n.xy = (1.0 - abs(n.yx)) * vec2(n.x >= 0.0 ? 1.0 : -1.0, n.y >= 0.0 ? 1.0 : -1.0);
  n = n.xzy;
  n.xz = spin(n.xz, vTree.y);
  n = turnLeaf(n, b.a > 0.5 ? vShade.y : 0.0);
  vec3 toEye = normalize(uCamera - vWorld);
  float cloud = cloudSun(vWorld), sun = ridgeSun(vWorld.xz, vTree.w * 0.5) * cloud;
  vec3 bounce = bounceAt(vWorld.xz, cloud, uWet);
  if (sun > 0.001) sun *= eye < uNearReach ? min(nearSun(vWorld, n, eye, noise), mix(1.0, vShade.x, smoothstep(0.75, 1.0, eye / max(uNearReach, 1.0)))) : vShade.x;
  vec3 c = a.rgb * a.rgb;
  if (b.a > 0.5) o = lightLeaf(c / 0.35 * vTone, n, toEye, sun, b.z, vLook * vec2(1.0 + uWet, 1.0), bounce, vec3(0.0));
  else o = vec4(c * (1.0 - 0.45 * uWet) * (uSunLight / PI * max(dot(n, uSunDir), 0.0) * sun + skyLight(n, bounce) * b.z), 1.0);
}`;

const BAKE_VERTEX = /* glsl */ `${HEADER}
in vec3 position; in vec4 normal; in vec3 coord; in vec4 bend;
uniform vec3 uRight, uUp, uBack; uniform vec4 uBox; // half width, half height, middle height, depth
uniform vec4 uCell; // clip scale and offset
uniform float uCover;
${CARD_NUMBER_GLSL}out vec3 vNormal, vCrown; out vec4 vCoord; flat out int vLeaf; out float vBare;
void main() {
  vCrown = position / vec3(uBox.x, 2.0 * uBox.z, uBox.x);
  vec3 p = position - vec3(0.0, uBox.z, 0.0);
  vec2 q = vec2(dot(p, uRight), dot(p, uUp)) / uBox.xy;
  vNormal = normal.xyz; vCoord = vec4(coord, normal.w); vLeaf = bend.z > 0.5 ? 1 : 0;
  vBare = bend.w;
  if (vLeaf == 1 && cardNumber(bend) > uCover) q = vec2(9.0);
  gl_Position = vec4(q * uCell.xy + uCell.zw, FAR_NEAR, 1.0);
}`;

const BAKE_FRAGMENT = /* glsl */ `${HEADER}${NOISE_GLSL}${BARK_GLSL}
in vec3 vNormal, vCrown; in vec4 vCoord; flat in int vLeaf; in float vBare;
uniform sampler2DArray uLeafInk, uLeafTilt, uBarkA;
uniform vec3 uLeafMean[${LEAF_LAYERS}];
layout(location = 0) out vec4 oA; layout(location = 1) out vec4 oB;
void main() {
  vec3 n = normalize(vNormal), c; float ao = vCoord.w, leaf = 0.0;
  if (vLeaf == 1) {
    vec4 t = texture(uLeafInk, vCoord.xyz);
    if (t.a < 0.4) discard;
    vec3 tilt = texture(uLeafTilt, vCoord.xyz).rgb;
    vec3 right = normalize(cross(vec3(0.0, 1.0, 0.0), n) + 1e-4), up = cross(n, right);
    n = normalize(n + ((tilt.x - 0.5) * right + (tilt.y - 0.5) * up) * 0.7);
    c = pow(t.rgb, vec3(2.2)) / uLeafMean[int(vCoord.z + 0.5)] * 0.35;
    ao *= 0.3 + 0.7 * tilt.b; leaf = 1.0;
    // The distant picture loses the gaps and self-shadow of a mesh. Bake
    // the shelter of the crown into its existing maps. Tilt normals towards
    // its outside so the bright side still follows the Sun.
    vec3 outward = vec3(vCrown.x, (vCrown.y - 0.72) * 1.5, vCrown.z);
    n = normalize(n + 0.72 * normalize(outward + 0.001));
    float top = smoothstep(0.34, 0.99, vCrown.y);
    float edge = smoothstep(0.23, 0.85, length(vCrown.xz));
    float open = mix(top, edge, 0.25);
    ao *= 0.48 + 0.61 * open;
    c *= 0.53 + 0.71 * open;
  } else {
    c = barkColour(vCoord.xyz, pow(texture(uBarkA, vCoord.xyz).rgb, vec3(2.2)), 0.5);
    c = damagedBark(c, vBare);
  }
  vec3 m = n.xzy; m /= abs(m.x) + abs(m.y) + abs(m.z);
  if (m.z < 0.0) m.xy = (1.0 - abs(m.yx)) * vec2(m.x >= 0.0 ? 1.0 : -1.0, m.y >= 0.0 ? 1.0 : -1.0);
  oA = vec4(sqrt(min(c, 1.0)), 1.0);
  oB = vec4(m.xy * 0.5 + 0.5, ao, leaf);
}`;

const FADE = { near: [30, 40], mesh: [118, 140] };

export class Trees {
  constructor(renderer, manifest) {
    this.renderer = renderer;
    this.manifest = manifest;
    this.tiles = [];
    this.group = new THREE.Group();
    this.casters = new THREE.Group();
    this.detail = 1; // scales the distances at which detail drops
  }

  async load({ shapes, leaves }, { barkSize, frame: cell }) {
    const { files, textures } = this.manifest;
    const array = (data, options) => uniform(arrayTexture(data, leaves.size, leaves.layers, options));
    const bark = (kind) => loadArray(Array.from({ length: textures.bark.count }, (_, i) => files[`tex/bark-${i}-${kind}.webp`]), barkSize);
    const [barkA, barkN] = await Promise.all([bark('a'), bark('n')]);
    this.shared = {
      uLeafInk: array(leaves.ink), uLeafTilt: array(leaves.tilt), uLeafShape: array(leaves.shape, { format: THREE.RGFormat, anisotropy: 1 }), uBarkA: uniform(barkA), uBarkN: uniform(barkN),
      uLeafMean: uniform(leaves.means.map((m) => vec3(...m))),
      uLeafColour: uniform(FOLIAGE.map((f) => vec3(...f.leaf))), uSeen: uniform(FOLIAGE.map((f) => vec3(...f.seen))), uLeafLook: uniform(FOLIAGE.map((f) => vec2(f.gloss, f.thin))),
      ...pick('uLeaf'),
    };
    this.shapes = shapes.map((s) => {
      let wide = 0;
      let high = 0.5; // a few leaves stand above the nominal height
      const p = s.lods[0].position;
      for (let i = 0; i < p.length; i += 3) {
        wide = Math.max(wide, Math.hypot(p[i], p[i + 2]));
        high = Math.max(high, p[i + 1] / s.height - 0.5);
      }
      const lods = s.lods.map((l) => {
        const attributes = {
          position: new THREE.BufferAttribute(l.position, 3), normal: new THREE.BufferAttribute(l.normal, 4, true),
          coord: new THREE.BufferAttribute(l.coord, 3), bend: new THREE.BufferAttribute(l.bend, 4, true),
        };
        return { attributes, index: new THREE.BufferAttribute(l.index, 1) };
      });
      return { ...s, wide, high, lods };
    });
    this.forms = FOLIAGE.map((_, f) => {
      const own = this.shapes.filter((s) => s.form === f);
      const slim = own.filter((s) => s.below);
      return { first: this.shapes.indexOf(own[0]), full: own.length - slim.length, slim: slim.length, below: slim[0]?.below ?? 0 };
    });
    this.bake(cell);
  }

  // Draws every shape from all round, in the leaf uLeaf gives it.
  bake(cell) {
    const { renderer, shapes } = this;
    const rows = Math.ceil(shapes.length / COLUMNS);
    const w = COLUMNS * AZIMUTHS * cell;
    const h = rows * ELEVATIONS * cell;
    this.pictures?.dispose();
    this.pictures = target(w, h, { type: THREE.UnsignedByteType, mips: true, depth: true, count: 2 });
    const reversed = renderer.capabilities.reversedDepthBuffer;
    const material = new THREE.RawShaderMaterial({
      glslVersion: THREE.GLSL3, side: THREE.DoubleSide, vertexShader: BAKE_VERTEX.replace('FAR_NEAR', reversed ? 'dot(p, uBack) / uBox.w * 0.5 + 0.5' : '-dot(p, uBack) / uBox.w'), fragmentShader: BAKE_FRAGMENT,
      uniforms: { ...this.shared, uRight: uniform(vec3()), uUp: uniform(vec3()), uBack: uniform(vec3()), uBox: uniform(vec4()), uCell: uniform(vec4()), uCover: uniform(1) },
    });
    const scene = new THREE.Scene();
    const camera = new THREE.Camera();
    camera.updateProjectionMatrix = () => {};
    const mesh = new THREE.Mesh(undefined, material);
    mesh.frustumCulled = false;
    scene.add(mesh);
    renderer.setRenderTarget(this.pictures);
    renderer.setClearColor(0x000000, 0);
    renderer.clear(true, true, false);
    renderer.autoClear = false;
    // three makes the smaller sizes again after each draw, so hold it off until the last.
    const { textures } = this.pictures;
    for (const t of textures) t.generateMipmaps = false;
    const u = material.uniforms;
    shapes.forEach((s, k) => {
      const g = unbounded(new THREE.BufferGeometry());
      for (const [name, a] of Object.entries(s.lods[0].attributes)) g.setAttribute(name, a);
      g.setIndex(s.lods[0].index);
      mesh.geometry = g;
      u.uCover.value = DECIDUOUS.includes(s.form) ? frame.uLeaf.value.x : 1;
      for (let e = 0; e < ELEVATIONS; e++) {
        for (let a = 0; a < AZIMUTHS; a++) {
          const az = (a / AZIMUTHS) * Math.PI * 2;
          const el = e * ELEVATION_STEP;
          const back = vec3(Math.sin(az) * Math.cos(el), Math.sin(el), Math.cos(az) * Math.cos(el));
          const right = vec3(Math.cos(az), 0, -Math.sin(az));
          u.uBack.value.copy(back);
          u.uRight.value.copy(right);
          u.uUp.value.crossVectors(back, right);
          u.uBox.value.set(s.wide, s.height * s.high * Math.cos(el) + s.wide * Math.sin(el), s.height * 0.5, s.height + s.wide);
          const x = ((k % COLUMNS) * AZIMUTHS + a) * cell;
          const y = (Math.floor(k / COLUMNS) * ELEVATIONS + e) * cell;
          this.pictures.viewport.set(x, y, cell, cell);
          this.pictures.scissor.copy(this.pictures.viewport);
          this.pictures.scissorTest = true;
          u.uCell.value.set(0.96, 0.96, 0, 0);
          renderer.setRenderTarget(this.pictures);
          renderer.render(scene, camera);
        }
      }
      g.dispose();
    });
    for (const t of textures) t.generateMipmaps = true;
    mesh.visible = false;
    renderer.render(scene, camera);
    material.dispose();
    this.pictures.viewport.set(0, 0, w, h);
    this.pictures.scissorTest = false;
    this.pictureUniforms ||= {
      uPictureA: uniform(null), uPictureB: uniform(null), uAtlas: uniform(vec2(COLUMNS, rows)),
      uShape: uniform(Array.from({ length: 32 }, (_, i) => (shapes[i] ? vec4(shapes[i].height, shapes[i].radius, shapes[i].wide / 0.96, shapes[i].high / 0.96) : vec4()))),
      uFormShapes: uniform(this.forms.map((f) => vec4(f.first, f.full, f.slim, f.below))),
    };
    this.pictureUniforms.uPictureA.value = textures[0];
    this.pictureUniforms.uPictureB.value = textures[1];
  }

  materials(shared) {
    const common = { ...this.shared, ...shared, ...pick('uViewProj', 'uCamera', 'uSunDir', 'uSunLight', 'uSH', 'uWind', 'uGusts', 'uTime', 'uFrame', 'uWet') };
    this.ranges = [uniform(vec4()), uniform(vec4())];
    this.cardRange = uniform(vec2());
    this.shell = shared.uShell.value;
    this.setDetail(this.detail);
    const visible = (shape, lod) => {
      const uniforms = { ...common, uNominal: uniform(shape.height), uRange: this.ranges[lod] };
      const step = (mask, more) => new THREE.RawShaderMaterial({ glslVersion: THREE.GLSL3, side: THREE.DoubleSide, vertexShader: MESH_VERTEX, fragmentShader: MESH_FRAGMENT, uniforms: { ...uniforms, uMask: uniform(mask) }, ...more });
      return {
        mask: step(true, { colorWrite: false }),
        wood: step(false),
        leaves: step(false, { depthFunc: THREE.EqualDepth, depthWrite: false }),
      };
    };
    const castMesh = (shape) => new THREE.RawShaderMaterial({
      colorWrite: false,
      glslVersion: THREE.GLSL3, side: THREE.DoubleSide, uniforms: { ...common, uNominal: uniform(shape.height) },
      vertexShader: `${HEADER}${NOISE_GLSL}${TREE_GLSL}${CAST_GLSL}
in vec3 position; in vec4 normal; in vec3 coord; in vec4 bend;
${INSTANCE}
out vec3 vCoord; flat out int vLeaf;
void main() {
  vec3 round_, p = grown(position, normal.xyz, bend, round_);
  p.xz = spin(p.xz, build.y);
  vCoord = coord; vLeaf = bend.z > 0.5 ? 1 : 0;
  // Leaving some leaves out lets through the light that finds its way between them.
  if (vLeaf == 1 && sheds(int(build.w + 0.5)) && cardNumber(bend) > uLeaf.x * ${CAST_COVER}) p = vec3(0.0);
  gl_Position = castPosition(place.xyz + p);
}`,
      fragmentShader: `${HEADER}
in vec3 vCoord; flat in int vLeaf; uniform sampler2DArray uLeafShape; out vec4 o;
void main() { if (vLeaf == 1 && texture(uLeafShape, vCoord).r < 0.4) discard; o = vec4(1.0); }`,
    });
    this.near = this.shapes.map((shape) => {
      const make = (lod, casting = false) => {
        const source = shape.lods[lod];
        const object = new THREE.Group();
        const parts = [];
        const part = (index, start, count) => {
          const g = unbounded(new THREE.InstancedBufferGeometry());
          for (const [name, a] of Object.entries(source.attributes)) g.setAttribute(name, a);
          g.setIndex(index);
          g.setDrawRange(start, count);
          parts.push(g);
          return g;
        };
        const draw = (geometry, material, order) => {
          const mesh = new THREE.Mesh(geometry, material);
          mesh.frustumCulled = false;
          mesh.renderOrder = order;
          object.add(mesh);
        };
        if (casting) {
          const index = shadowIndex(source);
          draw(part(index, 0, index.count), castMesh(shape), -2);
        } else {
          // Mask the leaves, draw opaque wood once into both colour and depth,
          // then light just the leaves that are still nearest.
          const { index, split } = visibleIndex(source);
          const leaves = part(index, split, index.count - split);
          const wood = part(index, 0, split);
          const materials = visible(shape, lod);
          draw(leaves, materials.mask, -3);
          draw(wood, materials.wood, -2);
          draw(leaves, materials.leaves, -1);
        }
        const list = { object, parts, count: 0, capacity: 0 };
        this.grow(list, 64);
        return list;
      };
      const lists = { full: make(0), light: make(1), cast: make(1, true) };
      this.group.add(lists.full.object, lists.light.object);
      this.casters.add(lists.cast.object);
      return lists;
    });
    const cards = { ...common, ...this.pictureUniforms, uCardRange: this.cardRange };
    this.cardMaterial = new THREE.RawShaderMaterial({ glslVersion: THREE.GLSL3, side: THREE.DoubleSide, vertexShader: CARD_VERTEX, fragmentShader: CARD_FRAGMENT, uniforms: cards });
    this.cardCaster = new THREE.RawShaderMaterial({
      colorWrite: false,
      glslVersion: THREE.GLSL3, side: THREE.DoubleSide, uniforms: cards,
      vertexShader: `${HEADER}${LIGHT_GLSL}${TREE_GLSL}${CAST_GLSL}${CARD_VERTEX_COMMON}
out vec2 vUv; out vec4 vView; flat out float vShape;
void main() { Tree t = unpackTree(); vShape = float(t.shape); gl_Position = castPosition(pictureCorner(t, uSunDir, vUv, vView)); }`,
      fragmentShader: `${HEADER}${CARD_FRAGMENT_COMMON}
in vec2 vUv; in vec4 vView; flat in float vShape; out vec4 o;
void main() { vec2 size; if (textureLod(uPictureA, pictureUv(vUv, vView.xy, vShape, step(vec2(0.5), fract(vView.xy)), size), 1.0).a < 0.4) discard; o = vec4(1.0); }`,
    });
  }

  setDetail(detail) {
    this.detail = detail;
    const [a, b] = FADE.near.map((d) => d * detail);
    const [c, d] = FADE.mesh.map((v) => v * detail);
    this.ranges[0].value.set(-2, -1, a, b);
    this.ranges[1].value.set(a, b, c, d);
    this.cardRange.value.set(c, d);
  }

  grow(list, capacity) {
    list.capacity = capacity;
    const place = new Float32Array(capacity * 4);
    const build = new Float32Array(capacity * 4);
    if (list.place) {
      place.set(list.place.array);
      build.set(list.build.array);
    }
    list.place = new THREE.InstancedBufferAttribute(place, 4).setUsage(THREE.DynamicDrawUsage);
    list.build = new THREE.InstancedBufferAttribute(build, 4).setUsage(THREE.DynamicDrawUsage);
    for (const part of list.parts) {
      part.setAttribute('place', list.place);
      part.setAttribute('build', list.build);
      delete part._maxInstanceCount; // or three draws no more than the first size it saw
    }
  }

  addBlock({ x0, z0, data, starts, tall }) {
    const buffer = new THREE.InstancedInterleavedBuffer(data, 4);
    // Bound the whole picture, even for a tilted view, using the largest
    // atlas frame of each species. See pictureCorner and the 4% atlas rim.
    this.cardBounds ??= this.forms?.map(({ first, full, slim }) => {
      const shapes = this.shapes.slice(first, first + full + slim);
      return { high: Math.max(...shapes.map(s => s.high)) / 0.96, wide: Math.max(...shapes.map(s => s.wide / s.radius)) / 0.96 };
    });
    for (let t = 0; t < 16; t++) {
      const start = starts[t];
      const count = starts[t + 1] - start;
      if (!count) continue;
      let lo = 65535;
      let hi = 0, top = 0, radius = 0, height = 0;
      for (let i = start; i < start + count; i++) {
        const y = data[i * 4 + 2];
        if (y < lo) lo = y;
        if (y > hi) hi = y;
        if (i >= start + tall[t] || !this.cardBounds) continue;
        const packed = data[i * 4 + 3], h = (packed & 255) * 0.25;
        const shape = this.cardBounds[(packed >> 8) & 15];
        const w = shape.wide * (1 + (packed >> 12)) * 0.05 * h;
        // sin(elevation) * cos(elevation) never exceeds 1/2.
        top = Math.max(top, PACK.y0 + y / PACK.ys + h * (0.5 + shape.high) + 0.5 * w);
        radius = Math.max(radius, 2 * w + 0.5 * h * shape.high);
        height = Math.max(height, h);
      }
      this.tiles.push({ x: x0 + (t & 3) * 256, z: z0 + (t >> 2) * 256, lo: PACK.y0 + lo / PACK.ys, hi: PACK.y0 + hi / PACK.ys + 45, data, start, count, tall: tall[t], buffer, top, radius, height });
    }
  }

  // One draw per 256 m tile; the tile's trees are a slice of its block's buffer.
  tileObject(tile, kind, material) {
    if (!tile[kind]) {
      if (!tile.geometry) {
        const g = (tile.geometry = unbounded(new THREE.InstancedBufferGeometry()));
        this.corner ||= new THREE.BufferAttribute(new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), 2);
        this.cornerIndex ||= new THREE.BufferAttribute(new Uint16Array([0, 1, 2, 1, 3, 2]), 1);
        g.setAttribute('position', this.corner);
        g.setIndex(this.cornerIndex);
        g.setAttribute('tree', new THREE.InterleavedBufferAttribute(tile.buffer, 4, tile.start * 4));
        g.instanceCount = tile.tall; // the undergrowth after these is only drawn near the eye
      }
      tile[kind] = new THREE.Mesh(tile.geometry, material);
      tile[kind].frustumCulled = false;
    }
    return tile[kind];
  }

  // Calls each with every tree whose trunk stands within reach of a point.
  around(x, z, reach, each) {
    const t = {};
    for (const tile of this.tiles) {
      if (x < tile.x - reach || x > tile.x + 256 + reach || z < tile.z - reach || z > tile.z + 256 + reach) continue;
      const [x0, x1] = [x - reach, x + reach].map((v) => (v - PACK.x0) * PACK.xs);
      const [z0, z1] = [z - reach, z + reach].map((v) => (v - PACK.z0) * PACK.zs);
      for (let i = tile.start * 4; i < (tile.start + tile.count) * 4; i += 4) {
        if (tile.data[i] > x0 && tile.data[i] < x1 && tile.data[i + 1] > z0 && tile.data[i + 1] < z1) each(this.tree(tile, i / 4, t));
      }
    }
  }

  // Height above the sea of the tallest treetop within reach of a point.
  top(x, z, reach) {
    let top = -Infinity;
    this.around(x, z, reach, (t) => { top = Math.max(top, t.y + t.height); });
    return top;
  }

  // One surveyed tree, unpacked as unpackTree() does in the shaders.
  tree(tile, i, out) {
    const { data } = tile;
    const x = data[i * 4];
    const z = data[i * 4 + 1];
    const w = data[i * 4 + 3];
    const kind = w >> 8;
    out.x = x / PACK.xs + PACK.x0;
    out.z = z / PACK.zs + PACK.z0;
    out.y = data[i * 4 + 2] / PACK.ys + PACK.y0;
    out.height = (w & 255) * 0.25;
    out.form = kind & 15;
    const ratio = 0.05 + 0.05 * (kind >> 4);
    const { first, full, slim, below } = this.forms[out.form];
    out.shape = ratio < below - 0.01 ? first + full + ((x + z * 3) % slim) : first + ((x + z * 3) % full);
    out.wide = (ratio * out.height) / this.shapes[out.shape].radius;
    out.turn = (((x * 11 + z * 5) % 509) / 509) * 6.28318;
    out.hash = ((x * 7 + z * 13) % 1021) / 1021;
    return out;
  }

  put(list, t) {
    if (list.count === list.capacity) this.grow(list, list.capacity * 2);
    const i = list.count++ * 4;
    const p = list.place.array;
    const b = list.build.array;
    p[i] = t.x;
    p[i + 1] = t.y;
    p[i + 2] = t.z;
    p[i + 3] = t.height;
    b[i] = t.wide;
    b[i + 1] = t.turn;
    b[i + 2] = t.hash;
    b[i + 3] = t.form;
  }

  finish(list) {
    list.object.visible = list.count > 0;
    for (const part of list.parts) part.instanceCount = list.count;
    for (const a of [list.place, list.build]) {
      a.clearUpdateRanges();
      a.addUpdateRange(0, list.count * 4);
      a.needsUpdate = true;
    }
  }

  select(eye, frustum, terrain, clearance, gust = 0) {
    const box = new THREE.Box3();
    const ball = new THREE.Sphere();
    const t = {};
    const far = this.cardRange.value.y;
    const reach2 = this.shell.y ** 2;
    const mid = this.ranges[0].value.w;
    const mids = this.ranges[0].value.z;
    for (const { full, light } of this.near) full.count = light.count = 0;
    for (const tile of this.tiles) {
      const dx = Math.max(tile.x - eye.x, 0, eye.x - tile.x - 256);
      const dz = Math.max(tile.z - eye.z, 0, eye.z - tile.z - 256);
      const dy = Math.max(tile.lo - eye.y, 0, eye.y - tile.hi);
      const distance2 = dx * dx + dz * dz + dy * dy;
      if (tile.card) tile.card.visible = false;
      if (distance2 > reach2) continue;
      box.min.set(tile.x - 8 - eye.x, tile.lo - 2 - eye.y, tile.z - 8 - eye.z);
      box.max.set(tile.x + 264 - eye.x, tile.hi - eye.y, tile.z + 264 - eye.z);
      if (!frustum.intersectsBox(box)) continue;
      if (terrain && tile.top) {
        // Include outlying undergrowth, survey rounding and the strongest
        // sway in this wind. Shadow maps still use the complete tile.
        const radius = 134 + tile.radius + 0.00032 * gust * gust * tile.height;
        if (terrain.hides(eye, clearance, tile.x + 128, tile.z + 128, radius, tile.top)) continue;
      }
      const card = this.tileObject(tile, 'card', this.cardMaterial);
      if (!card.parent) this.group.add(card);
      card.visible = true;
      const near = Math.sqrt(distance2);
      card.renderOrder = 10 + near * 0.01;
      if (near > far) continue;
      for (let i = tile.start; i < tile.start + tile.count; i++) {
        this.tree(tile, i, t);
        const d = Math.hypot(t.x - eye.x, t.y + t.height / 2 - eye.y, t.z - eye.z);
        if (d > far) continue;
        ball.center.set(t.x - eye.x, t.y + t.height / 2 - eye.y, t.z - eye.z);
        ball.radius = t.height * 0.62 + 1;
        if (!frustum.intersectsSphere(ball)) continue;
        const lists = this.near[t.shape];
        if (d < mid) this.put(lists.full, t);
        if (d > mids) this.put(lists.light, t);
      }
    }
    for (const { full, light } of this.near) {
      this.finish(full);
      this.finish(light);
    }
  }

  // Trees that can shade a cascade: whole meshes for the close ones, pictures beyond.
  cast({ k, radius, right, up, a, b }) {
    const inside = (x, y, z, r) => Math.abs(x * right.x + y * right.y + z * right.z - a) < radius + r && Math.abs(x * up.x + y * up.y + z * up.z - b) < radius + r;
    const t = {};
    for (const { cast } of this.near) cast.count = 0;
    for (const tile of this.tiles) {
      const close = inside(tile.x + 128, (tile.lo + tile.hi) / 2, tile.z + 128, 185 + (tile.hi - tile.lo) / 2);
      if (k >= 2) {
        if (close) {
          const o = this.tileObject(tile, 'shade', this.cardCaster);
          if (!o.parent) this.casters.add(o);
          o.visible = true;
        } else if (tile.shade) tile.shade.visible = false;
        continue;
      }
      if (tile.shade) tile.shade.visible = false;
      if (!close) continue;
      for (let i = tile.start; i < tile.start + tile.count; i++) {
        this.tree(tile, i, t);
        if (inside(t.x, t.y + t.height / 2, t.z, t.height * 0.6)) this.put(this.near[t.shape].cast, t);
      }
    }
    for (const { cast } of this.near) this.finish(cast);
  }
}
