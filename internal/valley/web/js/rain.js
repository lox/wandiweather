// Falling rain: streaks in a box that travels with the eye, drawn over the
// finished frame so temporal filtering does not smear them away.
import { THREE, HEADER, unbounded, uniform, vec3 } from './gpu.js';
import { LIGHT_GLSL, NOISE_GLSL, pick } from './frame.js';
import { lerp, smoothstep } from './maths.js';

const COUNT = 14000;
const SPAN = 48, SCALE = 8, SIZE = SPAN * SCALE;

// Look down on each convex face, filling between its two edges one row
// at a time. Where shelters overlap, only the highest catches the rain.
function paintRoof(face, x, z, pixels) {
  const cell = d => Math.ceil((d + SPAN / 2) * SCALE - 0.5);
  const first = Math.max(0, cell(Math.min(face[2], face[5], face[8], face[11]) - z));
  const last = Math.min(SIZE, cell(Math.max(face[2], face[5], face[8], face[11]) - z));
  let painted = false;
  for (let j = first; j < last; j++) {
    const row = z - SPAN / 2 + (j + 0.5) / SCALE;
    let left = Infinity, right = -Infinity, low, high;
    for (let a = 0; a < 12; a += 3) {
      const b = (a + 3) % 12;
      if ((face[a + 2] > row) === (face[b + 2] > row)) continue;
      const t = (row - face[a + 2]) / (face[b + 2] - face[a + 2]);
      const u = lerp(face[a], face[b], t) - x, y = lerp(face[a + 1], face[b + 1], t);
      if (u < left) { left = u; low = y; }
      if (u > right) { right = u; high = y; }
    }
    const end = Math.min(SIZE, cell(right));
    for (let i = Math.max(0, cell(left)); i < end; i++) {
      const t = ((i + 0.5) / SCALE - SPAN / 2 - left) / (right - left);
      const k = j * SIZE + i;
      pixels[k] = Math.max(pixels[k], lerp(low, high, t));
      painted = true;
    }
  }
  return painted;
}

