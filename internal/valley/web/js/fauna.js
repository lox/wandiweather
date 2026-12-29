// Reuse one batch for skin, one for fine features and one for wings and leaves.
import { HEADER, THREE, unbounded } from './gpu.js';
import { CAMERA_GLSL, LIGHT_GLSL, NOISE_GLSL, pick } from './frame.js';
import { SURFACE_GLSL, TREETOP_GLSL } from './ground.js';
import { MOB_GLSL, SHADOW_GLSL } from './shadows.js';

const VERTEX = /* glsl */ `${HEADER}${CAMERA_GLSL}
in vec3 position;
in vec4 start, finish, guide;
in float taper, surface;
out vec3 vWorld, vNormal, vLocal;
flat out float vSurface;
flat out vec3 vTint;

void main() {
  vec3 a = start.xyz, b = finish.xyz, c = guide.xyz;
  vSurface = surface;
  #ifdef SHEET
    vWorld = position.x * a + position.y * b + position.z * c;
    vLocal = vWorld - a;
    vNormal = cross(b - a, c - a);
  #else
    float radius = length(b - a) * 0.5;
    vec3 axis = (b - a) / (2.0 * radius);
    // A vertical shin has no preferred roll. Pick a perpendicular axis.
    vec3 side = cross(axis, c);
    if (dot(side, side) < 1e-7) side = cross(axis, abs(axis.x) < 0.9 ? vec3(1,0,0) : vec3(0,0,1));
    side = normalize(side);
    mat3 basis = mat3(side, cross(side, axis), axis);
    vec3 size = vec3(start.w, finish.w, radius);
    float scale = 1.0 - taper * position.z;
    vLocal = size * vec3(position.xy * scale, position.z);
    vWorld = (a + b) * 0.5 + basis * vLocal;
    // Normal of the tapered ellipsoid, including the changing cross section.
    vec3 n = vec3(position.xy, position.z * scale + taper * dot(position.xy, position.xy));
    vNormal = normalize(basis * (n / size));
  #endif
  uint tint = uint(guide.w);
  vec3 srgb = vec3(tint >> 16, (tint >> 8) & 255u, tint & 255u) / 255.0;
  vTint = pow(srgb, vec3(2.2));
  gl_Position = uViewProj * vec4(fromCamera(vWorld), 1.0);
}`;

