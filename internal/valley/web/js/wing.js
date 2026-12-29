// A ram-air wing, its lines and the pilot, all in metres from the seat.
// The pilot looks down -Z. The mesh follows the suspension lines.
import { HEADER, THREE, settled, uniform, vec2, vec3, vec4 } from './gpu.js';
import { CAMERA_GLSL, LIGHT_GLSL, pick } from './frame.js';
import { clamp, lerp, smoothstep } from './maths.js';
import { STEP_LENGTH } from './paraglider.js';
import { Place, cloth, paint as trim } from './joinery.js';
import { MATERIAL, Solid } from './solid.js';

const CELLS = 18; // per half of the wing
const CORAL = cloth(0.94, 0.055, 0.022);
// UV.zw store metres of travel under each brake. Start the pilot and
// lines stationary, then bind just the hands, elbows and control lines.
const paint = (r, g, b) => trim(r, g, b, { span: [0, 0] });
const INK = paint(0.016, 0.024, 0.04);
const CREAM = paint(0.86, 0.84, 0.75);

const chord = s => 2.8 * Math.sqrt(1 - 0.97 * s * s);

// s runs from tip to tip (-1 to 1), t from nose to trailing edge. Air
// rounds the nose and pushes the two skins apart between stitched ribs.
function section(s, t, side) {
  const angle = 0.96 * s;
  const width = chord(s);
  const billow = Math.abs(Math.sin(Math.PI * CELLS * s));
  const half = (0.16 + 0.025 * billow) * Math.sqrt(t) * (1 - t) * Math.min(1, CELLS * (1 - Math.abs(s)));
  const rise = width * (0.047 * Math.sin(Math.PI * t) + 0.018 * t + side * half);
  return [(6.7 + rise) * Math.sin(angle), 0.65 + (6.25 + rise) * Math.cos(angle), 0.4 * s * s + width * (t - 0.4)];
}

// When the brakes hold the trailing edge down and the span loses
// pressure, the tips sweep forward and the cloth puckers between lines.
function stalled(s, t, side) {
  const [x, y, z] = section(s, t, side * 0.18);
  const tip = smoothstep(0.5, 1.08, Math.abs(s));
  const ripple = Math.cos(22 * s + 2 * t) + 0.45 * Math.cos(49 * s - 3 * t);
  return [
    x * (0.94 - 0.2 * tip),
    y - 0.16 - 0.48 * tip + 0.1 * ripple - 0.32 * t * t,
    z * 0.76 - 1.5 * tip + 0.11 * ripple,
  ];
}

// Fold the outer third under the pressurised cells. Curve the fabric
// around the crease and let the nose tuck back towards the trailing edge.
// Both folds share one shape. The shader chooses the side before it bends.
const TIP_START = 0.34, TIP_END = 0.6;
function tucked(s, t, side) {
  const amount = smoothstep(TIP_START, TIP_END, Math.abs(s));
  if (!amount) return section(s, t, side);
  const [x, y, z] = section(s, t, side * (1 - 0.86 * amount));
  const [cx, cy] = section(0.39, t, 0);
  const dx = Math.abs(x) - cx, dy = y - cy;
  const turn = 1.36 * amount, c = Math.cos(turn), sn = Math.sin(turn);
  const wrinkle = 0.09 * Math.sin(34 * Math.abs(s) + 5 * t) * amount;
  return [
    Math.sign(s) * (cx + dx * c + dy * sn + wrinkle),
    cy - dx * sn + dy * c - 0.24 * amount * (1 - t),
    z + amount * 0.69 * (1 - t) + wrinkle,
  ];
}

// Roll the leading edge around a rounded crease. Beyond the bend the
// remaining nose folds back underneath, leaving the rear cells visible.
function frontal(s, t, side) {
  const [x, y, z] = section(s, t, side * 0.19);
  const [, cy, cz] = section(s, 0.6, 0);
  const radius = 0.11 * chord(s);
  const travel = Math.max(0, cz - z);
  const angle = Math.min(2.16 - 0.22 * s * s, travel / radius);
  const loose = travel - angle * radius;
  const c = Math.cos(angle), sn = Math.sin(angle);
  const skin = radius + y - cy;
  const wrinkle = 0.09 * Math.cos(28 * s + 1.6 * t) + 0.055 * Math.cos(51 * s);
  return [
    x * 0.965,
    cy - radius + skin * c - loose * sn - 0.23 + wrinkle,
    z + travel - skin * sn - loose * c + wrinkle * (1 - t),
  ];
}

