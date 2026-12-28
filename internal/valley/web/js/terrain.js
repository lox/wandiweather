// The ground, from the grass at your feet to the ranges 120 km away: a
// quadtree of grid patches displaced by the elevation model.
import { THREE, dataTexture, draw, pass, target, unbounded, uniform, vec4 } from './gpu.js';
import { clamp } from './maths.js';
import { BLEND_CORE, HEIGHT_GLSL } from './dem.js';
import { EARTH_RADIUS } from './frame.js';

export const CUT_REACH = 940; // beyond here the ground follows the DEM or rises into the canopy
const REACH = 124; // metres from the eye before 32 m patches give way
const DEPTH = 13; // 32 m << 13 covers the far elevation grid
const MIN_LEVEL = -2; // 8 m patches underfoot
const STRIDE = 2 ** (DEPTH - MIN_LEVEL); // patches per axis at the finest level
const patchKey = (x, z, size) => Math.floor(x / size) * STRIDE + Math.floor(z / size);

// Mark the patches touched by each creek quad, including the gravel
// beyond the water. A further 16 m at the coarser level keeps an 8 m
// patch from meeting a 32 m one, even where a bend just clips a corner.
function creekPatches({ data, index }, size, pad) {
  const patches = new Set();
  for (let i = 0; i < index.length; i += 6) {
    const a = index[i] * 7, b = index[i + 2] * 7;
    if (data[a + 6] < 0) break; // ponds follow the creeks
    const x0 = Math.min(data[a], data[a + 7], data[b], data[b + 7]) - pad;
    const x1 = Math.max(data[a], data[a + 7], data[b], data[b + 7]) + pad;
    const z0 = Math.min(data[a + 2], data[a + 9], data[b + 2], data[b + 9]) - pad;
    const z1 = Math.max(data[a + 2], data[a + 9], data[b + 2], data[b + 9]) + pad;
    for (let x = Math.floor(x0 / size); x <= Math.floor(x1 / size); x++) {
      for (let z = Math.floor(z0 / size); z <= Math.floor(z1 / size); z++) patches.add(x * STRIDE + z);
    }
  }
  return patches;
}

export class Terrain {
  constructor(renderer, dem, half) {
    this.renderer = renderer;
    this.dem = dem;
    const grid = (g) => vec4(g.x0, g.z0, g.cell, 0);
    const tex = (name) => dataTexture(half[name], dem[name].width, dem[name].height, { format: THREE.RGFormat, type: THREE.HalfFloatType, filter: THREE.NearestFilter });
    this.demUniforms = {
      uDemCore: uniform(tex('core')), uDemMid: uniform(tex('mid')), uDemFar: uniform(tex('far')),
      uCoreGrid: uniform(grid(dem.core)), uMidGrid: uniform(grid(dem.mid)), uFarGrid: uniform(grid(dem.far)),
    };
    this.bounds = new Map();
    this.normals();
  }

  // Slopes baked at each grid's own resolution, with mipmaps for the distance.
  normals() {
    const material = pass({
      uniforms: { ...this.demUniforms, uGrid: uniform(vec4()) },
      fragment: `${HEIGHT_GLSL}
uniform vec4 uGrid;
out vec4 o;
void main() {
  vec2 xz = uGrid.xy + gl_FragCoord.xy * uGrid.z;
  vec2 e = vec2(uGrid.z * 0.5, 0.0);
  float dx = demHeight(xz + e.xy) - demHeight(xz - e.xy), dz = demHeight(xz + e.yx) - demHeight(xz - e.yx);
  o = vec4(normalize(vec3(-dx, uGrid.z, -dz)).xz, 0.0, 1.0);
}`,
    });
    this.normalUniforms = {};
    for (const [name, key, w, h] of [['core', 'uNormalCore', 1024, 1792], ['mid', 'uNormalMid', 1536, 1536], ['far', 'uNormalFar', 1024, 1024]]) {
      const rt = target(w, h, { format: THREE.RGFormat, mips: true });
      rt.texture.anisotropy = 4;
      const g = this.dem[name];
      material.uniforms.uGrid.value.set(g.x0, g.z0, g.cell, 0);
      draw(this.renderer, material, rt);
      this.normalUniforms[key] = uniform(rt.texture);
    }
    material.dispose();
  }