const FRAGMENT = /* glsl */ `${HEADER}${NOISE_GLSL}${LIGHT_GLSL}${SURFACE_GLSL}${TREETOP_GLSL}${SHADOW_GLSL}
in vec3 vWorld, vNormal, vLocal;
flat in float vSurface;
#ifdef SKIN
  ${MOB_GLSL}
  in vec3 vTint;
#else
  flat in vec3 vTint;
#endif
uniform vec3 uCamera;
uniform float uFrame, uWet;
#ifdef PELT
  flat in float vLayer;
#endif
out vec4 o;
void main() {
  vec3 n = normalize(vNormal), view = normalize(uCamera - vWorld);
  // A thin wing is lit on either face. Keep the outward normal of a
  // closed coat even at the grazing angle to avoid bright pinpricks.
  #ifdef SHEET
    if (dot(n, view) < 0.0) n = -n;
  #endif
  float eye = distance(uCamera, vWorld);
  #ifdef PELT
    // Each hair keeps the same root through all five layers. The darker,
    // denser undercoat gives way to sparse pale tips in raking light.
    vec3 fibre = vLocal * (abs(vSurface) == 3.0 ? 2.8 : 1.0);
    float flow = valueNoise(fibre.xy * 53.0 + fibre.z * 16.0) - 0.5;
    // Blend two directions around each section so roots never stretch
    // into parallel lines along the curved edge of a thigh or breast.
    float acrossX = smoothstep(0.22, 0.8, abs(fibre.y) / max(0.0001, length(fibre.xy)));
    float strand = mix(valueNoise(vec2(fibre.y - flow * 0.006, fibre.z) * vec2(386.0, 208.0)),
                       valueNoise(vec2(fibre.x + flow * 0.007, fibre.z) * vec2(423.0, 217.0)), acrossX);
    if (dot(n, view) < -0.03 || strand < 0.34 + vLayer * 0.53) discard;
  #endif
  float cloud = cloudSun(vWorld), sun = ridgeSun(vWorld.xz, 0.4) * cloud;
  vec3 bounce = bounceAt(vWorld.xz, cloud, uWet);
  if (sun > 0.001) sun *= nearSun(vWorld, n, eye, dither(gl_FragCoord.xy, uFrame));
  #ifdef SKIN
    // Cast the chin onto the bib and the forearms onto the belly. Bias
    // across the 20 m mob map on grazing faces to avoid striping the coat.
    if (vSurface == 2.0 && sun > 0.001 && uMobStrength > 0.0) {
      float nl = saturate(dot(n, uSunDir));
      float texel = 20.0 / float(textureSize(uMobDepth, 0).x);
      float bias = 0.8 * texel * sqrt(1.0 - nl * nl);
      sun *= 1.0 - (0.35 + 0.58 * smoothstep(0.0, 0.5, nl)) * mobShade(vWorld + n * bias);
    }
  #endif
  float open = 1.0 - 0.48 * smoothstep(3.0, 15.0, treetop(vWorld.xz, 1.0));
  // Backlight through thin feathers, leaves and insect wings.
  vec3 extra = vec3(0.0);
  #ifdef SHEET
    extra = vTint * uSunLight * sun * max(-dot(n, uSunDir), 0.0) * (0.27 / PI);
  #endif
  vec3 coat = vTint;
  if (vSurface != 0.0) {
    // The two cross-section coordinates go around the animal, and the
    // third follows the spine. Vary guard hairs and underfur separately.
    bool fur = abs(vSurface) == 2.0;
    vec3 p = vLocal * (fur ? 1.0 : 2.3);
    float pixel = max(length(dFdx(p)), length(dFdy(p)));
    float coarse = valueNoise(vec2(p.x + p.z * 0.6, p.y + p.z) * 28.0) - 0.5;
    vec2 across = p.xy + vec2(0.004, 0.002) * coarse;
    float wave = valueNoise(vec2(across.x + across.y, p.z) * vec2(62.0, 29.0)) - 0.5;
    float hairs = valueNoise(vec2(across.x - 0.43 * across.y + 0.0014 * wave, p.z) * vec2(490.0, 86.0)) - 0.5;
    float flecks = valueNoise(vec2(across.y + 0.52 * across.x - 0.002 * wave, p.z) * vec2(775.0, 172.0)) - 0.5;
    coat *= 1.0 + (0.16 * coarse + 0.13 * wave) * (1.0 - smoothstep(0.009, 0.022, pixel))
      + 0.68 * hairs * (1.0 - smoothstep(0.002, 0.011, pixel))
      + 0.79 * flecks * (1.0 - smoothstep(0.001, 0.007, pixel));
    open *= mix(fur ? 0.32 : 0.56, 1.0, smoothstep(-0.55, 0.75, n.y));
    if (abs(vSurface) == 3.0) {
      // Soft bundles split into individual strands as they reach the tip.
      float arc = dot(across, vec2(0.54, 0.87)) + 0.006 * wave;
      float barbs = valueNoise(vec2(arc * 345.0, p.z * 35.0));
      coat *= 1.0 + (barbs - 0.5) * 0.87 * (1.0 - smoothstep(0.002, 0.008, pixel));
      // Short, translucent feather tips pick up the low sun.
      float rim = pow(1.0 - saturate(dot(n, view)), 2.4);
      extra += rim * sqrt(coat) * (0.05 * skyLight(n, bounce) + 0.26 * sun * uSunLight * max(0.0, dot(n, uSunDir) + 0.58));
      #ifdef PELT
        coat *= 0.83 + 0.48 * vLayer + 0.27 * flow;
      #endif
    }
    if (fur) {
      // Warm guard hairs catch a fine rim of low sunlight.
      coat *= vec3(0.72, 0.535, 0.398);
      #ifdef PELT
        coat *= 0.73 + 0.84 * vLayer + 0.3 * flow;
      #endif
      float rim = pow(1.0 - saturate(dot(n, view)), 3.0);
      extra += rim * sqrt(coat) * (0.04 * skyLight(n, bounce) + 0.21 * sun * uSunLight * max(0.0, dot(n, uSunDir) + 0.42));
    }
  }

  o = lightSurface(coat * (1.0 - 0.18 * uWet), n, view, sun, open, abs(vSurface) == 2.0 ? 0.0 : 0.06, uWet * 0.28, bounce, extra);
  if (vSurface < 0.0 || vSurface == 2.0) o.a = 3.0; // favour the current pose in temporal filtering, as for eagles
}`;

