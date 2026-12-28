// Off-thread decoding and geometry building. Each task returns typed arrays
// that move to the main thread without copying.
import { decodeHeights, decodePlanes, gunzip } from './decode.js';
import { Dem, HeightGrid, encodeHalf, valleyFloor } from './dem.js';
import { growFauna } from './fauna.js';
import { unpackForest } from './forest.js';
import { growTrees } from './grow.js';
import { buildLandmarks } from './landmarks.js';
import { paintLeaves } from './leaves.js';
import { openGrass } from './paddocks.js';
import { findPerches } from './perches.js';
import { buildRibbons } from './ribbons.js';
import { buildStructures } from './structures.js';

let dem;
let manifest;
let features;
let landCover;
let perches;

const toHalf = (() => {
  const f = new Float32Array(1);
  const u = new Uint32Array(f.buffer);
  return (v) => {
    f[0] = v;
    const x = u[0];
    const sign = (x >> 16) & 0x8000;
    const e = ((x >> 23) & 255) - 112;
    if (e <= 0) return e < -10 ? sign : sign | (((x & 0x7fffff) | 0x800000) >> (14 - e));
    const m = (x & 0x7fffff) + 0x1000;
    return e >= 31 ? sign | 0x7bff : sign + (e << 10) + (m >> 13);
  };
})();

const tasks = {
  async terrain(args) {
    ({ manifest } = args);
    const grids = {};
    const half = {};
    await Promise.all(['core', 'mid', 'far'].map(async (name) => {
      const meta = manifest.terrain[name];
      const grid = new HeightGrid(meta, decodeHeights(await gunzip(manifest.files[meta.file]), meta));
      grids[name] = grid;
      half[name] = encodeHalf(grid.coef, toHalf);
    }));
    dem = new Dem(grids.core, grids.mid, grids.far);
    const metas = Object.fromEntries(Object.entries(grids).map(([k, g]) => {
      const { coef, ...meta } = g;
      return [k, { ...meta, coef: coef.slice() }];
    }));
    return { grids: metas, half, floor: valleyFloor(dem, toHalf) };
  },

  // Class, canopy top, canopy cover and sky view, one texel per 10 m.
  async ground() {
    const { cover, skyview, files } = manifest;
    const n = cover.width * cover.height;
    const [a, b] = await Promise.all([gunzip(files[cover.file]), gunzip(files[skyview.file])]);
    const [kind, top, share] = decodePlanes(a, cover.width, cover.height, 3);
    landCover = { kind, width: cover.width };
    const [open] = decodePlanes(b, skyview.width, skyview.height, 1);
    const map = new Uint8Array(n * 4);
    for (let i = 0; i < n; i++) {
      const o = (Math.floor(i / cover.width) >> 1) * skyview.width + ((i % cover.width) >> 1);
      map.set([kind[i], top[i], share[i] * 17, open[o]], i * 4);
    }
    return { map };
  },

  async features() {
    features = JSON.parse(new TextDecoder().decode(await gunzip(manifest.files[manifest.features])));
    features.landmarks = buildLandmarks(features, dem, manifest.signs);
    return { places: features.places };
  },

  ribbons: () => buildRibbons(features),

  structures: () => buildStructures(features, dem),

  trees({ leafSize }) {
    const shapes = growTrees();
    perches = findPerches(shapes);
    return { shapes, leaves: paintLeaves(leafSize) };
  },

  forest: ({ from }, part) => unpackForest({ manifest, features, cover: landCover, from }, part),

  fauna: () => ({ models: growFauna(), open: openGrass(landCover, manifest.cover, features), perches }),
};

function buffers(value, out = []) {
  if (ArrayBuffer.isView(value)) out.push(value.buffer);
  else if (value && typeof value === 'object') for (const v of Object.values(value)) buffers(v, out);
  return out;
}

onmessage = async ({ data: { id, task, args } }) => {
  try {
    const send = (message) => postMessage(message, [...new Set(buffers(message))]);
    send({ id, result: await tasks[task](args, (part) => send({ id, part })) });
  } catch (error) {
    postMessage({ id, error: String(error?.stack || error) });
  }
};