// Curve the cloth behind the last row of lines, blending through the
// centre of the wing and tapering the pull as the chord narrows at the tips.
function brake(m, i, s, t) {
  const span = Math.abs(s), side = smoothstep(-0.23, 0.23, s);
  const travel = (0.2 + 0.24 * smoothstep(0, 0.52, span)) * smoothstep(1.05, 0.78, span);
  const drop = travel * (Math.max(0, t - 0.63) / 0.37) ** 2;
  m.uv[4 * i + 2] = drop * (1 - side);
  m.uv[4 * i + 3] = drop * side;
}

function canopy(m, distant, profile) {
  // Share normals inside a cell, but keep a crease at each rib and at
  // the trailing edge. Sample tightly around the curved leading edge.
  const steps = distant ? 4 : 12, slices = distant ? 1 : 4;
  for (let cell = -CELLS; cell < CELLS; cell++) {
    for (const side of [1, -1]) {
      for (let i = 0; i <= slices; i++) {
        const s = (cell + i / slices) / CELLS;
        for (let j = 0; j <= steps; j++) {
          const t = (j / steps) ** 2;
          const k = m.vertex(profile(s, t, side), [0, 0, 0], 1, [s, t], CORAL);
          brake(m, k, s, t);
          if (!i || !j) continue;
          const a = k - steps - 2;
          if (side > 0) m.index.push(a, a + 1, k, a, k, k - 1);
          else m.index.push(a, k, a + 1, a, k - 1, k);
        }
      }
    }
  }
}

// Model each section around its own joint in the seated pose. The two
// spare UV channels identify the joint (negative) and which leg it is.
function leg(p, side) {
  const x = side * 0.108;
  const fabric = (joint, colour) => trim(...colour, { span: [-joint, side > 0 ? 1 : 0] });
  const pants = [0.026, 0.039, 0.062];
  const boot = fabric(3, [0.017, 0.022, 0.032]);
  const sole = fabric(3, [0.068, 0.078, 0.096]);
  const thigh = (t, r) => [x, 0.03 * t, -0.43 * t, r];
  const shin = (t, r) => [x, 0.03 - 0.41 * t, -0.43 - 0.14 * t, r];
  p.tube([thigh(0, 0.106), thigh(0.45, 0.103), thigh(0.94, 0.08), thigh(1.08, 0.07), thigh(1.16, 0.032)], 0, fabric(1, pants));
  p.tube([shin(-0.12, 0.046), shin(0.07, 0.079), shin(0.36, 0.085), shin(0.88, 0.061), shin(1, 0.055)], 0, fabric(2, pants));
  p.tube([[x, -0.285, -0.57], [x, -0.395, -0.57]], 0.066, boot);
  p.tube([[x, -0.393, -0.505, 0.05], [x, -0.387, -0.57, 0.071], [x, -0.404, -0.69, 0.052], [x, -0.407, -0.746, 0.035]], 0, boot);
  p.bar([x, -0.451, -0.51], [x, -0.451, -0.74], 0.12, 0.025, sole);
}

