// Find additional mob territories once in the worker. Only the centres
// travel to the viewer, so a flight across the valley needs no new surveys.
import { PADDOCKS } from './habitat.js';
import { worldLine } from './ribbons.js';

export function findPaddocks({ kind, share }, { x0, y1, width, height, cell }, features, dem) {
  const open = new Uint8Array(kind.length);
  for (let k = 0; k < kind.length; k++) open[k] = kind[k] === 1 && share[k] <= 1;

  // Close every square that a feature touches, including diagonals that
  // clip a corner. Allow another 3 m beside roads, fences and banks.
  function close(x, z, halfX, halfZ) {
    const i = Math.max(0, Math.floor((x - halfX - x0) / cell));
    const end = Math.min(width, Math.floor((x + halfX - x0) / cell) + 1);
    if (i >= end) return;
    const last = Math.min(height - 1, Math.floor((z + halfZ + y1) / cell));
    for (let j = Math.max(0, Math.floor((z - halfZ + y1) / cell)); j <= last; j++) {
      open.fill(0, j * width + i, j * width + end);
    }
  }
  for (const lines of [features.roads, features.bridges, features.creeks, features.fences]) {
    for (const { p, w = 0 } of lines) {
      const line = worldLine(p), radius = w / 20 + 3;
      for (let i = 2; i < line.length; i += 2) {
        const x = line[i - 2], z = line[i - 1], dx = line[i] - x, dz = line[i + 1] - z;
        close(x + dx / 2, z + dz / 2, Math.abs(dx) / 2 + radius, Math.abs(dz) / 2 + radius);
      }
    }
  }
  for (const { p } of features.ponds) {
    const line = worldLine(p);
    const xs = line.filter((_, i) => i % 2 === 0), zs = line.filter((_, i) => i % 2 === 1);
    const left = Math.min(...xs), top = Math.min(...zs);
    const a = (Math.max(...xs) - left) / 2, b = (Math.max(...zs) - top) / 2;
    close(left + a, top + b, a + 3, b + 3);
  }
  for (const building of features.buildings) for (const [x, y, w, h] of building.r) {
    const room = Math.hypot(w, h) / 20 + 25;
    close(x / 10, -y / 10, room, room);
  }

  // The leader retreats 26 m and the mob fans out to 32.5 m. Keep
  // the whole 70 m square free so even a return bound stays on grass.
  const clear = Math.ceil(34 / cell - 0.5), reach = Math.floor(60 / cell);
  const sites = [], slope = [0, 0];
  const spaced = (x, z, [u, v]) => (u - x) ** 2 + (v - z) ** 2 >= 500 ** 2;
  for (let j = reach; j < height - reach; j++) {
    search: for (let i = reach; i < width - reach; i++) {
      const k = j * width + i;
      if (!open[k]) continue;
      for (let a = -clear; a <= clear; a++) for (let b = -clear; b <= clear; b++) {
        if (!open[k + a * width + b]) continue search;
      }
      const x = x0 + (i + 0.5) * cell, z = (j + 0.5) * cell - y1;
      if (!PADDOCKS.every(p => spaced(x, z, p)) || !sites.every(p => spaced(x, z, p))) continue;
      let sheltered = false;
      for (let a = -reach; a <= reach; a++) for (let b = -reach; b <= reach; b++) {
        if (a * a + b * b <= reach ** 2 && share[k + a * width + b] > 3) sheltered = true;
      }
      if (!sheltered) continue;
      for (let a = -clear; a <= clear; a++) for (let b = -clear; b <= clear; b++) {
        dem.at(x + a * cell, z + b * cell, slope);
        if (Math.hypot(...slope) > 0.3) continue search;
      }
      sites.push([x, z]);
    }
  }
  return sites;
}
