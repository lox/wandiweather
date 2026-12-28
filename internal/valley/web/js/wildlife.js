// A small neighbourhood around the walker. Use real elapsed time for
// movement even when playing through a day on the weather strip.
import { Birds } from './birds.js';
import { cockatooRange, drawCockatoo } from './cockatoos.js';
import { Drift } from './drift.js';
import { FaunaBatch } from './fauna.js';
import { uniform, vec3 } from './gpu.js';
import { Kangaroos } from './kangaroos.js';
import { smoothstep } from './maths.js';
import { drawBird } from './plumage.js';

export class Wildlife {
  constructor(viewer, shared) {
    this.viewer = viewer;
    this.batch = new FaunaBatch(viewer.scene, shared);
    this.visibleBirds = [];
    this.residents = [];
    // Three vec4s per member of a mob, shared with both layers of grass.
    this.grazing = { uForage: uniform(vec3()), uGrazerCount: uniform(0), uGrazers: uniform(new Float32Array(5 * 12)) };
    this.reset();
  }

  // Preserve the current mob and flock across a staged preview. The
  // renderer and grass uniforms are shared and refilled each frame.
  snapshot() {
    const { birds, kangaroos, drift, seconds } = this;
    return { birds, kangaroos, drift, seconds };
  }

  reset(options) {
    const { viewer } = this;
    this.birds = new Birds(viewer, viewer.habitat, options);
    this.grazing.uGrazerCount.value = 0;
    this.kangaroos = new Kangaroos(viewer, options);
    this.drift = new Drift(viewer, viewer.habitat);
    this.seconds = 0;
  }

  // Only the long-lens previews follow a subject. The perch is populated
  // asynchronously when the tree worker finishes, just as for the calls.
  focus(subject) {
    if (!subject) return 0;
    const bird = typeof subject === 'string';
    const target = bird ? this.birds.singer(subject) : this.batch.kangarooCount && subject;
    if (!target || (bird && target.distance > 8)) return 0;
    const { x, y, z, scale } = target;
    const { camera } = this.viewer;
    const p = vec3(x, y + (bird ? 0.13 : 0.85) * scale, z).applyMatrix4(camera.matrixWorldInverse);
    const half = -p.z / camera.projectionMatrix.elements[5];
    return p.z < -1 && p.z > -55 && Math.abs(p.x) < camera.aspect * half && Math.abs(p.y) < half ? -p.z : 0;
  }

  // At the usual 62° and 1080 render pixels vertically, a metre at unit
  // distance spans ~900 pixels. Rescale only the mesh thresholds as the
  // lens or render resolution changes. Behaviour and calls stay in metres.
  get viewScale() {
    const { camera, size } = this.viewer;
    if (!size) return 1;
    const perRadian = size.y / (2 * Math.tan(camera.fov * Math.PI / 360));
    return perRadian / 900;
  }

  // Calls continue in every direction. Only assemble feathers in the
  // viewing cone, including a margin for the wings at the edge.
  drawBirds(viewScale = this.viewScale) {
    const { viewer: { camera, pitch, yaw }, batch, birds } = this;
    const { x, y, z } = camera.position;
    const cone = 1 / Math.hypot(1, Math.tan(camera.fov * Math.PI / 360) * Math.hypot(1, camera.aspect));
    const dx = Math.sin(yaw) * Math.cos(pitch), dy = Math.sin(pitch), dz = -Math.cos(yaw) * Math.cos(pitch);
    const visible = b => (b.x - x) * dx + (b.y - y) * dy + (b.z - z) * dz >= cone * b.distance - 1;
    const list = this.visibleBirds;
    list.length = 0;
    for (const b of birds.cockatoos) {
      if (b.distance < (b.spread ? 185 : 55) && visible(b)) list.push(b);
    }
    // Leave space for five close kangaroos, residents and insects even
    // when an entire flock sweeps past the camera. Preserve true distances
    // for spatial sound and focus, and preserve the flock's departure order.
    list.sort((a, b) => cockatooRange(a) - cockatooRange(b));
    for (let i = 0; i < list.length; i++) {
      const b = list[i];
      batch.surface = b.spread ? -1 : 1;
      drawCockatoo(batch, b, Math.max(cockatooRange(b) / viewScale, i < 4 ? 0 : i < 10 ? 10 : 23));
    }
    if (birds.aloft) return;
    // Budget for a complete distant silhouette for every visible resident.
    // Spend spare room nearest first, without reordering birds for calls.
    // plumage.test.mjs checks each tier's vertex, oval and triangle limits.
    const residents = this.residents;
    residents.length = 0;
    for (const flock of [birds.flock, birds.swallows]) {
      for (const b of flock) if (b.distance < 55 && visible(b)) residents.push(b);
    }
    residents.sort((a, b) => a.distance - b.distance);
    for (let i = 0; i < residents.length; i++) {
      if (!batch.fits(400, 8, 24)) break;
      const b = residents[i], left = residents.length - i - 1;
      const limit = batch.fits(1600 + 400 * left, 64 + 8 * left, 100 + 24 * left) ? 0
        : batch.fits(800 + 400 * left, 8 + 8 * left, 36 + 24 * left) ? 14 : 32;
      batch.surface = b.spread ? -1 : 1;
      drawBird(batch, b, Math.max(limit, b.distance / viewScale));
    }
  }

  update(dt, sun, weather, reduced) {
    const { viewer, batch, birds } = this;
    const { x, y, z } = viewer.camera.position;
    this.seconds += dt;
    const clearance = y - viewer.dem.at(x, z);
    birds.active = false;
    birds.takeoff = null;
    const patch = this.grazing.uForage.value;
    patch.z = 0;
    batch.kangarooCount = 0;
    this.grazing.uGrazerCount.value = 0;
    let nearby = false;
    if (weather.wildlife !== false && clearance < 175) {
      const viewScale = this.viewScale;
      const month = new Date(viewer.time + 10 * 3600000).getUTCMonth() + 1;
      const reaches = viewer.habitat.reaches(x, z);
      const env = { sun, weather, month, seconds: this.seconds, reduced, reaches, clearance, viewScale };
      batch.surface = 2;
      this.kangaroos.update(dt, env, batch, this.grazing);
      batch.kangarooCount = batch.skin.count;
      nearby = batch.kangarooCount > 0 && this.kangaroos.animals.some(a =>
        Math.hypot(a.x - x, a.y - y, a.z - z) < 29 * a.scale * viewScale);
      birds.update(dt, env);
      if (!birds.aloft) {
        batch.surface = 0;
        this.drift.update(dt, env, batch);
      }
      if (birds.active) {
        const area = birds.groups.forage;
        if (area) patch.set(area.x, area.z, smoothstep(56, 32, Math.hypot(area.x - x, area.z - z)));
        this.drawBirds(viewScale);
      }
    }
    batch.flush(nearby);
  }
}
