// From scene light to the screen: temporal antialiasing (which also upscales),
// bloom and a filmic tone curve.
import { THREE, draw, pass, target, uniform, vec2, vec3 } from './gpu.js';
import { DEPTH_GLSL, pick } from './frame.js';
import { lerp } from './maths.js';

const TEMPORAL = /* glsl */ `
uniform sampler2D uColour, uDepth, uHistory;
uniform mat4 uInvViewProj, uToPrevious, uTrackedToPrevious;
uniform vec3 uMoved; // camera movement since the last frame
uniform vec3 uCloudMoved; // camera movement relative to the clouds
uniform bool uTrackClouds;
uniform vec2 uJitter; // in render pixels
uniform vec2 uSize, uOutput;
uniform float uBlend, uFarZ;
${DEPTH_GLSL}
out vec4 o;
vec3 toYcc(vec3 c) { return vec3(dot(c, vec3(0.25, 0.5, 0.25)), dot(c, vec3(0.5, 0.0, -0.5)), dot(c, vec3(-0.25, 0.5, -0.25))); }
vec3 toRgb(vec3 c) { float t = c.x - c.z; return vec3(t + c.y, c.x + c.z, t - c.y); }
vec3 squash(vec3 c) { return c / (1.0 + max(c.r, max(c.g, c.b))); }
vec3 unsquash(vec3 c) { return c / max(1.0 - max(c.r, max(c.g, c.b)), 1e-3); }
vec3 history(vec2 uv, out float recentCloud) { // Catmull-Rom in five taps keeps the history sharp
  // On a detail change, the previous frame can have a different pixel grid.
  vec2 size = vec2(textureSize(uHistory, 0));
  vec2 p = uv * size, c = floor(p - 0.5) + 0.5, f = p - c;
  vec2 w0 = f * (-0.5 + f * (1.0 - 0.5 * f)), w1 = 1.0 + f * f * (-2.5 + 1.5 * f), w2 = f * (0.5 + f * (2.0 - 1.5 * f)), w3 = f * f * (-0.5 + 0.5 * f);
  vec2 w12 = w1 + w2, t0 = (c - 1.0) / size, t3 = (c + 2.0) / size, t12 = (c + w2 / w12) / size;
  vec4 centre = texture(uHistory, t12);
  recentCloud = centre.a;
  vec4 r = vec4(texture(uHistory, vec2(t12.x, t0.y)).rgb, 1.0) * w12.x * w0.y + vec4(texture(uHistory, vec2(t0.x, t12.y)).rgb, 1.0) * w0.x * w12.y
    + vec4(centre.rgb, 1.0) * w12.x * w12.y + vec4(texture(uHistory, vec2(t3.x, t12.y)).rgb, 1.0) * w3.x * w12.y
    + vec4(texture(uHistory, vec2(t12.x, t3.y)).rgb, 1.0) * w12.x * w3.y;
  return max(r.rgb / r.a, 0.0);
}
void main() {
  vec2 pixel = vUv * uSize + uJitter;
  ivec2 centre = ivec2(floor(pixel)), top = ivec2(uSize) - 1;
  vec3 sum = vec3(0.0), m1 = vec3(0.0), m2 = vec3(0.0);
  float total = 0.0, best = 0.0, stored = uFarZ;
  float parallax = 0.0;
  bool distant = true, tracked = false, soaring = false;
  for (int y = -1; y <= 1; y++) for (int x = -1; x <= 1; x++) {
    ivec2 q = clamp(centre + ivec2(x, y), ivec2(0), top);
    vec4 sample_ = texelFetch(uColour, q, 0);
    vec3 c = toYcc(squash(sample_.rgb));
    vec2 d = vec2(centre + ivec2(x, y)) + 0.5 - pixel;
    float w = exp(-2.3 * dot(d, d));
    distant = distant && sample_.a >= 0.0;
    parallax += sample_.a * w;
    sum += c * w; total += w; best = max(best, w);
    m1 += c; m2 += c * c;
    // The nearest depth is furthest from the far plane in either depth mode.
    float z = texelFetch(uDepth, q, 0).r;
    if (abs(z - uFarZ) > abs(stored - uFarZ)) {
      stored = z;
      soaring = sample_.a < -3.5;
      tracked = !soaring && sample_.a < -2.5;
    }
  }
  vec3 now = sum / total;
  m1 /= 9.0;
  vec3 spread = sqrt(max(m2 / 9.0 - m1 * m1, 0.0)) * 1.25;
  // Keep the ridge fixed where cloud and terrain share the footprint.
  // Only open sky should follow the wind.
  bool sky = abs(stored - uFarZ) < 1e-7;
  vec4 p = uInvViewProj * vec4(vUv * 2.0 - 1.0, stored * uDepthParams.z + uDepthParams.w, 1.0);
  // Reserve -2 for moving animals and the tracked canopy. When they
  // uncover grass or sky, discard their colour from the previous frame.
  bool moving = tracked || soaring;
  float cloud = moving ? -2.0 : distant ? float(parallax > 0.0) : -1.0;
  vec3 previous = p.xyz / p.w + uMoved;
  if (sky && cloud > 0.0 && uTrackClouds) previous = normalize(p.xyz) + uCloudMoved * (0.001 * parallax / total);
  vec4 q = uToPrevious * vec4(previous, 1.0);
  if (tracked) q = uTrackedToPrevious * vec4(p.xyz / p.w, 1.0);
  vec2 was = q.xy / q.w * 0.5 + 0.5;
  bool lost = uBlend >= 1.0 || q.w <= 0.0 || any(lessThan(was, vec2(0.0))) || any(greaterThan(was, vec2(1.0)));
  if (lost) { o = vec4(unsquash(max(toRgb(now), 0.0)), cloud); return; }
  float recentCloud;
  vec3 old = toYcc(squash(history(was, recentCloud)));
  float speed = length((was - vUv) * uOutput);
  // Neighbouring pixels share a few cloudy rays. Their local variance
  // underestimates the variation between frames, especially at the horizon.
  // A ray can miss a thin bank for a few frames. Remember it in history
  // alpha, fading back to tight clipping when it clears or the view moves.
  if (distant && recentCloud >= 0.0 && uTrackClouds) {
    cloud = max(cloud, recentCloud - 0.125);
    float trust = smoothstep(0.0, 0.5, cloud) * (1.0 - smoothstep(0.25, sky ? 6.0 : 2.0, speed));
    spread += 0.65 * max(m1.x, old.x) * trust;
  }
  // Air marks nearby surfaces with -1, or -2 if they receive contact
  // shadows. Where receivers dominate, let the rotating samples settle.
  // Tighten the clamp again in motion to avoid trails behind edges.
  bool receiver = parallax < -1.5 * total;
  if (receiver && recentCloud < 0.0) {
    spread += 0.16 * m1.x * (1.0 - smoothstep(0.12, 1.6, speed));
  }
  vec3 lo = m1 - spread, hi = m1 + spread;
  vec3 mid = 0.5 * (lo + hi), half_ = 0.5 * (hi - lo) + 1e-5, off = old - mid;
  vec3 a = abs(off / half_);
  float over = max(a.x, max(a.y, a.z));
  if (over > 1.0) old = mid + off / over;
  float k = (0.05 + 0.10 * smoothstep(0.5, 12.0, speed)) * mix(0.35, 1.0, best);
  // After a cut, average the samples so the first noisy ray doesn't dominate.
  if (cloud > 0.0 || receiver) k = max(k, uBlend);
  // Birds and other wings move independently of both terrain and pilot.
  // Prefer this frame so a thin canopy stays visible against the sky.
  if (soaring) k = max(k, 0.7);
  if (!moving && recentCloud < -1.5) k = 1.0;
  o = vec4(unsquash(max(toRgb(mix(old, now, k)), 0.0)), cloud);
}`;

