// Everything between the eye and the hills: haze with the ridges' shadows in it,
// valley fog, clouds and rain. Marched at reduced size, then laid over the scene.
import { THREE, dataTexture, draw, pass, target, uniform, vec2, vec3, vec4 } from './gpu.js';
import { clamp, lerp, smoothstep } from './maths.js';
import { DEPTH_GLSL, EARTH_RADIUS, LIGHT_GLSL, NOISE_GLSL, pick } from './frame.js';
import { ATMOSPHERE_GLSL } from './sky.js';
import { CANOPY_GLSL, CLOUD_SUN_GLSL, MOB_GLSL, MOVING_GLSL } from './shadows.js';
import { HEIGHT_GLSL } from './dem.js';
import { PAINT_GLSL } from './ground.js';
import { CONTACT_GLSL, VISIBILITY_GLSL } from './contact.js';

const NOISE_SIZE = 96;
const SHADE = { size: 320, extent: 26000 }; // cloud shadow map, metres across
const SHADE_TIMEOUT = 2; // seconds before using the no-readback fallback

// Tileable noise: billowy Perlin-Worley in red, then finer and finer Worley.
const NOISE_FILL = /* glsl */ `
uniform float uSlice;
out vec4 o;
uint mixBits(uint x) { x ^= x >> 16; x *= 0x7feb352du; x ^= x >> 15; x *= 0x846ca68bu; x ^= x >> 16; return x; }
vec3 cellHash(ivec3 p, int period) {
  uvec3 q = uvec3((p % period + period) % period);
  uint h = mixBits(q.x * 0x9e3779b1u ^ q.y * 0x85ebca77u ^ q.z * 0xc2b2ae3du ^ uint(period) * 0x27d4eb2fu);
  return vec3(h & 1023u, h >> 10 & 1023u, h >> 20 & 1023u) / 1023.0;
}
float worley(vec3 p, int period) {
  p *= float(period); ivec3 i = ivec3(floor(p)); vec3 f = fract(p); float best = 1.0;
  for (int x = -1; x <= 1; x++) for (int y = -1; y <= 1; y++) for (int z = -1; z <= 1; z++) {
    ivec3 c = ivec3(x, y, z); vec3 d = vec3(c) + cellHash(i + c, period) - f;
    best = min(best, dot(d, d));
  }
  return 1.0 - sqrt(best);
}
float perlin(vec3 p, int period) {
  p *= float(period); ivec3 i = ivec3(floor(p)); vec3 f = fract(p), u = f * f * f * (f * (f * 6.0 - 15.0) + 10.0);
  float s[8];
  for (int k = 0; k < 8; k++) { ivec3 c = ivec3(k & 1, k >> 1 & 1, k >> 2 & 1); s[k] = dot(normalize(cellHash(i + c, period) - 0.4999), f - vec3(c)); }
  return mix(mix(mix(s[0], s[1], u.x), mix(s[2], s[3], u.x), u.y), mix(mix(s[4], s[5], u.x), mix(s[6], s[7], u.x), u.y), u.z);
}
float worleys(vec3 p, int f) { return worley(p, f) * 0.625 + worley(p, f * 2) * 0.25 + worley(p, f * 4) * 0.125; }
void main() {
  vec3 p = vec3(vUv, uSlice);
  float n = 0.0, a = 1.0; int f = 4;
  for (int k = 0; k < 4; k++) { n += a * perlin(p, f); a *= 0.52; f *= 2; }
  n = clamp(n * 0.62 + 0.5, 0.0, 1.0);
  float w = worleys(p, 4);
  // Bake the small eddies once. A single sample then carries everything
  // from the broad lobes in alpha down to the torn fringe in blue.
  float fringe = mix(worleys(p, 12), worley(p, 31), 0.38);
  o = vec4(clamp((n - (w - 1.0)) / (2.0 - w), 0.0, 1.0), worleys(p, 6), fringe, worleys(p, 3));
}`;

const CLOUD_GLSL = /* glsl */ `
uniform highp sampler3D uCloudNoise;
uniform vec4 uCloud; // threshold, base (m), thickness (m), heaped 0..1
uniform vec4 uCloudDrift; // x, z the pattern has moved, extinction per metre, high thin cloud
uniform float uDirect; // direct beam through a gap in the clouds
// Cloud in a cubic metre at world p, where y is height above the sea.
float cloudAt(vec3 p, float detail) {
  float h = (p.y - uCloud.y) / uCloud.z;
  if (h <= 0.0 || h >= 1.0) return 0.0;
  vec3 q = vec3(p.x - uCloudDrift.x, p.y * 1.25, p.z - uCloudDrift.y);
  float broad = textureLod(uCloudNoise, vec3(q.xz / 31000.0, 0.37), 0.0).a;
  vec4 n = textureLod(uCloudNoise, q / 6100.0, 0.0);
  float rise = smoothstep(0.0, 0.10, h), body = mix(1.0 - smoothstep(0.72, 1.0, h), 1.0 - smoothstep(0.22, 1.02, h), uCloud.w);
  // Heaps are flat below and domed above; sheets are even all through.
  float d = n.r * mix(0.55, 1.0, n.g) + (broad - 0.5) * 0.45;
  d = d * mix(1.0, 0.45 + 0.55 * body, uCloud.w) * rise * mix(body, 1.0, uCloud.w) - uCloud.x;
  if (d <= 0.0) return 0.0;
  // Carve scallops into the outline, then tear the edges into smaller tufts.
  // Shadow rays and distant clouds keep the mean erosion as detail fades.
  d = d * 3.2 - 0.23 + (n.b - 0.47) * 0.23;
  if (detail > 0.0) {
    vec4 m = textureLod(uCloudNoise, q / 1040.0 + 0.31, 0.0);
    d += detail * dot(m.gba - 0.47, vec3(0.37, 0.43, 0.19));
  }
  return clamp(d / 0.62, 0.0, 1.0);
}
`;

