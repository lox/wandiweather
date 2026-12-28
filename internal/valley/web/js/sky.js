// The sky: a Rayleigh / Mie / ozone atmosphere (Hillaire 2020 lookup tables),
// Sun, Moon, stars and Milky Way in their true places, and the light they give.
//
// Light is in units of the Sun's illuminance above the atmosphere, multiplied by
// an exposure before anything is written, so night still fits in 16-bit floats.
import { THREE, HEADER, draw, loadTexture, pass, target, unbounded, uniform, vec3 } from './gpu.js';
import { clamp, lerp, smoothstep } from './maths.js';
import { gunzip } from './decode.js';
import { pick } from './frame.js';

export const ATMOSPHERE_GLSL = /* glsl */ `
#define R_GROUND 6360.0
#define R_TOP 6460.0
uniform sampler2D uTransmittance, uMultiscatter;
uniform float uMie; // aerosol amount, 1 = very clean air
const vec3 RAYLEIGH = vec3(5.802, 13.558, 33.1) * 1e-3;
const vec3 OZONE = vec3(2.10, 1.77, 0.17) * 1e-3; // averaged over each primary's band
const float MIE = 3.996e-3;
const float MIE_G = 0.78;

void airAt(float h, out vec3 rayleigh, out float mie, out vec3 extinction) {
  rayleigh = RAYLEIGH * exp(-h / 8.0);
  mie = MIE * uMie * exp(-h / 1.1);
  extinction = rayleigh + mie * 1.09 + OZONE * max(0.0, 1.0 - abs(h - 25.0) / 15.0);
}
float phaseRayleigh(float c) { return 3.0 / (16.0 * PI) * (1.0 + c * c); }
float phaseMie(float c, float g) {
  float k = 3.0 / (8.0 * PI) * (1.0 - g * g) / (2.0 + g * g);
  return k * (1.0 + c * c) / pow(max(1.0 + g * g - 2.0 * g * c, 1e-4), 1.5);
}
float toSphere(float r, float mu, float radius) {
  float d = r * r * (mu * mu - 1.0) + radius * radius;
  if (d < 0.0) return -1.0;
  float s = sqrt(d), near = -r * mu - s, far = -r * mu + s;
  return near > 0.0 ? near : far;
}
vec2 transmittanceUv(float r, float mu) {
  float H = sqrt(R_TOP * R_TOP - R_GROUND * R_GROUND);
  float rho = sqrt(max(0.0, r * r - R_GROUND * R_GROUND));
  float d = max(0.0, -r * mu + sqrt(max(0.0, r * r * (mu * mu - 1.0) + R_TOP * R_TOP)));
  return vec2((d - (R_TOP - r)) / (rho + H - (R_TOP - r)), rho / H);
}
// Light reaching height r from direction mu, with the Earth in the way below the horizon.
vec3 sunTransmittance(float r, float mu) {
  float horizon = -sqrt(max(0.0, 1.0 - (R_GROUND / r) * (R_GROUND / r)));
  return textureLod(uTransmittance, transmittanceUv(r, mu), 0.0).rgb * smoothstep(-0.0047, 0.0047, mu - horizon);
}
// Light scattered more than once, at km above the sea. The table is densest where the
// Sun is near the horizon, or daylight would leak into dusk. It holds fourth roots: late
// twilight is too faint for a half float, and would stop at a line across the sky.
vec3 scatteredAgain(float mu, float km) {
  vec3 root = textureLod(uMultiscatter, vec2(0.5 + 0.5 * sign(mu) * sqrt(abs(mu)), clamp(km / 100.0, 0.0, 1.0)), 0.0).rgb;
  return root * root * root * root;
}
`;

