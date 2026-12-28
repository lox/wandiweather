// Boulders and cobbles in and beside the creeks. The worker says where they lie;
// each is the same rough ball, knocked about by its own seed.
import { THREE, HEADER, unbounded } from './gpu.js';
import { HEIGHT_GLSL } from './dem.js';
import { CAMERA_GLSL, LIGHT_GLSL, NOISE_GLSL, pick } from './frame.js';
import { PAINT_GLSL, SURFACE_GLSL, TREETOP_GLSL } from './ground.js';
import { CAST_GLSL, SHADOW_GLSL } from './shadows.js';

const REACH = 120;
const PEBBLE = 0.05, CLOSE = 24;
const reach = (radius) => radius < PEBBLE ? CLOSE : REACH;
const TURN = 6.2832;
const BUMPS = [ // direction, amplitude and phase multiplier
  [1.9, 1.1, -0.7, 0.17, 40],
  [-1.3, 2.3, 2.1, 0.11, 71],
  [3.7, -1.9, 3.1, 0.055, 113],
  [-4.6, 5.2, 4.3, 0.025, 157],
];
const MAX_RADIUS = BUMPS.reduce((r, bump) => r + bump[3], 1);
const HEIGHT = [0.6, 0.2, 7], WIDTH = [0.72, 0.28, 13];
const scale = ([base, span, cycles], seed) => base + span * (Math.fround(seed * cycles) % 1);
const scaleGLSL = ([base, span, cycles]) => `${base} + ${span} * fract(seed * ${cycles}.0)`;

// A cube's faces blown out to a unit ball.
function ball(n) {
  const position = [];
  const index = [];
  for (const axis of [0, 1, 2]) {
    for (const side of [1, -1]) {
      const first = position.length / 3;
      for (let j = 0; j <= n; j++) {
        for (let i = 0; i <= n; i++) {
          const p = [0, 0, 0];
          p[axis] = side;
          p[(axis + 1) % 3] = Math.tan(((i / n) * 2 - 1) * (Math.PI / 4)) * side;
          p[(axis + 2) % 3] = Math.tan(((j / n) * 2 - 1) * (Math.PI / 4));
          const l = Math.hypot(...p);
          position.push(...p.map((v) => v / l));
          const k = first + j * (n + 1) + i;
          if (i < n && j < n) index.push(k, k + 1, k + n + 1, k + 1, k + n + 2, k + n + 1);
        }
      }
    }
  }
  return { position: new THREE.BufferAttribute(new Float32Array(position), 3), index: new THREE.BufferAttribute(new Uint16Array(index), 1) };
}

const unitBall = ball(7);
const SAMPLES = 32, STEP = 2 * Math.PI / SAMPLES;
const rays = Array.from({ length: SAMPLES }, (_, i) => [Math.cos(i * STEP), Math.sin(i * STEP)]);

// Split sin(dot(p, k) + phase) so each refresh needs just one sine and
// cosine per bump per stone. Each vertex then only needs a dot product.
const basis = BUMPS.map(([x, y, z, amplitude]) => {
  const { position } = unitBall;
  const wave = new Float32Array(position.count * 2);
  for (let i = 0; i < position.count; i++) {
    const a = x * position.getX(i) + y * position.getY(i) + z * position.getZ(i);
    wave[2 * i] = amplitude * Math.sin(a);
    wave[2 * i + 1] = amplitude * Math.cos(a);
  }
  return wave;
});