// Latitude rings between two tips, shared by every limb.
function oval() {
  const points = [0, 0, -1], indices = [];
  const sides = 11, rings = 7, top = 1 + sides * rings;
  for (let i = 0; i < rings; i++) {
    const a = Math.PI * ((i + 1) / (rings + 1) - 0.5);
    for (let j = 0; j < sides; j++) {
      const b = j * Math.PI * 2 / sides;
      points.push(Math.cos(a) * Math.cos(b), Math.cos(a) * Math.sin(b), Math.sin(a));
      const k = 1 + i * sides + j, next = 1 + i * sides + (j + 1) % sides;
      if (!i) indices.push(0, next, k);
      else indices.push(k - sides, next - sides, k, k, next - sides, next);
      if (i === rings - 1) indices.push(k, next, top);
    }
  }
  points.push(0, 0, 1);
  return { points, indices };
}

const UP = [0, 1, 0];
class Parts {
  constructor(scene, uniforms, sheet) {
    const { points, indices } = sheet ? { points: [1,0,0, 0,1,0, 0,0,1], indices: [0,1,2] } : oval();
    const g = unbounded(new THREE.InstancedBufferGeometry());
    g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(points), 3));
    g.setIndex(new THREE.BufferAttribute(new Uint16Array(indices), 1));
    // More than the maximum nearby mob, flock and insects combined.
    const b = this.buffer = new THREE.InstancedInterleavedBuffer(new Float32Array(1024 * 14), 14);
    b.setUsage(THREE.DynamicDrawUsage);
    for (const [name, size, offset] of [['start', 4, 0], ['finish', 4, 4], ['guide', 4, 8], ['taper', 1, 12], ['surface', 1, 13]]) {
      g.setAttribute(name, new THREE.InterleavedBufferAttribute(b, size, offset));
    }
    const material = new THREE.RawShaderMaterial({
      glslVersion: THREE.GLSL3, defines: sheet ? { SHEET: 1 } : {}, side: THREE.DoubleSide,
      uniforms, vertexShader: VERTEX, fragmentShader: FRAGMENT,
    });
    const mesh = this.mesh = new THREE.Mesh(g, material);
    mesh.name = sheet ? 'Wildlife wings and leaves' : 'Wildlife';
    mesh.frustumCulled = mesh.visible = false;
    scene.add(mesh);
    this.used = 0;
  }

  add(a, b, c, w, h, colour, taper, surface) {
    const { array, stride } = this.buffer;
    const i = this.used;
    if (i >= array.length) return;
    array.set(a, i);
    array[i + 3] = w;
    array.set(b, i + 4);
    array[i + 7] = h;
    array.set(c, i + 8);
    array[i + 11] = colour;
    array[i + 12] = taper;
    array[i + 13] = surface;
    this.used += stride;
  }

  flush() {
    const { mesh, buffer, used } = this;
    mesh.visible = used > 0;
    mesh.geometry.instanceCount = used / buffer.stride;
    if (!used) return;
    buffer.clearUpdateRanges();
    buffer.addUpdateRange(0, used);
    buffer.needsUpdate = true;
    this.used = 0;
  }
}