const TRANSMITTANCE = /* glsl */ `
out vec4 o;
void main() {
  float H = sqrt(R_TOP * R_TOP - R_GROUND * R_GROUND), rho = H * vUv.y;
  float r = sqrt(rho * rho + R_GROUND * R_GROUND), dMin = R_TOP - r, d = dMin + vUv.x * (rho + H - dMin);
  float mu = d == 0.0 ? 1.0 : clamp((H * H - rho * rho - d * d) / (2.0 * r * d), -1.0, 1.0);
  vec3 depth = vec3(0.0);
  for (int i = 0; i < 40; i++) {
    float t = d * (float(i) + 0.5) / 40.0;
    vec3 ra, ex; float mi;
    airAt(sqrt(r * r + t * t + 2.0 * r * mu * t) - R_GROUND, ra, mi, ex);
    depth += ex * d / 40.0;
  }
  o = vec4(exp(-depth), 1.0);
}`;

const MULTISCATTER = /* glsl */ `
out vec4 o;
void main() {
  float x = vUv.x * 2.0 - 1.0, mus = x * abs(x), r = R_GROUND + 0.01 + vUv.y * (R_TOP - R_GROUND - 0.02);
  float horizon = -sqrt(1.0 - (R_GROUND / r) * (R_GROUND / r));
  vec3 sun = vec3(sqrt(1.0 - mus * mus), mus, 0.0), sumL = vec3(0.0), sumF = vec3(0.0);
  // Look out on one side of the Sun, as the other mirrors it, and most closely at the
  // horizon: once the Sun is down, all the light comes from there.
  for (int i = 0; i < 20; i++) for (int j = 0; j < 4; j++) {
    float e = 1.0 - (float(i) + 0.5) / 10.0, span = sign(e) - horizon, ct = horizon + span * e * e, share = e * span / 40.0;
    float st = sqrt(1.0 - ct * ct), ph = PI * (float(j) + 0.5) / 4.0;
    vec3 d = vec3(st * cos(ph), ct, st * sin(ph));
    float ground = toSphere(r, d.y, R_GROUND), top = toSphere(r, d.y, R_TOP);
    bool hits = ground > 0.0 && d.y < 0.0;
    float len = hits ? ground : top, dt = len / 20.0;
    vec3 T = vec3(1.0), L = vec3(0.0), F = vec3(0.0);
    for (int k = 0; k < 20; k++) {
      float t = (float(k) + 0.5) * dt, rt = sqrt(r * r + t * t + 2.0 * r * d.y * t);
      vec3 up = (vec3(0.0, r, 0.0) + d * t) / rt, ra, ex; float mi;
      airAt(rt - R_GROUND, ra, mi, ex);
      vec3 step = exp(-ex * dt), s = ra + mi, scatter = (s - s * step) / ex;
      L += T * scatter * sunTransmittance(rt, dot(up, sun)) / (4.0 * PI);
      F += T * scatter;
      T *= step;
    }
    if (hits) {
      vec3 up = normalize(vec3(0.0, r, 0.0) + d * len);
      L += T * sunTransmittance(R_GROUND, dot(up, sun)) * max(0.0, dot(up, sun)) * 0.12 / PI;
    }
    sumL += L * share; sumF += F * share;
  }
  o = vec4(sqrt(sqrt(sumL / (1.0 - sumF))), 1.0);
}`;

export const SKYVIEW_GLSL = /* glsl */ `
// Direction to sky-view table: azimuth across, elevation up, denser at the horizon.
vec2 skyUv(vec3 d) {
  float el = asin(clamp(d.y, -1.0, 1.0));
  return vec2(atan(d.x, -d.z) / (2.0 * PI) + 0.5, 0.5 + 0.5 * sign(el) * sqrt(abs(el) / (0.5 * PI)));
}
vec3 skyDirection(vec2 uv) {
  float v = uv.y * 2.0 - 1.0, el = sign(v) * v * v * 0.5 * PI, az = (uv.x - 0.5) * 2.0 * PI;
  return vec3(sin(az) * cos(el), sin(el), -cos(az) * cos(el));
}
`;

