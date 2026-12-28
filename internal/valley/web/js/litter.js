// A metre tile of fallen gum leaves, bark ribbons and fine sticks. The same
// strip has a raised spine on a twig, a fold on a leaf and rolled edges on bark.
// In damp hollows four strips can sprout together through the litter.
import { THREE, HEADER, unbounded, uniform, vec2, vec3 } from './gpu.js';
import { CAMERA_GLSL, LIGHT_GLSL, LAMP_GLSL, NOISE_GLSL } from './frame.js';
import { PAINT_GLSL, ROOT_GLSL, SURFACE_GLSL } from './ground.js';
import { SHADOW_GLSL } from './shadows.js';

const REACH = 7, ACROSS = 8;
const HALF = REACH + 3; // room to walk two metres and still sample the next ground vertex
const GRID = HALF * 8 + 1; // quarter metres including both ends

const VERTEX = /* glsl */ `${HEADER}${CAMERA_GLSL}${NOISE_GLSL}${PAINT_GLSL}${ROOT_GLSL}
in vec3 tile; // x, z, terrain grid spacing
in vec2 position; // side, distance from stem
uniform sampler2D uGroundMap, uFloor;
uniform vec2 uOrigin;
uniform vec3 uPatches[9]; // grid spacing, stitched x edge, stitched z edge
uniform float uReach;
uniform vec4 uLeaf;
out vec3 vRelative, vColour;
out vec4 vDetail; // side, distance from stem, material and seed, sky

float heightAt(vec2 xz) {
  float texel;
  vec2 uv = paintUv(xz, texel);
  return texelFetch(uFloor, ivec2((xz - uOrigin) * 4.0), 0).r + textureLod(uPaintShape, uv, 0.0).r;
}

// Terrain collapses every other edge vertex. With alternating diagonals the
// two triangles at that vertex share a single apex one cell inland. Sampling
// the midpoint of the coarse edge reproduces the surviving triangle exactly.
float corner(vec2 xz, vec3 grid) {
  vec2 d;
  if (xz.x == grid.y && mod(xz.y, 2.0 * grid.x) != 0.0) d = vec2(0.0, grid.x);
  else if (xz.y == grid.z && mod(xz.x, 2.0 * grid.x) != 0.0) d = vec2(grid.x, 0.0);
  else return heightAt(xz);
  return 0.5 * (heightAt(xz - d) + heightAt(xz + d));
}

// Even a centimetre matters here. Follow Terrain.mesh's alternating triangles
// through the painted cuts. A twig's tip can cross into a neighbouring patch.
float floorAt(vec2 xz) {
  ivec2 offset = ivec2(floor(xz / 8.0) - floor(uCamera.xz / 8.0));
  vec3 grid = uPatches[4 + offset.x + 3 * offset.y];
  if (grid.x == 0.0) grid = vec3(tile.z, tile.xy - 2.0); // tip outside the terrain frustum
  vec2 p = xz / grid.x, cell = floor(p), f = p - cell;
  vec2 a = cell * grid.x, step_ = vec2(grid.x);
  if (((int(cell.x) + int(cell.y)) & 1) == 0) {
    f.x = 1.0 - f.x; a.x += grid.x; step_.x = -grid.x;
  }
  if (f.x + f.y > 1.0) {
    f = 1.0 - f; a += step_; step_ = -step_;
  }
  return dot(vec3(1.0 - f.x - f.y, f), vec3(corner(a, grid), corner(a + vec2(step_.x, 0.0), grid), corner(a + vec2(0.0, step_.y), grid)));
}

bool clearOfPaint(vec2 xz) {
  float texel;
  vec2 uv = paintUv(xz, texel);
  return uv.x >= 0.0 && textureLod(uPaintKind, uv, 0.0).a < 0.06 && textureLod(uPaintShape, uv, 0.0).b <= 0.0;
}

void main() {
  gl_Position = vec4(0.0, 0.0, -9.0, 1.0);
  const int across = ${ACROSS};
  ivec2 cell = ivec2(tile.xy) * across + ivec2(gl_InstanceID % across, (gl_InstanceID / across) % across);
  vec3 r = hash23(cell), s = hash23(cell + 31), q = hash23(cell + 73);
  vec2 centre = (vec2(cell) + r.xy) / float(across);
  // Occasionally let a whole two-by-two group share one stem, with an
  // irregular spread of leaves. Integer shifts also work west of zero.
  ivec2 stem = cell >> 1;
  vec3 bud = hash23(stem + 239);
  vec2 base = (vec2(stem) + bud.xy) * (2.0 / float(across));
  float thicket = valueNoise(base * 1.21 + 19.0);
  bool fresh = bud.z < 0.55 * smoothstep(0.47, 0.79, thicket);
  if (fresh) centre = base;
  float far = uReach * (0.72 + 0.28 * (fresh ? bud.y : s.z));
  float fade = 1.0 - smoothstep(far * 0.68, far, distance(centre, uCamera.xz));
  if (fade <= 0.0) return;

  vec2 uv = (centre + vec2(5120.0, 7680.0)) / vec2(10240.0, 17920.0);
  if (any(lessThan(uv, vec2(0.0))) || any(greaterThanEqual(uv, vec2(1.0)))) return;
  vec4 cover = texelFetch(uGroundMap, ivec2(uv * vec2(textureSize(uGroundMap, 0))), 0);
  int kind = int(cover.r * 255.0 + 0.5);
  if (kind != 1 && (kind < 8 || kind > 12)) return;
  vec2 roots = rootCover(centre);
  if (kind == 1 && roots.r == 0.0) return;
  // Drifts break up in clearings. Broad leaves fall in autumn and linger in winter.
  float drift = valueNoise(centre * 0.85) * 0.65 + valueNoise(centre * 2.2) * 0.35;
  float load = kind == 1 ? 0.0 : smoothstep(0.08, 0.52, cover.b) * smoothstep(0.18, 0.69, drift);
  if (kind == 11) load *= 0.32 + 0.68 * max(1.0 - uLeaf.x, uLeaf.y);
  if (kind == 10 || kind == 12) load *= 0.56;
  // Even an isolated gum collects its own skirt of litter against the roots.
  load = max(load, roots.r * (0.55 + 0.45 * drift));
  if (fresh) {
    if (kind == 1 || roots.g > 0.6 || (kind != 9 && kind != 10 && bud.z > 0.13)) return;
  } else if (r.z >= load) return;
  if (!clearOfPaint(centre)) return;

  float side = position.x, t = position.y, bow = 4.0 * t * (1.0 - t);
  float angle = q.x * 2.0 * PI;
  vec2 dir = vec2(cos(angle), sin(angle));
  float span, wide, bend, lift, material;
  if (fresh) {
    material = 3.0;
    float rank = float((cell.x & 1) + 2 * (cell.y & 1));
    angle = bud.x * 2.0 * PI + rank * 2.4 + 0.45 * q.z;
    dir = vec2(cos(angle), sin(angle));
    span = (0.08 + 0.13 * s.y) * (0.62 + 0.78 * thicket);
    wide = span * bow * (0.17 + 0.12 * q.x) * smoothstep(0.0, 0.49, t);
    lift = span * t * (1.44 + 0.34 * q.x - t) + wide * (0.21 * abs(side) + side * (q.y - 0.5));
    bend = span * bow * (r.y - 0.5) * 0.19;
    vColour = mix(vec3(0.013, 0.036, 0.009), vec3(0.072, 0.139, 0.025), q.y) * (0.38 + 0.76 * t);
  } else if (q.y < 0.027 && kind != 11) {
    // Sloughed bark, torn at the ends and rolled up along one margin.
    material = 2.0;
    span = 0.21 + 0.51 * s.x;
    float tear = hash2(cell + int(t * 100.0) + int(side * 13.0));
    wide = (0.014 + 0.028 * s.y) * (0.37 + 0.50 * bow + 0.26 * tear);
    bend = span * (0.16 * (q.z - 0.5) * bow + 0.014 * sin(t * 7.0));
    lift = wide * abs(side) * (0.6 + 0.46 * side * sin(t * 5.0 + q.z * 7.0)) + (1.0 - bow) * t * 0.045 * s.x;
    vColour = mix(vec3(0.10, 0.046, 0.020), vec3(0.33, 0.24, 0.16), q.z);
  } else if (q.y < 0.092) {
    material = 1.0;
    span = 0.11 + 0.37 * s.x;
    wide = (0.0035 + 0.007 * s.y) * (1.0 - 0.6 * t);
    bend = (q.z - 0.5) * span * (0.09 * bow - 0.18 * max(t - 0.6, 0.0));
    lift = wide * (1.4 - 1.1 * abs(side)) + bow * 0.004 * s.x;
    vColour = mix(vec3(0.036, 0.021, 0.012), vec3(0.14, 0.10, 0.076), s.x);
  } else {
    material = 0.0;
    bool broad = kind == 11;
    span = (0.09 + 0.15 * s.x) * (broad ? 0.72 : 1.0);
    wide = span * (broad ? 0.26 : 0.044 + 0.053 * s.y) * bow * (1.35 - 0.85 * t);
    if (t < 0.1) wide = 0.0009; // bare petiole
    bend = span * bow * (q.z - 0.5) * (broad ? 0.06 : 0.33);
    // The leaf sits on its midrib; its tip curls up and the two sides twist.
    lift = wide * abs(side) * (0.38 + side * 0.33 * sin(5.0 * t + q.z * 6.0)) + (1.0 - bow) * t * 0.024 * s.y;
    vColour = mix(vec3(0.041, 0.015, 0.008), vec3(0.259, 0.142, 0.059), pow(fract(s.x * 3.0 + s.y), 1.6));
    vColour = mix(vColour, vec3(0.107, 0.099, 0.037), smoothstep(0.74, 1.0, q.z));
    if (broad) vColour = mix(vColour, vec3(0.40, 0.029 + 0.19 * q.z, 0.008), uLeaf.y);
  }
  if (!fresh && span > 0.24 && (!clearOfPaint(centre + dir * span * 0.5) || !clearOfPaint(centre - dir * span * 0.5))) return;
  vec2 xz = centre + (dir * (span * (fresh ? t : t - 0.5)) + vec2(-dir.y, dir.x) * (bend + side * wide)) * fade;
  vec3 world = vec3(xz.x, floorAt(fresh ? centre : xz) + 0.0015 + fade * lift, xz.y);
  vColour *= 1.0 - 0.46 * roots.g;
  vRelative = fromCamera(world);
  vDetail = vec4(side, t, material + 0.95 * q.z, cover.a * (1.0 - 0.62 * cover.b));
  gl_Position = uViewProj * vec4(vRelative, 1.0);
}`;