// Swept cross-sections let the outline and normals follow the entire back
// or limb as it flexes. The first and last rings have a cap at their centre.
const SKIN = /* glsl */ `${HEADER}${CAMERA_GLSL}
in vec3 position, normal, fibres, sweep;
in vec4 coat;
#ifdef PELT
  flat out float vLayer;
#endif
out vec3 vWorld, vNormal, vLocal, vTint;
flat out float vSurface;
void main() {
  vWorld = position;
  #ifdef PELT
    vLayer = float(gl_InstanceID + 1) * 0.2;
    // Clip smooth surfaces between feathered sections of the shared mesh.
    if (abs(coat.a) < 2.0) { gl_Position = vec4(2.0, 2.0, 2.0, 1.0); return; }
    bool down = abs(coat.a) == 3.0;
    float lengthM = down ? 0.0019 : mix(0.001, 0.012, smoothstep(0.041, 0.105, length(fibres.xy)));
    float eye = distance(uCamera, position);
    float fade = 1.0 - (down ? smoothstep(4.0, 5.8, eye) : smoothstep(12.0, 27.0, eye));
    vec3 offset = down ? normal * lengthM + sweep : (normal - vec3(0.0, 0.29, 0.0)) * lengthM;
    vWorld += offset * (vLayer * fade);
  #endif
  vNormal = normal;
  vTint = coat.rgb;
  vSurface = coat.a;
  vLocal = fibres;
  gl_Position = uViewProj * vec4(fromCamera(vWorld), 1.0);
}`;

const circles = new Map();
function circle(sides) {
  if (!circles.has(sides)) {
    circles.set(sides, Array.from({ length: sides }, (_, i) => {
      const a = 2 * Math.PI * i / sides;
      return [Math.cos(a), Math.sin(a)];
    }));
  }
  return circles.get(sides);
}

const channel = (a, b, shift, t) => {
  const lo = (a >> shift) & 255, hi = (b >> shift) & 255;
  const v = (lo + t * (hi - lo)) / 255;
  return v * v;
};

class Skin {
  constructor(scene, uniforms) {
    const g = unbounded(new THREE.BufferGeometry());
    const limit = 32768;
    const b = this.vertices = new THREE.InterleavedBuffer(new Float32Array(limit * 16), 16);
    b.setUsage(THREE.DynamicDrawUsage);
    for (const [name, size, offset] of [['position', 3, 0], ['normal', 3, 3], ['fibres', 3, 6], ['coat', 4, 9], ['sweep', 3, 13]]) {
      g.setAttribute(name, new THREE.InterleavedBufferAttribute(b, size, offset));
    }
    g.setIndex(new THREE.BufferAttribute(new Uint16Array(limit * 6), 1).setUsage(THREE.DynamicDrawUsage));
    const material = new THREE.RawShaderMaterial({
      glslVersion: THREE.GLSL3, defines: { SKIN: 1 }, side: THREE.DoubleSide,
      uniforms, vertexShader: SKIN, fragmentShader: FRAGMENT,
    });
    const mesh = this.mesh = new THREE.Mesh(g, material);
    mesh.name = 'Wildlife skin';
    mesh.frustumCulled = mesh.visible = false;
    scene.add(mesh);
    this.count = this.used = 0;
  }

