// Paints the foliage textures: a spray of leaves per species, with a matching
// map of how each leaf is tilted. Eucalypt sprays hang from the top of the card;
// conifer shoots grow up it.
import { CLUSTER } from './forest.js';
import { random } from './grow.js';
import { clamp } from './maths.js';

const SIZE = 512;

// Outline of a leaf from its stalk at the origin to a tip at (sweep, length).
function outline(ctx, length, width, sweep, belly) {
  ctx.beginPath();
  ctx.moveTo(0, 0);
  ctx.bezierCurveTo(width, length * belly * 0.7, width * 0.72 + sweep, length * (belly + 0.35), sweep, length);
  ctx.bezierCurveTo(sweep - width * 0.72, length * (belly + 0.35), -width, length * belly * 0.7, 0, 0);
}

const css = (r, g, b) => `rgb(${Math.round(255 * r)},${Math.round(255 * g)},${Math.round(255 * b)})`;

class Card {
  constructor(seed) {
    this.rnd = random(seed);
    this.ink = new OffscreenCanvas(SIZE, SIZE).getContext('2d', { willReadFrequently: true });
    this.tilt = new OffscreenCanvas(SIZE, SIZE).getContext('2d', { willReadFrequently: true });
  }

  both(fn) {
    for (const ctx of [this.ink, this.tilt]) {
      ctx.save();
      fn(ctx, ctx === this.tilt);
      ctx.restore();
    }
  }

  twig(points, width, colour) {
    this.both((ctx, tilt) => {
      ctx.strokeStyle = tilt ? css(0.5, 0.5, 0.4) : colour;
      ctx.lineWidth = width;
      ctx.lineCap = ctx.lineJoin = 'round';
      ctx.beginPath();
      ctx.moveTo(points[0][0], points[0][1]);
      for (const p of points.slice(1)) ctx.lineTo(p[0], p[1]);
      ctx.stroke();
    });
  }

  // depth 0 is the back of the spray, 1 the front.
  leaf(x, y, angle, length, width, [r, g, b], depth, { sweep = 0, belly = 0.4, rib = 0.14, lobes = 0, twist = 0, teeth = false } = {}) {
    const { rnd } = this;
    const shade = 0.52 + 0.48 * depth;
    const v = shade * (0.74 + 0.52 * rnd());
    const warm = (rnd() - 0.5) * 0.2;
    const c = [r * v * (1 + warm), g * v, b * v * (1 - warm)];
    const tx = 0.5 + (rnd() - 0.5) * 0.85;
    const ty = 0.5 + (rnd() - 0.5) * 0.85;
    this.both((ctx, tilt) => {
      ctx.translate(x, y);
      ctx.rotate(angle);
      if (teeth) {
        ctx.beginPath();
        for (const side of [-1, 1]) {
          for (let j = 0; j <= 22; j++) {
            const t = side < 0 ? j / 22 : 1 - j / 22;
            const edge = Math.sin(t * Math.PI) ** 0.77 * (1.18 - 0.37 * t);
            ctx.lineTo(side * width * edge * (j % 2 ? 0.85 : 1), length * t);
          }
        }
        ctx.closePath();
      } else if (lobes) {
        ctx.beginPath();
        for (let i = 0; i <= 28; i++) {
          const t = (i / 28) * Math.PI * 2 - Math.PI / 2;
          const k = 0.72 + 0.28 * Math.abs(Math.cos(t * lobes * 0.5 + 0.6));
          ctx.lineTo(Math.cos(t) * width * k, length * 0.5 + Math.sin(t) * length * 0.5 * k);
        }
        ctx.closePath();
      } else outline(ctx, length, width, sweep, belly);
      if (tilt) {
        // A twisting tip catches a different strip of sky. Keep tx constant:
        // it's also how the renderer chooses whole leaves to fade at the eye.
        const light = 0.35 + 0.65 * depth;
        if (twist) {
          const turn = ctx.createLinearGradient(0, 0, sweep, length);
          turn.addColorStop(0, css(tx, ty - 0.5 * twist, light));
          turn.addColorStop(0.6, css(tx, ty, light));
          turn.addColorStop(1, css(tx, ty + twist, light));
          ctx.fillStyle = turn;
        } else ctx.fillStyle = css(tx, ty, light);
        ctx.fill();
        return;
      }
      const fill = ctx.createLinearGradient(-width, 0, width, 0);
      fill.addColorStop(0, css(c[0] * 0.86, c[1] * 0.86, c[2] * 0.86));
      fill.addColorStop(0.49, css(c[0] * 0.95, c[1] * 0.95, c[2] * 0.95));
      fill.addColorStop(0.51, css(Math.min(1, c[0] * 1.12), Math.min(1, c[1] * 1.1), Math.min(1, c[2] * 1.1)));
      fill.addColorStop(1, css(c[0], c[1], c[2]));
      ctx.fillStyle = fill;
      ctx.fill();
      ctx.strokeStyle = css(Math.min(1, c[0] + rib), Math.min(1, c[1] + rib), Math.min(1, c[2] + rib * 0.6));
      ctx.lineWidth = Math.max(0.8, width * 0.12);
      ctx.beginPath();
      ctx.moveTo(0, 0);
      if (twist) ctx.bezierCurveTo(0, length * belly * 0.7, sweep, length * (belly + 0.35), sweep, length);
      else ctx.quadraticCurveTo(0, length * 0.5, sweep, length * 0.96);
      ctx.stroke();
    });
  }
}

