// Unpacks the tree survey: one record per tree, set on the ground, plus a map of
// treetop heights for shading forest that is too far away to draw tree by tree.
// Runs in the worker.
import { gunzip } from './decode.js';
import { APPLE_ROW, nearLine, orchardRows, worldLine } from './ribbons.js';

export const FORM = { dryGum: 0, tallGum: 1, openGum: 2, pine: 3, broadleaf: 4, poplar: 5, cypress: 6, shrub: 7, apple: 8, nut: 9, youngPine: 10, snowGum: 11, wattle: 12, willow: 13 };
export const WOOD = 0.8; // metres: tree meshes store the radius of a limb as a share of this
export const CLUSTER = 11; // added to a spray's texture layer for many small copies of it massed together

// Undergrowth, by land cover. The survey looks down and sees only the crowns
// above it, so how much there is comes from photos: most along the creeks.
// chance of each of two plants to a gum, share that are wattles, and heights.
const CREEKSIDE = 10;
const WILLOW_COVER = new Set([1, CREEKSIDE, 11]); // grass, riparian or exotic canopy
const UNDER = {
  8: { chance: 0.5, wattle: 0.16, low: [0.6, 1.8], high: [2, 4.5] }, // dry forest
  9: { chance: 0.5, wattle: 0.45, low: [0.7, 2.2], high: [2, 6] }, // damp forest
  [CREEKSIDE]: { chance: 0.7, wattle: 0.7, low: [0.8, 2.4], high: [2, 7.5] },
  11: { chance: 0.15, wattle: 0.5, low: [0.8, 2], high: [2, 5] }, // exotic
};