export class Rain {
  constructor(habitat) {
    this.habitat = habitat;
    this.roof = uniform(null);
    this.grid = uniform(vec3(NaN, NaN, 0));
    this.amount = uniform(0); // share of the streaks in use
    this.fall = uniform(9); // metres a second
    this.depth = uniform(null);
    this.pixel = uniform(1);
    const g = unbounded(new THREE.InstancedBufferGeometry());
    g.setAttribute('position', new THREE.BufferAttribute(new Float32Array([-1, 0, 0, 1, 0, 0, -1, 1, 0, 1, 1, 0]), 3));
    g.setIndex([0, 1, 2, 1, 3, 2]);
    g.instanceCount = 0;
    this.mesh = new THREE.Mesh(g, new THREE.RawShaderMaterial({
      glslVersion: THREE.GLSL3, transparent: true, depthTest: false, depthWrite: false, side: THREE.DoubleSide,
      uniforms: {
        ...pick('uViewProj', 'uCamera', 'uTime', 'uWind', 'uSH', 'uSunDir', 'uSunLight', 'uFarZ', 'uCloudy'),
        uRoof: this.roof, uRoofGrid: this.grid, uFall: this.fall, uDepth: this.depth, uPerRadian: this.pixel,
      },
      vertexShader: `${HEADER}${NOISE_GLSL}${LIGHT_GLSL}
in vec3 position;
uniform mat4 uViewProj; uniform vec3 uCamera; uniform vec4 uWind;
uniform float uTime, uFall, uPerRadian, uCloudy;
uniform sampler2D uRoof; uniform vec3 uRoofGrid;
out vec3 vColour; out float vAlpha; out float vAcross;
void main() {
  gl_Position = vec4(0.0, 0.0, -9.0, 1.0);
  vec3 r = vec3(hash1(uint(gl_InstanceID) * 3u + 1u), hash1(uint(gl_InstanceID) * 3u + 2u), hash1(uint(gl_InstanceID) * 3u + 3u));
  vec3 box = mix(vec3(7.0, 9.0, 7.0), vec3(38.0, 26.0, 38.0), step(0.35, r.x * 1.7 - floor(r.x * 1.7)));
  float speed = uFall * (0.8 + 0.4 * r.y);
  vec3 v = vec3(uWind.x * uWind.z * 0.8, -speed, uWind.y * uWind.z * 0.8);
  // Wrap the drops round the eye.
  vec3 p = mod(r * box * 3.7 + v * uTime - uCamera, box) - 0.5 * box;
  float eye = length(p);
  if (eye <= 0.6 || eye >= 0.52 * box.x) return;
  vec3 along = normalize(v);
  float stretch = (0.012 + 0.012 * r.z) * speed + 0.03;
  // Stop the streak on the roof, even when the eave is behind the eye.
  if (uRoofGrid.z > 0.0) {
    vec2 uv = (uCamera.xz - uRoofGrid.xy + p.xz) * uRoofGrid.z + 0.5;
    float above = uCamera.y + p.y - textureLod(uRoof, uv, 0.0).r;
    if (above <= 0.0) return;
    stretch = min(stretch, above / -along.y);
  }
  vec3 side = normalize(cross(along, p));
  float wide = 0.0016, least = 0.55 * eye / uPerRadian;
  p += along * stretch * position.y + side * position.x * max(wide, least);
  vAlpha = min(1.0, wide / least) * smoothstep(0.6, 4.0, eye) * smoothstep(0.52, 0.36, eye / box.x) * 0.20;
  vAcross = position.x;
  vColour = (skyLight(normalize(vec3(p.x, 1.5, p.z))) * 0.9 + uSunLight * 0.02 * (1.0 - uCloudy));
  gl_Position = uViewProj * vec4(p, 1.0);
}`,
      fragmentShader: `${HEADER}
in vec3 vColour; in float vAlpha; in float vAcross;
uniform sampler2D uDepth;
uniform float uFarZ;
uniform vec2 uOutput;
out vec4 o;
void main() {
  vec2 uv = gl_FragCoord.xy / uOutput;
  // Compare projected depths, including at the ends of a long streak.
  float depth = textureLod(uDepth, uv, 0.0).r;
  if (uFarZ == 0.0 ? depth > gl_FragCoord.z : depth < gl_FragCoord.z) discard;
  float a = vAlpha * (1.0 - vAcross * vAcross);
  o = vec4(vColour * a, a);
}`,
      blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneMinusSrcAlphaFactor,
    }));
    this.output = this.mesh.material.uniforms.uOutput = uniform(new THREE.Vector2(1, 1));
    this.mesh.frustumCulled = false;
    this.scene = new THREE.Scene();
    this.scene.add(this.mesh);
    this.camera = new THREE.Camera();
    this.camera.updateProjectionMatrix = () => {};
  }

  // Rain in millimetres an hour.
  set(rate) {
    this.rate = rate;
    this.amount.value = smoothstep(0.02, 0.2, rate) * Math.min(1, 0.12 + 0.32 * rate ** 0.5);
    this.mesh.geometry.instanceCount = Math.ceil(COUNT * this.amount.value);
    this.fall.value = 5 + 3.2 * Math.min(rate, 20) ** 0.3;
  }

  // Drops fade by 20 m. Snap the 48 m patch in 8 m steps so the roof
  // stays fixed in the world and looking around never triggers an upload.
  shelter(eye) {
    const grid = this.grid.value;
    const x = Math.round(eye.x / 8) * 8, z = Math.round(eye.z / 8) * 8;
    if (x === grid.x && z === grid.y) return;
    grid.set(x, z, 0);
    const faces = this.habitat.nearbyRoofs(x, z);
    if (!faces.length) return;
    const roof = this.roof.value ??= new THREE.DataTexture(new Float32Array(SIZE * SIZE), SIZE, SIZE, THREE.RedFormat, THREE.FloatType);
    const pixels = roof.image.data;
    pixels.fill(0);
    for (const face of faces) if (paintRoof(face, x, z, pixels)) grid.z = 1 / SPAN;
    if (grid.z) roof.needsUpdate = true;
  }

  draw(renderer, into, depth, perRadian) {
    this.shelter(this.mesh.material.uniforms.uCamera.value);
    this.depth.value = depth;
    this.pixel.value = perRadian;
    this.output.value.set(into.width, into.height);
    renderer.autoClear = false;
    renderer.setRenderTarget(into);
    renderer.render(this.scene, this.camera);
  }
}
