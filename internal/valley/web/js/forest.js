// Unpacks the tree survey: one record per tree, set on the ground, plus a map of
// treetop heights for shading forest that is too far away to draw tree by tree.
// Runs in the worker.
import { gunzip } from './decode.js';
import { APPLE_ROW, nearLine, orchardRows, worldLine } from './ribbons.js';

export const FORM = { dryGum: 0, tallGum: 1, openGum: 2, pine: 3, broadleaf: 4, poplar: 5, cypress: 6, shrub: 7, apple: 8, nut: 9, youngPine: 10, snowGum: 11, wattle: 12 };
export const WOOD = 0.8; // metres: tree meshes store the radius of a limb as a share of this
export const CLUSTER = 11; // added to a spray's texture layer for many small copies of it massed together

// Undergrowth, by land cover. The survey looks down and sees only the crowns
// above it, so how much there is comes from photos: most along the creeks.
// chance of each of two plants to a gum, share that are wattles, and heights.
const CREEKSIDE = 10;
const UNDER = {
  8: { chance: 0.5, wattle: 0.16, low: [0.6, 1.8], high: [2, 4.5] }, // dry forest
  9: { chance: 0.5, wattle: 0.45, low: [0.7, 2.2], high: [2, 6] }, // damp forest
  [CREEKSIDE]: { chance: 0.7, wattle: 0.7, low: [0.8, 2.4], high: [2, 7.5] },
  11: { chance: 0.15, wattle: 0.5, low: [0.8, 2], high: [2, 5] }, // exotic
};

// Each tree is four 16-bit words: x and z from the north-west corner of the map,
// ground height, and height * 4 | form << 8 | crown ratio << 12.
export const PACK = { x0: -5120, z0: -7680, xs: 6, zs: 3.6, y0: 200, ys: 50 };
const RASTER = { width: 2560, height: 4480, cell: 4 };

const hash = (a, b) => {
  let h = Math.imul(a ^ 0x9e3779b9, 0x85ebca6b) ^ Math.imul(b + 0x7f4a7c15, 0xc2b2ae35);
  h ^= h >>> 15;
  h = Math.imul(h, 0x2c1b3c6d);
  return (h ^ (h >>> 13)) & 0xffff;
};

// Planting positions of the orchards, in rows along each block.
function orchardTrees(orchards, tiles) {
  const kinds = {
    apple: { form: FORM.apple, row: APPLE_ROW, along: 1.7, height: 3.4, ratio: 4 },
    nut: { form: FORM.nut, row: 8.5, along: 8.5, height: 8, ratio: 7 },
  };
  for (const o of orchards) {
    const k = kinds[o.k];
    for (const { from, to, at } of orchardRows(o, k.row)) {
      for (let t = from + 3; t < to - 3; t += k.along) {
        const [x, z] = at(t);
        const h = hash(Math.round(x * 8), Math.round(z * 8));
        if (h % 23 === 0) continue; // a few always die
        const key = `${Math.floor((x + 5120) / 256)},${Math.floor((z + 7680) / 256)}`;
        if (!tiles.has(key)) tiles.set(key, []);
        tiles.get(key).push([x, z, k.height * (0.88 + 0.24 * ((h >> 5) / 2048)), k.form, k.ratio]);
      }
    }
  }
}