// A fixed aperture for long-lens wildlife previews. Work in linear light
// after temporal resolve so changing focus never feeds back into history.
const PORTRAIT = /* glsl */ `
uniform sampler2D uFrom, uDepth;
uniform vec2 uSize, uOutput, uJitter, uDefocus;
out vec4 o;
float defocus(vec2 uv) {
  return textureLod(uDepth, uv + uJitter / uSize, 0.0).r * uDefocus.x + uDefocus.y;
}
void main() {
  vec3 centre = texture(uFrom, vUv).rgb;
  // Keep the in-focus side of a mixed pixel, including the fine hairs
  // that temporal resolve picked up along a moving silhouette.
  vec2 h = 0.5 / uSize, k = vec2(h.x, -h.y);
  float d = defocus(vUv);
  float blur = min(abs(d), min(abs(defocus(vUv + h)), abs(defocus(vUv - h))));
  blur = min(blur, min(abs(defocus(vUv + k)), abs(defocus(vUv - k))));
  float radius = clamp(blur - 0.05, 0.0, d < 0.0 ? 0.35 : 1.0) * 0.012 * uOutput.y;
  if (radius < 0.4) { o = vec4(centre, 1.0); return; }

  // Rotate a sunflower disc per pixel, fixed across frames. Only gather
  // from the same side of focus, so fur cannot bleed into the trees.
  float angle = 6.283185 * fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715))));
  vec2 dir = vec2(cos(angle), sin(angle));
  vec3 sum = centre * 0.5;
  float total = 0.5;
  for (int i = 0; i < 20; i++) {
    vec2 uv = vUv + dir * (radius * sqrt((float(i) + 0.5) / 20.0)) / uOutput;
    float w = smoothstep(0.06, clamp(blur, 0.12, 0.36), sign(d) * defocus(uv));
    sum += textureLod(uFrom, uv, 0.0).rgb * w;
    total += w;
    dir = mat2(-0.737369, 0.675490, -0.675490, -0.737369) * dir;
  }
  o = vec4(mix(centre, sum / total, smoothstep(0.4, 1.2, radius)), 1.0);
}`;

