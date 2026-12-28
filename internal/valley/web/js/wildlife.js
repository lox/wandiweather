// Kangaroos in the paddocks and birds in the trees. Homes are fixed by the
// map, so the same families live in the same places whoever is looking.
// Only those near the eye move or are drawn.
import { BIRDS, COVER } from './fauna.js';
import { WOOD } from './forest.js';
import { CAMERA_GLSL, LIGHT_GLSL, NOISE_GLSL, pick } from './frame.js';
import { PUSH, STANCE, TAU, hopHeight, hopStance, poseFlying, poseKangaroo, posePerched, rotation } from './gait.js';
import { HEADER, THREE, settled, unbounded, uniform, vec4 } from './gpu.js';
import { SURFACE_GLSL } from './ground.js';
import { clamp, lerp, smoothstep } from './maths.js';
import { LAWN } from './paddocks.js';
import { CAST_GLSL, SHADOW_GLSL } from './shadows.js';
import { WIND_GLSL } from './trees.js';

const BONES = { kangaroo: 19, bird: 10 };
const CELL = 200; // metres between homes
const NEAR = { kangaroo: 520, bird: 260 };
const GUMS = [0, 1, 2, 11];

const BODY_GLSL = /* glsl */ `
uniform mat4 uBones[BONES], uPlace;
uniform vec4 uPerch, uBranch; // the tree a bird sits in: x, z, height, hash; and how its branch bends
in vec3 position; in vec4 normal, tint, joint, hold;
vec3 posed(out vec3 n) {
  vec4 at = vec4(position, 1.0);
  ivec4 j = ivec4(joint + 0.5);
  vec4 w = hold / dot(hold, vec4(1.0));
  mat4 bone = w.x * uBones[j.x] + w.y * uBones[j.y] + w.z * uBones[j.z] + w.w * uBones[j.w];
  n = mat3(uPlace) * (mat3(bone) * normal.xyz);
  vec3 p = (uPlace * vec4((bone * at).xyz, 1.0)).xyz;
  if (uPerch.z > 0.0) p += sway(vec3(0.0), uPerch.xy, uPerch.z, uBranch, uPerch.w);
  return p;
}`;

const VERTEX = /* glsl */ `${HEADER}${CAMERA_GLSL}${NOISE_GLSL}${WIND_GLSL}${BODY_GLSL}
out vec3 vWorld, vNormal, vColour, vRest; flat out int vCover;
void main() {
  vWorld = posed(vNormal);
  vColour = tint.rgb * tint.rgb;
  vRest = position;
  vCover = int(tint.a * 255.0 + 0.5);
  gl_Position = uViewProj * vec4(fromCamera(vWorld), 1.0);
}`;

const FRAGMENT = /* glsl */ `${HEADER}${NOISE_GLSL}${LIGHT_GLSL}${SURFACE_GLSL}${SHADOW_GLSL}
in vec3 vWorld, vNormal, vColour, vRest; flat in int vCover;
uniform vec3 uCamera; uniform float uFrame, uWet, uMoving;
out vec4 o;
void main() {
  vec3 away = uCamera - vWorld, toEye = normalize(away);
  float eye = length(away);
  vec3 n = normalize(vNormal);
  if (!gl_FrontFacing) n = -n; // the underside of a feather
  vec3 albedo = vColour;
  float gloss = 0.0;
  if (vCover == ${COVER.fur}) {
    // Fur lies back along the body. Its tips catch light round the outline.
    vec2 q = vec2(vRest.x * 420.0 + vRest.z * 190.0, vRest.y * 120.0 - vRest.z * 60.0);
    float near = 1.0 - smoothstep(4.0, 22.0, eye);
    albedo *= 1.0 + near * 0.55 * (valueNoise(q) - 0.5) + 0.50 * (valueNoise(q * 0.07 + 7.0) - 0.5);
    n = normalize(n + near * 0.28 * (vec3(valueNoise(q + 31.0), valueNoise(q + 57.0), valueNoise(q + 83.0)) - 0.5));
    float rim = 1.0 - max(dot(n, toEye), 0.0);
    albedo *= 1.0 + 0.30 * rim * rim * rim;
  } else if (vCover == ${COVER.feather} || vCover == ${COVER.vane}) {
    vec2 q = vec2(vRest.x + vRest.y * 0.6, vRest.z - vRest.y * 0.8) * 900.0;
    float near = 1.0 - smoothstep(2.0, 11.0, eye);
    albedo *= 1.0 + near * 0.30 * (valueNoise(q * vec2(1.0, 0.25)) - 0.5);
    n = normalize(n + near * 0.16 * (vec3(valueNoise(q + 31.0), valueNoise(q + 57.0), valueNoise(q + 83.0)) - 0.5));
    gloss = 0.05;
  } else gloss = vCover == ${COVER.eye} ? 0.9 : 0.25;
  float noise = dither(gl_FragCoord.xy, uFrame);
  float sun = ridgeSun(vWorld.xz, 1.0) * cloudSun(vWorld);
  float through = vCover == ${COVER.vane} ? 0.55 * max(-dot(n, uSunDir), 0.0) * sun : 0.0; // pale feathers glow against the sun, dark ones hardly
  if (sun > 0.001) sun *= nearSun(vWorld, n, eye, noise);
  // Bellies see the grass, not the sky.
  float open = 0.62 + 0.38 * n.y;
  vec3 grass = vec3(0.055, 0.062, 0.028) * (uSunLight * max(uSunDir.y, 0.0) * sun + skyLight(vec3(0.0, 1.0, 0.0))) / PI;
  o = lightSurface(albedo * (1.0 - 0.22 * uWet), n, toEye, sun, open, gloss, 0.0, albedo * (grass * (0.5 - 0.5 * n.y) + albedo * vec3(1.0, 0.92, 0.78) * uSunLight * through / PI));
  if (uMoving > 0.5) o.a = 3.0; // post.js follows the newest frame, so nothing trails behind
}`;

