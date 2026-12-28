// State every shader shares: camera, light, wind and wetness. Materials take
// these uniform objects by reference, so setting a value once updates them all.
import { THREE, uniform, vec2, vec3, vec4 } from './gpu.js';

const LAMPS = 24;
export const LAMP_THRESHOLD = 0.002;

export const frame = {
  uViewProj: uniform(new THREE.Matrix4()), // camera-relative world to clip, jittered
  uInvViewProj: uniform(new THREE.Matrix4()),
  uCamera: uniform(vec3()),
  uTime: uniform(0),
  uFrame: uniform(0),
  uResolution: uniform(vec2(1, 1)),
  uDepthParams: uniform(vec4()), // see DEPTH_GLSL
  uFarZ: uniform(1), // clip-space depth of the far plane
  uSunDir: uniform(vec3(0, 1, 0)), // whichever of Sun and Moon lights the scene
  uSunLight: uniform(vec3(1, 1, 1)),
  uBounceSky: uniform(vec3()), // sky alone on level ground, per unit reflectance
  uMeanBounce: uniform(vec3()), // reflected light already included in uSH
  uSH: uniform(Array.from({ length: 9 }, () => vec3())),
  uWind: uniform(vec4(1, 0, 2, 3)), // direction it blows towards (x, z), speed, gust (m/s)
  uGusts: uniform(vec2()), // distance the gust pattern has drifted
  uWet: uniform(0), // 0 dry, 1 soaked
  uLeaf: uniform(vec4(1, 0, 0, 0)), // deciduous leaf cover, autumn amount, spring freshness
  uNightLights: uniform(0), // radiance of a lit window
  uLamps: uniform(Array.from({ length: LAMPS }, () => vec4())), // the nearest lamps out of doors, and how strong each is
  uCloudy: uniform(0), // share of the sky hidden by cloud
};

export const pick = (...names) => Object.fromEntries(names.map((n) => [n, frame[n]]));

// Heights follow the curve of the Earth as seen with normal refraction, so far
// peaks sit as low on the horizon as they do in the valley.
export const EARTH_RADIUS = 6371000 / (1 - 0.13);

export const CAMERA_GLSL = /* glsl */ `
uniform mat4 uViewProj;
uniform vec3 uCamera;
vec3 fromCamera(vec3 world) {
  vec3 r = world - uCamera;
  r.y -= dot(r.xz, r.xz) * ${(1 / (2 * EARTH_RADIUS)).toExponential(6)};
  return r;
}
`;

// Eye distance along the view axis from a stored depth value, for reversed or
// standard depth buffers alike.
export const DEPTH_GLSL = /* glsl */ `
uniform vec4 uDepthParams; // projection [2][2], [3][2], then scale and bias from stored depth to NDC
float eyeDistance(float stored) {
  return uDepthParams.y / max(stored * uDepthParams.z + uDepthParams.w + uDepthParams.x, 1e-9);
}
`;

export const NOISE_GLSL = /* glsl */ `
uint hashU(uint x) { x ^= x >> 16; x *= 0x7feb352du; x ^= x >> 15; x *= 0x846ca68bu; x ^= x >> 16; return x; }
float hash1(uint x) { return float(hashU(x) >> 8) / 16777216.0; }
float hash2(ivec2 p) { return hash1(uint(p.x) * 0x9e3779b1u ^ uint(p.y) * 0x85ebca77u); }
vec3 hash23(ivec2 p) {
  uint h = hashU(uint(p.x) * 0x9e3779b1u ^ uint(p.y) * 0x85ebca77u);
  return vec3(float(h & 1023u), float(h >> 10 & 1023u), float(h >> 20 & 1023u)) / 1023.0;
}
// Interleaved gradient noise, moved each frame so temporal filtering averages it out.
float dither(vec2 px, float f) { return fract(52.9829189 * fract(dot(px + 5.588238 * mod(f, 64.0), vec2(0.06711056, 0.00583715)))); }
float valueNoise(vec2 p) {
  ivec2 i = ivec2(floor(p));
  vec2 f = fract(p);
  f = f * f * f * (f * (f * 6.0 - 15.0) + 10.0);
  return mix(mix(hash2(i), hash2(i + ivec2(1, 0)), f.x), mix(hash2(i + ivec2(0, 1)), hash2(i + ivec2(1, 1)), f.x), f.y);
}
// Fade each octave to its mean before a pixel spans a whole noise cell.
// Keeping the weights fixed avoids boosting the coarser bands in the distance.
float fbm(vec2 p, float span) {
  float s = 0.0, a = 0.5;
  for (int i = 0; i < 4; i++) {
    if (span >= 1.0) break;
    s += a * (valueNoise(p) - 0.5) * (1.0 - smoothstep(0.45, 1.0, span));
    p = mat2(1.6, 1.2, -1.2, 1.6) * p + 17.3;
    span *= 2.0; a *= 0.5;
  }
  return 0.5 + s / 0.9375;
}
float fbm(vec2 p) { return fbm(p, 0.0); }
`;

export const LIGHT_GLSL = /* glsl */ `
uniform vec3 uSunDir, uSunLight, uSH[9];
// Store the shares of light that can be blocked by nearby surfaces. Two
// five-bit weights fit exactly in an unused half-float alpha. Negative
// distinguishes receivers from glass, water and other unmarked materials.
vec4 contactLight(vec3 light, vec3 sky, vec3 direct) {
  const vec3 luma = vec3(0.25, 0.60, 0.15);
  vec2 share = vec2(dot(sky, luma), dot(direct, luma)) / max(dot(light, luma), 1e-9);
  return vec4(light, -dot(round(saturate(share) * 31.0), vec2(1.0, 32.0)));
}
// Diffuse sky light on a surface facing n, as radiance per unit albedo.
vec3 skyLight(vec3 n) {
  vec3 e = 0.886227 * uSH[0] + 1.023328 * (uSH[1] * n.y + uSH[2] * n.z + uSH[3] * n.x)
    + 0.858086 * (uSH[4] * n.x * n.y + uSH[5] * n.y * n.z + uSH[7] * n.x * n.z)
    + 0.247708 * uSH[6] * (3.0 * n.z * n.z - 1.0) + 0.429043 * uSH[8] * (n.x * n.x - n.y * n.y);
  return max(e, uSH[0] * 0.05) / PI;
}
`;

export const LAMP_GLSL = /* glsl */ `
uniform vec4 uLamps[${LAMPS}]; uniform float uNightLights;
// What the lamps at the landmarks throw on the ground at night, as radiance per unit albedo.
// Solid.lamplight does the same for what is built there.
vec3 lampLight(vec3 at, vec3 n) {
  float light = 0.0;
  if (uNightLights > ${LAMP_THRESHOLD}) for (int i = 0; i < ${LAMPS}; i++) {
    vec3 d = uLamps[i].xyz - at;
    float far = dot(d, d);
    light += uLamps[i].w * max(0.0, 0.1 + 0.9 * dot(d, n) / sqrt(far + 1e-4)) / (far + 0.4);
  }
  return light * uNightLights * vec3(1.0, 0.60, 0.29);
}
`;