const TWIG = 'rgb(112,84,62)';

export function gum(c, { count, length, width, sweep, colour, young }) {
  const { rnd } = c;
  const bough = Array.from({ length: 9 }, (_, i) => {
    const t = (i - 4) * 0.09 + (rnd() - 0.5) * 0.047;
    return [SIZE * (0.5 + t), SIZE * (0.056 + 0.92 * t * t + 0.016 * rnd())];
  });
  c.twig(bough, 3.4, TWIG);
  const sprigs = bough.map(([x, y]) => {
    const drop = SIZE * (0.46 + 0.3 * rnd()) * (1 - 0.9 * Math.abs(x / SIZE - 0.5));
    const bow = SIZE * (rnd() - 0.5) * 0.12;
    const sway = SIZE * (rnd() - 0.5) * 0.15;
    const line = Array.from({ length: 6 }, (_, i) => {
      const t = i / 5;
      return [x + t * sway + bow * Math.sin(t * Math.PI), y + t * drop];
    });
    c.twig(line, 2.1, TWIG);
    return line;
  });
  // Carry some leaves along the bough itself.
  sprigs.push(bough.slice(0, 5), bough.slice(4));
  for (let i = 0; i < count; i++) {
    const depth = i / count;
    const k = Math.floor(rnd() * sprigs.length);
    const s = sprigs[k];
    const t = rnd();
    const step = t * (s.length - 1);
    const j = Math.floor(step);
    const [x, y] = s[j].map((v, axis) => v + (step - j) * (s[j + 1][axis] - v));
    const l = length * (0.66 + 0.6 * rnd());
    const angle = (rnd() - 0.5) * (k >= bough.length ? 4.2 : 2.35 - t);
    const curve = sweep * (0.24 * Math.sign(angle) + (rnd() - 0.5) * 0.82);
    const tip = x - Math.sin(angle) * l + Math.cos(angle) * curve;
    const end = y + Math.cos(angle) * l + Math.sin(angle) * curve;
    if (end < 4 || end > SIZE - 4 || tip < 4 || tip > SIZE - 4) continue;
    const hue = rnd() < young ? [0.66, 0.415, 0.24] : colour;
    c.leaf(x, y, angle, l, width * (0.65 + 0.6 * rnd()), hue, depth, { sweep: curve, belly: 0.31, twist: (rnd() - 0.5) * 0.64 });
  }
}