  loft(rings, sides, surface) {
    const { array: v, stride } = this.vertices;
    const { array: idx } = this.mesh.geometry.index;
    const first = this.used, last = first + (rings.length - 1) * sides;
    const cap = last + sides;
    if (cap + 2 > this.vertices.count) return;
    const angles = circle(sides);
    const crown = rings[0][6]?.crown;

    // Fixed material coordinates follow each ring and don't swim on turns.
    const radius = Math.hypot(...rings[Math.floor(rings.length / 2)][1]);
    for (let k = 0; k < rings.length; k++) {
      const [p, w, h, back, belly = back, ao = 1, detail] = rings[k];
      const cup = detail?.cup ?? 0;
      const row = first + k * sides;
      for (let j = 0; j < sides; j++) {
        const [c, s] = angles[j];
        const offset = (row + j) * stride;
        // Raise both edges of a pinna, keeping the centre thickness.
        const depth = s + cup * c * c;
        for (let i = 0; i < 3; i++) v[offset + i] = p[i] + c * w[i] + depth * h[i];
        v[offset + 6] = radius * c;
        // Horizontal skull sections run across the plumage. Swap the
        // coordinates to lay the vanes along the beak-to-nape direction.
        v[offset + 7] = crown ? k * radius * 0.25 : radius * s;
        v[offset + 8] = crown ? radius * s : k * radius * (detail?.sweep ? 0.31 : 0.69);
        const sweep = detail?.sweep;
        if (sweep) {
          // The bib hangs at the front and tucks under the mantle above.
          const fall = crown ? 1 + 0.23 * Math.sin(j * 2.4 + k) : Math.max(0, -s);
          for (let i = 0; i < 3; i++) v[offset + 13 + i] = fall * sweep[i];
        }
        const tint = detail?.tints?.[j];
        const t = Math.min(1, Math.max(0, -s * 1.35 - 0.1));
        v[offset + 9] = ao * channel(tint ?? back, tint ?? belly, 16, t);
        v[offset + 10] = ao * channel(tint ?? back, tint ?? belly, 8, t);
        v[offset + 11] = ao * channel(tint ?? back, tint ?? belly, 0, t);
        v[offset + 12] = surface;
        const a = row + j, b = row + (j + 1) % sides;
        const i = this.count;
        idx[i] = a;
        idx[i + 1] = b;
        idx[i + 2] = k ? a - sides : cap;
        idx[i + 3] = k ? b : b + last - first;
        idx[i + 4] = k ? b - sides : a + last - first;
        idx[i + 5] = k ? a - sides : cap + 1;
        this.count += 6;
      }
    }
    // Central differences in the two directions of the skin. Flip the
    // resulting normal for mirrored limbs. A vanishing tip uses its axis.
    for (let row = first; row <= last; row += sides) {
      const centre = rings[(row - first) / sides][0];
      for (let j = 0; j < sides; j++) {
        const i = (row + j) * stride;
        const a = (row + (j + sides - 1) % sides) * stride, b = (row + (j + 1) % sides) * stride;
        const u = (Math.max(first, row - sides) + j) * stride, t = (Math.min(last, row + sides) + j) * stride;
        const dx = v[b] - v[a], dy = v[b + 1] - v[a + 1], dz = v[b + 2] - v[a + 2];
        const ex = v[t] - v[u], ey = v[t + 1] - v[u + 1], ez = v[t + 2] - v[u + 2];
        let x = dy * ez - dz * ey, y = dz * ex - dx * ez, z = dx * ey - dy * ex;
        if (x === 0 && y === 0 && z === 0) {
          x = ex; y = ey; z = ez;
          if (!x && !y && !z) y = 1;
        }
        const outward = x * (v[i] - centre[0]) + y * (v[i + 1] - centre[1]) + z * (v[i + 2] - centre[2]);
        const scale = (outward < 0 ? -1 : 1) / Math.sqrt(x * x + y * y + z * z);
        v[i + 3] = x * scale;
        v[i + 4] = y * scale;
        v[i + 5] = z * scale;
      }
    }
    for (let end = 0; end < 2; end++) {
      const i = (cap + end) * stride;
      const p = rings.at(end ? -1 : 0)[0], q = rings.at(end ? -2 : 1)[0];
      const from = (end ? last : first) * stride;
      v.copyWithin(i, from, from + stride);
      v.set(p, i);
      const x = p[0] - q[0], y = p[1] - q[1], z = p[2] - q[2];
      const length = Math.hypot(x, y, z);
      if (length) {
        v[i + 3] = x / length;
        v[i + 4] = y / length;
        v[i + 5] = z / length;
      }
    }
    this.used = cap + 2;
  }