const random = (seed) => () => {
  seed = (seed + 0x6d2b79f5) | 0;
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
};
const angleTo = (from, to) => Math.atan2(Math.sin(to - from), Math.cos(to - from));
const ease = (rate, dt) => 1 - Math.exp(-rate * dt);

// Places on a tree's mesh where a bird could stand: the tops of limbs thick
// enough to hold it, barest first. room is how far off the nearest leaves are.
function footholds(shape) {
  const { position, normal, bend } = shape.lods[0].attributes;
  const found = [];
  const leaves = [];
  for (let i = 0; i < position.count; i += 4) if (bend.array[4 * i + 2] > 127) leaves.push(position.array.slice(3 * i, 3 * i + 3));
  for (let i = 0; i < position.count; i++) {
    const [x, y, z] = [position.array[3 * i], position.array[3 * i + 1], position.array[3 * i + 2]];
    const thick = (bend.array[4 * i + 1] / 255) * WOOD;
    if (bend.array[4 * i + 2] > 127 || normal.array[4 * i + 1] < 64 || thick < 0.012 || thick > 0.10) continue;
    if (Math.hypot(x, z) < 0.5 || y < 0.22 * shape.height || y > 0.98 * shape.height) continue;
    if (found.some((f) => Math.hypot(f.p[0] - x, f.p[1] - y, f.p[2] - z) < 0.7)) continue;
    let room = 3;
    for (const [u, v, w] of leaves) {
      // Leaves hang, so those overhead hide a bird less than those beside it.
      const d = Math.hypot(u - x, v > y ? (v - y) * 0.7 : v - y, w - z);
      if (d < room) room = d;
    }
    found.push({ room, p: [x, y, z], n: [0, 1, 2].map((k) => normal.array[4 * i + k] / 127), thick, bend: [0, 2, 2, 3].map((k) => bend.array[4 * i + k] / 255) });
  }
  return found.sort((a, b) => b.room + b.n[1] - a.room - a.n[1]);
}

// Flocks sit on top of the crown: the highest leaves, spread a wingspan apart.
function crownTops(shape) {
  const { position, bend } = shape.lods[0].attributes;
  const tops = new Map();
  for (let i = 0; i < position.count; i++) {
    if (bend.array[4 * i + 2] <= 127) continue;
    const [x, y, z] = position.array.slice(3 * i, 3 * i + 3);
    const key = `${Math.round(x / 0.9)},${Math.round(z / 0.9)}`;
    if (!(tops.get(key)?.p[1] >= y)) tops.set(key, { p: [x, y, z], n: [0, 1, 0], thick: 0, bend: [bend.array[4 * i] / 255, 0, 0, 0] });
  }
  return [...tops.values()].sort((a, b) => b.p[1] - a.p[1]).slice(0, 6);
}

// The point grown() in trees.js puts that foothold at.
export function foothold({ p, n, thick, bend }, shape, tree) {
  const tall = tree.height / shape.height;
  const size = [tree.wide, tall, tree.wide];
  const round = tall ** 1.1 * (tree.wide / tall) ** 0.35;
  const [x, y, z] = p.map((v, k) => (v - n[k] * thick) * size[k] + n[k] * thick * round);
  const [c, s] = [Math.cos(tree.turn), Math.sin(tree.turn)];
  return {
    x: tree.x + x * c - z * s, y: tree.y + y, z: tree.z + x * s + z * c,
    perch: [tree.x, tree.z, tree.height, tree.hash], branch: bend, heading: Math.atan2(x * c - z * s, x * s + z * c) + Math.PI / 2,
  };
}

class Animal {
  constructor(wildlife, species, seed) {
    this.wildlife = wildlife;
    this.species = species;
    this.random = random(seed);
    this.kind = species === 'kangaroo' ? 'kangaroo' : 'bird';
    this.size = 0.93 + 0.13 * this.random();
    this.bones = Array.from({ length: BONES[this.kind] }, () => new THREE.Matrix4());
    this.place = new THREE.Matrix4();
    this.moving = uniform(0);
    this.perch = uniform(vec4());
    this.branch = uniform(vec4());
    const uniforms = { ...wildlife.shared, uBones: uniform(this.bones), uPlace: uniform(this.place), uMoving: this.moving, uPerch: this.perch, uBranch: this.branch };
    const defines = { BONES: this.bones.length };
    this.mesh = new THREE.Mesh(undefined, new THREE.RawShaderMaterial({ glslVersion: THREE.GLSL3, side: THREE.DoubleSide, vertexShader: VERTEX, fragmentShader: FRAGMENT, uniforms, defines }));
    this.shade = new THREE.Mesh(undefined, new THREE.RawShaderMaterial({
      glslVersion: THREE.GLSL3, side: THREE.DoubleSide, uniforms, defines,
      vertexShader: `${HEADER}${NOISE_GLSL}${WIND_GLSL}${CAST_GLSL}${BODY_GLSL}\nvoid main() { vec3 n; gl_Position = castPosition(posed(n)); }`,
      fragmentShader: `${HEADER}\nout vec4 o; void main() { o = vec4(1.0); }`,
    }));
    this.mesh.name = species;
    for (const m of [this.mesh, this.shade]) {
      m.frustumCulled = false;
      m.visible = false;
    }
    this.pitch = this.roll = 0;
    this.wait = 0;
  }

