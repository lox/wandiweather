// Creeks, the river and farm dams: ripples carried by the current over a stony
// bed, reflecting the sky and whatever stands on the far bank.
import { THREE, HEADER, unbounded, uniform } from './gpu.js';
import { CURRENT_REACH } from './current.js';
import { HEIGHT_GLSL } from './dem.js';
import { CAMERA_GLSL, LIGHT_GLSL, NOISE_GLSL, pick } from './frame.js';
import { TREETOP_GLSL } from './ground.js';
import { BED_GLSL } from './ribbons.js';
import { SHADOW_GLSL } from './shadows.js';
import { SKYVIEW_GLSL } from './sky.js';
import { WIND_GLSL } from './trees.js';

const VERTEX = /* glsl */ `${HEADER}${CAMERA_GLSL}
in vec3 position;
out vec3 vWorld; out vec4 vFlow; out float vBar;
#ifdef WAVES
in vec4 pointA, pointB, pointC, flowA, flowB, flowC;
uniform sampler2D uCurrent, uPaintShape;
uniform vec3 uCurrentGrid;
uniform vec4 uPaintWindow[4];
uniform float uTime;
out vec3 vWave;

float swell(vec2 uv) { return textureLod(uCurrent, uv, 0.0).b; }

void main() {
  vec4 at = pointA * position.x + pointB * position.y + pointC * position.z;
  vWorld = at.xyz; vBar = at.w;
  vFlow = flowA * position.x + flowB * position.y + flowC * position.z;
  vWave = vec3(0.0);
  float close = 1.0 - smoothstep(12.0, 18.0, distance(vWorld, uCamera));
  if (close > 0.0) {
    vec2 xz = vWorld.xz, uv = 0.5 + (xz - uCurrentGrid.xy) * uCurrentGrid.z;
    float depth = textureLod(uPaintShape, (xz - uPaintWindow[0].xy) * uPaintWindow[0].z * 0.5, 0.0).b;
    float amount = close * smoothstep(0.025, 0.14, depth);
    // The bow stays attached. The smaller waves riding over it travel
    // downstream with the same clock as the ripples and foam, even on bends.
    vec2 du = vec2(0.10 * uCurrentGrid.z, 0.0);
    vWave.x = (swell(uv - du) - swell(uv + du)) * 5.0;
    vWave.z = (swell(uv - du.yx) - swell(uv + du.yx)) * 5.0;
    vWave.y = swell(uv);
    vWave *= 0.042 + 0.016 * sin(3.5 * vFlow.x + 7.0 * (vFlow.y - uTime));
    // A few millimetres of travelling swell between rocks on fast runs.
    float wave = sin(5.1 * vFlow.x + 8.3 * (vFlow.y - uTime)) * sin(3.7 * vFlow.x - 4.4 * (vFlow.y - uTime));
    vWave.y += 0.014 * smoothstep(0.8, 2.2, vFlow.w) * wave;
    vWave *= amount;
    vWorld.y += vWave.y;
  }
#else
in vec4 flow; // metres across, arrival time, half width and speed (negative on still water)
in float bar;
void main() {
  vWorld = position; vFlow = flow; vBar = bar;
#endif
  gl_Position = uViewProj * vec4(fromCamera(vWorld), 1.0);
}`;