const DOWN = /* glsl */ `
uniform sampler2D uFrom; uniform vec2 uTexel; uniform float uFirst; out vec4 o;
vec3 s(float x, float y) { vec3 c = texture(uFrom, vUv + vec2(x, y) * uTexel).rgb; return uFirst > 0.0 ? c / (1.0 + dot(c, vec3(0.08))) : c; }
void main() {
  vec3 c = s(0.0, 0.0) * 0.125 + (s(-1.0, -1.0) + s(1.0, -1.0) + s(-1.0, 1.0) + s(1.0, 1.0)) * 0.125
    + (s(-2.0, 0.0) + s(2.0, 0.0) + s(0.0, -2.0) + s(0.0, 2.0)) * 0.0625 + (s(-2.0, -2.0) + s(2.0, -2.0) + s(-2.0, 2.0) + s(2.0, 2.0)) * 0.03125;
  o = vec4(min(c, vec3(400.0)), 1.0);
}`;

const UP = /* glsl */ `
uniform sampler2D uFrom; uniform vec2 uTexel; uniform float uGain; out vec4 o;
vec3 s(float x, float y) { return texture(uFrom, vUv + vec2(x, y) * uTexel).rgb; }
void main() {
  o = vec4((s(0.0, 0.0) * 4.0 + (s(-1.0, 0.0) + s(1.0, 0.0) + s(0.0, -1.0) + s(0.0, 1.0)) * 2.0 + s(-1.0, -1.0) + s(1.0, -1.0) + s(-1.0, 1.0) + s(1.0, 1.0)) / 16.0 * uGain, 1.0);
}`;

// Eyes and cameras open up in the shade, but only part of the way.
const ADAPT = /* glsl */ `
uniform sampler2D uFrom, uLast; uniform float uRate, uMost, uAim, uDusk; out vec4 o;
void main() {
  float sum = 0.0, total = 0.0;
  for (int y = 0; y < 7; y++) for (int x = 0; x < 9; x++) {
    vec2 p = (vec2(x, y) + 0.5) / vec2(9.0, 7.0), c = (p - vec2(0.5, 0.45 - 0.2 * uDusk)) * vec2(1.0, 1.3);
    float w = exp(-3.0 * dot(c, c));
    // The sky counts for less than what stands in front of it, most of all once the Sun is down.
    float l = min(dot(textureLod(uFrom, p, 0.0).rgb, vec3(0.25, 0.6, 0.15)), 2.8 * uAim);
    sum += log2(max(l, 1e-6)) * w; total += w;
  }
  float goal = clamp(exp2(-(0.62 + 0.2 * uDusk) * (sum / total - log2(uAim))), 0.62, uMost), last = texelFetch(uLast, ivec2(0), 0).r;
  o = vec4(uRate >= 1.0 ? goal : exp2(mix(log2(max(last, 1e-3)), log2(goal), uRate)), 0.0, 0.0, 1.0);
}`;