const FRAGMENT = /* glsl */ `${HEADER}${NOISE_GLSL}${LIGHT_GLSL}${LAMP_GLSL}${SURFACE_GLSL}${SHADOW_GLSL}
uniform vec3 uCamera;
uniform float uWet, uFrame;
in vec3 vRelative, vColour;
in vec4 vDetail;
out vec4 o;
void main() {
  vec3 world = uCamera + vRelative;
  vec3 n = normalize(cross(dFdx(vRelative), dFdy(vRelative)));
  if (n.y < 0.0) n = -n;
  float side = vDetail.x, t = vDetail.y, seed = fract(vDetail.z);
  float footprint = fwidth(side);
  float grain = mix(valueNoise(vec2(side * 5.0, t * 8.0) + 90.0 * seed), 0.5, smoothstep(0.14, 0.45, footprint));
  vec3 albedo = vColour * (0.78 + 0.44 * grain);
  if (vDetail.z < 1.0 || vDetail.z >= 3.0) {
    float rib = 1.0 - smoothstep(0.02, 0.06 + footprint, abs(side));
    float veins = 1.0 - smoothstep(0.02, 0.16, abs(fract(t * 12.0 - abs(side) * 0.82 + seed) - 0.5));
    albedo *= 1.0 + (0.65 * rib + 0.15 * veins) * (1.0 - smoothstep(0.08, 0.52, footprint)) - 0.39 * smoothstep(0.73, 0.90, grain);
  } else {
    float fibre = valueNoise(vec2(side * 19.0 + seed * 80.0, t * 3.0));
    albedo *= 1.0 + 0.65 * (fibre - 0.5) * (1.0 - smoothstep(0.02, 0.18, footprint));
  }
  float cloud = cloudSun(world), sun = ridgeSun(world.xz, 0.2) * cloud;
  vec3 bounce = bounceChange(bounceAt(world.xz), cloud, uWet);
  if (sun > 0.001) sun *= nearSun(world, n, length(vRelative), dither(gl_FragCoord.xy, uFrame));
  albedo *= 1.0 - 0.43 * uWet;
  o = lightSurface(albedo, n, normalize(-vRelative), sun, vDetail.w, 0.0, uWet * 0.48, bounce, albedo * lampLight(world, n));
}`;

