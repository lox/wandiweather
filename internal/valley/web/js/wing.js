// A ram-air wing, its lines and the pilot, all in metres from the seat.
// The pilot looks down -Z. The flight moves and banks the whole assembly.
import { HEADER, THREE, settled, uniform } from './gpu.js';
import { CAMERA_GLSL, LIGHT_GLSL, pick } from './frame.js';
import { Place, cloth, paint } from './joinery.js';
import { MATERIAL, Solid } from './solid.js';

const CELLS = 18; // per half of the wing
const CORAL = cloth(0.94, 0.055, 0.022);
const INK = paint(0.016, 0.024, 0.04);
const CREAM = paint(0.86, 0.84, 0.75);

// s runs from tip to tip (-1 to 1), t from nose to trailing edge. Air
// rounds the nose and pushes the two skins apart between stitched ribs.
function section(s, t, side) {
  const angle = 0.96 * s;
  const chord = 2.8 * Math.sqrt(1 - 0.97 * s * s);
  const billow = Math.abs(Math.sin(Math.PI * CELLS * s));
  const half = (0.16 + 0.025 * billow) * Math.sqrt(t) * (1 - t) * Math.min(1, CELLS * (1 - Math.abs(s)));
  const rise = chord * (0.047 * Math.sin(Math.PI * t) + 0.018 * t + side * half);
  return [(6.7 + rise) * Math.sin(angle), 0.65 + (6.25 + rise) * Math.cos(angle), 0.4 * s * s + chord * (t - 0.4)];
}

function canopy(m, distant) {
  // Share normals inside a cell, but keep a crease at each rib and at
  // the trailing edge. Sample tightly around the curved leading edge.
  const steps = distant ? 4 : 12, slices = distant ? 1 : 4;
  for (let cell = -CELLS; cell < CELLS; cell++) {
    for (const side of [1, -1]) {
      for (let i = 0; i <= slices; i++) {
        const s = (cell + i / slices) / CELLS;
        for (let j = 0; j <= steps; j++) {
          const t = (j / steps) ** 2;
          const k = m.vertex(section(s, t, side), [0, 0, 0], 1, [s, t], CORAL);
          if (!i || !j) continue;
          const a = k - steps - 2;
          if (side > 0) m.index.push(a, a + 1, k, a, k, k - 1);
          else m.index.push(a, k, a + 1, a, k - 1, k);
        }
      }
    }
  }
}

function pilot(p) {
  const jacket = paint(0.026, 0.33, 0.39);
  const pack = paint(0.036, 0.054, 0.093);
  const gold = paint(0.96, 0.46, 0.02);
  // The reserve pack wraps under the seat. The shoulders lean back into it.
  p.tube([[0, 0.43, 0.26, 0.1], [0, 0.14, 0.25, 0.25], [0, -0.08, 0.05, 0.24], [0, -0.06, -0.3, 0.17]], 0.2, pack, 14);
  p.tube([[0, 0.02, 0], [0, 0.43, 0.1, 0.21], [0, 0.57, 0.1, 0.12]], 0.18, jacket, 12);
  p.turned(0, 0.04, [[0.02, 0.52], [0.14, 0.58], [0.16, 0.71], [0.13, 0.8], [0.06, 0.84], [0.001, 0.85]], CREAM);
  p.tube([[0, 0.62, -0.03], [0, 0.71, -0.045]], 0.13, INK);
  for (const d of [-1, 1]) {
    p.tube([[d * 0.1, 0, 0, 0.12], [d * 0.12, 0.03, -0.43, 0.1], [d * 0.12, -0.37, -0.61]], 0.073, INK);
    p.tube([[d * 0.12, -0.38, -0.57], [d * 0.12, -0.38, -0.8]], 0.08, pack);
    const hand = [d * 0.44, 0.63, -0.19];
    p.tube([[d * 0.13, 0.44, 0.07, 0.1], [d * 0.39, 0.32, -0.03], hand], 0.07, jacket);
    p.tube([hand, [d * 0.44, 0.71, -0.19]], 0.063, INK);
    p.tube([[d * 0.19, 0.42, 0.2], [d * 0.09, 0.18, 0.47], [d * 0.02, 0.02, 0.43]], 0.024, gold);

    // The lines fork above the risers. Attach to the underside at a rib.
    const riser = [d * 0.35, 1.1, -0.18];
    p.tube([[d * 0.21, 0, -0.18], riser], 0.023, INK);
    for (const t of [0.14, 0.63]) {
      for (const rib of [3, 9, 15]) {
        const knot = section(d * rib / CELLS, t, -1).map((v, k) => 0.62 * v + 0.38 * riser[k]);
        p.tube([riser, knot], 0.015, INK, 4);
        for (const j of [rib - 2, rib, rib + 2]) p.tube([knot, section(d * j / CELLS, t, -1)], 0.011, INK, 4);
      }
    }
    p.tube([hand, section(d * 13 / CELLS, 1, -1)], 0.011, gold, 4);
  }
}

