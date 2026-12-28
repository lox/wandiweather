// Where birds can perch in the gums. The search reads whole tree meshes, so it
// runs in the worker, before the meshes leave for the main thread.
import { FORM, WOOD } from './forest.js';

export const GUMS = [FORM.dryGum, FORM.tallGum, FORM.openGum, FORM.snowGum];

// For each tree shape, the bare limbs and the crown tops; null if it is no gum.
export function findPerches(shapes) {
  return shapes.map((s) => (GUMS.includes(s.form) ? { holds: footholds(s), tops: crownTops(s) } : null));
}

// Places on a tree's mesh where a bird could stand: the tops of limbs thick
// enough to hold it, barest first. room is how far off the nearest leaves are.
function footholds(shape) {
  const { position, normal, bend } = shape.lods[0];
  const found = [];
  const leaves = [];
  for (let i = 0; i < position.length / 3; i += 4) if (bend[4 * i + 2] > 127) leaves.push(position.slice(3 * i, 3 * i + 3));
  for (let i = 0; i < position.length / 3; i++) {
    const [x, y, z] = [position[3 * i], position[3 * i + 1], position[3 * i + 2]];
    const thick = (bend[4 * i + 1] / 255) * WOOD;
    if (bend[4 * i + 2] > 127 || normal[4 * i + 1] < 64 || thick < 0.012 || thick > 0.10) continue;
    if (Math.hypot(x, z) < 0.5 || y < 0.22 * shape.height || y > 0.98 * shape.height) continue;
    if (found.some((f) => Math.hypot(f.p[0] - x, f.p[1] - y, f.p[2] - z) < 0.7)) continue;
    let room = 3;
    for (const [u, v, w] of leaves) {
      // Leaves hang, so those overhead hide a bird less than those beside it.
      const d = Math.hypot(u - x, v > y ? (v - y) * 0.7 : v - y, w - z);
      if (d < room) room = d;
    }
    found.push({ room, p: [x, y, z], n: [0, 1, 2].map((k) => normal[4 * i + k] / 127), thick, bend: [0, 2, 2, 3].map((k) => bend[4 * i + k] / 255) });
  }
  return found.sort((a, b) => b.room + b.n[1] - a.room - a.n[1]);
}

// Flocks sit on top of the crown: the highest leaves, spread a wingspan apart.
function crownTops(shape) {
  const { position, bend } = shape.lods[0];
  const tops = new Map();
  for (let i = 0; i < position.length / 3; i++) {
    if (bend[4 * i + 2] <= 127) continue;
    const [x, y, z] = position.slice(3 * i, 3 * i + 3);
    const key = `${Math.round(x / 0.9)},${Math.round(z / 0.9)}`;
    if (!(tops.get(key)?.p[1] >= y)) tops.set(key, { p: [x, y, z], n: [0, 1, 0], thick: 0, bend: [bend[4 * i] / 255, 0, 0, 0] });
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