const SHADE_FILL = /* glsl */ `
uniform vec4 uCloudSheet;
uniform vec3 uSunDir;
out vec4 o;
void main() {
  if (uDirect == 0.0) { o = vec4(0.0, 0.0, 0.0, 1.0); return; }
  vec2 xz = uCloudSheet.xy + vUv / uCloudSheet.z;
  float depth = 0.0, ds = uCloud.z / 9.0;
  vec3 d = uSunDir / max(uSunDir.y, 0.05);
  for (int k = 0; k < 9; k++) depth += cloudAt(vec3(xz.x, uCloud.y, xz.y) + d * (float(k) + 0.5) * ds, 0.0);
  // Part of the light a cloud stops still arrives, scattered but from the same way.
  depth *= ds * uCloudDrift.z / max(uSunDir.y, 0.15);
  float light = 0.74 * exp(-depth) + 0.26 * exp(-0.22 * depth);
  o = vec4(light * uDirect, 0.0, 0.0, 1.0);
}`;

// A distance as half floats can hold it, with the sky as the furthest.
const SEEN_GLSL = 'float seen(bool sky, float reach) { return sky ? 6.5e4 : min(reach, 6e4); }';

const MARCH = /* glsl */ `${SEEN_GLSL}
uniform sampler2D uDepth, uShadowTop, uFloor;
uniform mat4 uInvViewProj;
uniform vec3 uCamera, uLightTop;
uniform vec2 uAfterglow; // sunlight above the air when the Moon lights the scene, and the sine of the Sun's height
uniform vec2 uFull; // size of the depth buffer
uniform vec2 uPick; // which of each block of pixels to look at this frame
uniform float uFrame, uFarZ, uRain, uSteps, uDivide, uCloudy;
uniform bool uSunbeams;
uniform vec4 uFog; // extinction per metre, depth over the valley floor, highest top, creek mist
uniform vec3 uMistDrift; // metres east, up, south
layout(location = 0) out vec4 oAir; // light added, share of the scene still seen
layout(location = 1) out vec4 oWhere; // surface distance, inverse cloud distance, blocked sky and Sun
${CONTACT_GLSL}
const float EARTH = ${EARTH_RADIUS.toFixed(1)};
float hg(float c, float g) { return (1.0 - g * g) / (12.56637 * pow(max(1.0 + g * g - 2.0 * g * c, 1e-3), 1.5)); }
// Distance along a ray from height y to a shell at height top, both above the sea.
float toShell(float y, float up, float top, bool far) {
  float r = EARTH + y, b = r * up, c = (top - y) * (EARTH + top + r), k = b * b + c;
  if (k < 0.0) return -1.0;
  float s = sqrt(k);
  return far ? -b + s : -b - s;
}
float shaded(vec3 p) {
  vec2 s = textureLod(uShadowTop, (p.xz - vec2(-30720.0, -29720.0)) / 61440.0, 0.0).rg;
  float w = 22.0 + 0.0055 * s.y;
  return smoothstep(-w, w, p.y - s.x);
}
// The ground paint records bed lift and water depth. Together they give
// water level even where the cut creek lies below the elevation grid.
float creekMist(vec3 p, float t) {
  if (uFog.w <= 0.0 || t >= 150.0) return 0.0;
  float texel;
  vec2 uv = paintUv(p.xz, texel);
  vec3 bed = textureLod(uPaintShape, uv, 0.0).rgb;
  if (bed.b < 0.02) return 0.0;
  float above = p.y - (demHeight(p.xz) + bed.r + bed.b);
  if (above >= 4.0) return 0.0;
  vec3 q = (p - uMistDrift) / vec3(22.0, 13.0, 22.0);
  vec4 n = textureLod(uCloudNoise, q, 0.0);
  float curl = smoothstep(0.36, 0.73, n.g * 0.7 + n.b * 0.3);
  float veil = 1.0 - smoothstep(0.0, 0.6 + 3.4 * curl, above);
  return 0.13 * uFog.w * veil * curl * smoothstep(0.02, 0.35, bed.b) * (1.0 - smoothstep(75.0, 150.0, t));
}
// Fog at a point, and how far under the top of it that is.
float fogAt(vec3 p, float t, out float under) {
  under = 0.0;
  if (uFog.x <= 0.0 || p.y > uFog.z + 60.0) return 0.0;
  float low = textureLod(uFloor, (p.xz - vec2(-30720.0, -29720.0)) / 61440.0, 0.0).r;
  vec3 q = p - uMistDrift;
  vec4 n = textureLod(uCloudNoise, vec3(q.x, p.y * 2.2, q.z) / 2300.0, 0.0);
  // Thin banks trail across the top of the cold pool. Keep the mean
  // depth close to fogOver(), which sets the light reaching the ground.
  vec4 eddy = textureLod(uCloudNoise, q / vec3(520.0, 172.0, 520.0), 0.0);
  float depth = low + uFog.y * (1.0 + 1.3 * (n.r - 0.67) + 0.42 * (eddy.g - 0.47)) - p.y;
  under = max(depth, 0.0);
  float banks = 0.26 + 1.45 * smoothstep(0.26, 0.7, 0.6 * n.g + 0.4 * eddy.g);
  float pool = uFog.x * banks * smoothstep(-10.0, 0.36 * uFog.y + 9.0, depth);
  return (pool + creekMist(p, t)) * (1.0 - smoothstep(uFog.z - 60.0, uFog.z + 60.0, p.y));
}
float spaced(float x) { return mix(x, x * x, 0.88); } // steps closest together near the eye
vec3 greyed(vec3 c) { return mix(c, vec3(dot(c, vec3(0.3333))) * vec3(0.97, 1.0, 1.05), 0.3 + 0.6 * uCloudy); }
void main() {
  // Keep the sample grid regular even in a partial block at the far edge.
  vec2 pixel = floor(gl_FragCoord.xy) * uDivide + uPick;
  ivec2 at = min(ivec2(pixel), ivec2(uFull) - 1);
  float stored = texelFetch(uDepth, at, 0).r, noise = dither(gl_FragCoord.xy, uFrame);
  vec2 uv = (pixel + 0.5) / uFull;
  bool sky = abs(stored - uFarZ) < 1e-7;
  vec4 h = uInvViewProj * vec4(uv * 2.0 - 1.0, sky ? 0.5 : stored * uDepthParams.z + uDepthParams.w, 1.0);
  vec3 ray = h.xyz / h.w;
  float reach = sky ? 1e6 : length(ray);
  vec3 d = normalize(ray);
  float y0 = uCamera.y, up = d.y, c = dot(d, uSunDir);

  // Clouds first: where they are decides how much haze lies in front of them.
  vec3 Lc = vec3(0.0); float Tc = 1.0, cloudAt_ = 0.0;
  float base = uCloud.y, top = uCloud.y + uCloud.z;
  if (uCloud.x < 0.98) {
    float t0, t1;
    if (y0 < base) { t0 = toShell(y0, up, base, true); t1 = toShell(y0, up, top, true); if (up < 0.0 && toShell(y0, up, 0.0, false) > 0.0) t0 = -1.0; }
    else if (y0 > top) { t0 = toShell(y0, up, top, false); t1 = toShell(y0, up, base, false); if (t1 < 0.0) t1 = toShell(y0, up, top, true); }
    else { t0 = 0.0; float a = toShell(y0, up, base, false); t1 = a > 0.0 ? a : toShell(y0, up, top, true); }
    if (t0 >= 0.0 && t0 < min(reach, 52000.0) && t1 > t0) {
      t1 = min(min(t1, reach), t0 + 16000.0);
      float n = clamp((t1 - t0) / (uCloud.z * 0.055), 10.0, uSteps), ds = (t1 - t0) / n, seenAt = 0.0, seen = 0.0;
      float phase0 = mix(hg(c, 0.78), hg(c, -0.18), 0.32), phase1 = mix(hg(c, 0.42), hg(c, -0.1), 0.4), phase2 = 0.0796;
      vec3 sunAt = uLightTop * sunTransmittance(R_GROUND + 0.001 * (base + 0.5 * uCloud.z), uSunDir.y);
      // A low Sun slants through kilometres of a full deck before it gets here.
      sunAt *= 1.0 - 0.88 * uCloudy * smoothstep(0.30, 0.06, uSunDir.y);
      vec3 skyUp = greyed(skyLight(vec3(0.0, 1.0, 0.0))), skyDown = greyed(skyLight(vec3(0.0, -1.0, 0.0)));
      for (float k = 0.0; k < n; k++) {
        float t = t0 + (k + noise) * ds;
        vec3 p = vec3(uCamera.x, 0.0, uCamera.z) + d * t; p.y = y0 + up * t + t * t * (1.0 - up * up) / (2.0 * EARTH);
        float s = cloudAt(p, 1.0 - smoothstep(9000.0, 24000.0, t));
        if (s <= 0.0) continue;
        s *= uCloudDrift.z;
        // How much cloud lies between here and the Sun.
        float through = 0.0, last = 0.0;
        for (int j = 1; j <= 5; j++) {
          float r = uCloud.z * 0.05 * exp2(float(j) * 0.92);
          through += cloudAt(p + uSunDir * 0.5 * (r + last), 0.0) * (r - last);
          last = r;
        }
        through *= uCloudDrift.z;
        float hs = clamp((p.y - base) / uCloud.z, 0.0, 1.0);
        // Sunlit rims retain the colour of direct light. Deep inside the
        // cloud, diffuse light from the sky fills the cooler, flatter base.
        float direct = exp(-through);
        float scatter = 0.48 * exp(-through * 0.38) * phase1 + 0.24 * exp(-through * 0.13) * phase2;
        vec3 ambient = mix(skyDown, skyUp, 0.28 + 0.72 * hs) * mix(0.12, 0.32, hs);
        vec3 S = sunAt * (direct * phase0 + scatter) + ambient;
        float step_ = exp(-s * ds);
        Lc += Tc * S * (1.0 - step_) * 1.55;
        seenAt += t * Tc * (1.0 - step_); seen += Tc * (1.0 - step_);
        Tc *= step_;
        if (Tc < 0.012) { Tc = 0.0; break; }
      }
      cloudAt_ = seen > 0.0 ? seenAt / seen : 0.0;
    }
  }
  if (sky && uCloudy > 0.0) {
    float gone = Tc * uCloudy * smoothstep(0.16, 0.03, up);
    Lc += gone * greyed(skyLight(vec3(d.x, 0.25, d.z))) * 0.62; Tc -= gone;
  }
  // Thin ice cloud far above everything else.
  if (sky && uCloudDrift.w > 0.01 && up > 0.0) {
    float t = toShell(y0, up, 9000.0, true);
    vec2 p = uCamera.xz + d.xz * t - uCloudDrift.xy * 2.2;
    float n = textureLod(uCloudNoise, vec3(p.x / 21000.0, p.y / 52000.0, 0.7), 0.0).r * 0.6 + textureLod(uCloudNoise, vec3(p.x / 5200.0 + n0(p), p.y / 15000.0, 0.2), 0.0).g * 0.4;
    float a = clamp((n - 0.72 + 0.42 * uCloudDrift.w) * 2.0, 0.0, 0.62) * uCloudDrift.w * smoothstep(0.02, 0.2, up);
    vec3 S = uLightTop * sunTransmittance(R_GROUND + 9.0, uSunDir.y) * (hg(c, 0.7) * 0.5 + 0.06) + skyLight(vec3(0.0, 1.0, 0.0)) * 0.25;
    Lc += Tc * S * a; Tc *= 1.0 - a;
  }

  // Haze and fog up to the surface, the cloud, or out of the lower air.
  float rising = up > 0.001 ? (4200.0 - y0) / up : 1e6;
  float stop = min(min(reach, 90000.0), sky ? max(min(rising, 45000.0), 0.0) : 1e6);
  if (sky && Tc < 0.5) stop = min(stop, max(cloudAt_, 500.0));
  // Fog is shallow, so few steps would land in it by chance, and grain would show. A
  // ray that passes its top, going in or out, keeps ten of the sixteen for the inside.
  float cut = stop, share = 1.0;
#ifndef DRY
  if (uFog.x > 0.0) {
    float low = textureLod(uFloor, (uCamera.xz + d.xz * (up < 0.0 ? stop : 0.0) - vec2(-30720.0, -29720.0)) / 61440.0, 0.0).r;
    float at = (min(uFog.z + 60.0, low + 1.45 * uFog.y + 6.0) - y0) / (up < 0.0 ? min(up, -1e-4) : max(up, 1e-4));
    if (at > 0.0 && at < stop) { cut = at; share = up < 0.0 ? 0.375 : 0.625; }
  }
#endif
  vec3 T = vec3(1.0), Lh = vec3(0.0), Lf = vec3(0.0), bare = vec3(0.0); float Tf = 1.0, last = 0.0;
  float pr = phaseRayleigh(c), pm = phaseMie(c, MIE_G), pf = mix(hg(c, 0.72), 0.0796, 0.45);
  vec3 skyAll = greyed(skyLight(vec3(0.0, 1.0, 0.0)));
  for (int k = 0; k < STEPS; k++) {
    float x = (float(k) + 1.0) / float(STEPS), beyond = (x - share) / max(1.0 - share, 1e-3);
    float t1 = x <= share ? cut * spaced(x / share) : cut + (stop - cut) * (up < 0.0 ? beyond : spaced(beyond)), ds = t1 - last, t = last + ds * noise;
    last = t1;
    vec3 p = vec3(uCamera.x, 0.0, uCamera.z) + d * t; p.y = y0 + up * t + t * t * (1.0 - up * up) / (2.0 * EARTH);
    vec3 ra, ex; float mi;
    airAt(max(p.y, 0.0) * 0.001, ra, mi, ex);
    // A shallow aerosol layer separates successive ridges. Leave clear
    // sky rays to the sky table, which already accounts for their full path.
    float haze = min(mi * 0.55, 0.012) * (1.0 - smoothstep(550.0, 1700.0, p.y)) * (sky ? 1.0 - Tc : 1.0);
    mi += haze;
    ex += haze * 1.09; // same extinction per unit of aerosol as airAt
    float lit = shaded(p) * cloudSun(p), wetAir = p.y < base ? uRain : 0.0;
    // A little diffuse light still reaches air under the canopy.
    if (uSunbeams && uAfterglow.y > 0.0 && lit > 0.0) lit *= mix(0.14, 1.0, canopySun(p, t));
    vec3 sunAt = uLightTop * sunTransmittance(R_GROUND + p.y * 0.001, uSunDir.y);
    vec3 multi = skyAll * 0.62 * (ra + mi);
    if (uCloudy < 1.0) {
      vec3 clear = uLightTop * scatteredAgain(uSunDir.y, p.y * 0.001);
      if (uAfterglow.x > 0.0) clear += uAfterglow.x * scatteredAgain(uAfterglow.y, p.y * 0.001);
      multi = mix(clear * (ra + mi) * mix(0.45, 1.0, cloudSun(p + vec3(0.0, 400.0, 0.0))), multi, uCloudy);
    }
    vec3 step_ = exp(-ex * ds * 0.001), one = sunAt * (ra * pr + mi * pm);
    vec3 gain = (1.0 - step_) / ex;
    Lh += T * Tf * (one * lit + multi) * gain;
    bare += T * (one + multi) * gain;
#ifndef DRY
    float under, f = fogAt(p, t, under) + wetAir;
    if (f > 0.0) {
      float fogStep = exp(-f * ds);
      // A low Sun fades on its slant through the fog. What bounces around inside is all
      // the light that falls on top, as white as day.
      vec3 S = sunAt * lit * pf * 1.6 * exp(-0.5 * uFog.x * under / max(uSunDir.y, 0.08)) + (skyAll + sunAt * lit * max(uSunDir.y, 0.0) / PI) * (wetAir > 0.0 ? 0.27 : 0.45);
      Lf += T * Tf * S * (1.0 - fogStep);
      Tf *= fogStep;
    }
#endif
    T *= step_;
  }
  float Ts = dot(T, vec3(0.3333));
  vec3 L; float A;
  if (sky) {
    // The sky table already holds this haze, bare of shade and fog, so only correct it.
    L = Lf + (Lh - bare * Tf) * Tc * 0.9 + Lc * Ts * Tf + Lh * (1.0 - Tc);
    A = Tf * Tc;
  } else {
    float front = cloudAt_ > 0.0 ? clamp(cloudAt_ / max(reach, 1.0), 0.0, 1.0) : 1.0;
    L = (Lf + Lh) * (Tc + (1.0 - Tc) * front) + Lc * mix(1.0, Ts * Tf, front);
    A = Ts * Tf * Tc;
  }
  oAir = vec4(L, A);
  // Parallax scales with inverse distance. Use kilometres so even distant
  // clouds fit in half precision. Clear sky has no parallax.
  float parallax = cloudAt_ > 0.0 ? 1000.0 / max(cloudAt_, 1.0) : 0.0;
  oWhere = vec4(seen(sky, reach), parallax, contactShadows(at, ray, reach, h.w, noise));
}`;