  between(a, b) { return lerp(a, b, this.random()); }

  dispose() {
    for (const m of [this.mesh, this.shade]) {
      m.removeFromParent();
      m.material.dispose();
    }
  }

  // form is which model to draw: a bird has one standing and one in flight.
  draw(form, eye, perRadian) {
    const { x, y, z, heading, pitch, roll, size } = this;
    rotation(this.place, pitch, heading, roll).scale(scale.setScalar(size)).setPosition(x, y, z);
    const far = Math.hypot(x - eye.x, y - eye.y, z - eye.z);
    const { length, levels } = this.wildlife.models[form];
    const pixels = (length * perRadian) / Math.max(far, 0.1);
    this.far = far;
    this.pixels = pixels;
    const level = levels[pixels > 170 ? 0 : pixels > 55 ? 1 : 2];
    this.mesh.geometry = level;
    this.shade.geometry = levels[Math.min(2, levels.indexOf(level) + 1)];
    this.mesh.visible = pixels > 1.6;
    this.shade.visible = this.mesh.visible && far < 130;
  }
}
const scale = new THREE.Vector3();

class Kangaroo extends Animal {
  constructor(wildlife, home, seed) {
    super(wildlife, 'kangaroo', seed);
    // Does and young at foot are smaller than a big buck.
    this.size = this.random() < 0.18 ? 0.62 : this.between(0.80, 1.12);
    this.home = home;
    for (let i = 0; i < 12; i++) {
      const a = this.random() * TAU;
      const r = home.spread * Math.sqrt(this.random());
      Object.assign(this, wildlife.nearestOpen(home.x + r * Math.cos(a), home.z + r * Math.sin(a), home));
      if (this.apart(this)) break;
    }
    home.mob.push(this);
    this.heading = this.random() * TAU;
    this.angles = [...(this.random() < 0.7 ? STANCE.graze : STANCE.alert)];
    this.goal = [];
    this.mood = 'graze';
    this.wait = this.between(1, 8);
    this.phase = this.speed = this.look = this.ears = 0;
    const joints = wildlife.models.kangaroo.joints;
    // Where the hips sit as the feet leave the ground and as they come back.
    [this.push, this.land] = [PUSH, 0].map((p) => -poseKangaroo(joints, hopStance(p, []), this.bones));
  }

  // Whether a spot leaves room for the rest of the mob, where they are or are bound.
  apart({ x, z }, room = 2.2) {
    return this.home.mob.every((k) => k === this || (Math.hypot(k.x - x, k.z - z) > room && !(k.to && Math.hypot(k.to.x - x, k.to.z - z) < room)));
  }

  // Picks somewhere to go with nothing in the way; away from a fright if there is one.
  leave(distance, from) {
    const { x, z, home } = this;
    let best = null;
    for (let i = 0; i < 12; i++) {
      const a = from ? Math.atan2(x - from.x, z - from.z) + (i % 2 ? 1 : -1) * Math.ceil(i / 2) * 0.3 : this.random() * TAU;
      const d = distance * (from ? 1 - 0.04 * i : this.between(0.5, 1));
      const to = { x: x + d * Math.sin(a), z: z + d * Math.cos(a) };
      const off = Math.hypot(to.x - home.x, to.z - home.z);
      const score = from ? -i : -Math.max(0, off - home.spread);
      if ((!best || score > best.score) && this.apart(to) && this.wildlife.clear(x, z, to.x, to.z)) best = { ...to, score };
      if (best && score === 0) break;
    }
    return best;
  }

  update(dt, eye, scare) {
    const near = Math.hypot(this.x - eye.x, this.y + 1 - eye.y, this.z - eye.z);
    this.wait -= dt;
    if (this.mood === 'hop') this.bound(dt);
    else {
      if (near < scare && this.wait < 6) {
        this.goTo(this.leave(this.between(32, 48), eye), this.between(6.5, 8.5));
        if (this.mood !== 'hop') this.wait = 7; // nowhere to run
      } else if (near < 2.4 * scare && this.mood !== 'watch') {
        this.mood = 'watch';
        this.wait = this.between(4, 9);
      } else if (this.wait <= 0) this.choose();
      this.stand(dt, eye);
    }
    const slope = [0, 0];
    this.ground = this.wildlife.height(this.x, this.z, slope);
    const [s, c] = [Math.sin(this.heading), Math.cos(this.heading)];
    const k = ease(6, dt);
    this.pitch = lerp(this.pitch, -Math.atan(slope[0] * s + slope[1] * c), k);
    this.roll = lerp(this.roll, 0.6 * Math.atan(slope[0] * c - slope[1] * s), k);
    this.y = this.ground + this.lift * this.size;
  }