// A forking twig with leaves along both sides, ragged at the edges.
function broadleaf(c, { gap, length, width, colour, lobes = 0, belly = 0.42, fork = 0.62 }) {
  const { rnd } = c;
  const twigs = [];
  const grow = (x, y, a, l, order) => {
    const n = Math.max(3, Math.round(l / (order ? 34 : 40)));
    const p = [[x, y]];
    let turn = a;
    for (let i = 0; i < n; i++) {
      turn += (rnd() - 0.5) * 0.34 - 0.05 * Math.sin(turn);
      p.push([p[i][0] + Math.sin(turn) * (l / n), p[i][1] - Math.cos(turn) * (l / n)]);
      const reach = l * (1.05 - i / n) * (0.42 + 0.4 * rnd());
      if (order < 2 && i && reach > 40) grow(...p[i + 1], turn + (i % 2 ? 1 : -1) * (fork + 0.45 * rnd()), reach, order + 1);
    }
    twigs.push({ p, order });
  };
  grow(SIZE * 0.5, SIZE * 0.985, (rnd() - 0.5) * 0.25, SIZE * 0.8, 0);
  for (const t of twigs) c.twig(t.p, 4 - t.order, TWIG);
  const spots = [];
  for (const { p, order } of twigs) {
    for (let i = order ? 0 : 2; i + 1 < p.length; i++) {
      const l = Math.hypot(p[i + 1][0] - p[i][0], p[i + 1][1] - p[i][1]);
      for (let d = rnd() * gap; d < l; d += gap * (0.7 + 0.6 * rnd())) spots.push([p[i], p[i + 1], d / l]);
    }
    spots.push([p[p.length - 2], p[p.length - 1], 1]);
  }
  for (let i = spots.length - 1; i > 0; i--) {
    const k = Math.floor(rnd() * (i + 1));
    [spots[i], spots[k]] = [spots[k], spots[i]];
  }
  spots.forEach(([a, b, t], i) => {
    const l = length * (0.62 + 0.55 * rnd());
    const x = a[0] + (b[0] - a[0]) * t;
    const y = a[1] + (b[1] - a[1]) * t;
    const along = Math.atan2(b[1] - a[1], b[0] - a[0]) - Math.PI / 2;
    const turn = along + (t === 1 ? 0 : (rnd() < 0.5 ? -1 : 1) * (0.5 + 0.75 * rnd()));
    const tip = [x - Math.sin(turn) * l, y + Math.cos(turn) * l];
    if (Math.min(x, y, SIZE - x, SIZE - y, ...tip, SIZE - tip[0], SIZE - tip[1]) < 4) return;
    c.leaf(x, y, turn, l, width * (0.8 + 0.4 * rnd()), colour, i / spots.length, { belly, lobes, sweep: (rnd() - 0.5) * width * 0.6 });
  });
}

// Many small copies of a spray massed together, for foliage seen from further
// off, so leaves keep their true size on bigger cards.
function cluster(c, from, hang) {
  const { rnd } = c;
  const copy = new OffscreenCanvas(SIZE, SIZE).getContext('2d');
  const n = 13;
  const arms = Array.from({ length: 5 }, (_, i) => ((i + 0.7 * rnd()) / 5) * Math.PI * 2);
  for (let i = 0; i < n; i++) {
    const depth = i / (n - 1);
    // Along a few arms, so the outline is broken and sky shows through.
    const a = arms[i % 5] + (rnd() - 0.5) * 0.75;
    const r = (0.1 + 0.9 * rnd()) * SIZE * 0.35;
    const scale = (0.36 + 0.16 * rnd()) * (1.1 - (0.4 * r) / (SIZE * 0.35));
    const turn = hang ? (rnd() - 0.5) * 0.8 : a + Math.PI / 2 + (rnd() - 0.5) * 1.5;
    const flip = rnd() < 0.5 ? scale : -scale;
    const lean = [rnd(), rnd()].map((v) => Math.round(255 * v)); // each spray faces its own way
    c.both((ctx, tilt) => {
      copy.globalCompositeOperation = 'source-over';
      copy.clearRect(0, 0, SIZE, SIZE);
      copy.drawImage((tilt ? from.tilt : from.ink).canvas, 0, 0);
      copy.globalCompositeOperation = 'source-atop';
      copy.fillStyle = tilt ? `rgba(${lean},${Math.round(80 + 175 * depth)},0.6)` : `rgba(8,14,4,${0.5 * (1 - depth)})`;
      copy.fillRect(0, 0, SIZE, SIZE);
      const draw = (aside) => {
        ctx.setTransform(1, 0, 0, 1, SIZE / 2 + Math.cos(a) * r - aside, SIZE / 2 + Math.sin(a) * r);
        ctx.rotate(turn);
        ctx.scale(flip, scale);
        ctx.drawImage(copy.canvas, -SIZE / 2, -SIZE / 2);
      };
      // Its shadow falls on the sprays behind it.
      ctx.globalCompositeOperation = 'source-atop';
      ctx.shadowColor = tilt ? 'rgba(128,128,20,0.7)' : 'rgba(6,11,3,0.6)';
      ctx.shadowBlur = 18;
      ctx.shadowOffsetX = 2 * SIZE;
      draw(2 * SIZE);
      ctx.globalCompositeOperation = 'source-over';
      ctx.shadowColor = 'transparent';
      draw(0);
    });
  }
}