const COMPOSE = /* glsl */ `${SEEN_GLSL}
uniform sampler2D uColour, uDepth, uAir, uWhere;
uniform mat4 uInvViewProj;
uniform vec3 uCamera;
uniform float uFarZ, uDivide;
uniform vec2 uPick;
${VISIBILITY_GLSL}
${MOB_GLSL}
${MOVING_GLSL}
out vec4 o;
// How badly air measured to one distance suits another. Sky takes the haze off again
// that it holds already, so its air suits nothing else.
float misfit(float a, float b) { return (a > 6.2e4) != (b > 6.2e4) ? 100.0 : abs(a - b) / max(min(a, b), 1.0); }
void main() {
  ivec2 at = ivec2(gl_FragCoord.xy);
  vec4 surface = texelFetch(uColour, at, 0);
  vec3 c = surface.rgb;
  float stored = texelFetch(uDepth, at, 0).r;
  bool sky = abs(stored - uFarZ) < 1e-7;
  vec4 h = uInvViewProj * vec4(vUv * 2.0 - 1.0, sky ? 0.5 : stored * uDepthParams.z + uDepthParams.w, 1.0);
  vec3 ray = h.xyz / h.w; float reach = seen(sky, length(ray));
  // Invert the march's pixel mapping. Assuming every sample was taken at
  // the centre of its block would move the sky every time uPick advances.
  vec2 size = vec2(textureSize(uAir, 0)), p = (gl_FragCoord.xy - 0.5 - uPick) / uDivide;
  ivec2 i = ivec2(floor(p)); vec2 f = p - vec2(i);
  vec4 sum = vec4(0.0); float total = 0.0, nearest = 1e9, parallax = 0.0;
  for (int k = 0; k < 4; k++) {
    ivec2 q = clamp(i + ivec2(k & 1, k >> 1), ivec2(0), ivec2(size) - 1);
    vec2 where = texelFetch(uWhere, q, 0).rg;
    float off = misfit(where.r, reach);
    float w = ((k & 1) == 1 ? f.x : 1.0 - f.x) * ((k >> 1) == 1 ? f.y : 1.0 - f.y) + 1e-3;
    w /= 0.02 + off; nearest = min(nearest, off);
    sum += texelFetch(uAir, q, 0) * w; total += w;
    parallax += where.g * w;
  }
  // Only shade the surface. The air, mist and light shafts in front of
  // it are added below. Decode the sky and direct shares from contactLight.
  bool receiver = uContacts && surface.a < 0.0 && reach < CONTACT_RANGE;
  // Terrain already uses all 16 fragment samplers. Apply moving shadows
  // here to the direct share of terrain and foliage, before adding haze.
  bool subject = uMovingStrength > 0.0 && reach < 210.0;
  bool mob = uMobStrength > 0.0 && reach < 140.0;
  float moving = 0.0, direct = 0.0;
  if (subject || mob) {
    if (surface.a < 0.0) direct = floor(-surface.a / 32.0) / 31.0;
    else if (surface.a > 1.0 && surface.a <= 1.5) direct = 2.0 * (surface.a - 1.0);
    if (direct > 0.0) {
      if (subject) moving = movingShade(uCamera + ray);
      if (mob) moving = max(moving, mobShade(uCamera + ray));
    }
  }
  if (receiver && nearest < 0.06) c *= contactVisibility(surface.a, p, ivec2(size) - 1, reach, moving);
  else c *= 1.0 - direct * moving;
  // Sky between leaves, or a twig against it, can lie between samples of the
  // other: take the air from the closest place that is like it.
  for (int r = 1; r <= 16 && nearest > 0.5; r *= 2) for (int k = 0; k < 8; k++) {
    ivec2 way = ivec2(k == 0 || k == 1 || k == 7 ? 1 : k == 2 || k == 6 ? 0 : -1, k > 0 && k < 4 ? 1 : k == 0 || k == 4 ? 0 : -1);
    ivec2 q = clamp(ivec2(p + 0.5) + way * r, ivec2(0), ivec2(size) - 1);
    vec2 where = texelFetch(uWhere, q, 0).rg;
    float off = misfit(where.r, reach);
    if (off < nearest) { nearest = off; sum = texelFetch(uAir, q, 0); parallax = where.g; total = 1.0; }
  }
  if (!sky && nearest > (reach < 2000.0 ? 0.5 : 99.0)) { sum = vec4(0.0, 0.0, 0.0, 1.0); total = 1.0; }
  vec4 air = sum / total;
  // The stored share is grey; air also takes more blue than red over distance.
  if (!sky) {
    float y0 = uCamera.y, y1 = max(uCamera.y + ray.y, 0.0), H = 8000.0, dy = y1 - y0;
    float len = abs(dy) < 1.0 ? reach * exp(-y0 / H) : reach * H * (exp(-y0 / H) - exp(-y1 / H)) / dy;
    c *= exp(-(vec3(5.802, 13.558, 33.1) - 17.487) * 1e-6 * len);
  }
  // Clouds can hang in front of distant hills. Only exclude the same
  // foreground as the fallback above, where parallax belongs to the surface.
  // Mark moving geometry and contact receivers separately for post.js.
  float nearTag = surface.a > 2.5 ? -4.0 : surface.a > 1.5 ? -3.0 : receiver ? -2.0 : -1.0;
  o = vec4(max(c * air.a + air.rgb, 0.0), reach < 2000.0 ? nearTag : parallax / total);
}`;