  choose() {
    const r = this.random();
    if (r < 0.10) {
      this.goTo(this.leave(this.between(9, 24)), this.between(3.4, 4.8));
      if (this.mood === 'hop') return;
    }
    if (r < 0.62) {
      this.mood = 'graze';
      this.wait = this.between(7, 20);
      this.next = this.between(1.5, 5);
    } else {
      this.mood = 'alert';
      this.wait = this.between(2.5, 6);
      this.side = this.between(-1, 1);
    }
  }

  goTo(to, speed) {
    if (!to) return;
    this.to = to;
    this.mood = 'hop';
    this.top = speed;
    this.phase = 0;
  }

  stand(dt, eye) {
    this.speed = 0;
    const eating = this.mood === 'graze';
    const target = eating ? STANCE.graze : STANCE.alert;
    this.moving.value = 0;
    const k = ease(eating ? 2.2 : 4.5, dt);
    for (let i = 0; i < target.length; i++) {
      this.angles[i] = lerp(this.angles[i], target[i], k);
      if (Math.abs(target[i] - this.angles[i]) > 0.02) this.moving.value = 1;
    }
    this.ears = Math.max(0, this.ears - 5 * dt);
    if (this.random() < 0.25 * dt) this.ears = 1;
    let look = 0;
    if (this.mood === 'watch') look = clamp(angleTo(this.heading, Math.atan2(eye.x - this.x, eye.z - this.z)), -1.3, 1.3);
    else if (this.mood === 'alert') look = this.side ?? 0;
    this.look = lerp(this.look, look, ease(5, dt));
    // Now and then a grazing animal shuffles a step on, its weight on hands and tail.
    let shuffle = 0;
    if (eating) {
      this.next -= dt;
      if (this.next < 0) {
        const t = Math.min(1, -this.next / 1.1);
        shuffle = Math.sin(Math.PI * t);
        const step = 0.42 * shuffle * dt;
        const to = { x: this.x + step * Math.sin(this.heading), z: this.z + step * Math.cos(this.heading) };
        this.heading += (this.veer ?? 0) * shuffle * dt;
        if (this.wildlife.isOpen(to.x, to.z) && this.apart(to, 1.5)) Object.assign(this, to);
        this.moving.value = 1;
        if (t === 1) {
          this.next = this.between(1.5, 6);
          this.veer = this.between(-0.6, 0.6);
        }
      }
    }
    const angles = this.pose = [...this.angles];
    angles[4] = this.look;
    angles[7] -= 0.22 * shuffle;
    angles[9] += 0.30 * shuffle;
    angles[3] += eating ? 0.05 * Math.sin(this.wait * 5) : 0; // tearing at the grass
    const low = poseKangaroo(this.wildlife.models.kangaroo.joints, angles, this.bones, { ears: Math.sin(this.ears * Math.PI) });
    this.lift = Math.min(0.05, Math.max(0, -low)) + 0.02 * shuffle;
  }

  bound(dt) {
    const [dx, dz] = [this.to.x - this.x, this.to.z - this.z];
    const left = Math.hypot(dx, dz);
    this.heading += clamp(angleTo(this.heading, Math.atan2(dx, dz)), -1, 1) * ease(5, dt);
    const wish = Math.min(this.top, 1.6 + left * 0.8);
    this.speed = lerp(this.speed, wish, ease(3, dt));
    // Faster kangaroos take longer bounds, not more of them.
    const period = 0.46 - 0.004 * this.speed;
    const last = this.phase;
    this.phase = (this.phase + dt / period) % 1;
    const step = this.speed * dt * (this.phase < PUSH ? 0.82 : 1.08);
    this.x += step * Math.sin(this.heading);
    this.z += step * Math.cos(this.heading);
    hopStance(this.phase, this.goal);
    const k = ease(16, dt);
    for (let i = 0; i < this.goal.length; i++) this.angles[i] = lerp(this.angles[i], this.goal[i], k);
    this.look = lerp(this.look, 0, ease(6, dt));
    this.pose = [...this.angles];
    this.pose[4] = this.look;
    const low = poseKangaroo(this.wildlife.models.kangaroo.joints, this.pose, this.bones);
    this.lift = this.phase < PUSH ? -low : Math.max(-low, hopHeight(this.phase, 0.14 + 0.035 * this.speed, this.push, this.land));
    this.moving.value = 1;
    if (left < 1.2 && this.phase < last) {
      this.to = null;
      this.mood = 'alert';
      this.wait = this.between(1.5, 5);
      this.side = this.between(-1, 1);
    }
  }
}

// Beats a second, share of the time gliding, speed, and how far off a walker puts it up.
const FLIGHT = {
  kookaburra: { beats: 4.6, glide: 0.25, speed: 8.5, shy: 6 },
  magpie: { beats: 4.4, glide: 0.2, speed: 9.5, shy: 6 },
  cockatoo: { beats: 3.4, glide: 0.35, speed: 10.5, shy: 10 },
  rosella: { beats: 8.2, glide: 0.35, speed: 11, shy: 8 },
  galah: { beats: 4.8, glide: 0.1, speed: 11, shy: 9 },
};
const FORAGES = { magpie: 0.9, galah: 0.75, rosella: 0.3 };

class Bird extends Animal {
  constructor(wildlife, species, home, seed) {
    super(wildlife, species, seed);
    this.home = home;
    this.stride = this.nod = this.look = this.aim = this.crest = this.tail = this.stroke = 0;
    this.song = 0;
    this.settle(this.spot());
    this.wait = this.between(4, 30);
    this.flick = this.between(0, 2);
  }