const SKYVIEW = /* glsl */ `
uniform vec3 uSunDir, uMoonDir, uSunTop, uMoonTop;
uniform float uCameraKm;
out vec4 o;
void main() {
  vec3 d = skyDirection(vUv);
  float r = R_GROUND + uCameraKm;
  float ground = toSphere(r, d.y, R_GROUND), top = toSphere(r, d.y, R_TOP);
  float len = ground > 0.0 && d.y < 0.0 ? ground : top;
  vec3 T = vec3(1.0), L = vec3(0.0);
  float cs = dot(d, uSunDir), cm = dot(d, uMoonDir), last = 0.0;
  for (int k = 0; k < 40; k++) {
    // Quadratic spacing: most of the scattering that matters is near the viewer.
    float x = (float(k) + 1.0) / 40.0, t1 = len * x * x, dt = t1 - last, t = last + 0.4 * dt;
    last = t1;
    float rt = sqrt(r * r + t * t + 2.0 * r * d.y * t);
    vec3 up = (vec3(0.0, r, 0.0) + d * t) / rt, ra, ex; float mi;
    float h = rt - R_GROUND;
    airAt(h, ra, mi, ex);
    vec3 step = exp(-ex * dt);
    float mus = dot(up, uSunDir), mum = dot(up, uMoonDir);
    vec3 s = uSunTop * (sunTransmittance(rt, mus) * (ra * phaseRayleigh(cs) + mi * phaseMie(cs, MIE_G)) + scatteredAgain(mus, h) * (ra + mi))
           + uMoonTop * (sunTransmittance(rt, mum) * (ra * phaseRayleigh(cm) + mi * phaseMie(cm, MIE_G)) + scatteredAgain(mum, h) * (ra + mi));
    L += T * (s - s * step) / ex;
    T *= step;
  }
  o = vec4(L, dot(T, vec3(0.3333)));
}`;

const DOME_VERTEX = /* glsl */ `${HEADER}
in vec3 position;
uniform mat4 uInvViewProj;
uniform float uFarZ;
out vec3 vDir;
void main() {
  vec4 p = uInvViewProj * vec4(position.xy, 0.5, 1.0);
  vDir = p.xyz / p.w;
  gl_Position = vec4(position.xy, uFarZ, 1.0);
}`;

const DOME_FRAGMENT = /* glsl */ `${HEADER}
in vec3 vDir;
uniform sampler2D uSkyView, uMilkyWay, uMoonMap;
uniform vec3 uSunDir, uMoonDir, uSunDisc, uMoonDisc, uNightGlow;
uniform mat3 uToEquatorial;
uniform float uStarGain;
${SKYVIEW_GLSL}
out vec4 o;
void main() {
  vec3 d = normalize(vDir);
  vec4 sky = texture(uSkyView, skyUv(d));
  vec3 L = sky.rgb;
  float up = smoothstep(-0.02, 0.05, d.y);
  // Sun: 0.53 degrees across, with limb darkening.
  float s = distance(d, uSunDir) / 0.00465;
  if (s < 1.0) L += uSunDisc * (1.0 - 0.6 * (1.0 - sqrt(max(0.0, 1.0 - s * s)))) * sky.a;
  // Moon: near side always faces us, lit from the Sun's side.
  vec3 toMoon = d - uMoonDir * dot(d, uMoonDir);
  float m = length(toMoon) / 0.00452;
  if (dot(d, uMoonDir) > 0.0 && m < 1.0) {
    vec3 e = normalize(cross(vec3(uToEquatorial[0][2], uToEquatorial[1][2], uToEquatorial[2][2]), uMoonDir)), n = cross(uMoonDir, e);
    vec2 p = vec2(dot(toMoon, e), dot(toMoon, n)) / 0.00452;
    float z = sqrt(max(0.0, 1.0 - dot(p, p)));
    vec3 normal = e * p.x + n * p.y - uMoonDir * z;
    vec3 map = texture(uMoonMap, vec2(0.5 - atan(p.x, z) / (2.0 * PI), 0.5 - asin(clamp(p.y, -1.0, 1.0)) / PI)).rgb;
    float lit = smoothstep(-0.02, 0.12, dot(normal, uSunDir));
    L = mix(L, L + uMoonDisc * pow(map, vec3(2.2)) * (lit + 0.0025), smoothstep(1.0, 0.97, m));
  } else {
    vec3 glow = uNightGlow * (1.0 + 1.5 * pow(1.0 - max(d.y, 0.0), 4.0));
    if (uStarGain > 0.0) {
      vec3 q = uToEquatorial * d;
      // Lambert's equal-area map, with the south celestial pole in the middle.
      vec3 way = textureLod(uMilkyWay, 0.5 + q.xy / sqrt(8.0 * max(1.0 - q.z, 1e-6)), 0.0).rgb;
      glow += pow(way, vec3(2.0)) * vec3(1.0, 0.95, 0.92) * uStarGain * 0.7;
    }
    L += glow * sky.a * up;
  }
  o = vec4(max(L, 0.0), 1.0);
}`;