function pilot(p, profile) {
  const jacket = paint(0.026, 0.33, 0.39);
  const pack = paint(0.036, 0.054, 0.093);
  const gold = paint(0.96, 0.46, 0.02);
  // The reserve pack wraps under the seat. The shoulders lean back into it.
  p.tube([[0, 0.43, 0.26, 0.1], [0, 0.14, 0.25, 0.25], [0, -0.08, 0.05, 0.24], [0, -0.06, -0.3, 0.17]], 0.2, pack, 14);
  p.tube([[0, 0.02, 0], [0, 0.43, 0.1, 0.21], [0, 0.57, 0.1, 0.12]], 0.18, jacket, 12);
  p.turned(0, 0.04, [[0.02, 0.52], [0.14, 0.58], [0.16, 0.71], [0.13, 0.8], [0.06, 0.84], [0.001, 0.85]], CREAM);
  p.tube([[0, 0.62, -0.03], [0, 0.71, -0.045]], 0.13, INK);
  for (const d of [-1, 1]) {
    leg(p, d);
    const arm = p.m.n;
    const hand = [d * 0.44, 0.63, -0.19];
    p.tube([[d * 0.13, 0.44, 0.07, 0.1], [d * 0.39, 0.32, -0.03], hand], 0.07, jacket);
    p.tube([hand, [d * 0.44, 0.71, -0.19]], 0.063, INK);
    const span = d * 13 / CELLS;
    p.tube([hand, profile(span, 1, -1)], 0.011, gold, 4);
    for (let i = arm; i < p.m.n; i++) {
      const x = p.m.position[3 * i], y = p.m.position[3 * i + 1];
      if (y > 1.5) brake(p.m, i, span, 1); // same travel as the cloth at the knot
      else if (Math.abs(x) > 0.26) p.m.uv[4 * i + (d < 0 ? 2 : 3)] = y > 0.5 ? 0.4 : 0.17;
    }
    p.tube([[d * 0.19, 0.42, 0.2], [d * 0.09, 0.18, 0.47], [d * 0.02, 0.02, 0.43]], 0.024, gold);

    // The lines fork above the risers. Attach to the underside at a rib.
    const riser = [d * 0.35, 1.1, -0.18];
    p.tube([[d * 0.21, 0, -0.18], riser], 0.023, INK);
    for (const t of [0.14, 0.63]) {
      for (const rib of [3, 9, 15]) {
        const s = d * rib / CELLS;
        const ribPoint = profile(s, t, -1);
        const knot = ribPoint.map((v, k) => lerp(riser[k], v, 0.62));
        // A slack fork hangs below the direct path to the rib.
        const slack = Math.max(0, section(s, t, -1)[1] - ribPoint[1]);
        knot[1] -= 0.38 * slack;
        knot[2] += 0.62 * slack;
        p.tube([riser, knot], 0.015, INK, 4);
        for (const j of [rib - 2, rib, rib + 2]) p.tube([knot, profile(d * j / CELLS, t, -1)], 0.011, INK, 4);
      }
    }
  }
}

const VERTEX = /* glsl */ `${HEADER}${CAMERA_GLSL}
uniform mat4 modelMatrix, uFoil, uHarness;
uniform mat3 uFoilNormal;
uniform vec4 uLegs[2];
uniform vec2 uBrakes, uBootTilt;
uniform vec3 uFolds;
uniform float uStall;
in vec3 position, normal, stalled, tucked, frontal; in vec4 tint, uv;
out vec3 vNormal, vPoint; out vec4 vTint; out vec2 vUv;
void main() {
  vec3 p = position, n = normal;
  float pull = dot(uv.zw, uBrakes);
  if (position.y > 1.5) {
    // Includes the upper line forks. The risers stay at the harness.
    float tip = position.x < 0.0 ? uFolds.x : uFolds.y;
    p += (stalled - position) * uStall + (tucked - position) * tip + (frontal - position) * uFolds.z;
    p.yz -= vec2(1.0, 0.28) * pull;
    n.z += 2.1 * pull * n.y;
    p = (uFoil * vec4(p, 1.0)).xyz;
    n = uFoilNormal * n;
  } else {
    if (uv.z < 0.0) {
      // Turn each section and its normals together. Translating the
      // end rings alone would flatten the thigh as the pilot stands.
      int side = int(uv.w);
      vec4 leg = uLegs[side];
      vec2 knee = vec2(0.03, -0.43), ankle = vec2(-0.38, -0.57);
      bool thigh = uv.z == -1.0, boot = uv.z == -3.0;
      vec2 pivot = thigh ? vec2(0.0) : boot ? ankle : knee;
      vec2 offset = thigh ? vec2(0.0) : boot ? leg.zw : leg.xy;
      vec2 rest = thigh ? knee : ankle - knee;
      vec2 bent = rest + (thigh ? leg.xy : leg.zw - leg.xy);
      float c = boot ? cos(uBootTilt[side]) : dot(rest, bent) / dot(rest, rest);
      float s = boot ? sin(uBootTilt[side]) : dot(vec2(-rest.y, rest.x), bent) / dot(rest, rest);
      mat2 turn = mat2(c, s, -s, c);
      p.yz = pivot + offset + turn * (p.yz - pivot);
      n.yz = turn * n.yz;
    } else {
      // A descending toggle draws the elbow back.
      p.yz += vec2(-1.0, position.y > 0.5 ? 0.2 : 1.0) * pull;
    }
    p = (uHarness * vec4(p, 1.0)).xyz;
    n = mat3(uHarness) * n;
  }
  vNormal = mat3(modelMatrix) * n;
  vPoint = mat3(modelMatrix) * p;
  vTint = vec4(tint.rgb * tint.rgb, tint.a * 255.0);
  vUv = uv.xy;
  gl_Position = uViewProj * vec4(fromCamera((modelMatrix * vec4(p, 1.0)).xyz), 1.0);
}`;