  // Somewhere to come down: open ground to feed on, or a free perch.
  spot() {
    const { home, wildlife } = this;
    const feeds = home.ground && this.random() < (FORAGES[this.species] ?? 0);
    const free = home.perches.filter((p) => !p.taken);
    if (feeds) {
      const at = home.ground;
      const a = this.random() * TAU;
      const r = 9 * Math.sqrt(this.random());
      const p = wildlife.nearestOpen(at.x + r * Math.cos(a), at.z + r * Math.sin(a), at, LAWN);
      return { ...p, y: wildlife.height(p.x, p.z), heading: this.random() * TAU, ground: true };
    }
    // The best lookout is never empty for long.
    if (free[0] === home.perches[0] && this.random() < 0.7) return free[0];
    return free[Math.floor(this.random() * free.length)] ?? this.at;
  }

  settle(at) {
    this.at = at;
    if (!at.ground) at.taken = this;
    this.x = at.x;
    this.y = at.y;
    this.z = at.z;
    this.heading = at.ground ? this.heading ?? at.heading : at.heading + (this.random() < 0.5 ? 0 : Math.PI) + this.between(-0.4, 0.4);
    this.perch.value.set(...(at.perch ?? [0, 0, 0, 0]));
    this.branch.value.set(...(at.branch ?? [0, 0, 0, 0]));
    this.pitch = this.roll = 0;
    this.flight = null;
    this.wait = this.between(14, 55);
    this.stop = 0;
  }

  fly(to = this.spot()) {
    if (this.flight) return;
    const from = { x: this.x, y: this.y + 0.12, z: this.z };
    if (this.at.taken === this) this.at.taken = null;
    if (!to.ground) to.taken = this;
    this.perch.value.set(0, 0, 0, 0);
    const d = Math.hypot(to.x - from.x, to.y - from.y, to.z - from.z);
    this.flight = { from, to, t: 0, d, time: d / FLIGHT[this.species].speed + 0.9, rise: Math.min(9, 0.8 + 0.12 * d), wide: this.between(-0.22, 0.22) * d };
    this.stroke = 0;
  }

  // Slow away from the perch, steady, and slow on to the next.
  along(t, out) {
    const { from, to, rise, wide, d } = this.flight;
    const s = t < 0.2 ? (t * t) / 0.32 : t > 0.8 ? 1 - ((1 - t) * (1 - t)) / 0.32 : (t - 0.1) / 0.8;
    const bow = Math.sin(Math.PI * s);
    const [nx, nz] = [(to.z - from.z) / (d || 1), (from.x - to.x) / (d || 1)];
    out.x = lerp(from.x, to.x, s) + nx * wide * bow;
    out.z = lerp(from.z, to.z, s) + nz * wide * bow;
    out.y = lerp(from.y, to.y + 0.10, s) + rise * bow;
    return out;
  }

  update(dt, eye, { calm, shy }) {
    const { species, wildlife } = this;
    const near = Math.hypot(this.x - eye.x, this.y - eye.y, this.z - eye.z);
    if (this.flight) return this.travel(dt);
    this.wait -= dt;
    if (near < FLIGHT[species].shy * shy * this.home.shy && this.stop <= 0) {
      const spots = Array.from({ length: 5 }, () => this.spot());
      const away = (p) => Math.hypot(p.x - eye.x, p.z - eye.z);
      this.stop = 2;
      this.fly(spots.reduce((a, b) => (away(b) > away(a) ? b : a)));
      return this.travel(dt);
    }
    if (this.wait < 0) {
      this.wait = this.between(14, 55);
      if (calm) {
        this.fly();
        if (species === 'cockatoo' || species === 'galah') this.home.flock.forEach((b) => { if (b !== this && b.random() < 0.8) b.wait = Math.min(b.wait, b.between(0.2, 2.2)); });
        return this.travel(dt);
      }
    }
    this.stop = Math.max(0, this.stop - dt);
    this.flick -= dt;
    if (this.flick < 0) {
      this.flick = this.between(0.6, 3.4);
      this.aim = this.between(-1.1, 1.1);
      if (this.random() < 0.3) this.tail = 0.35;
      if (species === 'cockatoo' && this.random() < 0.2) this.crest = 0.9;
    }
    this.look = lerp(this.look, this.aim, ease(14, dt)); // birds turn their heads in jerks
    this.tail = lerp(this.tail, 0, ease(6, dt));
    this.crest = lerp(this.crest, 0, ease(0.8, dt));
    this.moving.value = Math.abs(this.look - this.aim) > 0.05 ? 1 : 0;
    this.lean = 0;
    let nod = 0;
    this.song = Math.max(0, this.song - dt);
    if (this.song > 0) nod = -0.55 * smoothstep(0, 0.6, this.song) + 0.07 * Math.sin(this.song * 38);
    if (this.at.ground) this.forage(dt);
    this.pitch = lerp(this.pitch, this.lean, ease(12, dt));
    posePerched(wildlife.models[species].joints, this.bones, { look: this.look * (this.song > 0 ? 0.2 : 1), nod: nod - 0.4 * this.pitch, tail: this.tail, crest: this.crest, stride: this.stride });
  }