export class Litter {
  constructor(shared, terrain) {
    this.terrain = terrain;
    const position = [], index = [];
    for (const t of [0, 0.09, 0.3, 0.52, 0.78, 1]) {
      const first = position.length / 2;
      for (const side of [-1, 0, 1]) position.push(side, t);
      if (first) for (const i of [first, first + 1]) index.push(i - 3, i, i - 2, i - 2, i, i + 1);
    }
    const g = unbounded(new THREE.InstancedBufferGeometry());
    g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(position), 2));
    g.setIndex(index);
    const tile = new THREE.InstancedBufferAttribute(new Float32Array(3 * (2 * REACH + 2) ** 2), 3, false, ACROSS ** 2);
    g.setAttribute('tile', tile.setUsage(THREE.DynamicDrawUsage));
    g.instanceCount = 0;
    // A small reusable height grid avoids three cubic DEM lookups per vertex.
    this.floor = new THREE.DataTexture(new Float32Array(GRID * GRID), GRID, GRID, THREE.RedFormat, THREE.FloatType);
    this.origin = vec2(Infinity, Infinity);
    this.patches = Array.from({ length: 9 }, () => vec3());
    this.reach = uniform(REACH);
    this.group = new THREE.Mesh(g, new THREE.RawShaderMaterial({
      glslVersion: THREE.GLSL3, side: THREE.DoubleSide, vertexShader: VERTEX, fragmentShader: FRAGMENT,
      uniforms: { ...shared, uFloor: uniform(this.floor), uOrigin: uniform(this.origin), uReach: this.reach, uPatches: uniform(this.patches) },
    }));
    this.group.frustumCulled = false;
    this.group.renderOrder = 3;
    this.setDetail(1);
  }

  setDetail(detail) {
    this.radius = REACH * Math.sqrt(Math.min(1, detail));
  }

  select(clearance, perRadian, view, width) {
    const { geometry, material } = this.group;
    this.group.visible = false;
    geometry.instanceCount = 0;
    if (!this.terrain || clearance >= this.radius) return;
    const { x, z } = material.uniforms.uCamera.value;
    // A typical leaf is 18 mm across. Thin out before most are sub-pixel.
    const reach = Math.min(this.radius, perRadian * 0.018, 2 * (this.radius - clearance));
    this.reach.value = reach;
    const { tile } = geometry.attributes;
    const { nodes, object, dem, stitch } = this.terrain;
    // Even the longest strip fits within 8 m of the eye. Index that footprint
    // by the finest patch size, matching the shader's single-precision camera.
    const left = Math.floor(Math.fround(x) / 8) - 1, top = Math.floor(Math.fround(z) / 8) - 1;
    for (const grid of this.patches) grid.x = 0;
    const m = view.elements;
    const padW = Math.abs(m[3]) + Math.abs(m[11]), padX = Math.abs(m[0]) + Math.abs(m[8]);
    let n = 0;
    // Reuse the visible terrain patches and their actual grid spacings. Pad
    // the sides of the frustum by a tile, allowing for slope and pixel jitter.
    for (let i = 0; i < object.geometry.instanceCount * 4; i += 4) {
      const x0 = nodes.array[i], z0 = nodes.array[i + 1], size = nodes.array[i + 2];
      if (x0 > x + 8 || z0 > z + 8 || x0 + size < x - 8 || z0 + size < z - 8) continue;
      const edgeX = x0 + size * stitch.getX(i / 4), edgeZ = z0 + size * stitch.getY(i / 4);
      for (let row = Math.max(top, z0 / 8); row < Math.min(top + 3, (z0 + size) / 8); row++) {
        for (let col = Math.max(left, x0 / 8); col < Math.min(left + 3, (x0 + size) / 8); col++) {
          this.patches[col - left + 3 * (row - top)].set(size / 32, edgeX, edgeZ);
        }
      }
      for (let b = Math.max(z0, Math.floor(z - reach)); b < Math.min(z0 + size, z + reach); b++) {
        for (let a = Math.max(x0, Math.floor(x - reach)); a < Math.min(x0 + size, x + reach); a++) {
          const dx = a + 0.5 - x, dz = b + 0.5 - z, d = Math.hypot(dx, dz);
          if (d > reach + 0.71) continue;
          const w = m[3] * dx - m[7] * clearance + m[11] * dz + padW + (d + 1) * Math.abs(m[7]);
          const side = m[0] * dx - m[4] * clearance + m[8] * dz;
          if (w < 0 || Math.abs(side) > w * (1 + 1 / width) + padX + (d + 1) * Math.abs(m[4])) continue;
          tile.setXYZ(n++, a, b, size / 32);
        }
      }
    }
    if (!n) return;
    if (Math.abs(x - this.origin.x - HALF) > 2 || Math.abs(z - this.origin.y - HALF) > 2) {
      this.origin.set(Math.round(x) - HALF, Math.round(z) - HALF);
      const data = this.floor.image.data;
      for (let j = 0; j < GRID; j++) for (let i = 0; i < GRID; i++) data[j * GRID + i] = dem.at(this.origin.x + i / 4, this.origin.y + j / 4);
      this.floor.needsUpdate = true;
    }
    tile.clearUpdateRanges();
    tile.addUpdateRange(0, n * tile.itemSize);
    tile.needsUpdate = true;
    geometry.instanceCount = n * tile.meshPerAttribute;
    this.group.visible = true;
  }
}
