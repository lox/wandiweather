// Names over places, and each station's temperature where the station stands.
import { THREE, vec3 } from './gpu.js';
import { EARTH_RADIUS } from './frame.js';

const NAME = 30; // pixels from a place up to the middle of its name
const corners = [vec3(), vec3(), vec3(), vec3()];
const [line, edge, normal, up, back, text] = Array.from({ length: 6 }, () => vec3());

export class Labels {
  constructor(root, viewer) {
    this.root = root;
    this.viewer = viewer;
    this.items = new Map();
    this.turn = 0;
    this.shown = true;
    this.keepOff = []; // boxes on the screen that labels stay out of
  }

  // Adds a label, or changes the text of one that is there. reach is how far
  // away it can be read.
  put(id, { name, detail = '', x, z, lift = 14, reach, station = false }) {
    let item = this.items.get(id);
    if (!item) {
      const node = document.createElement('div');
      node.className = station ? 'label station' : 'label';
      node.append(document.createElement(station ? 'span' : 'b'), document.createElement('small'));
      this.root.append(node);
      item = { node, y: this.viewer.dem.at(x, z) + lift, x, z, reach, station, clear: false };
      this.items.set(id, item);
    }
    item.node.firstChild.textContent = name;
    item.node.lastChild.textContent = detail;
    item.width = item.node.offsetWidth;
  }

  // Nothing but open air between the eye and a point: no hill, no building and no roof.
  open(point) {
    const { camera, dem, footprints, roofs } = this.viewer;
    const { x, y, z } = camera.position;
    const [dx, dy, dz] = [point.x - x, point.y - y, point.z - z];
    const far = Math.hypot(dx, dz);
    for (let k = 1; k < 40; k++) {
      const t = k / 40;
      const sag = (far * far * t * (1 - t)) / (2 * EARTH_RADIUS); // the Earth bulges between them
      if (dem.at(x + dx * t, z + dz * t) + sag > y + dy * t) return false;
    }
    for (let i = 0; i < footprints.length; i += 6) {
      const ox = x - footprints[i];
      const oz = z - footprints[i + 1];
      const a = footprints[i + 2];
      const b = footprints[i + 3];
      if (Math.abs(ox * dz - oz * dx) > (a + b) * far) continue; // well to one side
      const c = Math.cos(footprints[i + 4]);
      const s = Math.sin(footprints[i + 4]);
      let from = 0; // the share of the way that lies over the building
      let to = 1;
      for (const [p, d, half] of [[ox * c - oz * s, dx * c - dz * s, a], [ox * s + oz * c, dx * s + dz * c, b]]) {
        from = Math.max(from, Math.min((-half - p) / d, (half - p) / d));
        to = Math.min(to, Math.max((-half - p) / d, (half - p) / d));
      }
      if (from < to && y + dy * (dy > 0 ? from : to) < footprints[i + 5]) return false;
    }
    line.set(dx, dy, dz);
    for (let i = 0; i < roofs.length; i += 12) {
      corners.forEach((c, k) => c.fromArray(roofs, i + 3 * k).sub(camera.position));
      const [a, b, , d] = corners;
      normal.subVectors(b, a).cross(edge.subVectors(d, a));
      const t = normal.dot(a) / normal.dot(line); // the share of the way to the roof's plane
      if (!(t > 0 && t < 1)) continue;
      // It goes through the roof if it passes every edge on the same side.
      const sides = corners.map((c, k) => edge.crossVectors(c, corners[(k + 1) % 4]).dot(line));
      if (Math.min(...sides) >= 0 || Math.max(...sides) <= 0) return false;
    }
    return true;
  }

  update(showStations = true) {
    this.root.hidden = !this.shown;
    if (!this.shown) return;
    const { camera, viewProj, canvas } = this.viewer;
    const [w, h] = [canvas.clientWidth, canvas.clientHeight];
    const list = [...this.items.values()];
    // Looking for what is in the way is slow, so do a few each frame. A name is drawn above its
    // place, so a place in sight under the eaves of a shelter could have its name on the roof.
    const rise = (NAME * 2 * Math.tan((camera.fov * Math.PI) / 360)) / h; // up the view, for each metre ahead
    camera.matrixWorld.extractBasis(edge, up, back);
    for (let k = 0; k < 3; k++) {
      const item = list[this.turn++ % list.length];
      if (!item) continue;
      text.copy(item).addScaledVector(up, -rise * line.subVectors(item, camera.position).dot(back));
      item.clear = this.open(item) && this.open(text);
    }
    const taken = [...this.keepOff];
    const p = new THREE.Vector4();
    for (const item of list) {
      const [dx, dy, dz] = [item.x - camera.position.x, item.y - camera.position.y, item.z - camera.position.z];
      item.far = Math.hypot(dx, dz);
      p.set(dx, dy - (item.far * item.far) / (2 * EARTH_RADIUS), dz, 1).applyMatrix4(viewProj);
      item.at = p.w > 0 ? [(p.x / p.w * 0.5 + 0.5) * w, (0.5 - p.y / p.w * 0.5) * h] : null;
    }
    list.sort((a, b) => b.station - a.station || a.far - b.far);
    for (const item of list) {
      const { at, node, width, far, reach, station } = item;
      let seen = (!station || showStations) && at && item.clear && far < reach && far > (station ? 60 : 45) && at[0] > -80 && at[0] < w + 80 && at[1] > 40 && at[1] < h - 40;
      if (seen) {
        const box = [at[0] - width / 2 - 5, at[1] - 62, at[0] + width / 2 + 5, at[1] - 16];
        seen = !taken.some((b) => box[0] < b[2] && box[2] > b[0] && box[1] < b[3] && box[3] > b[1]);
        if (seen) taken.push(box);
        node.style.transform = `translate(${at[0].toFixed(1)}px, ${at[1].toFixed(1)}px) translate(-50%, -100%)`;
      }
      node.classList.toggle('seen', Boolean(seen));
    }
  }
}
