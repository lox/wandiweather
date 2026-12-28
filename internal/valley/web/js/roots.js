// Buttresses and their smaller forks grow only around the eye. The surveyed
// tree is the seed. The patch just decides which trees to include.
import { CURRENT_REACH, nearby } from './current.js';
import { FORM } from './forest.js';
import { CAMERA_GLSL, LIGHT_GLSL, NOISE_GLSL, pick } from './frame.js';
import { HEADER, THREE, unbounded, uniform, vec3 } from './gpu.js';
import { PAINT_GLSL, SURFACE_GLSL, TREETOP_GLSL } from './ground.js';
import { random } from './grow.js';
import { lerp, smoothstep } from './maths.js';
import { creekHeight, creekLevel, nearLine } from './ribbons.js';
import { CAST_GLSL, SHADOW_GLSL } from './shadows.js';
import { BARK_GLSL } from './trees.js';

const GUMS = new Set([FORM.dryGum, FORM.tallGum, FORM.openGum, FORM.snowGum]);
// The current map holds a fixed waterline until the patch moves. Let its
// wake fade first, with room for the bow wave and both ends of a section.
const INLAND = [14, 22], CREEKSIDE = [CURRENT_REACH + 2, CURRENT_REACH + 6];
const LENGTH = 5, MARGIN = 8 + LENGTH; // travel before the next patch, plus a root
const RANGE = CREEKSIDE[1] + MARGIN;
const SPAN = 64, SCALE = 6, SIZE = SPAN * SCALE;
const SIDES = 8, STRIDE = 22;

// Reconstruct the survey line from the water mesh, using the same local
// reaches that will carry wakes downstream. No second copy of the river map.
function floorAt(dem, { index, data, bar }, reaches) {
  const near = nearLine(reaches.map(({ i, u, v, dx, dz, length, y, drop }) => {
    const a = index[i], b = index[i + 2], half = data[a * 7 + 5];
    const bed = y - creekLevel(half);
    return [[u, v, u + dx * length, v + dz * length], half, [bed, bed + drop], null, [bar?.[a] ?? 0, bar?.[b] ?? 0]];
  }), LENGTH);
  return (x, z) => {
    const c = near(x, z), y = dem.at(x, z);
    const edge = c ? c.d - c.half : LENGTH;
    return edge < 3.4 ? { y: creekHeight(c, x, z, y), level: c.y + creekLevel(c.half), edge }
      : { y, level: y - 10, edge };
  };
}

// Intersect a tapered section with the water plane, including a root
// that passes right through between two rings. Leave dry bars, overhangs
// and fully submerged tips clear.
function contact(segments, a, b) {
  if (a.edge > 0 && b.edge > 0) return;
  let lo = 0, hi = 1;
  function clip(p, q) {
    if (p <= 0 && q <= 0) hi = 0;
    else if (p <= 0) lo = Math.max(lo, p / (p - q));
    else if (q <= 0) hi = Math.min(hi, p / (p - q));
  }
  const u = a.y - a.level, v = b.y - b.level;
  clip(a.r - u, b.r - v);
  clip(a.r + u, b.r + v);
  clip(a.depth - 0.01, b.depth - 0.01);
  clip(-a.edge, -b.edge);
  if (hi <= lo) return;
  function waterline(t) {
    const r = lerp(a.r, b.r, t), h = lerp(u, v, t);
    const width = Math.sqrt(Math.max(0, r * r - h * h));
    segments.push(lerp(a.x, b.x, t), lerp(a.z, b.z, t), Math.max(0.005, width), lerp(a.level, b.level, t));
  }
  waterline(lo);
  // A steep section can be dry at both ends and full width in the middle.
  const crossing = u / (u - v);
  if (crossing > lo && crossing < hi) {
    waterline(crossing);
    waterline(crossing);
  }
  waterline(hi);
}