  // Walks a few steps, stops, stabs at the ground.
  forage(dt) {
    this.act = (this.act ?? this.between(0, 3)) - dt;
    if (this.act < 0) {
      this.walking = !this.walking;
      this.act = this.walking ? this.between(0.8, 2.6) : this.between(0.9, 3.5);
      this.veer = this.between(-1.2, 1.2);
      this.pecks = this.random() < 0.7;
    }
    if (this.walking) {
      const pace = this.species === 'magpie' ? 0.55 : 0.22;
      const x = this.x + pace * dt * Math.sin(this.heading);
      const z = this.z + pace * dt * Math.cos(this.heading);
      this.heading += this.veer * dt;
      if (this.wildlife.isOpen(x, z, LAWN)) {
        this.x = x;
        this.z = z;
      } else this.heading += 3 * dt;
      this.stride += (dt * pace * 7) / (0.3 + 2 * BIRDS[this.species].leg);
      this.moving.value = 1;
    } else {
      this.stride = lerp(this.stride, Math.round(this.stride / Math.PI) * Math.PI, ease(10, dt));
      if (this.pecks) {
        this.lean = 0.85 * smoothstep(0.35, 0.8, Math.sin(this.act * 4.2));
        if (this.lean > 0 || this.pitch > 0.05) this.moving.value = 1;
      }
    }
    this.y = this.wildlife.height(this.x, this.z);
  }

  travel(dt) {
    const f = this.flight;
    const { beats, glide } = FLIGHT[this.species];
    f.t += dt / f.time;
    if (f.t >= 1) {
      const heading = this.heading;
      this.settle(f.to);
      if (f.to.ground) this.heading = heading;
      return this.update(0, { x: Infinity, y: 0, z: 0 }, { calm: false, shy: 0 });
    }
    const [p, q] = [this.along(f.t, {}), this.along(Math.min(1, f.t + 0.01), {})];
    const old = this.heading;
    const run = Math.hypot(q.x - p.x, q.z - p.z);
    if (run > 1e-4) this.heading += angleTo(this.heading, Math.atan2(q.x - p.x, q.z - p.z)) * ease(f.t < 0.1 ? 12 : 7, dt);
    const rate = dt > 0 ? angleTo(old, this.heading) / dt : 0;
    this.roll = lerp(this.roll, clamp(-0.6 * rate, -0.8, 0.8), ease(5, dt));
    const left = (1 - f.t) * f.time;
    const flare = smoothstep(0.75, 0.15, left);
    const climb = Math.atan2(q.y - p.y, Math.max(run, 1e-3));
    this.pitch = lerp(this.pitch, -0.6 * clamp(climb, -0.7, 0.8) - 0.75 * flare, ease(9, dt));
    this.x = p.x;
    this.y = Math.max(p.y, this.wildlife.height(p.x, p.z) + 0.15);
    this.z = p.z;
    // Work hard at each end; between them, glide or beat steadily.
    const busy = f.t * f.time < 1.2 || left < 1;
    const cycle = (f.t * f.time * 0.55 + this.size * 7) % 1;
    const resting = !busy && cycle < glide;
    this.effort = lerp(this.effort ?? 1, resting ? 0.04 : busy ? 1.15 : 0.85, ease(9, dt));
    this.stroke += dt * TAU * beats * (busy ? 1.15 : 1);
    poseFlying(this.wildlife.models[`${this.species}-flying`].joints, this.bones, { beat: this.stroke, strength: this.effort, tail: 0.45 * flare });
    this.moving.value = 1;
  }

  form() { return this.flight ? `${this.species}-flying` : this.species; }
}

// Who lives in a cell: how many of the cells they could use have them, and how many come.
const FAMILIES = [
  { species: 'kookaburra', share: 0.50, count: [2, 3], low: 0.12, high: 0.45, posts: true },
  { species: 'magpie', share: 0.45, count: [2, 4], ground: true, low: 0.3, high: 0.8, posts: true },
  { species: 'cockatoo', share: 0.22, count: [5, 8], crown: true },
  { species: 'rosella', share: 0.34, count: [2, 4], ground: true, low: 0.2, high: 0.6 },
  { species: 'galah', share: 0.18, count: [4, 7], ground: true, crown: true },
];

// Families that always live where the Places menu says to look for them: a mob
// that keeps close together, and one gum with bare limbs enough for three
// kookaburras who are used to company.
const KNOWN = [
  { species: 'kangaroo', x: 68, z: -982, spread: 10, count: [7, 9] },
  { species: 'kookaburra', x: -752.7, z: -1218.3, reach: 1, each: 6, high: 0.75, posts: false, count: [3, 3], shy: 0.4 },
];

export class Wildlife {
  constructor(viewer, { models, open }, posts, shared) {
    this.viewer = viewer;
    this.open = open;
    this.posts = posts;
    this.shared = { ...shared, ...pick('uViewProj', 'uCamera', 'uSunDir', 'uSunLight', 'uSH', 'uFrame', 'uWet', 'uWind', 'uGusts', 'uTime') };
    this.models = {};
    for (const [name, levels] of Object.entries(models)) {
      const { position } = levels[0];
      let [lo, hi] = [Infinity, -Infinity];
      for (let i = 2; i < position.length; i += 3) {
        lo = Math.min(lo, position[i]);
        hi = Math.max(hi, position[i]);
      }
      this.models[name] = { joints: levels[0].joints, length: hi - lo, levels: levels.map(geometry) };
    }
    this.footholds = viewer.trees.shapes.map(footholds);
    this.crowns = viewer.trees.shapes.map(crownTops);
    this.homes = new Map();
    this.age = [0, 0];
  }