const HAZE_STEPS = 16;

export class Air {
  constructor(renderer, { sky, ridges, near, ground, floor, shared }) {
    this.renderer = renderer;
    this.noise = new THREE.WebGL3DRenderTarget(NOISE_SIZE, NOISE_SIZE, NOISE_SIZE, { format: THREE.RGBAFormat, type: THREE.UnsignedByteType, depthBuffer: false, minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter, generateMipmaps: false });
    const t = this.noise.texture;
    t.wrapS = t.wrapT = t.wrapR = THREE.RepeatWrapping;
    const slice = uniform(0);
    const fill = pass({ fragment: NOISE_FILL, uniforms: { uSlice: slice } });
    for (let k = 0; k < NOISE_SIZE; k++) {
      slice.value = (k + 0.5) / NOISE_SIZE;
      draw(renderer, fill, this.noise, k);
    }
    fill.dispose();

    this.cloud = { uCloudNoise: uniform(t), uCloud: uniform(vec4(1, 2000, 800, 1)), uCloudDrift: uniform(vec4(0, 0, 0.03, 0)), uDirect: uniform(1) };
    this.shadeAge = 1; // read the first sheet immediately
    this.shadeWait = SHADE_TIMEOUT;
    this.shadeMap = target(SHADE.size, SHADE.size, { type: THREE.UnsignedByteType });
    this.shared = shared; // uCloudShade and uCloudSheet, which every lit material holds
    shared.uCloudShade.value = this.shadeMap.texture;
    this.shade = pass({ fragment: CLOUD_GLSL + SHADE_FILL, uniforms: { ...this.cloud, uCloudSheet: shared.uCloudSheet, ...pick('uSunDir') } });

    this.floor = floor;
    const { data, size } = floor;
    const { uTransmittance, uMultiscatter, uMie } = sky.uniforms;
    this.lightTop = uniform(vec3());
    this.afterglow = uniform(vec2());
    this.fog = uniform(vec4(0, 60, 500, 0));
    this.mistDrift = uniform(vec3());
    this.rain = uniform(0);
    const samples = { uDivide: uniform(2), uPick: uniform(vec2()), uContacts: uniform(true) };
    const march = {
      fragment: `${NOISE_GLSL}${LIGHT_GLSL}${DEPTH_GLSL}${ATMOSPHERE_GLSL}${CLOUD_GLSL}${CLOUD_SUN_GLSL}${CANOPY_GLSL}${PAINT_GLSL}${HEIGHT_GLSL}
float n0(vec2 p) { return textureLod(uCloudNoise, vec3(p / 47000.0, 0.1), 0.0).g * 0.8; }
${MARCH}`,
      uniforms: {
        ...pick('uInvViewProj', 'uViewProj', 'uDepthParams', 'uCamera', 'uSunDir', 'uSunLight', 'uSH', 'uFrame', 'uFarZ', 'uCloudy'),
        ...this.cloud, uCloudShade: shared.uCloudShade, uCloudSheet: shared.uCloudSheet, uTransmittance, uMultiscatter, uMie,
        ...ground.paint.shared, ...ground.terrain.demUniforms, ...near.shared, uMistDrift: this.mistDrift, uSunbeams: uniform(true),
        uShadowTop: ridges.top, uFloor: uniform(dataTexture(data, size, size, { format: THREE.RedFormat, type: THREE.HalfFloatType })),
        ...samples, uDepth: uniform(null), uFull: uniform(vec2()), uLightTop: this.lightTop, uAfterglow: this.afterglow, uFog: this.fog, uRain: this.rain, uSteps: uniform(44),
      },
    };
    // Share all uniforms and march the same rays. A dry sky needs no
    // fog boundary, creek bed lookups or second transmission accumulator.
    this.march = pass({ ...march, defines: { STEPS: HAZE_STEPS } });
    this.dry = pass({ ...march, defines: { STEPS: HAZE_STEPS, DRY: 1 } });
    this.compose = pass({
      fragment: DEPTH_GLSL + COMPOSE,
      uniforms: { ...samples, ...near.mob?.shared, ...near.moving?.shared, ...pick('uInvViewProj', 'uDepthParams', 'uCamera', 'uFarZ'),
        uColour: uniform(null), uDepth: uniform(null), uAir: uniform(null), uWhere: uniform(null) },
    });
    this.divide = 2;
    this.distanceGrid = vec4();
  }