  mesh(material, patch = 32) {
    const geometry = unbounded(new THREE.InstancedBufferGeometry());
    const n = patch + 1;
    const position = new Float32Array(n * n * 3);
    for (let j = 0, k = 0; j < n; j++) for (let i = 0; i < n; i++, k += 3) position.set([i / patch, j / patch, 0], k);
    const index = [];
    for (let j = 0; j < patch; j++) {
      for (let i = 0; i < patch; i++) {
        const a = j * n + i;
        // Alternate diagonals so ridges are not sheared one way.
        if ((i + j) & 1) index.push(a, a + n, a + 1, a + 1, a + n, a + n + 1);
        else index.push(a, a + n, a + n + 1, a, a + n + 1, a + 1);
      }
    }
    geometry.setAttribute('position', new THREE.BufferAttribute(position, 3));
    geometry.setIndex(index);
    this.nodes = new THREE.InstancedBufferAttribute(new Float32Array(4 * 2048), 4);
    this.nodes.setUsage(THREE.DynamicDrawUsage);
    geometry.setAttribute('node', this.nodes);
    this.stitch = new THREE.InstancedBufferAttribute(new Int8Array(2 * this.nodes.count), 2);
    this.stitch.setUsage(THREE.DynamicDrawUsage);
    geometry.setAttribute('stitch', this.stitch);
    const mesh = new THREE.Mesh(geometry, material);
    mesh.frustumCulled = false;
    this.object = mesh;
    return mesh;
  }

  setCreeks(water) {
    this.creeks = { 16: creekPatches(water, 16, 4), 32: creekPatches(water, 32, 4 + 16) };
  }

  // Lowest and highest ground in a patch, with room for trees above.
  heightRange(x, z, size, level) {
    const key = (level * STRIDE + Math.round((x + 131072) / size)) * STRIDE + Math.round((z + 131072) / size);
    let r = this.bounds.get(key);
    if (!r) {
      let lo = Infinity;
      let hi = -Infinity;
      for (let j = 0; j <= 4; j++) {
        for (let i = 0; i <= 4; i++) {
          const h = this.dem.at(clamp(x + (size * i) / 4, -122000, 122000), clamp(z + (size * j) / 4, -121000, 123000));
          lo = Math.min(lo, h);
          hi = Math.max(hi, h);
        }
      }
      const slack = Math.min(400, size * 0.25);
      // The shader cuts creeks below the DEM. Keep the 32 m patch's
      // allowance when subdividing along their banks.
      r = [lo - Math.max(8, slack), hi + slack + 45];
      if (this.bounds.size > 40000) this.bounds.clear();
      this.bounds.set(key, r);
    }
    return r;
  }

  // Can a ridge hide the whole square, including its highest corner?
  // Cut vertical sections through the terrain perpendicular to the longer
  // axis of the view. One uninterrupted section above every ray is enough.
  hides(eye, clearance, x, z, radius, top) {
    const dx = x - eye.x, dz = z - eye.z;
    const east = Math.abs(dx) > Math.abs(dz);
    const along = east ? dx : dz, across = east ? dz : dx;
    const near = Math.abs(along) - radius, far = near + 2 * radius;
    // Only beyond the last painted road or creek cut (940 m). Restrict
    // the range so even the coarsest triangles meet the section lines.
    if (near <= CUT_REACH || far > 6000 || clearance > 3000) return false;
    const start = east ? eye.x : eye.z, side = east ? eye.z : eye.x;
    const grid = this.dem.core;
    const origin = east ? grid.x0 : grid.z0, edge = east ? grid.z0 : grid.x0;
    const slope = (top - eye.y) / (top > eye.y ? near : far);
    const left = (across - radius) / (across < radius ? near : far);
    const right = (across + radius) / (across > -radius ? near : far);
    const sign = Math.sign(along);
    for (let plane = Math.ceil((sign * start + CUT_REACH) / 256) * 256; plane < sign * start + near; plane += 256) {
      const d = plane - sign * start;
      const a = left * d, b = right * d;
      // A level with cell size s needs a distance >= REACH * s / 2.
      // Morphing can join two cells. Include both ends of any crossing
      // edge and the curvature drop at the most distant vertex.
      const distance = Math.sqrt(d * d + Math.max(a * a, b * b) + clearance * clearance);
      if (distance >= REACH * 64) break;
      const pad = distance < REACH * 16 ? 32 : distance < REACH * 32 ? 64 : 128;
      const lo = side + a - pad, hi = side + b + pad, at = plane * sign;
      if (at < origin + BLEND_CORE || at > (east ? grid.x1 : grid.z1) - BLEND_CORE ||
          lo < edge + BLEND_CORE || hi > (east ? grid.z1 : grid.x1) - BLEND_CORE) continue;
      const ceiling = eye.y + slope * d + (distance + pad) ** 2 / (2 * EARTH_RADIUS) + 2;
      // The cubic spline is a weighted average of four coefficients
      // along each axis. A single low coefficient vetoes this section.
      const first = Math.floor((at - origin) / grid.cell - 0.5) - 1;
      const from = Math.floor((lo - edge) / grid.cell - 0.5) - 1;
      const to = Math.floor((hi - edge) / grid.cell - 0.5) + 2;
      let blocked = true;
      for (let i = first; i < first + 4 && blocked; i++) {
        const base = east ? i : i * grid.width, step = east ? grid.width : 1;
        for (let j = from; j <= to; j++) {
          if (!(grid.coef[base + step * j] > ceiling)) {
            blocked = false;
            break;
          }
        }
      }
      if (blocked) return true;
    }
    return false;
  }