function needles(c, { shoots, count, length, colour, spread }) {
  const { rnd } = c;
  const tips = Array.from({ length: shoots }, (_, i) => {
    const a = (i / (shoots - 1) - 0.5) * spread;
    const y0 = SIZE * (0.92 - 0.5 * (i % 3) / 3);
    const l = SIZE * (0.4 + 0.16 * rnd()) * (1 - 0.25 * Math.abs(a));
    return { x0: SIZE * 0.5, y0, x1: SIZE * 0.5 + Math.sin(a) * l, y1: Math.max(SIZE * 0.1, y0 - Math.cos(a) * l) };
  });
  for (const t of tips) c.twig([[t.x0, t.y0], [t.x1, t.y1]], 4, 'rgb(96,70,48)');
  for (let i = 0; i < count; i++) {
    const depth = i / count;
    const t = tips[Math.floor(rnd() * tips.length)];
    const k = 0.12 + 0.88 * rnd();
    const x = t.x0 + (t.x1 - t.x0) * k;
    const y = t.y0 + (t.y1 - t.y0) * k;
    const a = Math.atan2(t.y1 - t.y0, t.x1 - t.x0) + (rnd() < 0.5 ? -1 : 1) * (0.25 + 0.75 * rnd());
    const l = length * (0.65 + 0.5 * rnd());
    const v = (0.45 + 0.55 * depth) * (0.8 + 0.4 * rnd());
    const tx = 0.5 + (rnd() - 0.5) * 0.7;
    const ty = 0.5 + (rnd() - 0.5) * 0.7;
    c.both((ctx, tilt) => {
      ctx.strokeStyle = tilt ? css(tx, ty, 0.35 + 0.65 * depth) : css(colour[0] * v, colour[1] * v, colour[2] * v);
      ctx.lineWidth = 2.1;
      ctx.beginPath();
      ctx.moveTo(x, y);
      ctx.quadraticCurveTo(x + Math.cos(a) * l * 0.5, y + Math.sin(a) * l * 0.5, x + Math.cos(a) * l + (rnd() - 0.5) * 8, y + Math.sin(a) * l + 5);
      ctx.stroke();
    });
  }
}

function fern(c) {
  const { rnd } = c;
  // A bracken frond: a bare stalk, then paired arms that shorten and close up
  // towards the tip, each cut into lobes too short to touch those of the next.
  const at = (t) => [SIZE * (0.5 + 0.02 * Math.sin(t * 4)), SIZE * (0.99 - 0.97 * t)];
  const arms = 15;
  const place = (i) => 0.27 + 0.72 * (1 - (1 - i / arms) ** 1.45);
  c.twig(Array.from({ length: 9 }, (_, i) => at((i / 8) * 0.97)), 5, 'rgb(118,104,58)');
  for (let i = arms - 1; i >= 0; i--) {
    const t = place(i);
    const [x, y] = at(t);
    const l = SIZE * 0.49 * (1 - i / arms) ** 0.85 + 8;
    const lobe = Math.max(5, SIZE * 0.97 * (place(i + 1) - t) * 0.62);
    for (const side of [-1, 1]) {
      const a = side * (1.22 - 0.45 * t) + (rnd() - 0.5) * 0.12; // from straight up
      const v = 0.72 + 0.45 * rnd();
      const tx = 0.5 + side * 0.18 + (rnd() - 0.5) * 0.4;
      const ty = 0.5 + (rnd() - 0.5) * 0.4;
      const n = Math.max(4, Math.round(l / 11));
      c.both((ctx, tilt) => {
        ctx.translate(x, y);
        ctx.rotate(a);
        ctx.strokeStyle = tilt ? css(0.5, 0.5, 0.7) : css(0.40, 0.40, 0.19);
        ctx.lineWidth = 2.2;
        ctx.beginPath();
        ctx.moveTo(0, 0);
        ctx.lineTo(0, -l * 0.97);
        ctx.stroke();
        for (let k = n; k >= 1; k--) {
          const d = (k / n) * l;
          const s = lobe * (1 - (k / (n + 0.8)) ** 2.2);
          for (const w of [-1, 1]) {
            ctx.save();
            ctx.translate(0, -d);
            ctx.rotate(w * (1.2 - 0.35 * (k / n)));
            const shade = v * (w === side ? 1.1 : 0.88);
            ctx.fillStyle = tilt ? css(tx + w * 0.1, ty, 0.75) : css(0.37 * shade, 0.49 * shade, 0.18 * shade);
            outline(ctx, -s, Math.max(2.6, (l / n) * 0.4), 0, 0.35);
            ctx.fill();
            ctx.restore();
          }
        }
      });
    }
  }
}