  resize(size, keepDistance = false) {
    // Water still needs the previous distance map and its sample grid
    // until the scene has drawn at the new detail level.
    this.pendingSize = keepDistance ? size : null;
    if (keepDistance) return;
    const { x, y } = size;
    this.out?.dispose();
    this.half?.dispose();
    this.out = target(x, y);
    const w = Math.max(1, Math.ceil(x / this.divide));
    const h = Math.max(1, Math.ceil(y / this.divide));
    this.half = target(w, h, { count: 2, filter: THREE.NearestFilter });
    this.full = vec2(x, y);
  }

  // cover is the share of sky hidden by low cloud; the threshold that gives it was
  // measured from the noise itself.
  setWeather({ cover, base, thick, heap, density, high, fog, fogDepth, fogTop, creekMist, rain, sunbeams = true, practice = false }) {
    this.march.uniforms.uSunbeams.value = sunbeams;
    // Don't carry a different sky into practice or a new time of day.
    const layer = this.cloud.uCloud.value;
    if (practice !== this.practice || !heap || Math.abs(layer.y - base) > 150 || Math.abs(layer.w - heap) > 0.2) {
      this.groundShade = null;
      this.shadeAge = Infinity; // invalidate a pending read too
      this.shadeWait = SHADE_TIMEOUT;
    }
    this.practice = practice;
    layer.set(cover < 0.02 ? 1 : threshold(cover, heap), base, thick, heap);
    this.cloud.uCloudDrift.value.z = density;
    this.cloud.uCloudDrift.value.w = high;
    // Even thin ice cloud dims the beam. Close the last gaps in a full deck.
    this.cloud.uDirect.value = (1 - 0.35 * high) * smoothstep(1, 0.88, cover);
    this.fog.value.set(fog, fogDepth, fogTop, creekMist);
    // Rain dims the view: about 6 km through 5 mm an hour.
    this.rain.value = rain > 0 ? 0.00024 * rain ** 0.63 : 0;
  }