// Each pair of neighbours shares an entire ring, including the frame
// that turns the bark around a bend. The little roots start inside a fork.
function stem(path, tree, bark, fade, instances, segments) {
  let length = 0;
  for (let i = 0; i < path.length; i++) {
    const p = path[i], a = path[i - 1] || p, b = path[i + 1] || p;
    const dx = b.x - a.x, dz = b.z - a.z, dy = b.y - a.y;
    const d = Math.hypot(dx, dy, dz);
    length += Math.hypot(p.x - a.x, p.y - a.y, p.z - a.z);
    p.frame = [dx / d, dy / d, dz / d, length];
    if (!i) continue;
    instances.push(a.x, a.y, a.z, a.r, p.x, p.y, p.z, p.r, ...a.frame, ...p.frame, a.level, p.level, bark, tree.hash, ...fade);
    contact(segments, a, p);
  }
}

function grow(tree, shape, floor, eyeDistance) {
  const { x, z, height, wide } = tree;
  const scale = height / shape.height;
  const radius = shape.trunk * scale ** 1.1 * (wide / scale) ** 0.35;
  if (radius < 0.065) return;
  // All forks of one tree must use the same fade or joints can separate.
  const { edge } = floor(x, z);
  const fade = edge < LENGTH ? CREEKSIDE : INLAND;
  if (eyeDistance >= fade[1] + MARGIN) return;
  const instances = [], segments = [], stamps = [];
  const stamp = (x, z, radius, channel, strength) => stamps.push(x, z, radius, channel, strength);
  const rnd = random(Math.round(x * 3) * 73856093 ^ Math.round(z * 3) * 19349663);
  const bank = edge < 3.2;
  const count = 4 + Math.floor(3 * rnd());
  stamp(x, z, 0.55 + 4.5 * radius, 0, 1);
  stamp(x, z, 0.29 + 2.2 * radius, 1, 1);

  function branch(start, angle, length, r, main) {
    const path = [start];
    const steps = main ? 11 : 6, arch = 0.2 + rnd() * 0.88;
    let turn = 0;
    let distance = 0, at = start;
    for (let j = 1; j <= steps; j++) {
      const t = j / steps, reach = length * t ** 1.21;
      turn = turn * 0.52 + (rnd() - 0.5) * (main ? 0.48 : 0.81);
      angle += turn;
      const x = at.x + Math.cos(angle) * (reach - distance);
      const z = at.z + Math.sin(angle) * (reach - distance);
      const ground = floor(x, z);
      const size = r * (1 - 0.91 * t ** 0.65) * (0.9 + 0.21 * rnd());
      // Erosion exposes arches, then fine roots dive into the bed.
      const shoulder = 1 - smoothstep(0, main ? 3.2 * radius : length * 0.42, reach);
      const arching = Math.sin(t * Math.PI) * arch * (bank ? 0.91 : 0.46);
      const lift = size * (arching + rnd() * 0.57 - 0.99);
      let y = ground.y + lift;
      if (ground.y < ground.level && ground.edge < 0) y = Math.max(y, ground.level + lift + size * 0.46 - t * 0.028);
      y = lerp(y, start.y, shoulder * 0.71) - smoothstep(0.79, 1, t) * (0.12 + size);
      if (j === steps) y = ground.y - 0.13 - size;
      at = { x, y, z, r: size, level: ground.level, edge: ground.edge, depth: ground.level - ground.y };
      path.push(at);
      if (y - ground.y < size * 1.4 && size > 0.035) stamp(x, z, 0.12 + 2.1 * size, 1, 0.7);
      distance = reach;
    }
    stem(path, tree, shape.bark, fade, instances, segments);
    return path;
  }

  for (let i = 0; i < count; i++) {
    const angle = tree.turn + (i + rnd() * 0.55) * Math.PI * 2 / count;
    const r = radius * (0.47 + 0.33 * rnd());
    const length = Math.min(3.45, (bank ? 0.9 : 0.38) + radius * (4.2 + 7 * rnd()));
    const u = x + Math.cos(angle) * radius * 0.4, v = z + Math.sin(angle) * radius * 0.4;
    const foot = floor(u, v);
    const start = { x: u, z: v, y: tree.y + radius * (1.36 + 1.23 * rnd()), r,
      level: foot.level, edge: foot.edge, depth: foot.level - foot.y };
    const path = branch(start, angle, length, r, true);
    const drift = path[4 + (i % 3)];
    stamp(drift.x, drift.z, 0.41 + 4.5 * r, 0, 0.57 + 0.37 * Math.sin(angle * 2 + tree.hash * 31) ** 2);
    if (i % 2 === 0 || rnd() < 0.55) {
      const j = 2 + Math.floor(rnd() * 4), p = path[j], q = path[j + 1];
      const turn = (0.45 + rnd() * 0.84) * (rnd() > 0.5 ? 1 : -1);
      const size = p.r * (0.43 + 0.29 * rnd());
      branch({ ...p, r: size }, Math.atan2(q.z - p.z, q.x - p.x) + turn, length * (0.26 + rnd() * 0.31), size, false);
    }
  }
  return { instances: new Float32Array(instances), segments, stamps, reach: fade[1] + MARGIN };
}