// Slice the actual triangles at water level, in metres from the stone's
// centre. Record the outermost crossing on each ray from east towards south.
// Zero means that ray misses an off-centre peak. Return null if all miss.
export function stoneWaterline(radius, submerged, seed) {
  const height = radius * scale(HEIGHT, seed);
  if (Math.abs(submerged) >= height * MAX_RADIUS) return null;
  const width = radius * scale(WIDTH, seed);
  const cos = Math.cos(seed * TURN), sin = Math.sin(seed * TURN);
  const { position, index } = unitBall;
  const r = new Float32Array(position.count).fill(1);
  for (let k = 0; k < basis.length; k++) {
    const phi = seed * BUMPS[k][4], c = Math.cos(phi), s = Math.sin(phi), wave = basis[k];
    for (let i = 0; i < r.length; i++) r[i] += c * wave[2 * i] + s * wave[2 * i + 1];
  }
  const y = new Float32Array(r.length);
  for (let i = 0; i < r.length; i++) y[i] = height * position.getY(i) * r[i] - submerged;
  let line = null;
  const edge = (a, b) => {
    const t = y[a] / (y[a] - y[b]), ra = (1 - t) * r[a], rb = t * r[b];
    const x = radius * (ra * position.getX(a) + rb * position.getX(b));
    const z = width * (ra * position.getZ(a) + rb * position.getZ(b));
    return [x * cos - z * sin, x * sin + z * cos];
  };
  for (let i = 0; i < index.count; i += 3) {
    let a = index.array[i], b = index.array[i + 1], c = index.array[i + 2];
    // Find the one vertex on the other side of the water from its neighbours.
    if ((y[a] > 0) === (y[b] > 0)) {
      if ((y[a] > 0) === (y[c] > 0)) continue;
      [a, c] = [c, a];
    } else if ((y[a] > 0) === (y[c] > 0)) [a, b] = [b, a];
    const [x, z] = edge(a, b), [u, v] = edge(a, c);
    // Test only rays spanning this segment, including across the atan2 seam.
    let from = Math.atan2(z, x) / STEP, to = Math.atan2(v, u) / STEP;
    if (from - to > SAMPLES / 2) to += SAMPLES;
    if (to - from > SAMPLES / 2) from += SAMPLES;
    for (let k = Math.ceil(Math.min(from, to)); k <= Math.max(from, to); k++) {
      const j = (k + SAMPLES) % SAMPLES, [dx, dz] = rays[j];
      const d = (x * v - z * u) / (dx * (v - z) - dz * (u - x));
      if (d > 0 && Number.isFinite(d)) {
        line ??= new Float32Array(SAMPLES);
        line[j] = Math.max(line[j], d);
      }
    }
  }
  return line;
}

const VERTEX = /* glsl */ `${HEADER}${CAMERA_GLSL}${TREETOP_GLSL}${CAST_GLSL}${HEIGHT_GLSL}${PAINT_GLSL}
in vec3 position; // on the unit ball
in vec4 stone; // x, y, z, size
in vec2 more; // height of the water, seed
out vec3 vWorld, vNormal, vBall; out float vWater, vOpen; flat out float vSeed;
void bump(vec3 p, vec3 k, float a, float phase, inout float r, inout vec3 g) { float x = dot(p, k) + phase; r += a * sin(x); g += a * cos(x) * k; }
void main() {
  float seed = more.y, r = 1.0; vec3 p = position, g = vec3(0.0);
  ${BUMPS.map(([x, y, z, a, phase]) => `bump(p, vec3(${x}, ${y}, ${z}), ${a}, seed * ${phase}.0, r, g);`).join('\n  ')}
  vec3 n = r * p - (g - dot(g, p) * p), size = vec3(1.0, ${scaleGLSL(HEIGHT)}, ${scaleGLSL(WIDTH)});
  p *= r * size; n = normalize(n / size);
  float a = seed * ${TURN}, c = cos(a), s = sin(a); mat2 turn = mat2(c, s, -s, c);
  p.xz = turn * p.xz; n.xz = turn * n.xz;
  vec3 centre = stone.xyz;
  float reach = ${REACH.toFixed(1)};
  // A pebble is smaller than the relief added when the bed is painted.
  // Seat its centre in that surface and leave the wet channel clear.
  if (stone.w < ${PEBBLE}) {
    float texel;
    vec2 uv = paintUv(stone.xz, texel);
    vec4 kind = textureLod(uPaintKind, uv, 0.0), shape = textureLod(uPaintShape, uv, 0.0);
    if (uv.x < 0.0 || kind.a - dot(kind.rgb, vec3(1.0)) < 0.28 || shape.b > -0.025) {
      gl_Position = vec4(0.0, 0.0, -9.0, 1.0);
      return;
    }
    centre.y = demHeight(stone.xz) + shape.r - stone.w * 0.14;
    reach = ${CLOSE.toFixed(1)};
  }
  vWorld = centre + p * stone.w * (1.0 - smoothstep(reach * 0.8, reach, distance(stone.xyz, uCamera)));
  #ifdef CAST
  gl_Position = castPosition(vWorld);
  #else
  vNormal = n; vBall = position; vSeed = seed; vWater = vWorld.y - more.x;
  vOpen = 1.0 - 0.5 * smoothstep(3.0, 14.0, treetop(stone.xz, 3.0));
  gl_Position = uViewProj * vec4(fromCamera(vWorld), 1.0);
  #endif
}`;

