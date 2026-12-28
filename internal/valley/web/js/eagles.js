import { CAMERA_GLSL, LIGHT_GLSL, pick } from './frame.js';
import { HEADER, THREE, settled, uniform } from './gpu.js';
import { Place, paint } from './joinery.js';
import { circleBank } from './guidance.js';
import { lerp } from './maths.js';
import { lift } from './paraglider.js';
import { windAt } from './wind.js';
import { Solid } from './solid.js';

// Hunting territories in metres east and south. The first three cover
// both faces of Mystic and the creek near Wandi, even on overcast days.
const TERRITORIES = [
  [-995, -2040], [-1250, -2800], [-35, -250],
  [-480, -1600], [-330, -4340], [-3830, -2810], [-290, 850], [130, -6100],
];

// A two-metre span, swept fingers on the leading primaries and the long
// pointed tail. The breast and the back of the neck catch more light.
function eagle() {
  const m = new Solid();
  const p = new Place({ coarse: m }, [0, 0, 0], Math.PI);
  const feather = paint(0.042, 0.028, 0.018);
  p.tube([[0, 0, 0.31, 0.045], [0, 0, 0.04, 0.115], [0, 0, -0.17, 0.078], [0, 0.02, -0.28, 0.055]], 0.08, feather);
  p.tube([[0, 0.02, -0.26], [0, 0.03, -0.33, 0.067], [0, 0.025, -0.39, 0.042], [0, 0, -0.46, 0.002]], 0.055, paint(0.18, 0.08, 0.025));
  for (const side of [-1, 1]) {
    const face = (...points) => m.face(points.map(([x, y, z]) => [x * side, y, z]), [0, 1, 0], points, feather);
    face([0, 0, 0.17], [0.17, 0.025, 0.45], [0, 0.02, 0.63]);
    face([0, 0, -0.12], [0.55, 0.09, -0.18], [0.76, 0.075, -0.14], [0.79, 0.06, 0.15], [0.5, 0.06, 0.24], [0, 0, 0.22]);
    for (let i = 0; i < 7; i++) {
      const z = -0.14 + 0.042 * i, span = 1.08 - 0.014 * (i - 2) ** 2;
      face([0.68, 0.07, z], [span, 0.14, 1.2 * z + 0.05], [span, 0.14, 1.2 * z + 0.077], [0.68, 0.07, z + 0.055]);
    }
  }
  const { position, tint, index } = m.arrays();
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(position, 3));
  g.setAttribute('tint', new THREE.BufferAttribute(tint, 4, true));
  g.setIndex(new THREE.BufferAttribute(index, 1));
  g.computeBoundingSphere();
  return settled(g);
}

function bird(geometry) {
  const material = new THREE.RawShaderMaterial({
    glslVersion: THREE.GLSL3, side: THREE.DoubleSide,
    uniforms: { ...pick('uViewProj', 'uCamera', 'uSunDir', 'uSunLight', 'uSH'), uStroke: uniform(0) },
    vertexShader: `${HEADER}${CAMERA_GLSL}
      uniform mat4 modelMatrix;
      uniform float uStroke;
      in vec3 position; in vec4 tint;
      out vec3 point, colour;
      void main() {
        float span = max(0.0, abs(position.x) - 0.17);
        float bend = uStroke * smoothstep(0.0, 0.52, span);
        vec3 p = position + vec3(sign(position.x) * span * (cos(bend) - 1.0), span * sin(bend), 0.0);
        point = fromCamera((modelMatrix * vec4(p, 1.0)).xyz);
        colour = tint.rgb * tint.rgb;
        gl_Position = uViewProj * vec4(point, 1.0);
      }`,
    fragmentShader: `${HEADER}${LIGHT_GLSL}
      in vec3 point, colour;
      out vec4 o;
      void main() {
        vec3 n = normalize(cross(dFdx(point), dFdy(point)));
        o = vec4(colour * (skyLight(n) + uSunLight * max(dot(n, uSunDir), 0.0) / PI), 3.0);
      }`,
  });
  return new THREE.Mesh(geometry, material);
}