const VERTEX = /* glsl */ `${HEADER}${CAMERA_GLSL}${CAST_GLSL}${PAINT_GLSL}${TREETOP_GLSL}
in vec4 position; // cosine, sine, turn, ring
in vec4 start, end, axisA, axisB, wood;
in vec2 fade;
out vec3 vWorld, vNormal, vCoord, vAxis;
out float vOpen, vWater; flat out float vHash;
void main() {
  vec4 p = mix(start, end, position.w), axis = mix(axisA, axisB, position.w);
  float hide = smoothstep(fade.x, fade.y, distance(uCamera, p.xyz));
  if (hide == 1.0 && distance(uCamera, mix(end, start, position.w).xyz) >= fade.y) {
    gl_Position = vec4(0.0, 0.0, -9.0, 1.0);
    return;
  }
  vec3 side = normalize(vec3(-axis.z, 0.0, axis.x));
  vec3 n = position.x * side + position.y * cross(side, axis.xyz);
  // Push distant ends back under the soil. Paved roads and paths
  // can clip a long root even when its parent trunk stands well clear.
  float texel; vec2 uv = paintUv(p.xz, texel);
  if (uv.x >= 0.0) {
    vec3 k = textureLod(uPaintKind, uv, 0.0).rgb;
    hide = max(hide, smoothstep(0.02, 0.32, k.r + k.g + k.b));
  }
  vWorld = p.xyz + p.w * n * (1.0 - hide);
  vWorld.y -= hide * 1.8;
  #ifdef CAST
  gl_Position = castPosition(vWorld);
  #else
  vNormal = n; vAxis = axis.xyz;
  vWater = vWorld.y - mix(wood.x, wood.y, position.w);
  vCoord = vec3(position.z, axis.w / 0.9, wood.z);
  vHash = wood.w;
  vOpen = 1.0 - 0.57 * smoothstep(2.0, 16.0, treetop(p.xz, 2.0));
  gl_Position = uViewProj * vec4(fromCamera(vWorld), 1.0);
  #endif
}`;