  // Grass well clear of roads, fences, creeks and houses, by 10 m squares.
  isOpen(x, z, kind) {
    const { cell, x0, z0, width, height, data } = this.open;
    const [i, j] = [Math.floor((x - x0) / cell), Math.floor((z - z0) / cell)];
    const here = i >= 0 && j >= 0 && i < width && j < height ? data[j * width + i] : 0;
    return kind ? here === kind : here > 0;
  }

  height(x, z, slope) {
    return this.viewer.dem.at(x, z, slope) + (this.viewer.ground.paint.lift(x, z) || 0);
  }

  // The closest open spot on the way back to one that is known to be open.
  nearestOpen(x, z, home, kind) {
    for (let t = 0; t < 1; t += 0.1) {
      const [u, v] = [lerp(x, home.x, t), lerp(z, home.z, t)];
      if (this.isOpen(u, v, kind) && !this.blocked(u, v, 1.2)) return { x: u, z: v };
    }
    return { x: home.x, z: home.z };
  }

  blocked(x, z, room) {
    let hit = false;
    this.viewer.trees.around(x, z, room + 1, (t) => { if (Math.hypot(t.x - x, t.z - z) < room + 0.12 * t.wide) hit = true; });
    return hit;
  }

  // Whether low leaves hide a spot.
  shaded(x, z) {
    let hidden = false;
    const { trees } = this.viewer;
    trees.around(x, z, 6, (t) => { if (t.height > 1 && t.height < 12 && Math.hypot(t.x - x, t.z - z) < 0.4 + t.wide * trees.shapes[t.shape].radius) hidden = true; });
    return hidden;
  }

  clear(x0, z0, x1, z1) {
    const n = Math.ceil(Math.hypot(x1 - x0, z1 - z0) / 2);
    const slope = [0, 0];
    for (let i = 1; i <= n; i++) {
      const [x, z] = [lerp(x0, x1, i / n), lerp(z0, z1, i / n)];
      if (!this.isOpen(x, z) || this.blocked(x, z, 0.9)) return false;
      this.viewer.dem.at(x, z, slope);
      if (Math.hypot(...slope) > 0.45) return false;
    }
    return true;
  }

  perches(x, z, { low, high, posts, crown, reach = 48, each = 2 }) {
    const { trees } = this.viewer;
    const found = [];
    const trunks = [];
    trees.around(x, z, reach, (t) => { if (t.height > 6 && GUMS.includes(t.form)) trunks.push({ ...t }); });
    trunks.sort((a, b) => (crown ? b.height - a.height : Math.hypot(a.x - x, a.z - z) - Math.hypot(b.x - x, b.z - z)));
    for (const tree of trunks.slice(0, 14)) {
      const shape = trees.shapes[tree.shape];
      const bare = crown ? this.crowns[tree.shape]
        : this.footholds[tree.shape].filter(({ p, room }) => room > 0.7 && p[1] > low * shape.height && p[1] < high * shape.height).slice(0, 8);
      const first = Math.floor(tree.hash * 97);
      for (let i = 0; i < Math.min(each, bare.length); i++) found.push(foothold(bare[(first + i) % bare.length], shape, tree));
    }
    if (posts) {
      const near = [];
      for (const p of this.posts) for (let i = 0; i < p.length; i += 4) {
        if (Math.floor(p[i + 3]) !== 0) continue;
        const d = Math.hypot(p[i] - x, p[i + 2] - z);
        if (d < reach) near.push([d, { x: p[i], y: p[i + 1] + (p[i + 3] % 1) * 10, z: p[i + 2], heading: d * 7 }]);
      }
      near.sort((a, b) => a[0] - b[0]);
      found.unshift(...near.filter(([, p], i) => i % 3 === 0 && !this.shaded(p.x, p.z)).slice(0, 6).map(([, p]) => p));
    }
    return found;
  }

  // An open spot in a cell with room around it, or null.
  paddock(i, j, rnd, kind, least) {
    const slope = [0, 0];
    let best = null;
    for (let k = 0; k < 14; k++) {
      const [x, z] = [(i + rnd()) * CELL, (j + rnd()) * CELL];
      if (!this.isOpen(x, z, kind)) continue;
      this.viewer.dem.at(x, z, slope);
      if (Math.hypot(...slope) > 0.3) continue;
      let room = 0;
      for (let a = -3; a <= 3; a++) for (let b = -3; b <= 3; b++) room += this.isOpen(x + a * 10, z + b * 10, kind);
      if ((!best || room > best.room) && !this.blocked(x, z, 2)) best = { x, z, room };
    }
    return best && best.room >= least ? best : null;
  }