// Alternating compound leaves on a long cane. The spray is bent out over
// the water by the bank shader, so keep the stem centred at its foot.
export function bramble(c) {
  const { rnd } = c;
  const stalk = [[SIZE / 2, SIZE]];
  const fans = [];
  for (let i = 1; i <= 22; i++) {
    const x = SIZE / 2 + 18 * Math.sin(i * 0.43), y = SIZE - 21 * i;
    stalk.push([x, y]);
    const sign = i % 2 ? 1 : -1;
    const reach = (92 + 84 * rnd()) * Math.sin(Math.PI * i / 24);
    const u = x + sign * reach, v = y - 26 * rnd();
    const fork = [x + sign * reach * 0.48, y - 9 + 26 * rnd()];
    c.twig([[x, y], fork, [u, v]], 2.1, TWIG);
    fans.push([u, v, Math.PI + sign * (0.4 + 1.5 * rnd()), i / 22]);
    if (reach > 56) fans.push([...fork, Math.PI + sign * (rnd() - 0.42), i / 22]);
  }
  c.twig(stalk, 3.5, TWIG);
  for (const [x, y, a, t] of fans) {
    const n = t > 0.8 || rnd() < 0.35 ? 1 : 2;
    const length = (34 + 24 * rnd()) * (1 - 0.26 * t);
    for (let j = -n; j <= n; j++) {
      const l = length * (1 - 0.21 * Math.abs(j));
      c.leaf(x, y, a + j * (n === 1 ? 1.23 : 0.94), l, 0.33 * l, [0.42, 0.55, 0.36], 0.28 + 0.72 * rnd(), { teeth: true });
    }
  }
}

function tussock(c) {
  const { rnd } = c;
  const blades = 330;
  for (let i = 0; i < blades; i++) {
    const depth = i / blades;
    // They fan from a clump, and none share a level: a straight foot shows as a step.
    const aside = (rnd() + rnd() - 1) * 1.1;
    const x = SIZE * (0.5 + aside * 0.36);
    const foot = SIZE * (1 - 0.06 * aside * aside - 0.07 * rnd());
    const lean = (rnd() - 0.5) * 0.8 + aside * 0.62;
    const h = Math.min(foot - 6, SIZE * (0.25 + 0.7 * rnd() ** 1.4) * (1 - 0.3 * Math.abs(lean)));
    const w = 1.6 + 2 * rnd();
    const v = (0.55 + 0.45 * depth) * (0.8 + 0.4 * rnd());
    const dry = rnd() < 0.2;
    const col = dry ? [0.62, 0.56, 0.33] : [0.43, 0.52, 0.22];
    const tip = [clamp(x + Math.sin(lean) * h, 5, SIZE - 5), foot - Math.cos(lean) * h];
    const tx = 0.5 + (rnd() - 0.5) * 0.6;
    c.both((ctx, tilt) => {
      ctx.beginPath();
      ctx.moveTo(x - w * 0.6, foot);
      ctx.quadraticCurveTo(x - w + Math.sin(lean) * h * 0.25, foot - h * 0.6, tip[0], tip[1]);
      ctx.quadraticCurveTo(x + w + Math.sin(lean) * h * 0.25, foot - h * 0.6, x + w * 0.6, foot);
      ctx.closePath();
      ctx.fillStyle = tilt ? css(tx, 0.5, 0.4 + 0.6 * depth) : css(col[0] * v, col[1] * v, col[2] * v);
      ctx.fill();
    });
  }
}