const FRAGMENT = /* glsl */ `${HEADER}${LIGHT_GLSL}
in vec3 vNormal, vPoint; in vec4 vTint; in vec2 vUv;
uniform vec3 uCanopyColour;
uniform float uTag, uStall;
uniform vec3 uFolds;
out vec4 o;
void main() {
  vec3 n = normalize(vNormal), albedo = vTint.rgb;
  bool fabric = abs(vTint.a - ${MATERIAL.cloth}.0) < 0.5;
  // Follow the new creases as the cloth folds back on itself. Keep
  // derivatives in metres relative to the seat, even far from the origin.
  if (uStall + uFolds.x + uFolds.y + uFolds.z > 0.0) {
    vec3 face = normalize(cross(dFdx(vPoint), dFdy(vPoint)));
    float tip = vUv.x < 0.0 ? uFolds.x : uFolds.y;
    float crease = uStall + uFolds.z + tip * smoothstep(${TIP_START}, ${TIP_END}, abs(vUv.x));
    if (fabric) n = normalize(mix(n, gl_FrontFacing ? face : -face, smoothstep(0.0, 0.6, crease)));
  }
  float sun = dot(n, uSunDir);
  vec3 sky = skyLight(n), direct = uSunLight * max(sun, 0.0) / PI;
  if (fabric) {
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
  // The pilot and lines move independently of the cloth.
  o = vec4(albedo * (sky + direct), fabric ? uTag : 3.0);
}`;

// Build the cloth and its lines from the same profile. Bake the poses
// once, then pilots sharing a mesh can move independently on the GPU.
function shape(distant, profile) {
  const m = new Solid();
  canopy(m, distant, profile);
  pilot(new Place({ coarse: m }, [0, 0, 0], Math.PI), profile);
  return m;
}

function geometry(distant) {
  const { position, uv, tint, index } = shape(distant, section).arrays();
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(position, 3));
  for (const [name, profile] of Object.entries({ stalled, tucked, frontal })) {
    g.setAttribute(name, new THREE.BufferAttribute(new Float32Array(shape(distant, profile).position), 3));
  }
  g.setAttribute('uv', new THREE.BufferAttribute(uv, 4));
  g.setAttribute('tint', new THREE.BufferAttribute(tint, 4, true));
  g.setIndex(new THREE.BufferAttribute(index, 1));
  g.computeVertexNormals();
  // Include both the vertical and trailing poses in frustum culling.
  g.boundingSphere = new THREE.Sphere(undefined, 9);
  return settled(g);
}

// Only the visitor's wing is tracked in post.js. Other pilots share a
// lighter mesh and use different canopy colours.
export function wing(colour, shape = geometry(Boolean(colour))) {
  const material = new THREE.RawShaderMaterial({
    glslVersion: THREE.GLSL3, side: THREE.DoubleSide, vertexShader: VERTEX, fragmentShader: FRAGMENT,
    uniforms: {
      ...pick('uViewProj', 'uCamera', 'uSunDir', 'uSunLight', 'uSH'),
      uStall: uniform(0), uFolds: uniform(vec3()),
      uFoil: uniform(new THREE.Matrix4()), uFoilNormal: uniform(new THREE.Matrix3()),
      uHarness: uniform(new THREE.Matrix4()), uLegs: uniform([vec4(), vec4()]), uBootTilt: uniform(vec2()), uBrakes: uniform(vec2()),
      uCanopyColour: uniform(colour ?? CORAL.colour), uTag: uniform(colour ? 3 : 2),
    },
  });
  return new THREE.Mesh(shape, material);
}

