// Rising orange arcs trace thermal cores. Ridge lift stays amber and
// close to the slope. The wing and terrain occlude both in the scene.
import { HEADER, THREE, unbounded, uniform } from './gpu.js';
import { CAMERA_GLSL, LIGHT_GLSL, NOISE_GLSL, pick } from './frame.js';
import { lift, ridgeLift, TRIM_SINK } from './paraglider.js';
import { thermalRadius } from './thermals.js';
import { windAt } from './wind.js';

const RANGE = 1950;
const SECTION = 90;
const LIMIT = 512;

const VERTEX = /* glsl */ `${HEADER}${CAMERA_GLSL}${LIGHT_GLSL}
in vec3 position;
uniform int uThermalCount;
in vec4 core; // centre in the moving air, vertical speed
in vec4 shape; // horizontal drift per metre up, half width and half height
out vec3 vLight;
out vec2 vLocal;
out vec2 vFlow;
out float vOpacity;
void main() {
  vec3 axis = vec3(shape.x, 1.0, shape.y);
  vec3 r = fromCamera(core.xyz);
  vec3 across = cross(r, axis);
  vec3 side = across / max(length(across), 0.001);
  vec3 p = r + axis * position.y * shape.w + side * position.x * shape.z;
  gl_Position = uViewProj * vec4(p, 1.0);
  vLocal = position.xy;
  // Same phase at every height in one column, even as the wind leans it.
  vec2 origin = core.xz - shape.xy * core.y;
  vFlow = vec2(dot(origin, vec2(0.032, 0.047)), core.y + position.y * shape.w);
  // Clear the whole column as we enter its centre, including overhead.
  float toAxis = length(across) / length(axis);
  float fade = smoothstep(25.0, 125.0, toAxis) * (1.0 - smoothstep(900.0, ${RANGE}.0, length(r)));
  vOpacity = fade * smoothstep(${TRIM_SINK}, 3.5, core.w);
  vec3 light = skyLight(vec3(0.0, 1.0, 0.0)) + uSunLight * max(0.0, uSunDir.y) / PI;
  vec3 tint = gl_InstanceID < uThermalCount ? vec3(1.0, 0.245, 0.035) : vec3(1.0, 0.49, 0.105);
  vLight = tint * dot(light, vec3(0.3, 0.6, 0.1));
}`;

const FRAGMENT = /* glsl */ `${HEADER}${NOISE_GLSL}
in vec3 vLight;
in vec2 vLocal;
in vec2 vFlow;
in float vOpacity;
uniform float uTime;
out vec4 o;
void main() {
  float y = (vFlow.y - uTime * 4.5) * 0.012;
  float bend = valueNoise(vec2(vFlow.x, y * 0.7)) - 0.5;
  float x = vLocal.x + 0.32 * bend;
  vec2 uv = vec2(vFlow.x + x * 4.0, y);
  float curl = valueNoise(uv) * 0.65 + valueNoise(uv * vec2(3.1, 1.7)) * 0.35;
  float veil = 1.0 - smoothstep(0.0, 0.82, abs(x));
  float edge = 1.0 - smoothstep(0.0, 1.0, abs(vLocal.y));
  float a = vOpacity * veil * edge * (0.014 + 0.085 * smoothstep(0.32, 0.82, curl));
  o = vec4(vLight * a, a);
}`;

// Two open, tapered curves per section. Their centres travel up the same
// wind-tilted axis as the wing. The pitch keeps them readable edge-on.
const TRAIL_VERTEX = /* glsl */ `${HEADER}${CAMERA_GLSL}
in vec3 position;
in vec4 core, shape;
uniform float uTime;
uniform vec2 uResolution;
out vec2 vStrip;
out float vOpacity;
void main() {
  float t = position.x, lane = position.z;
  float seed = dot(core.xyz, vec3(0.007, 0.013, 0.005));
  float age = fract(uTime * 0.033 + seed + lane * 0.5);
  float a = uTime * 0.24 + seed * 5.0 + lane * PI + 2.6 * t;
  float rise = shape.w * (1.5 * (age - 0.5) + 0.5 * (t - 0.5));
  float strength = smoothstep(${TRIM_SINK}, 3.2, core.w);
  float radius = shape.z * mix(0.17, 0.27, strength);
  vec3 axis = vec3(shape.x, 1.0, shape.y);
  vec3 radial = vec3(cos(a), 0.0, sin(a)) * radius;
  vec3 r = fromCamera(core.xyz);
  vec3 point = r + axis * rise + radial;
  vec3 tangent = axis * (0.5 * shape.w) + 2.6 * vec3(-radial.z, 0.0, radial.x);
  vec3 side = cross(point, tangent);
  // Keep a fine edge even when the column is a kilometre away.
  float width = max(0.52, length(point) * 3.2 / uResolution.y);
  point += side / max(0.001, length(side)) * position.y * width;
  gl_Position = uViewProj * vec4(point, 1.0);
  vStrip = position.xy;
  float toAxis = length(cross(r, axis)) / length(axis);
  float fade = smoothstep(8.0, 45.0, toAxis) * smoothstep(15.0, 70.0, length(point));
  fade *= 1.0 - smoothstep(1050.0, ${RANGE}.0, length(r));
  fade *= 1.0 - smoothstep(140.0, 390.0, abs(r.y));
  fade *= smoothstep(0.0, 0.24, age) * (1.0 - smoothstep(0.76, 1.0, age));
  vOpacity = fade * smoothstep(${TRIM_SINK}, 1.7, core.w) * mix(0.48, 0.94, strength);
}`;