  // Optical depth of the fog straight above a point.
  fogOver({ x, y, z }) {
    const { x: density, y: depth, z: highest } = this.fog.value;
    if (!density) return 0;
    const { data, size } = this.floor;
    const cell = (metres) => Math.round(clamp(metres / 61440) * (size - 1));
    const low = THREE.DataUtils.fromHalfFloat(data[cell(z + 29720) * size + cell(x + 30720)]);
    return density * Math.max(0, Math.min(low + depth, highest) - y);
  }

  // Heating runs before rendering. A new sky has no usable shadow sheet
  // until the first read finishes, but a stalled GPU must not block flight.
  get shadeStatus() {
    if (this.groundShade) return 'ready';
    return this.renderer.readRenderTargetPixelsAsync && this.shadeWait > 0 ? 'pending' : 'unavailable';
  }

  // Centre the sheet where the ray from the eye reaches cloud base. In the
  // evening that can be tens of kilometres away, well outside a map at the eye.
  castShadows(eye, dt = 1 / 60) {
    const { extent, size } = SHADE;
    const cell = extent / size;
    const sun = this.shade.uniforms.uSunDir.value;
    const layer = this.cloud.uCloud.value, drift = this.cloud.uCloudDrift.value;
    const base = layer.y, direct = this.cloud.uDirect.value;
    const slant = Math.max(base - eye.y, 0) / Math.max(sun.y, 0.05); // as in cloudSun
    // Snap in cloud space. Wind translates the whole field, so moving its
    // origin gives the same nine samples per ray without tracing them again.
    const left = Math.round((eye.x + sun.x * slant - drift.x) / cell) * cell - extent / 2;
    const top = Math.round((eye.z + sun.z * slant - drift.y) / cell) * cell - extent / 2;
    const x = left + drift.x, z = top + drift.y;
    this.shared.uCloudSheet.value.set(x, z, 1 / extent, base);
    const last = this.lastShade;
    // Even with the shallowest allowed ray, a 1e-5 change in direction
    // shifts the far end through a 1 km cloud by less than 5 m (one texel is 81 m).
    // Weather interpolates every frame. Compare with the last draw, so
    // even slow changes eventually refresh the 8-bit sheet.
    if (!last || left !== last.left || top !== last.top || sun.distanceToSquared(last.sun) >= 1e-10 ||
        (direct === 0) !== (last.direct === 0) || Math.abs(direct - last.direct) >= 0.0001 ||
        Math.abs(layer.x - last.layer.x) >= 0.0001 || Math.abs(layer.w - last.layer.w) >= 0.0001 ||
        Math.abs(layer.y - last.layer.y) >= 0.1 || Math.abs(layer.z - last.layer.z) >= 0.1 ||
        Math.abs(drift.z - last.density) >= 1e-6) {
      draw(this.renderer, this.shade, this.shadeMap);
      this.lastShade = { left, top, direct, layer: layer.clone(), density: drift.z, sun: sun.clone() };
    }

    // Heating changes slowly. Keep the last complete sheet while the next
    // comes back from the GPU, along with the projection that produced it.
    if (!layer.w) return;
    this.shadeAge += dt;
    if (this.shadeWait > 0) this.shadeWait -= dt;
    if (this.shadeAge > SHADE_TIMEOUT) this.groundShade = null;
    if (this.shadeAge < 1 || this.readingShade || !this.renderer.readRenderTargetPixelsAsync) return;
    this.shadeAge = 0;
    const values = this.spareShade ?? new Uint8Array(size * size * 4);
    const snapshot = { x, z, base: this.lastShade.layer.y, sun: this.lastShade.sun, drift: drift.clone(), values };
    this.readingShade = this.renderer.readRenderTargetPixelsAsync(this.shadeMap, 0, 0, size, size, values).then(() => {
      this.spareShade = this.groundShade?.values;
      this.groundShade = this.shadeAge > SHADE_TIMEOUT ? null : snapshot;
      if (this.groundShade) this.shadeWait = 0;
    }).catch((error) => {
      this.groundShade = null;
      if (Number.isFinite(this.shadeAge)) this.shadeWait = 0;
      console.warn('Could not read cloud shadows for ground heating, retrying next second', error);
    }).finally(() => { this.readingShade = null; });
  }