// Raise the wing about the risers in an arc, from the ground behind
// the pilot. The last few centimetres of cloth settle along the slope.
function inflate(m, p, inflation) {
  const angle = Math.PI * 0.5 * (1 - inflation);
  const c = Math.cos(angle), s = Math.sin(angle);
  const flat = p.fallSpeed ? 0 : 0.9 * smoothstep(0.55, 0, inflation);
  const dem = p.explorer?.viewer.dem;
  let across = 0, behind = 0;
  if (flat && dem) {
    const dx = -Math.sin(p.heading), dz = Math.cos(p.heading);
    const x = p.x + 5 * dx, z = p.z + 5 * dz;
    across = (dem.at(x + 4 * dz, z - 4 * dx) - dem.at(x - 4 * dz, z + 4 * dx)) / 8;
    behind = (dem.at(x, z) - dem.at(p.x, p.z)) / 5;
  }
  const z = -0.18 * (1 - c) - 1.1 * s, y = 1.1 * (1 - c) - 0.18 * s;
  m.set(
    1, 0, 0, 0,
    flat * across, (1 - flat) * c + flat * behind * s, -(1 - flat) * s + flat * behind * c, (1 - flat) * y + flat * (behind * z - 0.8),
    0, s, c, z,
    0, 0, 0, 1,
  );
}

// The mesh already follows heading, surge and swing. Cancel the last
// two rotations before applying the separate canopy and body attitudes.
const unswing = new THREE.Matrix4(), turn = new THREE.Matrix4();
const crown = section(0, 0, 1)[1];

// Solve the forward knee as the intersection of two circles. Both
// links keep their seated lengths as the ankle moves below the hip.
function bendLeg(leg, y, z) {
  const thigh2 = 0.03 ** 2 + 0.43 ** 2, shin2 = 0.41 ** 2 + 0.14 ** 2;
  const reach2 = y * y + z * z;
  const along = 0.5 + (thigh2 - shin2) / (2 * reach2);
  const bend = Math.sqrt(Math.max(0, thigh2 / reach2 - along ** 2));
  leg.set(y * along - z * bend - 0.03, z * along + y * bend + 0.43, y + 0.38, z + 0.57);
}

function land(p, harness, legs, boots, gait, steps) {
  const { heading, compression = 0, stumble = 0 } = p;
  const { slope: [sx, sz], dx, dz } = p.touchdown;
  // Run along the ground track even if a crosswind carried us sideways.
  const track = dx || dz ? Math.atan2(dx, -dz) : heading;
  const across = clamp(sx * Math.cos(track) + sz * Math.sin(track), -0.5, 0.5);
  const behind = clamp(sz * Math.cos(track) - sx * Math.sin(track), -0.5, 0.5);
  const grade = Math.hypot(1, behind);
  const reach = 0.15 * STEP_LENGTH * gait / grade;
  // Lower the pelvis to absorb the impact and keep the downhill boot
  // within reach. The shoulders pitch forwards as the pilot stumbles.
  const drop = Math.min(0.34, 0.22 * compression + 0.13 * stumble
    + 0.06 * gait + 0.108 * Math.abs(across) + reach * Math.abs(behind));
  const pitch = -0.18 * compression - 0.68 * stumble;
  const c = Math.cos(pitch), s = Math.sin(pitch);
  unswing.makeRotationZ(p.swing).multiply(turn.makeRotationX(p.surge));
  harness.makeRotationY(heading - track).multiply(turn.makeRotationX(pitch)).setPosition(0, -drop, 0).premultiply(unswing);
  for (let i = 0; i < 2; i++) {
    // Plant on the same step boundary as the footfall. While planted,
    // the boot travels back by exactly the distance the pilot advances.
    const phase = (steps + i) % 2;
    const swing = Math.PI * Math.max(0, phase - 0.3) / 1.7;
    const lift = gait * Math.sin(swing) ** 2;
    const z = reach * (phase < 0.3 ? phase / 0.15 - 1 : Math.cos(swing));
    const y = -0.92 + drop + 0.085 * grade + (i ? 0.108 : -0.108) * across + z * behind + 0.15 * lift;
    // Solve in the pitched harness frame to leave planted soles level
    // with the field even while the rest of the body pitches forward.
    bendLeg(legs[i], c * y + s * z, c * z - s * y);
    boots.setComponent(i, -Math.atan(behind) - pitch - 0.4 * lift);
  }
}