const FINISH = /* glsl */ `
uniform sampler2D uColour, uBloom, uAdapt;
uniform vec2 uOutput;
uniform vec3 uWhite;
uniform float uNight, uLamp, uBloomScale, uEase;
out vec4 o;
// AgX (Troy Sobotka), polynomial fit by Benjamin Wrensch.
vec3 agx(vec3 c) {
  c = mat3(0.842479062253094, 0.0423282422610123, 0.0423756549057051, 0.0784335999999992, 0.878468636469772, 0.0784336, 0.0792237451477643, 0.0791661274605434, 0.879142973793104) * c;
  c = clamp((log2(max(c, 1e-10)) + 12.47393) / 16.5, 0.0, 1.0);
  vec3 a = c * c, b = a * a;
  return 15.5 * b * a - 40.14 * b * c + 31.96 * b - 6.868 * a * c + 0.4298 * a + 0.1191 * c - 0.00232;
}
vec3 agxOut(vec3 c) {
  float l = dot(c, vec3(0.2126, 0.7152, 0.0722));
  c = pow(max(c, 0.0), vec3(1.22)); // a little more contrast and colour than the neutral look
  l = dot(c, vec3(0.2126, 0.7152, 0.0722));
  c = l + (c - l) * mix(0.88, 1.25, smoothstep(0.02, 0.3, l));
  c = mat3(1.19687900512017, -0.0528968517574562, -0.0529716355144438, -0.0980208811401368, 1.15190312990417, -0.0980434501171241, -0.0990297440797205, -0.0989611768448433, 1.15107367264116) * c;
  return clamp(c, 0.0, 1.0);
}
void main() {
  vec2 t = 1.0 / uOutput;
  vec3 c = texture(uColour, vUv).rgb;
  // Sharpen what temporal filtering softened, limited by local contrast.
  vec3 n = texture(uColour, vUv + vec2(0.0, t.y)).rgb, s = texture(uColour, vUv - vec2(0.0, t.y)).rgb, e = texture(uColour, vUv + vec2(t.x, 0.0)).rgb, w = texture(uColour, vUv - vec2(t.x, 0.0)).rgb;
  vec3 lo = min(c, min(min(n, s), min(e, w))), hi = max(c, max(max(n, s), max(e, w)));
  c = clamp(c + (c - 0.25 * (n + s + e + w)) * 0.35, lo, hi);
  vec3 glow = texture(uBloom, vUv).rgb * uBloomScale;
  c = mix(c, glow, 0.045 + 0.03 * uNight);
  vec2 v = vUv - 0.5;
  c *= 1.0 - 0.28 * dot(v, v);
  c *= uWhite * 16.0 * texelFetch(uAdapt, ivec2(0), 0).r;
  // Around sunset the sky far outshines the land. Eyes take in both, so ease down what is
  // much brighter than the land, and keep its colour, which the tone curve would bleach.
  float l = dot(c, vec3(0.2, 0.6, 0.2)), eased = pow(1.0 + 25.0 * l * l, -0.5 * uEase);
  c = max(mix(vec3(l), c, 1.5 - 0.5 * eased), 0.0) * eased;
  // At night colour vision fades towards blue-grey, and reds towards black, except in the light
  // of a lamp. Eyes used to the dark still see its colour, so it stops short of white.
  l = dot(c, vec3(0.2, 0.6, 0.2));
  c = mix(c, dot(c, vec3(0.05, 0.5, 0.45)) * vec3(0.72, 0.92, 1.25), uNight * 0.7 * smoothstep(0.4, 0.1, l));
  c *= min(1.0, uLamp / max(1e-6, max(c.r, max(c.g, c.b))));
  c = agxOut(agx(c));
  // agx already returns display-encoded values.
  // One display step breaks up bands without adding moving grain to the sky.
  float g = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715)))) - 0.5;
  o = vec4(c + g / 255.0, 1.0);
}`;