const STAR_VERTEX = /* glsl */ `${HEADER}
in vec3 position; // unit equatorial vector
in vec2 star; // magnitude, B-V
uniform mat4 uViewProj;
uniform mat3 uToEquatorial;
uniform sampler2D uSkyView;
uniform float uStarGain, uTime, uPixel, uFarZ;
${SKYVIEW_GLSL}
out vec3 vColour;
void main() {
  vec3 d = position * uToEquatorial;
  gl_Position = uViewProj * vec4(d, 0.0);
  gl_Position.z = gl_Position.w * uFarZ;
  float T = texture(uSkyView, skyUv(d)).a;
  float flux = pow(10.0, -0.4 * star.x);
  float twinkle = 1.0 + 0.35 * (1.0 - d.y) * sin(uTime * (6.0 + 5.0 * fract(star.y * 37.0)) + star.x * 91.0);
  float t = 4600.0 * (1.0 / (0.92 * star.y + 1.7) + 1.0 / (0.92 * star.y + 0.62)) / 6500.0;
  vec3 tint = clamp(vec3(pow(t, -0.7), pow(t, -0.15), pow(t, 0.6)), 0.4, 1.7);
  gl_PointSize = uPixel * (1.3 + 1.1 * smoothstep(2.5, -1.5, star.x));
  vColour = tint * flux * T * twinkle * uStarGain * smoothstep(-0.01, 0.03, d.y) * 520.0 / (gl_PointSize * gl_PointSize / (uPixel * uPixel));
}`;

const STAR_FRAGMENT = /* glsl */ `${HEADER}
in vec3 vColour; out vec4 o;
void main() { float r = length(gl_PointCoord - 0.5) * 2.0; o = vec4(vColour * smoothstep(1.0, 0.3, r), 0.0); }`;

// Radiance of a sky table folded into nine spherical-harmonic coefficients.
const SKY_W = 256;
const SKY_H = 128;
const HORIZON = SKY_H / 2;

// The view table always covers the same directions, even when the eye turns.
// Only the upper hemisphere lights the scene. Offsets are into that half alone.
const samples = [];
for (let y = HORIZON; y < SKY_H; y += 2) {
  const v = ((y + 0.5) / SKY_H) * 2 - 1;
  const el = v * v * 0.5 * Math.PI;
  const dEl = v * Math.PI * (4 / SKY_H);
  const weight = Math.cos(el) * dEl * ((2 * Math.PI) / (SKY_W / 4));
  for (let x = 0; x < SKY_W; x += 4) {
    const az = ((x + 0.5) / SKY_W - 0.5) * 2 * Math.PI;
    const d = [Math.sin(az) * Math.cos(el), Math.sin(el), -Math.cos(az) * Math.cos(el)];
    samples.push({ offset: ((y - HORIZON) * SKY_W + x) * 4, weight, basis: basis(d) });
  }
}