const FRAGMENT = /* glsl */ `${HEADER}${NOISE_GLSL}${WIND_GLSL}${LIGHT_GLSL}${SHADOW_GLSL}${SKYVIEW_GLSL}${BED_GLSL}${TREETOP_GLSL}${HEIGHT_GLSL}
in vec3 vWorld; in vec4 vFlow; in float vBar;
#ifdef WAVES
in vec3 vWave;
#endif
uniform sampler2DArray uGroundA;
uniform sampler2D uSkyView, uCurrent, uImpact, uPaintShape;
uniform vec3 uCurrentGrid;
uniform vec4 uPaintWindow[4];
uniform vec3 uCamera, uGroundMean[8];
uniform float uFrame, uCloudy, uRain;
out vec4 o;
uniform sampler2D uLastColour, uLastDistance;
uniform vec4 uLastDistanceGrid;
uniform mat4 uLastView;
uniform vec3 uLastEye;
uniform bool uReflect;

// Only distance is on the rotating air grid. Colour has already been resolved.
float lastDistance(vec2 uv) {
  return textureLod(uLastDistance, uv * uLastDistanceGrid.xy + uLastDistanceGrid.zw, 0.0).r;
}

// Trace against the range image already made by the air pass. Both it and
// the resolved colour still belong to the last camera at this point. Walk
// farther per step with distance, then close in on the first crossing.
vec4 reflectedBank(vec3 r, float eye) {
  if (!uReflect || eye > 65.0) return vec4(0.0);
  vec3 p = vWorld - uLastEye;
  vec4 start = uLastView * vec4(p, 1.0), step_ = uLastView * vec4(r, 0.0);
  float near_ = 0.0, t = 0.25;
  for (int i = 0; i < 13; i++) {
    vec4 q = start + step_ * t;
    if (q.w <= 0.0 || any(greaterThan(abs(q.xy), vec2(q.w)))) break;
    vec2 uv = q.xy / q.w * 0.5 + 0.5;
    float scene = lastDistance(uv);
    if (scene < length(p + r * t)) {
      // A foreground silhouette, or the water itself at a grazing angle.
      if (scene < length(p) + 0.08 || t * r.y < 0.045) break;
      for (int j = 0; j < 3; j++) {
        float mid = (near_ + t) * 0.5;
        vec4 clip = start + step_ * mid;
        vec2 at = clip.xy / clip.w * 0.5 + 0.5;
        float d = lastDistance(at);
        if (d < length(p + r * mid)) { t = mid; uv = at; scene = d; }
        else near_ = mid;
      }
      float error = length(p + r * t) - scene;
      vec2 edge = min(uv, 1.0 - uv);
      float confidence = smoothstep(0.0, 0.08, min(edge.x, edge.y)) * (1.0 - smoothstep(38.0, 65.0, eye));
      confidence *= 1.0 - smoothstep(0.08, 0.35, error / t);
      return vec4(textureLod(uLastColour, uv, 0.0).rgb, confidence);
    }
    near_ = t;
    t = t * 1.46 + 0.2;
  }
  return vec4(0.0);
}

// The slope of value noise, in one sample rather than three. Rotate the
// shorter waves so their crests cross the longer swells.
vec2 slope(vec2 p) {
  ivec2 i = ivec2(floor(p));
  vec2 f = fract(p);
  vec2 w = f * f * (3.0 - 2.0 * f);
  float a = hash2(i), b = hash2(i + ivec2(1, 0)), c = hash2(i + ivec2(0, 1)), d = hash2(i + 1);
  return 6.0 * f * (1.0 - f) * vec2(mix(b - a, d - c, w.y), mix(c - a, d - b, w.x));
}

// Two offset grids of impacts. The last ring dies inside its cell so the
// wavefront is continuous across cell boundaries.
vec2 drop(vec2 p, float t) {
  vec3 seed = hash23(ivec2(floor(p)));
  float age = fract(t + seed.z);
  vec2 delta = fract(p) - (0.37 + seed.xy * 0.26);
  float radius = length(delta), wave = radius - 0.28 * age;
  float pulse = (1.0 - smoothstep(0.0, 0.085, abs(wave))) * (1.0 - age);
  return delta / max(radius, 0.01) * sin(95.0 * wave) * pulse * smoothstep(0.0, 0.09, age);
}

void main() {
  float noise = dither(gl_FragCoord.xy, uFrame), eye = distance(uCamera, vWorld), arrived = vFlow.y - uTime;
  vec2 xz = vWorld.xz;
  bool still = vFlow.w < -0.5, pool = vFlow.w < -1.5;
  float d = abs(vFlow.x), half_ = vFlow.z, speed = max(vFlow.w, 0.0);
  float depth = pool ? 1.4 : 1.1;
  if (!still) {
    // Near the eye, sample the bed after the cut meets the actual valley
    // floor. Beyond the fine paint window use the analytical cross section.
    if (eye < 56.0) {
      vec2 uv = (xz - uPaintWindow[0].xy) * uPaintWindow[0].z * 0.5;
      depth = textureLod(uPaintShape, uv, 0.0).b;
    }
    if (eye > 44.0) {
      float section = (creekLevel(half_) - creekBed(vFlow.x, half_, vBar, xz)) * (1.0 - smoothstep(0.76 * half_, half_ + 0.48, d));
      depth = mix(depth, section, smoothstep(44.0, 56.0, eye));
    }
  }
  #ifdef WAVES
    depth += vWave.y;
  #endif
  vec2 dx = dFdx(xz), dy = dFdy(xz);
  float px = max(length(dx), length(dy));
  // The banks turn. Convert slopes across and along the current to world
  // space using the direction of increasing travel time on the ribbon.
  vec2 grad = vec2(dx.y, -dx.x) * dFdy(vFlow.x) - vec2(dy.y, -dy.x) * dFdx(vFlow.x);
  vec2 across = length(grad) > 1e-7 ? normalize(grad) * sign(dx.y * dy.x - dx.x * dy.y) : vec2(1.0, 0.0);
  if (depth < 0.004 + 0.015 * noise) discard;
  // A wooded bank shelters the water and shades the bed. Neither changes
  // when a ripple tips the reflected ray from a tree to the sky.
  float shade = smoothstep(3.0, 14.0, treetop(xz, 3.0));
  float breeze = min(0.8, windAt(xz) * 0.08) * (1.0 - 0.55 * shade);
  // The short waves disappear first. Retain longer swells when a
  // grazing pixel covers a long strip of the creek.
  float fade = 1.0 - smoothstep(0.16, 1.65, px);
  vec2 along = vec2(-across.y, across.x);
  float wake = 0.0, rock = 0.0, impact = 0.0;
  vec2 downwind = xz - 0.08 * uGusts;
  vec2 p = downwind;
  if (!still) {
    // Move the thread of fastest flow off a sandbar. Bend the ripples
    // and the streaks of bubbles together where they pass a rock.
    float bias = clamp(vBar + creekDrift(xz), -0.95, 0.95);
    p = vec2(vFlow.x + 0.29 * half_ * bias, arrived);
    if (uCurrentGrid.z > 0.0 && eye < ${CURRENT_REACH}.0) {
      vec2 uv = 0.5 + (xz - uCurrentGrid.xy) * uCurrentGrid.z;
      vec4 flow = textureLod(uCurrent, uv, 0.0);
      float local = 1.0 - smoothstep(15.0, ${CURRENT_REACH}.0, eye);
      vec2 push = (flow.rg * 255.0 - 128.0) * (local / 112.0);
      p -= vec2(dot(push, across), 0.72 * dot(push, along) / speed);
      impact = textureLod(uImpact, uv, 0.0).r * local;
      wake = flow.b * local;
      rock = flow.a * local;
    }
  }
  float lane = 1.0 - smoothstep(0.12, 0.94, abs(p.x) / max(half_, 0.01));
  float fast = smoothstep(0.88, 2.15, speed) * lane;
  float strong = still ? 0.10 * breeze : 0.006 + 0.022 * speed / (0.72 + 1.8 * depth) + 0.030 * fast + 0.090 * wake;
  const mat2 turn = mat2(0.8, 0.6, -0.6, 0.8);
  vec2 g = slope(p * vec2(2.4, 3.8)) + 0.81 * slope(turn * p * 7.3) * turn;
  float fine = 1.0 - smoothstep(0.012, 0.08, px);
  g += 0.86 * slope(p * vec2(14.7, 24.0)) * fine;
  // Short, broken crests stand in front of a rock. Keep some ripples
  // independent of the distorted streamlines at the stagnation point.
  if (wake > 0.0) {
    vec2 crest = vec2(vFlow.x, arrived);
    g = mix(g, 1.2 * slope(turn * crest * 9.0) * turn + 0.88 * slope(crest * vec2(23.0, 37.0)) * fine, wake * 0.56);
  }
  g *= strong * fade;
  if (!still) {
    g = mat2(across, along) * g;
    // Wind crosses the channel independently of the downstream current.
    if (breeze > 0.0 && px < 0.20) g += 0.046 * breeze * slope(downwind * 8.0) * (1.0 - smoothstep(0.05, 0.20, px));
  }
  if (uRain > 0.0 && px < 0.05) {
    vec2 rings = drop(xz * 2.4, uTime * 1.6) + drop(turn * xz * 3.1 + 0.5, uTime * 2.1) * turn;
    g += 0.17 * uRain * (1.0 - smoothstep(0.007, 0.05, px)) * rings;
  }
  #ifdef WAVES
    g += vWave.xz;
  #endif
  vec3 n = normalize(vec3(g.x, 1.0, g.y));
  vec3 toEye = normalize(uCamera - vWorld);
  float nv = clamp(dot(n, toEye), 0.03, 1.0), fresnel = 0.026 + 0.974 * pow(1.0 - nv, 4.1);

  float open = ridgeSun(xz, 0.5) * cloudSun(vWorld);
  float sun = open > 0.001 ? open * nearSun(vWorld, vec3(0.0, 1.0, 0.0), eye, noise) : 0.0;

  // Off screen, fall back to the actual sky and the silhouette of the
  // canopy and hills. Leave gaps in the crowns to catch slivers of sky.
  vec3 r = reflect(-toEye, n); r.y = max(r.y, 0.015); r = normalize(r);
  vec4 hit = reflectedBank(r, eye);
  float flat_ = max(length(r.xz), 1e-3), rise = r.y / flat_, blocked = 0.0;
  vec2 dir = r.xz / flat_;
  for (float s = 4.5; s < 75.0 && blocked < 1.0; s *= 1.65) {
    float over = treetop(xz + dir * s, 0.0) - rise * s;
    blocked = max(blocked, smoothstep(-0.5, 4.0, over));
  }
  vec2 crown = (xz + 16.0 * r.xz) * 0.65 + r.y * 8.0;
  float gaps = 0.67 * valueNoise(crown) + 0.33 * valueNoise(crown * 4.1);
  blocked *= smoothstep(0.26, 0.60, gaps + 0.20 * (1.0 - r.y));
  for (float s = 80.0; s < 4000.0 && blocked < 1.0; s *= 2.0) blocked = max(blocked, smoothstep(-0.02, 0.02, (demHeight(xz + dir * s) - vWorld.y) / s - rise));
  vec3 sky = mix(textureLod(uSkyView, skyUv(r), 0.0).rgb * vec3(0.78, 0.96, 1.22), skyLight(r), uCloudy);
  vec3 bank = vec3(0.025, 0.033, 0.015) * (skyLight(vec3(r.x, 0.3, r.z)) + uSunLight * 0.065 * open) * (0.25 + 1.45 * gaps);
  vec3 mirror = mix(mix(sky, bank, blocked), hit.rgb, hit.a);

  // The sun glints off facets halfway between light and eye. Their
  // Fresnel angle differs from the surface's, especially at the horizon.
  vec3 h = normalize(toEye + uSunDir);
  float rough = 0.0025 + 0.02 * strong + 0.03 * (1.0 - fade), nh = max(dot(n, h), 0.0), k2 = nh * nh * (rough - 1.0) + 1.0;
  float reflectance = 0.02 + 0.98 * pow(1.0 - saturate(dot(toEye, h)), 5.0);
  float visibility = 0.5 / (nv + sqrt(rough + (1.0 - rough) * nv * nv));
  vec3 glint = uSunLight * sun * min(rough / (PI * k2 * k2) * visibility * reflectance, 3.0) * max(dot(n, uSunDir), 0.0);

  // Refraction moves the apparent position of a stone, never its size.
  vec3 into = refract(-toEye, n, 0.75);
  // Limit the horizontal shift on rising gravel so the last few
  // centimetres of water do not stretch the pebbles into stripes.
  float travel = still ? depth : depth * mix(0.22, 1.0, smoothstep(0.03, 0.6, depth));
  vec2 bedAt = xz + into.xz / max(-into.y, 0.3) * travel;
  vec3 scan = pow(textureGrad(uGroundA, vec3(bedAt / 0.78, 6.0), dx / 0.78, dy / 0.78).rgb, vec3(2.2)) / uGroundMean[6];
  float silt = valueNoise(bedAt * 0.67);
  float sediment = smoothstep(0.22, 0.85, silt);
  vec3 stones = (still ? mix(vec3(0.158, 0.087, 0.029), vec3(0.055, 0.048, 0.029), sediment)
                       : mix(vec3(0.088, 0.071, 0.049), vec3(0.044, 0.042, 0.035), sediment)) * scan;
  // Long paths through a pool lose the reds in the gravel. Tea-coloured
  // shallows stay warm in direct light, and the deeper runs turn olive.
  vec3 murk = pool ? vec3(0.35, 0.06, 0.035) : still ? vec3(1.9, 1.35, 1.9) : vec3(1.46, 1.12, 1.47);
  vec3 cloudy = pool ? vec3(0.01, 0.13, 0.16) : still ? vec3(0.035, 0.036, 0.018) : vec3(0.003, 0.005, 0.002);
  vec3 path = exp(-murk * depth * (1.0 + 1.0 / max(-into.y, 0.4)));
  vec3 light = uSunLight / PI * max(0.0, uSunDir.y) * sun * 0.93 + skyLight(vec3(0.0, 1.0, 0.0)) * (1.0 - 0.5 * shade);
  // Concentrate sunlight into fine moving seams over the pebbles.
  float caustic = valueNoise(bedAt * 7.0 + g * 3.0 + 0.30 * uTime);
  float net = 1.0 + sun * (0.72 * (1.0 - smoothstep(0.0, 0.15, abs(caustic - 0.5))) - 0.16) * (1.0 - smoothstep(0.015, 0.10, px));
  vec3 under = (pool ? vec3(0.45, 0.6, 0.62) : stones) * light * path * net + cloudy * light * (1.0 - path);

  // Let the actual, already-lit geometry show through close to obstacles.
  // Keep the refracted pebble field between them, with more scatter in pools.
  float through = 0.84 * rock * exp(-0.94 * depth);
  vec3 L = mix(under * (1.0 - through), mirror, fresnel) + glint;
  float transmission = through * (1.0 - fresnel);
  // The lip stays on the upstream face while flecks tear away along the
  // deflected current. Keep slow pools clear even where the surface bends.
  float trail = wake * smoothstep(0.76, 1.5, speed);
  float run = fast * (1.0 - smoothstep(0.18, 0.48, depth));
  if (impact + trail + run > 0.0 && px < 0.22) {
    vec2 f = p + 0.034 * slope(p * 3.7);
    float bubbles = valueNoise(f * vec2(29.0, 16.0)) * 0.6 + valueNoise(f * vec2(67.0, 45.0)) * 0.4;
    // Long broken threads separate at the shoulders. Keep the finer
    // bubbles within them so they still read in motion at walking height.
    float churn = valueNoise(f * vec2(10.5, 2.6)) * 0.43 + valueNoise(f * vec2(17.0, 6.0)) * 0.21 + bubbles * 0.36;
    // The standing wave boils more slowly than the water running past.
    // Sample in world space here to keep bubbles round at the split.
    float cap = 0.0;
    if (impact > 0.0) {
      vec2 lip = xz * 12.0 + 0.36 * slope(xz * 5.3 + uTime * 0.68);
      float froth = 0.46 * valueNoise(lip) + 0.34 * valueNoise(lip * 3.2 + 0.83 * uTime) + 0.20 * churn;
      cap = impact * smoothstep(0.43, 0.64, froth + 0.18 * impact - 0.11) * (0.33 + 0.55 * bubbles);
    }
    float flecks = smoothstep(0.59, 0.82, churn + 0.14 * trail) * (0.74 * trail + 0.16 * run);
    float foam = max(cap, flecks) * smoothstep(0.008, 0.064, depth) * (1.0 - smoothstep(0.03, 0.22, px));
    vec3 scattered = light + 0.6 * skyLight(vec3(0.0, 1.0, 0.0));
    L = mix(L, vec3(0.65, 0.68, 0.69) * scattered, foam);
    transmission *= 1.0 - foam;
  }
  o = vec4(L, 1.0 - transmission);
}`;