export class Post {
  constructor(renderer) {
    this.renderer = renderer;
    this.previous = new THREE.Matrix4();
    this.lastTracked = new THREE.Matrix4();
    this.lastCamera = vec3();
    this.lastDrift = vec2();
    this.lastTime = null;
    this.reset = true;
    this.temporal = pass({
      fragment: TEMPORAL,
      uniforms: {
        ...pick('uDepthParams', 'uFarZ'), uInvViewProj: uniform(new THREE.Matrix4()), uTrackedToPrevious: uniform(new THREE.Matrix4()),
        uColour: uniform(null), uDepth: uniform(null), uHistory: uniform(null), uToPrevious: uniform(new THREE.Matrix4()), uMoved: uniform(vec3()),
        uCloudMoved: uniform(vec3()), uTrackClouds: uniform(false),
        uJitter: uniform(vec2()), uSize: uniform(vec2()), uOutput: uniform(vec2()), uBlend: uniform(0),
      },
    });
    this.down = pass({ fragment: DOWN, uniforms: { uFrom: uniform(null), uTexel: uniform(vec2()), uFirst: uniform(0) } });
    this.up = pass({ fragment: UP, uniforms: { uFrom: uniform(null), uTexel: uniform(vec2()), uGain: uniform(1) }, blend: { blendSrc: THREE.OneFactor, blendDst: THREE.OneFactor } });
    this.finish = pass({ fragment: FINISH, uniforms: { uColour: uniform(null), uBloom: uniform(null), uAdapt: uniform(null), uWhite: uniform(vec3(1, 1, 1)), uOutput: uniform(vec2()), uNight: uniform(0), uLamp: uniform(1), uBloomScale: uniform(1), uEase: uniform(0) } });
    this.copy = pass({ fragment: 'uniform sampler2D uFrom; out vec4 o; void main() { o = texture(uFrom, vUv); }', uniforms: { uFrom: uniform(null) } });
    this.adapt = pass({ fragment: ADAPT, uniforms: { uFrom: uniform(null), uLast: uniform(null), uRate: uniform(1), uMost: uniform(3.4), uAim: uniform(0.021), uDusk: uniform(0) } });
    this.gain = [target(1, 1, { filter: THREE.NearestFilter }), target(1, 1, { filter: THREE.NearestFilter })];
  }

  resize(width, height) {
    this.levels?.forEach((t) => t.dispose());
    this.over?.dispose();
    this.over = target(width, height);
    this.history ??= [target(width, height), target(width, height)];
    this.levels = [];
    for (let w = width >> 1, h = height >> 1; Math.min(w, h) > 6 && this.levels.length < 7; w >>= 1, h >>= 1) this.levels.push(target(w, h));
    this.width = width;
    this.height = height;
  }