// Keep a broad circuit clear of the tallest spur, tightening into
// nearby lift when it develops. A passing cloud never moves the bird.
function territory(dem, x, z, radius) {
  let y = dem.at(x, z);
  for (let i = 0; i < 12; i++) {
    const a = i * Math.PI / 6;
    y = Math.max(y, dem.at(x + radius * Math.cos(a), z + radius * Math.sin(a)));
  }
  return { x, y: y + 95, z };
}

function soar(b, dt, dem, air) {
  const { home, mesh } = b;
  b.next -= dt;
  if (b.next <= 0) {
    b.next = 2;
    b.source = air.thermals?.sources.find(s => s.strength > 1.1 &&
      s.y + 65 < b.y && Math.hypot(s.x - home.x, s.z - home.z) < 310);
  }
  if (b.y > Math.min(home.y + 110, air.base - 80)) b.wide = true;
  if (b.y < home.y + 15) b.wide = false;
  const core = b.source && air.thermals?.centre(b.source, b.y);
  const centre = core ?? home;
  const radius = core ? (b.wide ? 180 : 28) : b.radius;
  const wind = windAt(b.x, b.z, b.height ?? b.y - dem.at(b.x, b.z), air);
  const bank = circleBank(b, centre, radius, wind);
  b.bank = lerp(b.bank, bank, 1 - Math.exp(-4 * dt));
  b.heading += 9.81 * Math.tan(b.bank) / b.speed * dt;
  b.x += (Math.sin(b.heading) * b.speed + wind[0]) * dt;
  b.z += (-Math.cos(b.heading) * b.speed + wind[1]) * dt;
  const slope = [0, 0];
  b.height = b.y - dem.at(b.x, b.z, slope);
  // Three wing beats between glides when the air alone won't hold us up.
  b.time += dt;
  const t = b.time % 4;
  const recover = b.height < 80 || b.y < home.y - 20;
  const beat = recover || (t < 1.5 && b.y < home.y - 8);
  const stroke = recover ? 1 : Math.sin(t * Math.PI / 1.5);
  mesh.material.uniforms.uStroke.value = beat ? 0.7 * Math.sin(t * Math.PI * 4) * stroke : 0;
  b.y += (lift(b, slope, air, dem, wind) - 0.8 + (beat ? 3 : 0)) * dt;
  mesh.position.set(b.x, b.y, b.z);
  mesh.rotation.set(0, -b.heading, -b.bank, 'YXZ');
}

export class Eagles {
  constructor(explorer) {
    this.viewer = explorer.viewer;
    const geometry = eagle();
    this.flock = TERRITORIES.map(([x, z], i) => {
      const mesh = bird(geometry);
      mesh.name = 'Eagle';
      mesh.visible = false;
      this.viewer.scene.add(mesh);
      const radius = 110 + i * 7;
      const home = territory(this.viewer.dem, x, z, radius);
      const heading = 1.2 + i * 1.9;
      return { mesh, home, radius, heading, speed: 11, time: heading, next: 0, bank: 0,
        x: x + radius * Math.cos(heading), y: home.y, z: z + radius * Math.sin(heading) };
    });
  }

  update(dt, air) {
    const { camera, dem } = this.viewer;
    const speed = Math.hypot(...air.wind);
    const grounded = air.day < 0.08 || speed >= 10 || air.gust >= 17 || air.rain >= 1.5;
    const fair = air.heap * (1 - air.wet) > 0.55 && speed < 7 && air.rain < 0.1;
    for (const [i, b] of this.flock.entries()) {
      const { mesh } = b;
      if (grounded || (!fair && i >= 3) || b.home.y + 45 > air.base) {
        mesh.visible = false;
        continue;
      }
      soar(b, dt, dem, air);
      mesh.visible = b.height > 30 && b.y < air.base && mesh.position.distanceTo(camera.position) < 1200;
      if (mesh.visible) mesh.updateMatrixWorld();
    }
  }
}