const FRAGMENT = /* glsl */ `${HEADER}${NOISE_GLSL}${LIGHT_GLSL}${SURFACE_GLSL}${SHADOW_GLSL}
in vec3 vWorld, vNormal, vBall; in float vWater, vOpen; flat in float vSeed;
uniform vec3 uCamera; uniform float uFrame, uWet;
out vec4 o;
// Slice through a volume of grain so the pattern keeps its scale as it
// rounds a cobble. Offset each slice to use independent parts of the noise.
float stoneNoise(vec3 p) {
  vec2 step_ = vec2(37.0, 71.0);
  vec2 uv = p.xz + floor(p.y) * step_;
  return mix(valueNoise(uv), valueNoise(uv + step_), smoothstep(0.0, 1.0, fract(p.y)));
}
void main() {
  vec3 n = normalize(vNormal), toEye = normalize(uCamera - vWorld);
  float noise = dither(gl_FragCoord.xy, uFrame), eye = distance(uCamera, vWorld);
  vec3 at = vBall * 2.0 + vSeed * 3.0;
  float mottle = stoneNoise(at * 2.0) * 0.6 + stoneNoise(at * 9.0) * 0.4;
  float pixel = max(length(dFdx(at)), length(dFdy(at)));
  float grain = mix(stoneNoise(at * 38.0), 0.5, smoothstep(0.019, 0.052, pixel));
  // Cool slate, rusty stones and an occasional pale quartz cobble.
  float warm = smoothstep(0.24, 0.78, fract(vSeed * 5.0) + 0.27 * (mottle - 0.5));
  vec3 albedo = mix(vec3(0.040, 0.048, 0.057), vec3(0.178, 0.095, 0.047), warm);
  albedo = mix(albedo, vec3(0.245, 0.221, 0.18), smoothstep(0.72, 1.0, fract(vSeed * 23.0)));
  albedo *= (0.47 + 0.89 * mottle) * (0.68 + 0.64 * grain);
  // Water-worn stones tend towards grey slate, with the quartz standing out.
  vec3 slate = mix(vec3(0.044, 0.046, 0.049), vec3(0.19, 0.178, 0.159), fract(19.0 * vSeed));
  albedo = mix(albedo, slate * (0.36 + 1.13 * mottle) * (0.73 + 0.54 * grain), 0.67 * (1.0 - smoothstep(0.38, 0.9, vWater)));
  // Thin mineral seams follow the strata through the stone. Let the
  // same flecks that colour it also break up the light on wet faces.
  float layer = dot(at, vec3(0.42, 0.92, 0.26)) + 0.21 * mottle + 0.04 * grain;
  float vein = 1.0 - smoothstep(0.0, 0.047, abs(fract(layer) - 0.5));
  albedo += vec3(0.093, 0.082, 0.069) * vein * smoothstep(0.42, 0.91, fract(vSeed * 17.0)) * (1.0 - smoothstep(0.02, 0.07, pixel));
  float relief = 0.017 * mottle + 0.005 * grain;
  vec3 dx = dFdx(vWorld), dy = dFdy(vWorld);
  vec3 slope = cross(dy, n) * dFdx(relief) + cross(n, dx) * dFdy(relief);
  n = normalize(n - slope * inversesqrt(max(dot(dx, dx) + dot(dy, dy), 1e-12)) / max(pixel, 0.001));
  // Lichen and moss where the water does not reach, and darker for the weather where it never does.
  float dry = smoothstep(0.08, 0.3, vWater + 0.1 * mottle);
  float old = smoothstep(1.0, 3.0, vWater);
  albedo = mix(albedo, vec3(0.19, 0.20, 0.17), dry * smoothstep(0.5, 0.85, 0.55 * stoneNoise(at * 3.1 + 7.0) + 0.45 * grain) * 0.48) * (1.0 - 0.45 * old);
  albedo = mix(albedo, vec3(0.050, 0.070, 0.022), dry * smoothstep(0.45, 0.8, n.y * 0.7 + 0.5 * stoneNoise(at * 1.7 + 3.0) - 0.25) * max(old, step(0.45, fract(vSeed * 11.0))) * 0.8);
  // Spray leaves a dark, glossy, uneven band just above the waterline.
  float lip = 1.0 - smoothstep(0.035, 0.11, vWater + 0.055 * (mottle - 0.5));
  float wet = max(lip, 0.8 * uWet);
  albedo *= 1.0 - 0.5 * wet - 0.15 * lip;
  albedo *= 0.55 + 0.45 * smoothstep(-0.1, 0.5, vBall.y);
  float cloud = cloudSun(vWorld), sun = ridgeSun(vWorld.xz, 0.4) * cloud;
  vec3 bounce = bounceAt(vWorld.xz, cloud, uWet);
  if (sun > 0.001) sun *= nearSun(vWorld, n, eye, noise);
  o = lightSurface(albedo, n, toEye, sun, vOpen * mix(0.35, 1.0, smoothstep(-0.5, 0.6, vBall.y)), 0.0, 0.7 * wet + 0.14 * lip, bounce, vec3(0.0));
}`;