// Chance of regrowth per 30 m patch, attempts per open cell and the
// width in metres of the strip just outside the forest.
const EDGE = {
  1: { chance: 0.15, count: 2, width: 2 }, // grass
  6: { chance: 0.62, count: 3, width: 8.5 }, // clearfell, beyond the gap left for mature trees
  12: { chance: 0.3, count: 2, width: 5.5 }, // scrub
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

function plantingObstacles({ fences, power, landmarks: { footprints } }) {
  const obstacles = [
    ...fences.map((f) => [worldLine(f.p), 0.8]),
    ...power.map((l) => [worldLine(l.p), 5]),
  ];
  for (let i = 0; i < footprints.length; i += 6) {
    const [x, z, a, b] = footprints.slice(i, i + 4);
    obstacles.push([[x, z, x, z], Math.hypot(a, b) + 3]);
  }
  return nearLine(obstacles, 0);
}

// Grow a few groups in the first open cell beside each stand. Sample in
// world coordinates because the 10 m cover cells straddle survey blocks.
// Each block keeps only the plants whose packed roots fall inside it.
function forestEdges({ kind, width }, x0, z0, clear, plant) {
  const forest = k => k >= 7 && k <= 9; // plantation, dry forest, damp forest
  const left = (x0 - PACK.x0) / 10, top = (z0 - PACK.z0) / 10;
  const right = Math.min(width, (x0 + 1024 - PACK.x0) / 10);
  const bottom = Math.min(kind.length / width, (z0 + 1024 - PACK.z0) / 10);
  for (let row = Math.floor(top); row < bottom; row++) {
    for (let col = Math.floor(left); col < right; col++) {
      const i = row * width + col, land = kind[i], edge = EDGE[land];
      if (!edge) continue;
      const dx = col > 0 && forest(kind[i - 1]) ? -1 : col < width - 1 && forest(kind[i + 1]) ? 1 : 0;
      const dz = dx ? 0 : forest(kind[i - width]) ? -1 : forest(kind[i + width]) ? 1 : 0;
      if (!dx && !dz) continue;
      // A common seed leaves whole stretches open, especially on pasture.
      const patch = hash(Math.floor(col / 3), Math.floor(row / 3));
      if (patch / 65536 > edge.chance) continue;
      const pine = kind[i + dx + dz * width] === 7;
      for (let j = 0; j < edge.count; j++) {
        const seed = hash(col * 3 + j, row);
        const h = hash(seed, patch);
        if ((h & 255) < 48) continue;
        const reach = (seed & 255) / 255;
        // Offset from the cell centre towards the stand and along its edge.
        const back = 4.3 - reach * edge.width;
        const along = ((j + 0.1 + 0.8 * (seed >> 8) / 255) / edge.count - 0.5) * 9;
        const x = PACK.x0 + Math.round((col * 10 + 5 + dx * back + dz * along) * PACK.xs) / PACK.xs;
        const z = PACK.z0 + Math.round((row * 10 + 5 + dz * back + dx * along) * PACK.zs) / PACK.zs;
        if (!clear(x, z)) continue;
        // Saplings give way to low shrubs farther from the seed trees.
        const small = land === 1 || (h & 255) < 64 + 110 * reach;
        const form = small ? FORM.shrub : pine ? FORM.youngPine : FORM.wattle;
        const growth = (0.4 + 0.6 * (h >> 8) / 255) * (1 - 0.75 * reach);
        const height = small ? 0.8 + 1.8 * growth : 2.2 + 4.5 * growth;
        plant([x, z, height, form, small ? 9 : pine ? 5 : 6, false, true], 1);
      }
    }
  }
}

// The crowns seen from above often sit back from the water, leaving the bank
// itself bare. Try a few tall gums close enough to reach across the channel.
// Group them by survey block so the measured trees can claim their space first.
function creekGums({ creeks, landmarks: { ground } }, cover, made, decks, blocked) {
  const blocks = new Map();
  const natural = new Set([1, 8, 9, CREEKSIDE, 12]); // grass, native forest and scrub
  for (const creek of creeks) {
    const half = creek.w / 20;
    if (half < 1.5) continue;
    const p = worldLine(creek.p);
    for (const side of [-1, 1]) {
      let along = hash(p[0] * 10, p[1] * 10 + side) / 8192;
      for (let i = 2; i < p.length; i += 2) {
        const dx = p[i] - p[i - 2], dz = p[i + 1] - p[i - 1];
        const length = Math.hypot(dx, dz);
        while (along < length) {
          const u = p[i - 2] + dx * along / length, v = p[i - 1] + dz * along / length;
          const seed = hash(Math.round(u * 10), Math.round(v * 10) + side);
          along += 4 + (seed & 255) / 35;
          // Leave whole stretches open, independently on each bank.
          if (hash(Math.floor(u / 34), 2 * Math.floor(v / 34) + (side > 0 ? 1 : 0)) < 17500) continue;
          const back = side * (half + 0.85 + (seed >> 8) / 130);
          // Test the same position that survives packing, even at a tile edge.
          const x = Math.round((u + dz * back / length - PACK.x0) * PACK.xs) / PACK.xs + PACK.x0;
          const z = Math.round((v - dx * back / length - PACK.z0) * PACK.zs) / PACK.zs + PACK.z0;
          const col = Math.floor((x - PACK.x0) / 10), row = Math.floor((z - PACK.z0) / 10);
          if (!natural.has(cover.kind[row * cover.width + col])) continue;
          const { off, yard, road } = ground(x, z);
          if (off < 0.7 || off > 3.1 || yard || road < 2.5 || made(x, z) || decks(x, z) || blocked(x, z)) continue;
          const key = `${Math.floor((x - PACK.x0) / 1024)},${Math.floor((z - PACK.z0) / 1024)}`;
          if (!blocks.has(key)) blocks.set(key, []);
          const h = hash(seed, 19);
          blocks.get(key).push([x, z, 16 + (h & 255) / 22, FORM.tallGum, 4 + ((h >> 8) % 3)]);
        }
        along -= length;
      }
    }
  }
  return blocks;
}

// Search the full clearance of a tall tree, even when planting a sapling.
const TALL_GAP = 3; // two-metre cells
function gapPlanter(taken, extra, x0, z0, raw, counts, n) {
  taken.fill(0);
  const cell = (x, z) => Math.floor((x - x0) / 2) + Math.floor((z - z0) / 2) * 512;
  let i = 0;
  for (let t = 0; t < 16; t++) {
    const tx = x0 + (t & 3) * 256, tz = z0 + (t >> 2) * 256;
    for (const end = i + counts[t]; i < end; i++) {
      const k = cell(tx + raw[64 + i], tz + raw[64 + n + i]);
      const height = raw[64 + 2 * n + i] / 4;
      taken[k] = Math.max(taken[k], height < 7 ? 1 : height < 12 ? 2 : TALL_GAP);
    }
    for (const [x, z] of extra[t]) taken[cell(x, z)] = TALL_GAP;
  }
  return (tree, space) => {
    const [x, z] = tree;
    const u = x - x0, v = z - z0;
    // A neighbouring block may not have arrived yet.
    if (Math.min(u, v, 1024 - u, 1024 - v) <= 2 * TALL_GAP) return;
    const k = cell(x, z);
    for (let r = -TALL_GAP; r <= TALL_GAP; r++) {
      for (let c = -TALL_GAP; c <= TALL_GAP; c++) {
        if (taken[k + r * 512 + c] >= Math.max(1, Math.abs(r), Math.abs(c))) return;
      }
    }
    taken[k] = space;
    extra[Math.floor(u / 256) + 4 * Math.floor(v / 256)].push(tree);
  };
}

export async function unpackForest({ manifest, features, cover, from }, part) {
  const { files, trees: { cols, rows } } = manifest;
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
  const blocked = plantingObstacles(features);
  const gums = creekGums(features, cover, made, decks, blocked);
  const taken = new Uint8Array(512 * 512);
  const clearEdge = (x, z) => {
    if (blocked(x, z) || decks(x, z)) return false;
    const { off, road } = ground(x, z);
    return off >= 3 && road >= 2;
  };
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

  const queue = []; // twelve tiles on their way at a time
  for (let k = 0; k < blocks.length; k++) {
    for (let j = k; j < Math.min(blocks.length, k + 12); j++) queue[j] ||= gunzip(files[`trees/${blocks[j].by}-${blocks[j].bx}.bin.gz`]);
    const { bx, by, x0, z0 } = blocks[k];
    const raw = await queue[k];
    queue[k] = true;
    const counts = new Uint32Array(raw.buffer.slice(0, 64));
    const n = counts.reduce((a, b) => a + b, 0);
    const extra = Array.from({ length: 16 }, (_, t) => planted.get(`${bx * 4 + (t & 3)},${by * 4 + (t >> 2)}`) || []);
    const plant = gapPlanter(taken, extra, x0, z0, raw, counts, n);
    for (const gum of gums.get(`${bx},${by}`) || []) plant(gum, TALL_GAP);
    forestEdges(cover, x0, z0, clearEdge, plant);
    const data = new Uint16Array((3 * n + extra.reduce((a, e) => a + e.length, 0)) * 4);
    const starts = new Uint32Array(17);
    const tall = new Uint32Array(16); // how many of each tile's trees show from afar
    let i = 0;
    let o = 0;
    const put = (x, z, h4, form, ratio, low, kept, surveyKind) => {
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
      // Infer a weeping habit for some surveyed deciduous crowns on the
      // creek flats. Leave buildings, roads, bridges and gardens clear.
      if (form === FORM.broadleaf && WILLOW_COVER.has(surveyKind) && !yard && !m &&
          half >= 1.5 && off < 4.5 && y < 480 && h4 >= 24 && h4 <= 72 && ratio >= 5 &&
          hash(px, pz) < 20000 && !decks(wx, wz)) form = FORM.willow;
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
        put(px, pz, h4, form, f >> 4, false, false, kind);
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
      // Edge plants show from a distance but stay out of the canopy height map.
      for (const [x, z, h, form, ratio, kept, low] of extra[t]) put(x, z, Math.round(h * 4), form, ratio, low, kept);
      tall[t] = o - starts[t];
      for (const plant of hidden) put(...plant);
    }
    starts[16] = o;
    const last = k === blocks.length - 1;
    part({ x0, z0, data: data.slice(0, o * 4), starts, tall, raster: k === 8 || k === 40 || last ? raster.slice() : null });
  }
}
