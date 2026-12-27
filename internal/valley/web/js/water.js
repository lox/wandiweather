// Creeks, the river and farm dams: ripples carried by the current over a stony
// bed, reflecting the sky and whatever stands on the far bank.
import { THREE, HEADER, settled, unbounded } from './gpu.js';
import { HEIGHT_GLSL } from './dem.js';
import { CAMERA_GLSL, LIGHT_GLSL, NOISE_GLSL, pick } from './frame.js';
import { TREETOP_GLSL } from './ground.js';
import { BED_GLSL } from './ribbons.js';
import { SHADOW_GLSL } from './shadows.js';
import { SKYVIEW_GLSL } from './sky.js';

const VERTEX = /* glsl */ `${HEADER}${CAMERA_GLSL}
in vec3 position; in vec4 flow; // metres across, seconds from the head of the creek, half width, speed or -1 pond, -2 pool
out vec3 vWorld; out vec4 vFlow;
void main() {
  vWorld = position; vFlow = flow;
  gl_Position = uViewProj * vec4(fromCamera(position), 1.0);
}`;

const FRAGMENT = /* glsl */ `${HEADER}${NOISE_GLSL}${LIGHT_GLSL}${SHADOW_GLSL}${SKYVIEW_GLSL}${BED_GLSL}${TREETOP_GLSL}${HEIGHT_GLSL}
in vec3 vWorld; in vec4 vFlow;
uniform sampler2DArray uGroundA;
uniform sampler2D uSkyView;
uniform vec3 uCamera, uGroundMean[8];
uniform vec4 uWind;
uniform float uFrame, uTime, uWet, uCloudy;
out vec4 o;
float ripple(vec2 p, float t) { return valueNoise(p) + 0.5 * valueNoise(p * 2.3 + vec2(t * 0.7, 3.7)) + 0.25 * valueNoise(p * 5.1 - vec2(1.3, t * 1.9)); }
void main() {
  float noise = dither(gl_FragCoord.xy, uFrame), eye = distance(uCamera, vWorld), arrived = vFlow.y - uTime;
  vec2 xz = vWorld.xz;
  bool still = vFlow.w < -0.5, pool = vFlow.w < -1.5;
  float d = abs(vFlow.x), half_ = vFlow.z, speed = max(vFlow.w, 0.0);
  float depth = still ? (pool ? 1.4 : 1.1) : (creekLevel(half_) - creekBed(d, half_, xz)) * smoothstep(half_ + 0.55, half_ * 0.72, d);
  if (depth < 0.015 + 0.03 * noise) discard;

  // Ripples ride along with the water, drawn out where it quickens; wind raises them on open water.
  vec2 p = still ? xz * 0.8 : vec2(vFlow.x * 0.9, arrived * 0.8);
  float breeze = clamp(uWind.z * 0.07, 0.02, 0.6);
  float px = max(length(dFdx(p)), length(dFdy(p))), fade = smoothstep(1.2, 0.12, px);
  float strong = still ? 0.05 + 0.16 * breeze : 0.05 + 0.09 * speed / (0.35 + 2.0 * depth);
  float t = still ? uTime * 0.9 : uTime * 0.6; const float e = 0.09;
  vec2 q = still ? p + uWind.xy * uTime * 0.25 : p;
  float a = ripple(q * 1.7, t), b = ripple((q + vec2(e, 0.0)) * 1.7, t), c = ripple((q + vec2(0.0, e)) * 1.7, t);
  vec2 g = vec2(a - b, a - c) / e * strong * 0.6 * fade;
  vec3 n = normalize(vec3(g.x, 1.0, g.y));
  vec3 toEye = normalize(uCamera - vWorld);
  float nv = max(dot(n, toEye), 0.03), fresnel = 0.02 + 0.98 * pow(1.0 - nv, 5.0);

  float open = ridgeSun(xz, 0.5) * cloudSun(vWorld);
  float sun = open > 0.001 ? open * nearSun(vWorld, vec3(0.0, 1.0, 0.0), eye, noise) : 0.0;

  // Reflection: march out along the mirrored ray until it meets a tree, or a hill further off.
  vec3 r = reflect(-toEye, n); r.y = max(r.y, 0.015); r = normalize(r);
  float flat_ = max(length(r.xz), 1e-3), rise = r.y / flat_, s = 1.5 + 2.0 * noise, blocked = 0.0;
  vec2 dir = r.xz / flat_;
  for (int k = 0; k < 7; k++) {
    float over = treetop(xz + dir * s, 0.0) - rise * s;
    blocked = max(blocked, smoothstep(-0.5, 2.5, over));
    s *= 1.7;
  }
  for (s = 80.0; s < 4000.0 && blocked < 1.0; s *= 2.0) blocked = max(blocked, smoothstep(-0.02, 0.02, (demHeight(xz + dir * s) - vWorld.y) / s - rise));
  vec3 sky = mix(textureLod(uSkyView, skyUv(r), 0.0).rgb, skyLight(r), uCloudy);
  vec3 bank = vec3(0.030, 0.038, 0.017) * (skyLight(vec3(r.x, 0.3, r.z)) + uSunLight * 0.12 * open);
  vec3 mirror = mix(sky, bank, blocked);
  vec3 h = normalize(toEye + uSunDir);
  float rough = 0.0025 + 0.02 * strong + 0.03 * (1.0 - fade), nh = max(dot(n, h), 0.0), k2 = nh * nh * (rough - 1.0) + 1.0;
  mirror += uSunLight * sun * min(rough / (PI * k2 * k2) * 0.25 / nv, 60.0) * max(dot(n, uSunDir), 0.0);

  // What shows through: stones, tinted by the water over them.
  vec3 into = refract(-toEye, n, 0.75);
  vec2 bedAt = xz + into.xz / max(-into.y, 0.3) * depth;
  vec3 stones = pow(textureGrad(uGroundA, vec3(bedAt / 1.5, 6.0), dFdx(xz) / 1.5, dFdy(xz) / 1.5).rgb, vec3(2.2)) / uGroundMean[6] * mix(vec3(0.140, 0.093, 0.044), vec3(0.092, 0.079, 0.052), smoothstep(20.0, 150.0, eye));
  stones *= 0.55 + 0.9 * valueNoise(bedAt * 0.7) * mix(1.0, 1.4 * valueNoise(bedAt * 11.0), smoothstep(0.2, 0.02, px));
  // Creeks here run clear, tinged the colour of tea; dams hold clay.
  vec3 murk = pool ? vec3(0.35, 0.06, 0.035) : still ? vec3(1.9, 1.35, 1.9) : vec3(0.28, 0.45, 0.95);
  vec3 cloudy = pool ? vec3(0.01, 0.13, 0.16) : still ? vec3(0.035, 0.036, 0.018) : vec3(0.010, 0.009, 0.005);
  vec3 path = exp(-murk * depth * (1.0 + 1.0 / max(-into.y, 0.4)));
  vec3 light = uSunLight / PI * uSunDir.y * sun * 0.93 + skyLight(vec3(0.0, 1.0, 0.0)) * (1.0 - 0.45 * blocked);
  // Sunlight focused by the ripples plays over shallow stones.
  float net = 1.0 + 0.9 * sun * (a / 1.75 - 0.5) * smoothstep(0.7, 0.1, depth) * fade;
  vec3 under = (pool ? vec3(0.45, 0.6, 0.62) : stones) * light * path * net + cloudy * light * (1.0 - path);

  vec3 L = mix(under, mirror, fresnel);
  if (!still) { // broken water where it runs fast and thin, torn into threads of bubbles
    vec2 f = vec2(vFlow.x, arrived);
    float bubbles = valueNoise(f * vec2(17.0, 9.0)) * 0.6 + valueNoise(f * vec2(43.0, 23.0)) * 0.4;
    float churn = valueNoise(f * vec2(1.7, 1.5)) * 0.45 + valueNoise(f * vec2(5.5, 4.0)) * 0.3 + bubbles * 0.25;
    float foam = smoothstep(0.52, 0.86, churn + 0.15 * (speed - 1.0) - 0.3 * depth) * smoothstep(0.7, 1.9, speed) * smoothstep(half_, half_ * 0.6, d);
    L = mix(L, vec3(0.62) * light * (0.55 + 0.6 * bubbles), foam * (0.45 + 0.5 * bubbles));
  }
  o = vec4(L, 1.0);
}`;

export function waterMesh({ data, index }, shared) {
  const g = unbounded(new THREE.BufferGeometry());
  const b = new THREE.InterleavedBuffer(data, 7);
  g.setAttribute('position', new THREE.InterleavedBufferAttribute(b, 3, 0));
  g.setAttribute('flow', new THREE.InterleavedBufferAttribute(b, 4, 3));
  g.setIndex(new THREE.BufferAttribute(index, 1));
  const mesh = new THREE.Mesh(settled(g), new THREE.RawShaderMaterial({
    glslVersion: THREE.GLSL3, side: THREE.DoubleSide, vertexShader: VERTEX, fragmentShader: FRAGMENT,
    uniforms: { ...shared, ...pick('uViewProj', 'uCamera', 'uSunDir', 'uSunLight', 'uSH', 'uWind', 'uFrame', 'uTime', 'uWet', 'uCloudy') },
  }));
  mesh.frustumCulled = false;
  mesh.renderOrder = 5;
  return mesh;
}