function upload(mesh, used) {
  mesh.visible = used > 0;
  if (!used) return;
  const buffer = mesh.geometry.attributes.stone.data;
  mesh.geometry.instanceCount = used / 6;
  buffer.clearUpdateRanges();
  buffer.addUpdateRange(0, used);
  buffer.needsUpdate = true;
}

export class Stones {
  constructor(tiles, shared) {
    this.group = new THREE.Group();
    const { position, index } = unitBall;
    const material = new THREE.RawShaderMaterial({
      glslVersion: THREE.GLSL3, vertexShader: VERTEX, fragmentShader: FRAGMENT,
      uniforms: { ...shared, ...pick('uViewProj', 'uCamera', 'uSunDir', 'uSunLight', 'uSH', 'uFrame', 'uWet') },
    });
    const make = (length, surface) => {
      const g = unbounded(new THREE.InstancedBufferGeometry());
      g.setAttribute('position', position);
      g.setIndex(index);
      const b = new THREE.InstancedInterleavedBuffer(new Float32Array(length), 6).setUsage(THREE.DynamicDrawUsage);
      g.setAttribute('stone', new THREE.InterleavedBufferAttribute(b, 4, 0));
      g.setAttribute('more', new THREE.InterleavedBufferAttribute(b, 2, 4));
      const mesh = new THREE.Mesh(g, surface);
      mesh.frustumCulled = false;
      return mesh;
    };
    this.tiles = tiles.filter((t) => t.stones.length).map(({ key: [x, z], stones }) => {
      const mesh = make(stones.length, material);
      this.group.add(mesh);
      return { x, z, mesh, stones, buffer: mesh.geometry.attributes.stone.data };
    });
    // The 120 m draw radius meets at most four 256 m tiles. Share one
    // instance buffer across those tiles, independent of the camera frustum.
    const largest = this.tiles.reduce((n, t) => Math.max(n, t.stones.length), 0);
    this.casters = make(4 * largest, new THREE.RawShaderMaterial({
      glslVersion: THREE.GLSL3, defines: { CAST: 1 }, uniforms: material.uniforms,
      vertexShader: VERTEX, fragmentShader: `${HEADER}\nout vec4 o; void main() { o = vec4(1.0); }`,
      colorWrite: false,
    }));
    this.casters.visible = false;
  }

  select(eye, clearance, frustum, perRadian) {
    const ball = new THREE.Sphere();
    // Allow a pixel for temporal jitter and a centimetre for curvature and rounding.
    const margin = REACH / perRadian + 0.01;
    for (const { x, z, mesh, stones, buffer } of this.tiles) {
      mesh.visible = false;
      const dx = Math.max(0, Math.abs(x - eye.x) - 128);
      const dz = Math.max(0, Math.abs(z - eye.z) - 128);
      if (dx * dx + dz * dz + clearance * clearance >= REACH * REACH) continue;
      let used = 0;
      for (let i = 0; i < stones.length; i += 6) {
        ball.center.fromArray(stones, i).sub(eye);
        if (ball.center.lengthSq() > (reach(stones[i + 3]) + 0.01) ** 2) continue;
        ball.radius = stones[i + 3] * MAX_RADIUS + margin;
        if (!frustum.intersectsSphere(ball)) continue;
        for (let j = 0; j < 6; j++) buffer.array[used++] = stones[i + j];
      }
      upload(mesh, used);
    }
  }

  // Only rebuild this list when the closest sun map refreshes. An off-screen
  // boulder may cast into the view, especially with a low sun.
  cast({ k, radius, right, up, a, b }) {
    this.casters.visible = false;
    if (k !== 0) return;
    const eye = this.casters.material.uniforms.uCamera.value;
    const { array } = this.casters.geometry.attributes.stone.data;
    const p = new THREE.Vector3();
    let used = 0;
    for (const { x, z, stones } of this.tiles) {
      if (Math.abs(x - eye.x) > REACH + 128 || Math.abs(z - eye.z) > REACH + 128) continue;
      for (let i = 0; i < stones.length; i += 6) {
        p.fromArray(stones, i);
        const edge = radius + MAX_RADIUS * stones[i + 3];
        if (p.distanceToSquared(eye) >= reach(stones[i + 3]) ** 2 || Math.abs(p.dot(right) - a) > edge || Math.abs(p.dot(up) - b) > edge) continue;
        for (let j = 0; j < 6; j++) array[used++] = stones[i + j];
      }
    }
    upload(this.casters, used);
  }
}
