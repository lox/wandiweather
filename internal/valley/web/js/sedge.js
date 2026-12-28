// One fan shared by all the close tussocks. Each ribbon follows a curved
// centreline, twisting as it narrows. Older leaves fold over the stones.
import { random } from './grow.js';

export function sedge() {
  const rnd = random(3219);
  const { sin, cos, sqrt } = Math;
  const position = [], normal = [], blade = [], index = [];
  const count = 44, steps = 5;
  for (let i = 0; i < count; i++) {
    const r = (i + rnd()) / count, old = r > 0.74;
    const az = 2.4 * i + 0.48 * rnd(), angle = az + rnd() - 0.5;
    const dx = cos(angle), dz = sin(angle);
    let x = cos(az) * 0.145 * sqrt(r), y = -0.05, z = sin(az) * 0.145 * sqrt(r);
    const start = 0.03 + 0.39 * r, end = old ? 2.74 : 0.12 + 2.48 * r ** 1.6 + 0.44 * rnd();
    const tilt = (t) => start + (end - start) * t ** 1.25;
    const length = (0.53 + 0.29 * rnd()) * (old ? 0.7 : 1);
    const width = 0.007 + 0.008 * rnd(), twist = (rnd() - 0.5) * 2.6;
    const age = old ? 0.72 + 0.26 * rnd() : 0.13 * rnd(), tone = rnd();
    for (let j = 0; j <= steps; j++) {
      const t = j / steps, tip = j === steps;
      if (j) {
        const a = tilt((j - 0.5) / steps);
        x += length / steps * dx * sin(a);
        y += length / steps * cos(a);
        z += length / steps * dz * sin(a);
      }
      const a = tilt(t), roll = twist * t * t;
      const first = position.length / 3;
      for (const side of tip ? [0] : [-1, 1]) {
        const span = width * side * (1 - 0.57 * t * t);
        position.push(x - span * (dz * cos(roll) + dx * cos(a) * sin(roll)),
          y + span * sin(a) * sin(roll), z + span * (dx * cos(roll) - dz * cos(a) * sin(roll)));
        // The two edges face slightly different directions across the fold.
        const q = roll + side * 0.46;
        normal.push(-dx * cos(a) * cos(q) + dz * sin(q), sin(a) * cos(q), -dz * cos(a) * cos(q) - dx * sin(q));
        blade.push(t, age, tone);
      }
      if (j) {
        index.push(first - 2, first - 1, first);
        if (!tip) index.push(first, first - 1, first + 1);
      }
    }
  }
  return { position, normal, blade, index };
}