const FRAGMENT = /* glsl */ `${HEADER}${NOISE_GLSL}${LIGHT_GLSL}${BARK_GLSL}${SURFACE_GLSL}${SHADOW_GLSL}
uniform sampler2DArray uBarkA, uBarkN;
uniform vec3 uCamera; uniform float uFrame, uWet;
in vec3 vWorld, vNormal, vCoord, vAxis;
in float vOpen, vWater; flat in float vHash;
out vec4 o;
void main() {
  // Most of a root retains the dark, fibrous outer layer.
  vec3 grain = vec3(vCoord.xy, 1.0);
  vec3 scan = pow(texture(uBarkA, grain).rgb, vec3(2.2));
  vec3 bark = barkColour(grain, scan, vHash);
  vec3 k = texture(uBarkN, vCoord).rgb;
  vec3 n = normalize(vNormal);
  n = normalize(n + cross(n, vAxis) * (k.x - 0.5) * 1.5 - vAxis * (k.y - 0.5) * 1.5);
  vec2 at = vWorld.xz + 0.5 * vWorld.y;
  float fleck = 0.65 * valueNoise(at * 4.0) + 0.35 * valueNoise(at * 52.0);
  float lip = 1.0 - smoothstep(0.012, 0.13, vWater + (fleck - 0.5) * 0.08);
  float moss = smoothstep(0.66, 0.92, fleck + 0.09 * n.y - 0.14 * vOpen);
  float wet = max(lip, 0.75 * uWet);
  bark *= vec3(0.49, 0.43, 0.39) * (0.58 + 0.66 * fleck);
  bark = mix(bark, vec3(0.039, 0.049, 0.014) * (0.25 + fleck), moss * (1.0 - lip));
  float cloud = cloudSun(vWorld), sun = ridgeSun(vWorld.xz, 0.16) * cloud;
  vec3 bounce = bounceAt(vWorld.xz, cloud, uWet);
  vec3 eye = uCamera - vWorld;
  if (sun > 0.001) sun *= nearSun(vWorld, n, length(eye), dither(gl_FragCoord.xy, uFrame));
  float ao = vOpen * (0.62 + 0.38 * k.z) * mix(0.35, 1.0, smoothstep(-0.4, 0.7, n.y));
  o = lightSurface(bark * (1.0 - 0.56 * wet), n, normalize(eye), sun, ao, 0.0, wet * 0.62, bounce, vec3(0.0));
}`;

function upload(geometry, roots, size) {
  geometry.instanceCount = size / STRIDE;
  if (!size) return;
  let buffer = geometry.attributes.start?.data;
  if (!buffer || buffer.array.length < size) {
    if (buffer) geometry.dispose();
    buffer = new THREE.InstancedInterleavedBuffer(new Float32Array(size * 2), STRIDE).setUsage(THREE.DynamicDrawUsage);
    for (const [i, name] of ['start', 'end', 'axisA', 'axisB', 'wood'].entries()) {
      geometry.setAttribute(name, new THREE.InterleavedBufferAttribute(buffer, 4, 4 * i));
    }
    geometry.setAttribute('fade', new THREE.InterleavedBufferAttribute(buffer, 2, 20));
  }
  let at = 0;
  for (const { instances } of roots) {
    buffer.array.set(instances, at);
    at += instances.length;
  }
  buffer.clearUpdateRanges();
  buffer.addUpdateRange(0, size);
  buffer.needsUpdate = true;
}