  flush() {
    this.mesh.geometry.setDrawRange(0, this.count);
    this.mesh.visible = this.count > 0;
    if (!this.count) return;
    for (const [buffer, count] of [[this.vertices, this.used * this.vertices.stride], [this.mesh.geometry.index, this.count]]) {
      buffer.clearUpdateRanges();
      buffer.addUpdateRange(0, count);
      buffer.needsUpdate = true;
    }
    this.count = this.used = 0;
  }
}

export class FaunaBatch {
  constructor(scene, shared) {
    const uniforms = { ...shared, ...pick('uCamera', 'uViewProj', 'uSunLight', 'uSunDir', 'uSH', 'uFrame', 'uWet') };
    this.bodies = new Parts(scene, uniforms, false);
    this.sheets = new Parts(scene, uniforms, true);
    this.skin = new Skin(scene, uniforms);
    // Reuse the animal's vertex and index buffers, including their dynamic
    // updates. A single instanced draw adds the outer hairs in close views.
    const g = unbounded(new THREE.InstancedBufferGeometry());
    const skin = this.skin.mesh.geometry;
    for (const [name, attribute] of Object.entries(skin.attributes)) g.setAttribute(name, attribute);
    g.setIndex(skin.index);
    g.instanceCount = 5;
    const pelt = this.pelt = new THREE.Mesh(g, new THREE.RawShaderMaterial({
      glslVersion: THREE.GLSL3, defines: { SKIN: 1, PELT: 1 }, side: THREE.DoubleSide,
      uniforms, vertexShader: SKIN, fragmentShader: FRAGMENT,
    }));
    pelt.name = 'Wildlife fur';
    pelt.frustumCulled = pelt.visible = false;
    scene.add(pelt);
    this.kangarooCount = 0;
    this.surface = 0;
    this.downStart = Infinity;
    this.downEnd = 0;
  }

  // Check a whole animal before appending any of its parts.
  fits(vertices, ovals, triangles) {
    const { skin, bodies, sheets } = this;
    return skin.used + vertices <= skin.vertices.count
      && bodies.used + ovals * bodies.buffer.stride <= bodies.buffer.array.length
      && sheets.used + triangles * sheets.buffer.stride <= sheets.buffer.array.length;
  }

  // Each section gives a centre, two radius vectors, the upper and
  // lower coat colours, and the amount of light reaching the fold.
  loft(rings, sides = 12) {
    // A short nap on the crown and breast. Share the five shell layers
    // with nearby kangaroos, keeping the face, bill and flight feathers bare.
    const down = rings[0][6]?.feathers;
    if (down) this.downStart = Math.min(this.downStart, this.skin.count);
    this.skin.loft(rings, sides, down ? 3 * this.surface : this.surface);
    if (down) this.downEnd = this.skin.count;
  }

  // Tips, radii across and up, sRGB, direction of up, narrowing towards b.
  oval(a, b, w, h, colour, up = UP, taper = 0) {
    if (w <= 0 || h <= 0 || (Math.fround(a[0]) === Math.fround(b[0]) && Math.fround(a[1]) === Math.fround(b[1])
      && Math.fround(a[2]) === Math.fround(b[2]))) return;
    this.bodies.add(a, b, up, w, h, colour, taper, this.surface);
  }

  tri(a, b, c, colour) {
    this.sheets.add(a, b, c, 0, 0, colour, 0, this.surface);
  }

  flush(nearby = false) {
    const fur = nearby ? this.kangarooCount : 0;
    const start = !fur && this.downEnd ? this.downStart : 0;
    const count = Math.max(fur, this.downEnd) - start;
    this.pelt.visible = count > 0;
    this.pelt.geometry.setDrawRange(start, count);
    this.downStart = Infinity;
    this.downEnd = 0;
    this.bodies.flush();
    this.sheets.flush();
    this.skin.flush();
  }
}