export function poseWing(mesh, p) {
  const { uStall, uFolds, uFoil, uFoilNormal, uHarness, uLegs, uBootTilt, uBrakes } = mesh.material.uniforms;
  const foil = uFoil.value, harness = uHarness.value;
  // Carry a fold into touchdown until the fabric settles on the ground.
  // A new launch always starts with an uncreased sail.
  const shape = p.inflation < 1 ? (p.result === 'landed' ? p.inflation : 0) : 1;
  // As the stalled canopy falls back, both shoulders curl under. Forward
  // motion refills the cells. Share the stall weight between these poses
  // so the line knots follow the cloth through each swing and its decay.
  const stall = shape * (p.stall ?? 0);
  const surge = stall * Math.tanh(2.4 * (p.surgeRate ?? 0));
  const curl = 0.39 * Math.max(0, -surge);
  uStall.value = stall - curl - 0.42 * Math.max(0, surge);
  uFolds.value.set(shape * (p.leftFold ?? 0) + curl, shape * (p.rightFold ?? 0) + curl, shape * (p.frontFold ?? 0));
  uBrakes.value.set(p.leftBrake ?? 0, p.rightBrake ?? 0).multiplyScalar(shape);
  if (p.inflation < 1) {
    inflate(foil, p, p.inflation);
    harness.identity();
  } else {
    unswing.makeRotationZ(p.swing ?? 0).multiply(turn.makeRotationX(p.surge ?? 0));
    harness.makeRotationX(p.bodyPitch ?? 0).multiply(turn.makeRotationZ(-(p.bodyRoll ?? 0))).premultiply(unswing);
    // Shift across the seat in the harness frame, even in a bank.
    const shift = 0.14 * (p.weight ?? 0), axis = harness.elements;
    harness.setPosition(shift * axis[0], shift * axis[1], shift * axis[2]);
    foil.makeRotationX(p.pitch ?? 0).multiply(turn.makeRotationZ(-(p.bank ?? 0))).premultiply(unswing);
    // Rotate about the fabric's centre, leaving it at the end of the lines.
    const e = foil.elements;
    foil.setPosition(-crown * e[4], crown * (1 - e[5]), -crown * e[6]);
  }
  uFoilNormal.value.getNormalMatrix(foil);

  const stand = p.standing ?? 0;
  const gait = p.running ? smoothstep(0, 4.5, p.groundSpeed ?? 7.5) : p.gait ?? 0;
  const steps = (p.stride ?? 0) / STEP_LENGTH;
  if (p.touchdown) return land(p, harness, uLegs.value, uBootTilt.value, gait, steps);
  const phase = steps * Math.PI;
  for (let i = 0; i < 2; i++) {
    const leg = uLegs.value[i];
    if (!stand) {
      leg.set(0, 0, 0, 0);
      uBootTilt.value.setComponent(i, 0);
      continue;
    }
    const side = 2 * i - 1;
    const swing = side * Math.sin(phase) * gait;
    const lift = Math.max(0, -side * Math.cos(phase)) ** 2 * gait;
    const y = lerp(-0.38, -0.835 + 0.075 * swing ** 2 + 0.14 * lift, stand);
    const z = lerp(-0.57, 0.34 * swing, stand);
    bendLeg(leg, y, z);
    uBootTilt.value.setComponent(i, -stand * (0.52 * lift + 0.22 * swing));
  }
}

export function placeWing(mesh, p) {
  poseWing(mesh, p);
  mesh.position.set(p.x, p.y + 0.5 + 0.42 * p.standing, p.z);
  mesh.rotation.set(-p.surge, -p.heading, -p.swing, 'YXZ');
  mesh.updateMatrixWorld();
}