// One triangular grid instanced over the original survey triangles. Using
// barycentric coordinates preserves every join and the time along the flow.
function waveGrid(n) {
  const p = [], triangles = [];
  for (let j = 0; j <= n; j++) {
    for (let i = 0; i <= n - j; i++) {
      const k = p.length / 3, next = k + n - j + 1;
      p.push(i / n, j / n, (n - i - j) / n);
      if (i + j < n) triangles.push(k, k + 1, next);
      if (i + j < n - 1) triangles.push(next, k + 1, next + 1);
    }
  }
  const g = unbounded(new THREE.InstancedBufferGeometry());
  g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(p), 3));
  g.setIndex(triangles);
  return g;
}

function localWaves(mesh, data, bar, index) {
  const material = new THREE.RawShaderMaterial({
    ...waterMaterial(mesh.material.uniforms), defines: { WAVES: 1 },
  });
  const fine = new THREE.Mesh(waveGrid(32), material);
  fine.visible = fine.frustumCulled = false;
  fine.renderOrder = mesh.renderOrder;
  fine.onBeforeRender = mesh.onBeforeRender;
  mesh.add(fine);
  const far = mesh.geometry.index;
  let last = [], buffer;
  mesh.refine = (reaches) => {
    // Restore the old window and mask only the new triangles. Keep the
    // worker's index intact for the other consumers of the mapped banks.
    if (last.length === reaches.length && last.every((i, k) => i === reaches[k])) return;
    const before = new Set(last), after = new Set(reaches);
    for (const i of last) {
      if (after.has(i)) continue;
      far.array.set(index.subarray(i, i + 6), i);
      far.addUpdateRange(i, 6);
    }
    for (const i of reaches) {
      if (before.has(i)) continue;
      far.array.fill(0, i, i + 6);
      far.addUpdateRange(i, 6);
    }
    if (far.updateRanges.length) far.needsUpdate = true;
    last = reaches;
    fine.visible = reaches.length > 0;
    if (!fine.visible) return;
    const count = 2 * reaches.length;
    if (!buffer || count > buffer.count) {
      if (buffer) fine.geometry.dispose();
      buffer = new THREE.InstancedInterleavedBuffer(new Float32Array(count * 2 * 24), 24).setUsage(THREE.DynamicDrawUsage);
      for (const [k, name] of ['A', 'B', 'C'].entries()) {
        fine.geometry.setAttribute('point' + name, new THREE.InterleavedBufferAttribute(buffer, 4, k * 8));
        fine.geometry.setAttribute('flow' + name, new THREE.InterleavedBufferAttribute(buffer, 4, k * 8 + 4));
      }
    }
    let k = 0;
    for (const i of reaches) {
      for (let j = i; j < i + 6; j++) {
        const id = index[j], a = id * 7;
        buffer.array.set(data.subarray(a, a + 3), k);
        buffer.array[k + 3] = bar[id];
        buffer.array.set(data.subarray(a + 3, a + 7), k + 4);
        k += 8;
      }
    }
    fine.geometry.instanceCount = count;
    buffer.clearUpdateRanges();
    buffer.addUpdateRange(0, k);
    buffer.needsUpdate = true;
  };
}