// Light left in the sky with the Sun so many degrees down, as powers of ten
// below sunset: 400 lux then, 3.4 at 6 degrees, 0.0006 at 18.
const DUSK = [0, -1, -2.1, -3.5, -4.7, -5.5, -5.8];
const twilight = (down) => {
  const k = Math.min(down / 3, DUSK.length - 1.001);
  return lerp(DUSK[Math.floor(k)], DUSK[Math.floor(k) + 1], k % 1);
};

export class Sky {
  constructor(renderer, ephemeris) {
    this.renderer = renderer;
    this.ephemeris = ephemeris;
    this.sun = { altitude: 0, azimuth: 0, dir: [0, 1, 0] };
    this.moon = { altitude: -10, azimuth: 0, dir: [0, -1, 0], illumination: 0 };
    this.transmittance = target(256, 64);
    this.multi = target(64, 32);
    this.view = target(SKY_W, SKY_H);
    this.view.texture.wrapS = THREE.RepeatWrapping;
    this.skyRaw = null;
    this.baked = '';

    const u = (this.uniforms = {
      uTransmittance: uniform(this.transmittance.texture),
      uMultiscatter: uniform(this.multi.texture),
      uSkyView: uniform(this.view.texture),
      uMie: uniform(5),
      uSunDir: uniform(vec3(0, 1, 0)),
      uMoonDir: uniform(vec3(0, -1, 0)),
      uSunTop: uniform(vec3(1, 1, 1)),
      uMoonTop: uniform(vec3()),
      uCameraKm: uniform(0.4),
      uSunDisc: uniform(vec3()),
      uMoonDisc: uniform(vec3()),
      uNightGlow: uniform(vec3()),
      uMilkyWay: uniform(null),
      uMoonMap: uniform(null),
      uToEquatorial: uniform(new THREE.Matrix3()),
      uStarGain: uniform(0),
      uPixel: uniform(1),
      ...pick('uInvViewProj', 'uViewProj', 'uFarZ', 'uTime'),
    });
    this.transmittancePass = pass({ uniforms: u, fragment: ATMOSPHERE_GLSL + TRANSMITTANCE });
    this.multiPass = pass({ uniforms: u, fragment: ATMOSPHERE_GLSL + MULTISCATTER });
    this.viewPass = pass({ uniforms: u, fragment: ATMOSPHERE_GLSL + SKYVIEW_GLSL + SKYVIEW });
    this.dome = new THREE.Mesh(unbounded(new THREE.BufferGeometry()), new THREE.RawShaderMaterial({
      glslVersion: THREE.GLSL3, uniforms: u, vertexShader: DOME_VERTEX, fragmentShader: DOME_FRAGMENT, depthWrite: false, depthFunc: THREE.LessEqualDepth,
    }));
    this.dome.geometry.setAttribute('position', new THREE.BufferAttribute(new Float32Array([-1, -1, 0, 3, -1, 0, -1, 3, 0]), 3));
    this.dome.frustumCulled = false;
    this.dome.renderOrder = 100;
    this.group = new THREE.Group();
    this.group.add(this.dome);
  }

  async load(files) {
    const [way, moon, stars] = await Promise.all([loadTexture(files['milkyway.webp']), loadTexture(files['moon.webp']), gunzip(files['stars.bin.gz'])]);
    this.uniforms.uMilkyWay.value = way;
    this.uniforms.uMoonMap.value = moon;
    const raw = new Uint16Array(stars.buffer, stars.byteOffset, stars.byteLength / 2);
    const n = raw.length / 4;
    const position = new Float32Array(n * 3);
    const star = new Float32Array(n * 2);
    for (let i = 0; i < n; i++) {
      const ra = (raw[4 * i] / 65535) * 2 * Math.PI;
      const dec = (raw[4 * i + 1] / 65535 - 0.5) * Math.PI;
      position.set([Math.cos(dec) * Math.cos(ra), Math.cos(dec) * Math.sin(ra), Math.sin(dec)], 3 * i);
      star.set([raw[4 * i + 2] / 1000 - 2, raw[4 * i + 3] / 1000 - 1], 2 * i);
    }
    const geometry = unbounded(new THREE.BufferGeometry());
    geometry.setAttribute('position', new THREE.BufferAttribute(position, 3));
    geometry.setAttribute('star', new THREE.BufferAttribute(star, 2));
    const material = new THREE.RawShaderMaterial({
      glslVersion: THREE.GLSL3, uniforms: this.uniforms, vertexShader: STAR_VERTEX, fragmentShader: STAR_FRAGMENT, depthWrite: false, transparent: true,
      blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneFactor, depthFunc: THREE.LessEqualDepth,
    });
    const points = new THREE.Mesh(geometry, material);
    // Drawn as points: three picks the primitive from these flags.
    points.isMesh = false;
    points.isPoints = true;
    points.frustumCulled = false;
    points.renderOrder = 101;
    this.stars = points;
    this.group.add(points);
  }