const TRAIL_FRAGMENT = /* glsl */ `${HEADER}
in vec2 vStrip;
in float vOpacity;
out vec4 o;
void main() {
  float width = smoothstep(0.0, 0.62, vStrip.x) * (1.0 - smoothstep(0.85, 1.0, vStrip.x));
  float d = abs(vStrip.y);
  float line = 1.0 - smoothstep(0.0, 0.5 * width + 0.04, d);
  float glow = 1.0 - smoothstep(0.0, 1.0, d);
  float alpha = vOpacity * width * (line * 0.68 + glow * 0.32);
  vec3 colour = mix(vec3(0.26, 0.033, 0.002), vec3(1.6, 0.235, 0.012), line);
  o = vec4(colour * alpha, alpha);
}`;

function layer(g, vertexShader, fragmentShader, uniforms) {
  const material = new THREE.RawShaderMaterial({
    glslVersion: THREE.GLSL3, vertexShader, fragmentShader, uniforms,
    transparent: true, depthWrite: false, blending: THREE.CustomBlending,
    blendSrc: THREE.OneFactor, blendDst: THREE.OneMinusSrcAlphaFactor,
    // The scene alpha stores surface lighting and motion tags.
    blendSrcAlpha: THREE.ZeroFactor, blendDstAlpha: THREE.OneFactor,
  });
  const mesh = new THREE.Mesh(g, material);
  mesh.frustumCulled = false;
  return mesh;
}

function trails(sections) {
  const g = unbounded(new THREE.InstancedBufferGeometry());
  const vertices = [], indices = [];
  const steps = 24;
  for (let lane = 0; lane < 2; lane++) {
    for (let i = 0; i <= steps; i++) {
      const k = vertices.length / 3;
      vertices.push(i / steps, -1, lane, i / steps, 1, lane);
      if (i) indices.push(k - 2, k - 1, k, k - 1, k + 1, k);
    }
  }
  g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(vertices), 3));
  g.setIndex(indices);
  for (const name of ['core', 'shape']) g.setAttribute(name, sections.attributes[name]);
  return layer(g, TRAIL_VERTEX, TRAIL_FRAGMENT, pick('uViewProj', 'uCamera', 'uTime', 'uResolution'));
}

export class Updrafts {
  constructor() {
    const g = unbounded(new THREE.InstancedBufferGeometry());
    g.setAttribute('position', new THREE.BufferAttribute(new Float32Array([-1, -1, 0, 1, -1, 0, -1, 1, 0, 1, 1, 0]), 3));
    g.setIndex([0, 1, 2, 1, 3, 2]);
    this.buffer = new THREE.InstancedInterleavedBuffer(new Float32Array(8 * LIMIT), 8).setUsage(THREE.DynamicDrawUsage);
    g.setAttribute('core', new THREE.InterleavedBufferAttribute(this.buffer, 4, 0));
    g.setAttribute('shape', new THREE.InterleavedBufferAttribute(this.buffer, 4, 4));
    this.mesh = layer(g, VERTEX, FRAGMENT, {
      ...pick('uViewProj', 'uCamera', 'uTime', 'uSH', 'uSunDir', 'uSunLight'),
      uThermalCount: uniform(0),
    });
    this.trails = trails(g);
    this.mesh.add(this.trails);
    this.mesh.visible = false;
  }

  update(eye, air, dem) {
    const { mesh, buffer } = this;
    const { thermals } = air;
    let count = 0;
    const slope = [0, 0];
    const add = (x, y, z, speed, dx, dz, width, height) => {
      if (speed <= TRIM_SINK || count >= LIMIT) return;
      buffer.array.set([x, y, z, speed, dx, dz, width, height], count++ * 8);
    };
    for (const s of thermals?.sources ?? []) {
      if (s.strength <= TRIM_SINK) continue;
      for (let y = s.y + 70; y < thermals.base; y += SECTION) {
        const { x, z } = thermals.centre(s, y);
        if ((x - eye.x) ** 2 + (y - eye.y) ** 2 + (z - eye.z) ** 2 > RANGE ** 2) continue;
        const height = y - dem.at(x, z, slope);
        if (height <= 10) continue;
        const speed = lift({ x, y, z, height }, slope, air, dem);
        const h = y - s.y;
        add(x, y, z, speed, (x - s.x) / h, (z - s.z) / h, thermalRadius(h), Math.min(SECTION, h, height, thermals.base - y));
      }
    }
    // Both layers use the same instance buffer. Only its thermal prefix
    // gets spirals, even when a windless column is perfectly vertical.
    this.trails.geometry.instanceCount = count;
    this.trails.visible = count > 0;
    mesh.material.uniforms.uThermalCount.value = count;
    // Low, dispersed streaks where wind alone can sustain a wing.
    for (const s of thermals?.sites ?? []) {
      if ((s.x - eye.x) ** 2 + (s.y + 75 - eye.y) ** 2 + (s.z - eye.z) ** 2 > RANGE ** 2) continue;
      const y = dem.at(s.x, s.z, slope) + 75;
      const speed = ridgeLift(75, slope, windAt(s.x, s.z, 75, air));
      add(s.x, y, s.z, speed, 0, 0, 95, 75);
    }
    mesh.geometry.instanceCount = count;
    mesh.visible = count > 0;
    if (!count) return;
    buffer.clearUpdateRanges();
    buffer.addUpdateRange(0, count * 8);
    buffer.needsUpdate = true;
  }
}