function waterMaterial(uniforms) {
  return {
    glslVersion: THREE.GLSL3, side: THREE.DoubleSide, vertexShader: VERTEX, fragmentShader: FRAGMENT,
    blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneMinusSrcAlphaFactor,
    blendSrcAlpha: THREE.OneFactor, blendDstAlpha: THREE.ZeroFactor, uniforms,
  };
}

export function waterMesh({ data, index, bar }, shared, post, air) {
  const g = unbounded(new THREE.BufferGeometry());
  const b = new THREE.InterleavedBuffer(data, 7);
  g.setAttribute('position', new THREE.InterleavedBufferAttribute(b, 3, 0));
  g.setAttribute('flow', new THREE.InterleavedBufferAttribute(b, 4, 3));
  g.setAttribute('bar', new THREE.BufferAttribute(bar, 1));
  g.setIndex(new THREE.BufferAttribute(index.slice(), 1).setUsage(THREE.DynamicDrawUsage));
  const mesh = new THREE.Mesh(g, new THREE.RawShaderMaterial(waterMaterial({
    ...shared, ...pick('uViewProj', 'uCamera', 'uSunDir', 'uSunLight', 'uSH', 'uWind', 'uGusts', 'uFrame', 'uTime', 'uCloudy'),
    uReflect: uniform(false), uLastView: uniform(post.previous), uLastEye: uniform(post.lastCamera),
    uLastColour: uniform(null), uLastDistance: uniform(null), uLastDistanceGrid: uniform(air.distanceGrid),
  })));
  mesh.onBeforeRender = (_renderer, _scene, camera) => {
    const u = mesh.material.uniforms;
    u.uReflect.value = !post.reset && post.lastCamera.distanceToSquared(camera.position) < 16;
    u.uLastColour.value = post.history[1].texture;
    u.uLastDistance.value = air.half.textures[1];
  };
  mesh.frustumCulled = false;
  mesh.renderOrder = 90; // after the bed and stones, before sky
  localWaves(mesh, data, bar, index);
  return mesh;
}