export class Roots {
  constructor(trees, dem, shared) {
    this.trees = trees;
    this.dem = dem;
    const mask = new THREE.DataTexture(new Uint8Array(SIZE * SIZE * 2), SIZE, SIZE, THREE.RGFormat);
    mask.minFilter = mask.magFilter = THREE.LinearFilter;
    this.shared = { uRoots: uniform(mask), uRootGrid: uniform(vec3()) };
    const g = unbounded(new THREE.InstancedBufferGeometry());
    const position = [], index = [];
    for (let i = 0; i <= SIDES; i++) {
      const angle = i * 2 * Math.PI / SIDES, k = i * 2;
      for (const ring of [0, 1]) position.push(Math.cos(angle), Math.sin(angle), i / SIDES, ring);
      if (i < SIDES) index.push(k, k + 1, k + 2, k + 1, k + 3, k + 2);
    }
    g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(position), 4));
    g.setIndex(index);
    const material = {
      glslVersion: THREE.GLSL3, vertexShader: VERTEX,
      uniforms: { ...shared, ...pick('uViewProj', 'uCamera', 'uSunDir', 'uSunLight', 'uSH', 'uFrame', 'uWet') },
    };
    this.mesh = new THREE.Mesh(g, new THREE.RawShaderMaterial({ ...material, fragmentShader: FRAGMENT }));
    this.caster = new THREE.Mesh(g, new THREE.RawShaderMaterial({
      ...material, defines: { CAST: 1 }, colorWrite: false,
      fragmentShader: `${HEADER}\nout vec4 o; void main() { o = vec4(1.0); }`,
    }));
    this.mesh.visible = this.mesh.frustumCulled = this.caster.visible = this.caster.frustumCulled = false;
  }

  cast({ k }) {
    this.caster.visible = k === 0 && this.mesh.visible;
  }

  addBlock({ x0, z0 }) {
    const eye = this.eye;
    if (eye && eye.x >= x0 - RANGE && eye.z >= z0 - RANGE && eye.x <= x0 + 1024 + RANGE && eye.z <= z0 + 1024 + RANGE) this.eye = undefined;
  }

  select(bank, water) {
    if (this.eye === bank && this.water === water) return false;
    this.eye = bank;
    this.bank = bank;
    const { uRootGrid, uRoots } = this.shared;
    const was = this.mesh.visible;
    this.mesh.visible = false;
    uRootGrid.value.z = 0;
    const previous = this.water === water ? this.cache : null;
    this.water = water;
    this.cache = new Map();
    if (!bank) return was;

    const x = Math.round(bank.x), z = Math.round(bank.z);
    const pixels = uRoots.value.image.data;
    pixels.fill(0);
    // Snap to the same texels across patch moves. Max, rather than sum,
    // so that deep shade doesn't double up where two roots cross.
    const stamp = (u, v, radius, channel, strength) => {
      const a = SIZE / 2 + (u - x) * SCALE - 0.5, b = SIZE / 2 + (v - z) * SCALE - 0.5, r = radius * SCALE;
      for (let j = Math.max(0, Math.ceil(b - r)); j <= Math.min(SIZE - 1, b + r); j++) {
        for (let i = Math.max(0, Math.ceil(a - r)); i <= Math.min(SIZE - 1, a + r); i++) {
          const at = 2 * (j * SIZE + i) + channel;
          const d = ((i - a) ** 2 + (j - b) ** 2) / (r * r);
          pixels[at] = Math.max(pixels[at], 255 * strength * (1 - smoothstep(0, 1, d)));
        }
      }
    };
    const reaches = nearby(water, x, z);
    const floor = floorAt(this.dem, water, reaches);
    const roots = [], segments = [];
    let size = 0;
    const range = reaches.length ? RANGE : INLAND[1] + MARGIN;
    this.trees.around(bank.x, bank.z, range, tree => {
      if (!GUMS.has(tree.form)) return;
      const distance = Math.hypot(tree.x - bank.x, tree.z - bank.z);
      if (distance >= range) return;
      // Reuse the previous patch's roots only when the same surveyed
      // reaches can shape them. Allow LENGTH for the root and LENGTH
      // for nearLine's search beyond the water's edge.
      let key = [tree.x, tree.y, tree.z, tree.height, tree.wide, tree.shape, tree.turn, tree.hash].join(',');
      for (const { i, u, v, length } of reaches) {
        const half = water.data[water.index[i] * 7 + 5];
        if (Math.max(Math.abs(tree.x - u), Math.abs(tree.z - v)) < 2 * LENGTH + half + length) key += ',' + i;
      }
      const root = previous?.get(key) ?? grow(tree, this.trees.shapes[tree.shape], floor, distance);
      if (!root || distance >= root.reach) return;
      this.cache.set(key, root);
      const s = root.stamps;
      for (let i = 0; i < s.length; i += 5) stamp(s[i], s[i + 1], s[i + 2], s[i + 3], s[i + 4]);
      roots.push(root);
      size += root.instances.length;
      segments.push(...root.segments);
    });
    upload(this.mesh.geometry, roots, size);
    this.mesh.visible = size > 0;
    if (this.mesh.visible) {
      uRootGrid.value.set(x, z, 1 / SPAN);
      uRoots.value.needsUpdate = true;
    }
    this.bank = { ...bank, reaches, segments: bank.segments.concat(segments) };
    return was || this.mesh.visible;
  }
}
