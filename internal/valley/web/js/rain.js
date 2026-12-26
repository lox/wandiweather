// Falling rain: streaks in a box that travels with the eye, drawn over the
// finished frame so temporal filtering does not smear them away.
import { THREE, HEADER, unbounded, uniform } from './gpu.js';
import { DEPTH_GLSL, LIGHT_GLSL, NOISE_GLSL, pick } from './frame.js';
import { smoothstep } from './maths.js';

const COUNT = 14000;

export class Rain {
  constructor() {
    this.amount = uniform(0); // share of the streaks in use
    this.fall = uniform(9); // metres a second
    this.depth = uniform(null);
    this.pixel = uniform(1);
    const g = unbounded(new THREE.InstancedBufferGeometry());
    g.setAttribute('position', new THREE.BufferAttribute(new Float32Array([-1, 0, 0, 1, 0, 0, -1, 1, 0, 1, 1, 0]), 3));
    g.setIndex([0, 1, 2, 1, 3, 2]);
    g.instanceCount = COUNT;
    this.mesh = new THREE.Mesh(g, new THREE.RawShaderMaterial({
      glslVersion: THREE.GLSL3, transparent: true, depthTest: false, depthWrite: false, side: THREE.DoubleSide,
      uniforms: { ...pick('uViewProj', 'uCamera', 'uTime', 'uWind', 'uSH', 'uSunDir', 'uSunLight', 'uDepthParams', 'uCloudy'), uAmount: this.amount, uFall: this.fall, uDepth: this.depth, uPerRadian: this.pixel },
      vertexShader: `${HEADER}${NOISE_GLSL}${LIGHT_GLSL}
in vec3 position;
uniform mat4 uViewProj; uniform vec3 uCamera; uniform vec4 uWind;
uniform float uTime, uAmount, uFall, uPerRadian, uCloudy;
out vec3 vColour; out float vAlpha; out float vAcross; out float vEye;
void main() {
  float id = float(gl_InstanceID);
  if (id > uAmount * ${COUNT}.0) { gl_Position = vec4(0.0, 0.0, -9.0, 1.0); return; }
  vec3 r = vec3(hash1(uint(gl_InstanceID) * 3u + 1u), hash1(uint(gl_InstanceID) * 3u + 2u), hash1(uint(gl_InstanceID) * 3u + 3u));
  vec3 box = mix(vec3(7.0, 9.0, 7.0), vec3(38.0, 26.0, 38.0), step(0.35, r.x * 1.7 - floor(r.x * 1.7)));
  float speed = uFall * (0.8 + 0.4 * r.y);
  vec3 v = vec3(uWind.x * uWind.z * 0.8, -speed, uWind.y * uWind.z * 0.8);
  // Wrap the drops round the eye.
  vec3 p = mod(r * box * 3.7 + v * uTime - uCamera, box) - 0.5 * box;
  vec3 along = normalize(v);
  float stretch = (0.012 + 0.012 * r.z) * speed + 0.03;
  float eye = max(length(p), 0.3);
  vec3 side = normalize(cross(along, p));
  float wide = 0.0016, least = 0.55 * eye / uPerRadian;
  p += along * stretch * position.y + side * position.x * max(wide, least);
  vAlpha = min(1.0, wide / least) * smoothstep(0.6, 4.0, eye) * smoothstep(0.52, 0.36, eye / box.x) * 0.20;
  vAcross = position.x; vEye = eye;
  vColour = (skyLight(normalize(vec3(p.x, 1.5, p.z))) * 0.9 + uSunLight * 0.02 * (1.0 - uCloudy));
  gl_Position = uViewProj * vec4(p, 1.0);
}`,
      fragmentShader: `${HEADER}${DEPTH_GLSL}
in vec3 vColour; in float vAlpha; in float vAcross; in float vEye;
uniform sampler2D uDepth;
uniform vec2 uOutput;
out vec4 o;
void main() {
  vec2 uv = gl_FragCoord.xy / uOutput;
  if (eyeDistance(textureLod(uDepth, uv, 0.0).r) < vEye * 0.8) discard;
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
    this.fall.value = 5 + 3.2 * Math.min(rate, 20) ** 0.3;
  }

  draw(renderer, into, depth, perRadian) {
    this.depth.value = depth;
    this.pixel.value = perRadian;
    this.output.value.set(into.width, into.height);
    renderer.autoClear = false;
    renderer.setRenderTarget(into);
    renderer.render(this.scene, this.camera);
  }
}
