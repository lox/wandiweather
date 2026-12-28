// The camera can follow the harness or sit at the pilot's eye. The chase
// offset is purely visual and never becomes the visitor's next position.
import { lerp, smoothstep } from './maths.js';
import { vec3 } from './gpu.js';
import { Updrafts } from './updrafts.js';
import { wing } from './wing.js';

export class GlideView {
  constructor(viewer) {
    this.viewer = viewer;
    this.mesh = wing();
    this.mesh.visible = false;
    this.updrafts = new Updrafts();
    viewer.scene.add(this.mesh, this.updrafts.mesh);
    viewer.tracked = this.mesh;
    this.firstPerson = false;
  }

  open() {
    this.elapsed = 0;
    this.nextWisps = 0;
    this.pitch = this.viewer.pitch;
    this.viewer.post.reset = true;
  }

  switchView() {
    this.firstPerson = !this.firstPerson;
    this.viewer.post.reset = true;
  }

  close(p, eye) {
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
    for (const [x, y] of [[-5.6, 4], [5.6, 4], [-2, 7.3], [2, 7.3], [0, -0.5]]) {
      point.set(x, y, 0).applyMatrix4(this.mesh.matrixWorld).project(camera);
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
    viewer.yaw = p.heading;
    const ease = calm ? 1 : smoothstep(0, 0.9, this.elapsed);
    // Ease back into the harness as the ground approaches.
    const chase = this.firstPerson ? 0 : ease * smoothstep(1, 6, p.height);
    const back = Math.max(19, 12 / camera.aspect) * chase;
    const x = p.x - Math.sin(p.heading) * back;
    const z = p.z + Math.cos(p.heading) * back;
    const y = Math.max(p.y + lerp(1.2, 4, chase) + back * 0.4, viewer.dem.at(x, z) + 3 * chase);
    camera.position.set(x, y, z);
    // On a short portrait screen the time strip occupies the lower third.
    const room = camera.aspect < 1 ? 0.085 * smoothstep(730, 550, viewer.canvas.clientHeight) : 0;
    const pitch = -Math.atan2(y - p.y - lerp(1.2, 4, chase), back) - room;
    viewer.pitch = lerp(this.pitch, lerp(-0.24, pitch, chase), ease);
    viewer.roll = this.firstPerson && !calm ? -0.45 * p.bank : 0;
    // The shader moves the wisps continuously between samples of the air.
    if (this.elapsed >= this.nextWisps) {
      this.updrafts.update(camera.position, air, viewer.dem);
      this.nextWisps = this.elapsed + 0.25;
    }
    mesh.visible = back > 5;
    if (!mesh.visible) return;
    mesh.position.set(p.x, p.y + 0.5, p.z);
    mesh.rotation.set(0, -p.heading, -p.bank, 'YXZ');
    mesh.updateMatrixWorld();
  }
}