  // Transmittance from the valley to the top of the atmosphere, on the CPU.
  extinction(altitude, km) {
    const mu = Math.sin((altitude * Math.PI) / 180);
    const r = 6360 + km;
    const b = r * mu;
    const horizon = -Math.sqrt(Math.max(0, 1 - (6360 / r) ** 2));
    const visible = smoothstep(-0.0047, 0.0047, mu - horizon);
    if (visible === 0) return [0, 0, 0];
    const len = -b + Math.sqrt(Math.max(0, b * b - r * r + 6460 * 6460));
    const depth = [0, 0, 0];
    let last = 0;
    for (let i = 0; i < 48; i++) {
      const x = (i + 1) / 48;
      const t1 = len * x * x;
      const dt = t1 - last;
      const t = last + dt / 2;
      last = t1;
      const h = Math.max(0, Math.sqrt(r * r + t * t + 2 * b * t) - 6360);
      const dr = Math.exp(-h / 8);
      const dm = 3.996e-3 * this.uniforms.uMie.value * 1.09 * Math.exp(-h / 1.1);
      const oz = Math.max(0, 1 - Math.abs(h - 25) / 15);
      depth[0] += (5.802e-3 * dr + dm + 2.1e-3 * oz) * dt;
      depth[1] += (13.558e-3 * dr + dm + 1.77e-3 * oz) * dt;
      depth[2] += (33.1e-3 * dr + dm + 0.17e-3 * oz) * dt;
    }
    return depth.map((d) => Math.exp(-d) * visible);
  }

