// The camera can follow the harness or sit at the pilot's eye. The chase
// offset is purely visual and never becomes the visitor's next position.
import { clamp, lerp, smoothstep } from './maths.js';
import { THREE, vec3 } from './gpu.js';
import { Updrafts } from './updrafts.js';
import { placeWing, wing } from './wing.js';

const OPEN_TIME = 0.9; // seconds for the camera to ease out at launch

export class GlideView {
  constructor(viewer) {
    this.viewer = viewer;
    this.mesh = wing();
    this.aim = vec3();
    this.mesh.visible = false;
    this.updrafts = new Updrafts();
    viewer.scene.add(this.mesh, this.updrafts.mesh);
    // The fabric moves relative to the suspension lines. Reproject it
    // with the same local transform as the vertex shader.
    const { mesh } = this;
    viewer.tracked = {
      get visible() { return mesh.visible; },
      matrixWorld: new THREE.Matrix4(),
    };
    this.firstPerson = false;
  }

  // Hold the chase shot through the last strides. Briefly dim the valley
  // around a cut to eye height, leaving instruments and controls visible.
  // Both halves follow runout time, including pauses and slow frames.
  handoff(time = 0) {
    const cut = 1.2;
    const gap = Math.abs(time - cut);
    const style = this.viewer.canvas?.style;
    if (style) style.opacity = gap < 0.26 ? String(smoothstep(0.06, 0.26, gap)) : '';
    return time >= cut;
  }

  open(ready = false) {
    this.handoff();
    // Practice starts with the wing flying and the view already framed.
    this.elapsed = ready ? OPEN_TIME : 0;
    this.nextWisps = 0;
    this.pitch = this.viewer.pitch;
    this.viewer.post.reset = true;
  }

  switchView() {
    this.handoff();
    this.firstPerson = !this.firstPerson;
    this.viewer.post.reset = true;
  }

  close(p, eye) {
    this.handoff();
    const { viewer } = this;
    this.mesh.visible = false;
    this.updrafts.mesh.visible = false;
    viewer.roll = 0;
    viewer.camera.position.set(p.x, p.y + eye, p.z);
    viewer.yaw = p.heading;
    viewer.pitch = -0.14;
    viewer.post.reset = true;
  }

  // Project the banking tips, crown and feet into the label layout.
  labelBox() {
    if (!this.mesh.visible) return null;
    const { camera, canvas } = this.viewer;
    const point = vec3();
    let left = Infinity, right = -Infinity, top = Infinity, bottom = -Infinity;
    for (const [x, y] of [[-5.6, 4], [5.6, 4], [-4.4, 5.9], [4.4, 5.9], [-2, 7.3], [2, 7.3], [0, -0.5]]) {
      const frame = y < 0 ? this.mesh.matrixWorld : this.viewer.tracked.matrixWorld;
      point.set(x, y, 0).applyMatrix4(frame).project(camera);
      const u = (1 + point.x) * canvas.clientWidth / 2;
      const v = (1 - point.y) * canvas.clientHeight / 2;
      left = Math.min(left, u);
      top = Math.min(top, v);
      right = Math.max(right, u);
      bottom = Math.max(bottom, v);
    }
    return [left - 8, top - 20, right + 8, bottom + 8];
  }

  follow(p, dt, calm, air) {
    const { viewer, mesh } = this;
    const { camera } = viewer;
    this.elapsed += dt;
    const ease = calm ? 1 : smoothstep(0, OPEN_TIME, this.elapsed);
    const landed = p.result === 'landed';
    const time = landed ? p.runTime : 0;
    // Reduced motion stays put until Walk. Pilot view is already at the eye.
    const atEye = landed && this.handoff(calm || this.firstPerson ? 0 : time);
    if (atEye && mesh.visible) viewer.post.reset = true;
    const chase = this.firstPerson || atEye ? 0 : ease;
    const walking = smoothstep(0.35, 1.2, time);
    // Trail the path through the air so the wing can yaw across the view.
    // The pilot's eye and reduced-motion view stay aligned with the wing.
    const flying = calm || (p.running && !landed) ? 0 : 1 - smoothstep(0, 0.9, time);
    const slip = (p.course ?? p.heading) - p.heading;
    viewer.yaw = p.heading + 0.65 * chase * flying * Math.atan2(Math.sin(slip), Math.cos(slip));
    const dive = flying * (p.spiral ?? 0);
    // Follow the settling wing down to the runner without closing the gap.
    const focus = 4 - 1.2 * dive - (calm ? 0 : 1.6 * walking);
    const dip = this.firstPerson && !calm ? 0.18 * (p.compression ?? 0) + 0.1 * (p.stumble ?? 0) : 0;
    const target = lerp(1.2 + 0.5 * p.standing - dip, focus, chase);
    const back = Math.max(19, 12 / camera.aspect) * chase;
    const dx = Math.sin(viewer.yaw), dz = Math.cos(viewer.yaw);
    mesh.visible = back > 5;
    let offset = 0;
    if (mesh.visible) {
      placeWing(mesh, p);
      const fabric = viewer.tracked.matrixWorld.multiplyMatrices(mesh.matrixWorld, mesh.material.uniforms.uFoil.value);
      // Centre the tips horizontally as the pilot swings under the wing.
      // Limit the pan so the harness stays in frame through a reversal.
      const aim = this.aim.set(0, 4, 0).applyMatrix4(fabric);
      offset = clamp((aim.x - p.x) * dz + (aim.z - p.z) * dx, -5.5, 5.5) * chase;
    }
    const x = p.x - dx * back + dz * offset;
    const z = p.z + dz * back + dx * offset;
    // Let the seat fall away from the chase camera on stall entry.
    // In the harness, follow the same drop with the pilot's gaze.
    const drop = calm ? 0 : p.stallDrop ?? 0;
    const lag = 0.65 * drop * chase;
    const y = Math.max(p.y + target + back * (0.4 + 0.24 * dive) + lag, viewer.dem.at(x, z) + 3 * chase);
    camera.position.set(x, y, z);
    // On a short portrait screen the time strip occupies the lower third.
    const room = camera.aspect < 1 ? 0.085 * smoothstep(730, 550, viewer.canvas.clientHeight) : 0;
    const pitch = back > 0.01 ? -Math.atan2(y - p.y - target, back) - room : -0.24;
    viewer.pitch = lerp(this.pitch, lerp(lerp(-0.24, -0.14, walking), pitch, chase), ease);
    if (!calm) viewer.pitch += this.firstPerson ? 0.55 * p.bodyPitch - 0.065 * drop : 0.12 * p.bodyPitch;
    viewer.roll = this.firstPerson && !calm ? -0.62 * p.bodyRoll : 0;
    // The shader moves the wisps continuously between samples of the air.
    if (this.elapsed >= this.nextWisps) {
      this.updrafts.update(camera.position, air, viewer.dem);
      this.nextWisps = this.elapsed + 0.25;
    }
  }
}