export async function unpackForest({ base, manifest, features, cover, from }, part) {
  const { cols, rows } = manifest.trees;
  const raster = new Uint8Array(RASTER.width * RASTER.height);
  const planted = new Map();
  orchardTrees(features.orchards, planted);
  const { plants, ground } = features.landmarks;
  for (const [x, z, ...plant] of plants) {
    const key = `${Math.floor((x + 5120) / 256)},${Math.floor((z + 7680) / 256)}`;
    if (!planted.has(key)) planted.set(key, []);
    planted.get(key).push([x, z, ...plant]);
  }
  // Nothing grows through a road, a bridge or a house.
  const made = nearLine([
    ...[...features.roads, ...features.bridges].map((r) => [worldLine(r.p), r.w / 20]),
    ...features.buildings.flatMap((b) => b.r).map(([x, y, w, h, angle]) => {
      const [long, short, turn] = w > h ? [w, h, angle] : [h, w, angle + Math.PI / 2];
      const [dx, dy] = [Math.cos(turn) * (long - short) / 2, Math.sin(turn) * (long - short) / 2];
      return [[(x - dx) / 10, -(y - dy) / 10, (x + dx) / 10, -(y + dy) / 10], short / 20];
    }),
  ], 1.2);
  const decks = nearLine(features.bridges.map((b) => [worldLine(b.p), b.w / 20]), 4);
  const blocks = [];
  for (let by = 0; by < rows; by++) {
    for (let bx = 0; bx < cols; bx++) {
      const x0 = -5120 + bx * 1024;
      const z0 = -7680 + by * 1024;
      blocks.push({ bx, by, x0, z0, far: Math.hypot(x0 + 512 - from[0], z0 + 512 - from[1]) });
    }
  }
  blocks.sort((a, b) => a.far - b.far);

  const splat = (x, z, h, r) => {
    const cx = (x + 5120) / RASTER.cell;
    const cz = (z + 7680) / RASTER.cell;
    const reach = Math.max(r / RASTER.cell, 0.5);
    const x1 = Math.min(RASTER.width - 1, Math.floor(cx + reach));
    const z1 = Math.min(RASTER.height - 1, Math.floor(cz + reach));
    for (let j = Math.max(0, Math.floor(cz - reach)); j <= z1; j++) {
      for (let i = Math.max(0, Math.floor(cx - reach)); i <= x1; i++) {
        const d = Math.hypot(i + 0.5 - cx, j + 0.5 - cz) / (reach + 0.35);
        if (d > 1) continue;
        const v = Math.min(255, h * 5 * (1 - 0.35 * d * d));
        const k = j * RASTER.width + i;
        if (v > raster[k]) raster[k] = v;
      }
    }
  };

  const queue = blocks.map((b, i) => (i < 12 ? gunzip(`${base}/trees/${b.by}-${b.bx}.bin.gz`) : null));
  for (let k = 0; k < blocks.length; k++) {
    for (let j = k; j < Math.min(blocks.length, k + 12); j++) queue[j] ||= gunzip(`${base}/trees/${blocks[j].by}-${blocks[j].bx}.bin.gz`);
    const { bx, by, x0, z0 } = blocks[k];
    const raw = await queue[k];
    queue[k] = true;
    const counts = new Uint32Array(raw.buffer.slice(0, 64));
    const n = counts.reduce((a, b) => a + b, 0);
    const extra = Array.from({ length: 16 }, (_, t) => planted.get(`${bx * 4 + (t & 3)},${by * 4 + (t >> 2)}`) || []);
    const data = new Uint16Array((3 * n + extra.reduce((a, e) => a + e.length, 0)) * 4);
    const starts = new Uint32Array(17);
    const tall = new Uint32Array(16); // how many of each tile's trees show from afar
    let i = 0;
    let o = 0;
    const put = (x, z, h4, form, ratio, low, kept) => {
      const px = Math.min(65535, Math.max(0, Math.round((x - PACK.x0) * PACK.xs)));
      const pz = Math.min(65535, Math.max(0, Math.round((z - PACK.z0) * PACK.zs)));
      const wx = px / PACK.xs + PACK.x0;
      const wz = pz / PACK.zs + PACK.z0;
      const { y, off, half, yard } = ground(wx, wz);
      if (off < 0.5 && half >= 1.5) return;
      const m = !kept && made(wx, wz);
      if (m && (low || m.d < m.half + 0.2)) return;
      if (yard && !kept && (low || yard.clear || h4 < 14)) return;
      const crown = (0.05 + 0.05 * ratio) * h4 * 0.25;
      const deck = h4 < 36 && decks(wx, wz);
      if (deck && deck.d < deck.half + 1.4 * crown) return; // or its leaves would come up through the bridge
      data[o * 4] = px;
      data[o * 4 + 1] = pz;
      data[o * 4 + 2] = Math.round((y - PACK.y0) * PACK.ys);
      data[o * 4 + 3] = h4 | (form << 8) | (ratio << 12);
      o++;
      if (!low) splat(wx, wz, h4 / 4, crown);
    };
    for (let t = 0; t < 16; t++) {
      const tx = x0 + (t & 3) * 256;
      const tz = z0 + (t >> 2) * 256;
      const hidden = [];
      starts[t] = o;
      for (const end = i + counts[t]; i < end; i++) {
        const f = raw[64 + 3 * n + i];
        const x = tx + raw[64 + i];
        const z = tz + raw[64 + n + i];
        const h4 = raw[64 + 2 * n + i];
        const h = hash(x, z); // the survey places trees to the metre
        const kind = cover.kind[Math.floor((z + 7680) / 10) * cover.width + Math.floor((x + 5120) / 10)];
        // The lowest gums beside the creeks are mostly wattles and blackwoods.
        const form = kind === CREEKSIDE && (f & 15) === FORM.openGum && h4 < 36 && (h & 7) < 5 ? FORM.wattle : f & 15;
        const [px, pz] = [x + ((h & 255) + 0.5) / 256, z + ((h >> 8) + 0.5) / 256];
        put(px, pz, h4, form, f >> 4);
        const under = h4 > 28 && UNDER[kind];
        for (let j = 0; under && j < 2; j++) {
          const g = hash(x * 31 + j * 977, z * 17 + j * 131);
          if ((g & 255) / 255 > under.chance) continue;
          const k = hash(g, x + z * 7);
          const wattle = (k & 255) / 255 < under.wattle;
          const [least, most] = wattle ? under.high : under.low;
          const size = least + (most - least) * ((k >> 8) / 255) ** 2;
          const [a, d] = [((g >> 8) / 256) * 6.283, 1.2 + 3.6 * ((hash(k, 5) & 255) / 255)];
          const plant = [px + Math.cos(a) * d, pz + Math.sin(a) * d, Math.round(size * 4), wattle ? FORM.wattle : FORM.shrub, (wattle ? 5 : 8) + (k % 4), true];
          if (kind >= CREEKSIDE) put(...plant);
          else hidden.push(plant);
        }
      }
      for (const [x, z, h, form, ratio, kept] of extra[t]) put(x, z, Math.round(h * 4), form, ratio, false, kept);
      tall[t] = o - starts[t];
      for (const plant of hidden) put(...plant);
    }
    starts[16] = o;
    const last = k === blocks.length - 1;
    part({ x0, z0, data: data.slice(0, o * 4), starts, tall, raster: k === 8 || k === 40 || last ? raster.slice() : null });
  }
}