  run({ colour, depth, size, jitter, viewProj, camera, tracked, cloudDrift, time, night, dusk, low, murk, dt, overlay, focus = 0 }) {
    const { renderer } = this;
    const [into, from] = this.history;
    // Resize only the destination. The source still holds the bank
    // reflections and history until these targets swap roles.
    if (into.width !== this.width || into.height !== this.height) into.setSize(this.width, this.height);
    const t = this.temporal.uniforms;
    t.uColour.value = colour;
    t.uDepth.value = depth;
    t.uHistory.value = from.texture;
    // History is already resolved. Only the current samples need jitter.
    t.uInvViewProj.value.copy(viewProj).invert();
    t.uToPrevious.value.copy(this.previous);
    if (tracked) {
      // Current camera-relative point -> point on the wing -> previous clip.
      const relative = t.uTrackedToPrevious.value.makeTranslation(-camera.x, -camera.y, -camera.z).multiply(tracked);
      relative.invert().premultiply(this.lastTracked);
      this.lastTracked.makeTranslation(-camera.x, -camera.y, -camera.z).multiply(tracked).premultiply(viewProj);
    }
    t.uMoved.value.copy(camera).sub(this.lastCamera);
    t.uCloudMoved.value.set(this.lastDrift.x - cloudDrift.x, 0, this.lastDrift.y - cloudDrift.y).add(t.uMoved.value);
    // Scrubbing and playing the day can replace the sky in one frame.
    t.uTrackClouds.value = !this.reset && Math.abs(time - this.lastTime) < 1000;
    t.uJitter.value.copy(jitter);
    t.uSize.value.copy(size);
    t.uOutput.value.set(this.width, this.height);
    this.historyFrames = this.reset ? 1 : this.historyFrames + 1;
    t.uBlend.value = 1 / this.historyFrames;
    draw(renderer, this.temporal, into);
    this.history.reverse();
    this.previous.copy(viewProj);
    this.lastCamera.copy(camera);
    this.lastDrift.copy(cloudDrift);
    this.lastTime = time;
    const fresh = this.reset;
    this.reset = false;

    let resolved = into;
    if (focus > 0 || overlay) {
      let resolve = this.copy;
      if (focus > 0) {
        const { uDepth, uSize, uOutput, uJitter } = t;
        this.portrait ??= pass({
          fragment: PORTRAIT, uniforms: { uFrom: uniform(null), uDepth, uSize, uOutput, uJitter, uDefocus: uniform(vec2()) },
        });
        resolve = this.portrait;
        // 1 - focus / eyeDistance is affine in stored depth in either
        // projection. Keep its sign to distinguish near grass from trees.
        const { x, y, z, w } = t.uDepthParams.value;
        resolve.uniforms.uDefocus.value.set(-focus * z / y, 1 - focus * (w + x) / y);
      }
      resolve.uniforms.uFrom.value = into.texture;
      draw(renderer, resolve, this.over);
      if (overlay) overlay(this.over);
      resolved = this.over;
    }
    let source = resolved;
    for (const [i, level] of this.levels.entries()) {
      this.down.uniforms.uFrom.value = source.texture;
      this.down.uniforms.uTexel.value.set(1 / source.width, 1 / source.height);
      this.down.uniforms.uFirst.value = i === 0 ? 1 : 0;
      draw(renderer, this.down, level);
      source = level;
    }
    this.adapt.uniforms.uFrom.value = source.texture;
    this.adapt.uniforms.uLast.value = this.gain[1].texture;
    // Eyes keep opening as the light goes, but settle for less: night should still look like night.
    this.adapt.uniforms.uMost.value = 3.4 + 3 * murk + 45 * dusk + 100 * night;
    this.adapt.uniforms.uAim.value = 0.021 * (1 - 0.82 * night) * (1 - 0.6 * dusk * (1 - night));
    this.adapt.uniforms.uDusk.value = dusk;
    this.adapt.uniforms.uRate.value = fresh ? 1 : 1 - Math.exp(-1.8 * dt);
    draw(renderer, this.adapt, this.gain[0]);
    this.gain.reverse();
    for (let i = this.levels.length - 1; i > 0; i--) {
      this.up.uniforms.uFrom.value = this.levels[i].texture;
      this.up.uniforms.uTexel.value.set(1 / this.levels[i].width, 1 / this.levels[i].height);
      this.up.uniforms.uGain.value = 0.9;
      renderer.autoClear = false;
      draw(renderer, this.up, this.levels[i - 1]);
    }
    const f = this.finish.uniforms;
    f.uColour.value = resolved.texture;
    f.uAdapt.value = this.gain[1].texture;
    f.uBloom.value = this.levels[0].texture;
    // The levels were summed on the way up, so scale back to an average.
    f.uBloomScale.value = 0.1 / (1 - 0.9 ** this.levels.length);
    f.uOutput.value.set(this.width, this.height);
    f.uNight.value = night;
    f.uEase.value = 0.5 * low * (1 - night);
    f.uLamp.value = 2 ** lerp(10, 1, night);
    draw(renderer, this.finish, null);
  }
}