  // Chooses patches for the eye. clearance is the eye's height above the ground.
  select(eye, clearance, frustum) {
    const out = this.nodes.array;
    let count = 0;
    const box = new THREE.Box3();
    const c2 = clearance * clearance;
    const visit = (x, z, size, level) => {
      const dx = Math.max(x - eye.x, 0, eye.x - x - size);
      const dz = Math.max(z - eye.z, 0, eye.z - z - size);
      const near2 = dx * dx + dz * dz + c2;
      const [lo, hi] = this.heightRange(x, z, size, level);
      const drop = (Math.hypot(dx, dz) + size) ** 2 / (2 * EARTH_RADIUS);
      box.min.set(x - eye.x, lo - eye.y - drop, z - eye.z);
      box.max.set(x + size - eye.x, hi - eye.y, z + size - eye.z);
      if (!frustum.intersectsBox(box)) return;
      const finer = REACH * 2 ** (level - 1);
      // Split the last metre cells twice more underfoot so the mesh
      // follows narrow gravel shelves and the water cuts a ragged shore.
      if (level > MIN_LEVEL && near2 < finer * finer && (level > 0 || this.creeks?.[size].has(patchKey(x, z, size)))) {
        const half = size / 2;
        // Nearest first, so the depth test rejects hidden ground early.
        const right = eye.x > x + half ? 1 : 0;
        const down = eye.z > z + half ? 1 : 0;
        for (const [i, j] of [[right, down], [1 - right, down], [right, 1 - down], [1 - right, 1 - down]]) visit(x + i * half, z + j * half, half, level - 1);
      } else if (count < 2048) {
        // Distance already morphs the outer edge of each level. At a dry
        // boundary the adjacent parent never splits, even underfoot.
        let sx = -1, sz = -1;
        if (level < 0) {
          const parent = size * 2, neighbours = this.creeks[parent];
          if (!neighbours.has(patchKey(x - size, z, parent))) sx = 0;
          else if (!neighbours.has(patchKey(x + size, z, parent))) sx = 1;
          if (!neighbours.has(patchKey(x, z - size, parent))) sz = 0;
          else if (!neighbours.has(patchKey(x, z + size, parent))) sz = 1;
        }
        this.stitch.setXY(count, sx, sz);
        out.set([x, z, size, REACH * 2 ** level], 4 * count++);
      }
    };
    visit(-131072, -131072, 262144, DEPTH);
    for (const attribute of [this.nodes, this.stitch]) {
      attribute.clearUpdateRanges();
      attribute.addUpdateRange(0, attribute.itemSize * count);
      attribute.needsUpdate = true;
    }
    this.object.geometry.instanceCount = count;
    return count;
  }
}

// Places a patch vertex, sliding it onto the coarser grid before the patch
// hands over to the next level so there are no seams or pops. Finer patches can
// reach 0.865 of the way out, and must find these vertices where they left them.
export const PATCH_GLSL = /* glsl */ `
in vec3 position;
in vec4 node; // x, z, size, reach
in vec2 stitch; // edge to join to the coarser grid per axis: 0, 1 or neither (-1)
uniform float uClearance;
float eyeDistance(vec2 xz) { return length(vec3(xz - uCamera.xz, uClearance)); }
vec2 patchVertex(float patchCells) {
  vec2 g = position.xy * patchCells;
  float morph = smoothstep(0.87, 1.0, eyeDistance(node.xy + position.xy * node.z) / node.w);
  if (position.x == stitch.x || position.y == stitch.y) morph = 1.0;
  g -= fract(g * 0.5) * 2.0 * morph;
  return node.xy + g * node.z / patchCells;
}
`;