  // Sets the sky for an instant, seen through haze mie from metres above the sea.
  update(ms, { mie, cameraHeight, live = false }) {
    const { uniforms: u, renderer } = this;
    this.sun = this.ephemeris.sun(ms);
    this.moon = this.ephemeris.moon(ms);
    const axes = this.ephemeris.skyMatrix(ms);
    // uToEquatorial * world = equatorial, so its rows are the equatorial axes in world space.
    u.uToEquatorial.value.set(...axes[0], ...axes[1], ...axes[2]);
    u.uSunDir.value.set(...this.sun.dir);
    u.uMoonDir.value.set(...this.moon.dir);
    u.uCameraKm.value = clamp(cameraHeight / 1000, 0.05, 20);

    const km = 0.4;
    u.uMie.value = mie;
    const sunT = this.extinction(this.sun.altitude, km);
    const moonT = this.extinction(this.moon.altitude, km);
    // Full moonlight is about 1/400000 of sunlight and falls off steeply with phase.
    const moonPower = 2.6e-6 * this.moon.illumination ** 1.8 * smoothstep(-1, 1, this.moon.altitude);

    // Exposure follows the light that is really there, but not all the way, so
    // dusk looks like dusk and night like night.
    const s = this.sun.altitude;
    const skyLevel = s > 0 ? 0.03 + 0.16 * Math.min(1, s / 25) : 0.03 * 10 ** (0.8 * twilight(-s));
    const level = sunT[1] * Math.max(0, Math.sin((s * Math.PI) / 180)) + skyLevel + moonPower * Math.max(0, this.moon.dir[1]) * 3 + 6e-8;
    this.night = smoothstep(-4, -12, s);
    this.dusk = smoothstep(1, -7, s);
    this.exposure = 0.62 * level ** -0.86 * lerp(1, 2.2, this.night);

    u.uSunTop.value.setScalar(this.exposure);
    u.uMoonTop.value.set(0.85, 0.93, 1.1).multiplyScalar(moonPower * this.exposure);
    // Disc radiance is capped: the glare is added by bloom, not by the pixel value.
    const disc = Math.min(1 / 6.8e-5, 6000 / this.exposure);
    u.uSunDisc.value.setScalar(disc * this.exposure);
    u.uMoonDisc.value.setScalar(Math.min(1.4e-1 * this.exposure, 9) * (this.night * 0.9 + 0.1));
    u.uNightGlow.value.set(0.7, 0.95, 1.1).multiplyScalar(3e-9 * this.exposure);
    u.uStarGain.value = 6e-8 * this.exposure * smoothstep(-3, -11, s);
    if (this.stars) this.stars.visible = u.uStarGain.value > 0;

    this.sunLight = sunT.map((t) => t * this.exposure);
    this.moonLight = [0.85, 0.93, 1.1].map((c, i) => c * moonT[i] * moonPower * this.exposure);
    // The highest clouds keep the Sun until it is about 3 degrees down, and the glow
    // it leaves behind still far outshines the Moon by then.
    this.useMoon = s < -3.3;

    const air = mie.toFixed(2);
    const changed = air !== this.baked;
    if (changed) {
      this.baked = air;
      draw(renderer, this.transmittancePass, this.transmittance);
      draw(renderer, this.multiPass, this.multi);
    }
    // The Sun moves about 0.001° in a quarter second. Keep the discs exact,
    // but give the scattered light that much leeway while the clock runs.
    // Measure from the last draw so small changes eventually add up.
    const last = this.lastView;
    const reuse = last && !changed && (live
      ? Math.abs(ms - last.ms) < 250 && Math.abs(cameraHeight - last.height) < 0.5 && Math.abs(mie - last.mie) < 0.005
      : ms === last.ms && cameraHeight === last.height && mie === last.mie);
    if (!reuse) {
      draw(renderer, this.viewPass, this.view);
      this.lastView = { ms, height: cameraHeight, mie, exposure: this.exposure };
    }
    this.requestAmbient();
  }

  // The sky table comes back from the GPU a few frames late; ambient light changes slowly.
  requestAmbient() {
    const view = this.lastView;
    if (this.pending || this.ambientView === view) return;
    this.pending = true;
    const buffer = (this.skyRaw ||= new Uint16Array(SKY_W * (SKY_H - HORIZON) * 4));
    this.ready = this.renderer.readRenderTargetPixelsAsync(this.view, 0, HORIZON, SKY_W, SKY_H - HORIZON, buffer).then(() => {
      this.project(buffer, view.exposure);
      this.ambientView = view;
    }).catch((error) => {
      console.warn('Could not read the sky light, retrying next frame', error);
    }).finally(() => { this.pending = false; });
  }

  project(raw, exposure) {
    const half = THREE.DataUtils.fromHalfFloat;
    const c = (this.clearSky ||= new Float64Array(27));
    c.fill(0);
    for (const { offset, weight, basis } of samples) {
      for (let k = 0; k < 3; k++) {
        const L = (half(raw[offset + k]) / exposure) * weight;
        for (let n = 0; n < 9; n++) c[n * 3 + k] += L * basis[n];
      }
    }
  }
}

function basis([x, y, z]) {
  return [0.282095, 0.488603 * y, 0.488603 * z, 0.488603 * x, 1.092548 * x * y, 1.092548 * y * z, 0.315392 * (3 * z * z - 1), 1.092548 * x * z, 0.546274 * (x * x - y * y)];
}