  // As in CLOUD_SUN_GLSL, with the clouds carried by the wind between reads.
  cloudSun(x, y, z) {
    if (!this.groundShade) return 1;
    const { x: left, z: top, base, sun, drift, values } = this.groundShade;
    const { size, extent } = SHADE;
    const now = this.cloud.uCloudDrift.value;
    const slant = Math.max(base - y, 0) / Math.max(sun.y, 0.05);
    const u = (x + sun.x * slant - left - (now.x - drift.x)) / extent;
    const v = (z + sun.z * slant - top - (now.y - drift.y)) / extent;
    if (Math.min(u, v) < 0 || Math.max(u, v) > 1) return 1;
    const a = clamp(u * size - 0.5, 0, size - 1);
    const b = clamp(v * size - 0.5, 0, size - 1);
    const i = Math.floor(a), j = Math.floor(b);
    const at = (col, row) => values[(row * size + col) * 4];
    const right = Math.ceil(a), bottom = Math.ceil(b);
    return lerp(lerp(at(i, j), at(right, j), a - i), lerp(at(i, bottom), at(right, bottom), a - i), b - j) / 255;
  }

  run(colour, depth, frameIndex, jitter = { x: 0, y: 0 }) {
    if (this.pendingSize) this.resize(this.pendingSize);
    const m = this.march.uniforms;
    m.uDepth.value = depth;
    m.uDivide.value = this.divide;
    m.uFull.value.copy(this.full);
    const k = frameIndex % (this.divide * this.divide);
    m.uPick.value.set(k % this.divide, Math.floor(k / this.divide));
    draw(this.renderer, this.fog.value.x > 0 || this.rain.value > 0 ? this.march : this.dry, this.half);
    // Keep the inverse of the march's sample grid with the distance image.
    // From unjittered UV, add jitter in render pixels, subtract the chosen
    // pixel centre and address the centre of its block, including any padding.
    const dx = 1 / (this.divide * this.half.width), dy = 1 / (this.divide * this.half.height);
    const pick = m.uPick.value, centre = (this.divide - 1) * 0.5;
    this.distanceGrid.set(this.full.x * dx, this.full.y * dy,
      (jitter.x - pick.x + centre) * dx, (jitter.y - pick.y + centre) * dy);
    const c = this.compose.uniforms;
    c.uColour.value = colour;
    c.uDepth.value = depth;
    c.uAir.value = this.half.textures[0];
    c.uWhere.value = this.half.textures[1];
    draw(this.renderer, this.compose, this.out);
    return this.out.texture;
  }
}

// Threshold on the cloud noise for a share of sky covered.
function threshold(cover, heap) {
  const at = (row) => {
    const x = clamp(cover) * (row.length - 1);
    const i = Math.min(row.length - 2, Math.floor(x));
    return row[i] + (row[i + 1] - row[i]) * (x - i);
  };
  return at(THRESHOLDS.sheet) * (1 - heap) + at(THRESHOLDS.heap) * heap;
}
const THRESHOLDS = { sheet: [0.78, 0.597, 0.54, 0.493, 0.438, 0.2], heap: [0.78, 0.585, 0.53, 0.481, 0.43, 0.22] };