  settleCell(i, j) {
    const seed = Math.imul(i + 4096, 73856093) ^ Math.imul(j + 4096, 19349663);
    const rnd = random(seed);
    const animals = [];
    const known = KNOWN.filter((k) => Math.floor(k.x / CELL) === i && Math.floor(k.z / CELL) === j);
    const field = this.paddock(i, j, rnd, undefined, 34);
    const lawn = this.paddock(i, j, rnd, LAWN, 5);
    const join = (animal) => {
      animals.push(animal);
      return animal;
    };
    const mob = known.find((k) => k.species === 'kangaroo') ?? (field && rnd() < 0.42 ? field : null);
    if (mob) {
      const { spread = 17, count: [least, most] = [4, 8] } = mob;
      const home = { x: mob.x, z: mob.z, spread, mob: [] };
      const count = Math.round(lerp(least, most, rnd()));
      for (let n = 0; n < count; n++) join(new Kangaroo(this, home, seed + 101 * n));
    }
    for (const [n, usual] of FAMILIES.entries()) {
      const own = known.find((k) => k.species === usual.species);
      const family = { ...usual, ...own };
      const chance = rnd();
      const [u, v, w] = [rnd(), rnd(), rnd()];
      if (!own && chance > family.share) continue;
      const at = own ?? (family.ground ? lawn : null) ?? { x: (i + 0.2 + 0.6 * u) * CELL, z: (j + 0.2 + 0.6 * v) * CELL };
      const perches = this.perches(at.x, at.z, family);
      if (perches.length < 3) continue;
      const home = { x: at.x, z: at.z, shy: family.shy ?? 1, perches, ground: family.ground && this.isOpen(at.x, at.z, LAWN) ? at : null, flock: [] };
      const [least, most] = family.count;
      const count = Math.min(perches.length, Math.round(lerp(least, most, w)));
      for (let b = 0; b < count; b++) home.flock.push(join(new Bird(this, family.species, home, seed + 1009 * n + 31 * b + 7)));
    }
    for (const a of animals) {
      this.viewer.scene.add(a.mesh);
      this.viewer.near.scene.add(a.shade);
    }
    return animals;
  }

  // Fills cells as the eye nears them and empties those left behind, one a frame.
  gather(eye) {
    const reach = NEAR.kangaroo;
    for (const [key, home] of this.homes) {
      if (Math.hypot(home.x - eye.x, home.z - eye.z) < reach + 1.5 * CELL) continue;
      home.animals.forEach((a) => a.dispose());
      this.homes.delete(key);
    }
    let next = null;
    const [ci, cj] = [Math.floor(eye.x / CELL), Math.floor(eye.z / CELL)];
    for (let j = cj - 3; j <= cj + 3; j++) for (let i = ci - 3; i <= ci + 3; i++) {
      const key = `${i},${j}`;
      if (this.homes.has(key)) continue;
      const [x, z] = [(i + 0.5) * CELL, (j + 0.5) * CELL];
      const far = Math.hypot(x - eye.x, z - eye.z);
      if (far < reach + 0.7 * CELL && (!next || far < next.far)) next = { key, i, j, x, z, far };
    }
    if (next) this.homes.set(next.key, { x: next.x, z: next.z, animals: this.settleCell(next.i, next.j) });
  }

  *all() {
    for (const { animals } of this.homes.values()) yield* animals;
  }

  update(dt, air, { walking = false } = {}) {
    const { viewer } = this;
    const eye = viewer.camera.position;
    if (viewer.clearance < 400) this.gather(eye);
    const perRadian = viewer.size.y / (2 * Math.tan((viewer.camera.fov * Math.PI) / 360));
    const mood = { calm: air.day > 0.12 && air.rain < 1.5 && Math.hypot(...air.wind) < 10, shy: walking ? 1 : 1.3 };
    const stir = [false, false];
    for (const a of this.all()) {
      const off = Math.hypot((a.x ?? 0) - eye.x, (a.z ?? 0) - eye.z);
      const seen = off < NEAR[a.kind] && viewer.clearance < 400 && (a.kind === 'kangaroo' || air.day > 0.02);
      if (!seen) {
        a.mesh.visible = a.shade.visible = false;
        continue;
      }
      if (a.kind === 'kangaroo') a.update(dt, eye, walking ? 9 : 12);
      else a.update(dt, eye, mood);
      a.draw(a.kind === 'kangaroo' ? 'kangaroo' : a.form(), eye, perRadian);
      if (a.shade.visible && a.moving.value) {
        if (a.far < 34) stir[0] = true;
        else if (a.kind === 'kangaroo') stir[1] = true;
      }
    }
    // The shadow maps are only redrawn when something in them has moved, and
    // not at every frame even then.
    [1 / 30, 1 / 8].forEach((least, k) => {
      this.age[k] += dt;
      if (!stir[k] || this.age[k] < least) return;
      this.age[k] = 0;
      viewer.near.cascades[k].centre.x = NaN;
    });
  }

  // The nearest bird of a kind lifts its head and calls, if there is one in earshot.
  sing(species) {
    const eye = this.viewer.camera.position;
    let best = null;
    for (const a of this.all()) {
      if (a.species !== species || a.flight || !a.mesh.visible || !(a.far < 75) || (best && best.far <= a.far)) continue;
      best = a;
    }
    if (!best) return null;
    best.song = 5; // seconds
    best.wait = Math.max(best.wait, 6);
    return { x: best.x, y: Math.max(best.y + 0.2, eye.y - 30), z: best.z };
  }
}

function geometry({ position, normal, tint, joint, hold, index }) {
  const g = unbounded(new THREE.BufferGeometry());
  g.setAttribute('position', new THREE.BufferAttribute(position, 3));
  g.setAttribute('normal', new THREE.BufferAttribute(normal, 4, true));
  g.setAttribute('tint', new THREE.BufferAttribute(tint, 4, true));
  g.setAttribute('joint', new THREE.BufferAttribute(joint, 4));
  g.setAttribute('hold', new THREE.BufferAttribute(hold, 4, true));
  g.setIndex(new THREE.BufferAttribute(index, 1));
  return settled(g);
}