const VERTEX = /* glsl */ `${HEADER}${CAMERA_GLSL}
uniform mat4 modelMatrix;
in vec3 position, normal; in vec4 tint, uv;
out vec3 vNormal; out vec4 vTint; out vec2 vUv;
void main() {
  vNormal = mat3(modelMatrix) * normal;
  vTint = vec4(tint.rgb * tint.rgb, tint.a * 255.0);
  vUv = uv.xy;
  gl_Position = uViewProj * vec4(fromCamera((modelMatrix * vec4(position, 1.0)).xyz), 1.0);
}`;

const FRAGMENT = /* glsl */ `${HEADER}${LIGHT_GLSL}
in vec3 vNormal; in vec4 vTint; in vec2 vUv;
uniform vec3 uCanopyColour;
uniform float uTag;
out vec4 o;
void main() {
  vec3 n = normalize(vNormal), albedo = vTint.rgb;
  float sun = dot(n, uSunDir);
  vec3 sky = skyLight(n), direct = uSunLight * max(sun, 0.0) / PI;
  if (abs(vTint.a - ${MATERIAL.cloth}.0) < 0.5) {
    float span = abs(vUv.x), sweep = vUv.y - 0.97 * (1.0 - span * span);
    float edge = max(0.008, fwidth(sweep) * 0.5);
    albedo = mix(uCanopyColour, vec3(1.0, 0.47, 0.018), smoothstep(-0.28, 0.05, sweep));
    albedo = mix(albedo, vec3(0.95, 0.9, 0.78), smoothstep(0.06 - edge, 0.06 + edge, sweep));
    albedo = mix(albedo, vec3(0.014, 0.032, 0.064), smoothstep(0.18 - edge, 0.18 + edge, sweep));
    float seam = abs(fract(span * ${CELLS}.0) - 0.5);
    albedo *= 1.0 - 0.21 * smoothstep(0.31, 0.5, seam);
    sky += 0.4 * skyLight(-n);
    direct += 0.4 * uSunLight * max(-sun, 0.0) / PI;
  }
  o = vec4(albedo * (sky + direct), uTag);
}`;

function geometry(distant) {
  const m = new Solid();
  canopy(m, distant);
  pilot(new Place({ coarse: m }, [0, 0, 0], Math.PI));
  const { position, uv, tint, index } = m.arrays();
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(position, 3));
  g.setAttribute('uv', new THREE.BufferAttribute(uv, 4));
  g.setAttribute('tint', new THREE.BufferAttribute(tint, 4, true));
  g.setIndex(new THREE.BufferAttribute(index, 1));
  g.computeVertexNormals();
  g.computeBoundingSphere();
  return settled(g);
}

// Only the visitor's wing is tracked in post.js. Other pilots share a
// lighter mesh and use different canopy colours.
export function wing(colour, shape = geometry(Boolean(colour))) {
  const material = new THREE.RawShaderMaterial({
    glslVersion: THREE.GLSL3, side: THREE.DoubleSide, vertexShader: VERTEX, fragmentShader: FRAGMENT,
    uniforms: {
      ...pick('uViewProj', 'uCamera', 'uSunDir', 'uSunLight', 'uSH'),
      uCanopyColour: uniform(colour ?? CORAL.colour), uTag: uniform(colour ? 3 : 2),
    },
  });
  return new THREE.Mesh(shape, material);
}