// Each paints one spray; full is its share of the leaves.
const LAYERS = [
  (c, full) => gum(c, { count: 520 * full, length: 62, width: 5.6, sweep: 22, colour: [0.52, 0.58, 0.40], young: 0.02 }),
  (c, full) => gum(c, { count: 470 * full, length: 74, width: 6.6, sweep: 32, colour: [0.46, 0.56, 0.36], young: 0.015 }),
  (c, full) => needles(c, { shoots: 9, count: 1500 * full, length: 78, colour: [0.40, 0.55, 0.27], spread: 1.5 }),
  (c, full) => broadleaf(c, { gap: 11 / full, length: 44, width: 13, colour: [0.42, 0.56, 0.24] }),
  (c, full) => broadleaf(c, { gap: 11 / full, length: 38, width: 16, colour: [0.46, 0.6, 0.25], belly: 0.22, fork: 0.45 }),
  (c, full) => needles(c, { shoots: 11, count: 1900 * full, length: 30, colour: [0.36, 0.5, 0.26], spread: 1.7 }),
  (c, full) => broadleaf(c, { gap: 7 / full, length: 32, width: 6.5, colour: [0.45, 0.54, 0.28] }),
  (c, full) => broadleaf(c, { gap: 15 / full, length: 62, width: 16, colour: [0.42, 0.56, 0.24] }),
  (c, full) => broadleaf(c, { gap: 15 / full, length: 84, width: 15, colour: [0.42, 0.57, 0.2], belly: 0.45 }),
  fern,
  tussock,
];
export const FERN = 9;
export const TUSSOCK = 10;
export const BRAMBLE = CLUSTER + 9; // after the nine tree clusters
export const LEAF_LAYERS = BRAMBLE + 1;
const HANGS = [0, 1];

// Colour and tilt layers of size x size, with colour bled into the clear parts so
// distant mip levels do not darken at the edges, and each layer's mean colour.
// shape is all that is needed to find which leaf is nearest: where there is leaf,
// and a number for each leaf by which it can be left out. That is its tilt to one
// side, which differs from leaf to leaf and blends smoothly where two meet.
export function paintLeaves(size) {
  const n = size * size * 4;
  const layers = LEAF_LAYERS;
  const ink = new Uint8Array(n * layers);
  const tilt = new Uint8Array(n * layers);
  const shape = new Uint8Array((n / 2) * layers);
  const small = new OffscreenCanvas(size, size).getContext('2d', { willReadFrequently: true });
  small.imageSmoothingQuality = 'high';
  const read = (source, spread = []) => {
    small.globalCompositeOperation = 'source-over';
    small.clearRect(0, 0, size, size);
    small.drawImage(source.canvas, 0, 0, size, size);
    small.globalCompositeOperation = 'destination-over';
    for (const [x, y] of spread) small.drawImage(source.canvas, x, y, size, size);
    return small.getImageData(0, 0, size, size).data;
  };
  const cards = [];
  const means = Array.from({ length: layers }, (_, k) => {
    const card = (cards[k] = new Card(500 + k));
    if (k < CLUSTER) LAYERS[k](card, 1);
    else if (k === BRAMBLE) bramble(card);
    else {
      // Fewer leaves, so the dark of the crown shows between them.
      const spray = new Card(600 + k);
      LAYERS[k - CLUSTER](spray, 0.5);
      cluster(card, spray, HANGS.includes(k - CLUSTER));
    }
    const a = read(card.ink);
    let total = 0;
    const sum = [0, 0, 0];
    const linear = [0, 0, 0];
    for (let i = 0; i < n; i += 4) {
      const w = a[i + 3] / 255;
      total += w;
      for (let j = 0; j < 3; j++) {
        sum[j] += a[i + j] * w;
        linear[j] += (a[i + j] / 255) ** 2.2 * w;
      }
    }
    const flat = sum.map((v) => v / total);
    const out = ink.subarray(k * n, k * n + n);
    out.set(a);
    for (let i = 0; i < n; i += 4) if (a[i + 3] < 8) for (let j = 0; j < 3; j++) out[i + j] = flat[j];
    // Tilt runs on a little past each edge, or filtering would mix it with nothing.
    const b = read(card.tilt, [[1, 0], [-1, 0], [0, 1], [0, -1]]);
    const t = tilt.subarray(k * n, k * n + n);
    t.set(b);
    const s = shape.subarray((k * n) / 2, ((k + 1) * n) / 2);
    for (let i = 0; i < n; i += 4) {
      s[i / 2] = a[i + 3];
      if (b[i + 3] < 8) t.set([128, 128, 160, 0], i);
      s[i / 2 + 1] = t[i];
    }
    return linear.map((v) => v / total);
  });
  return { ink, tilt, shape, means, size, layers };
}
