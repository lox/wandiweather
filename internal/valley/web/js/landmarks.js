// The valley's public landmarks, each built by hand to match photographs of it. Everything
// else that stands in the valley is a plain block from structures.js, and private houses
// are meant to stay that way. Runs in the worker.
import { cafe, rotunda } from './acres.js';
import { compound, office, stamps } from './battery.js';
import { adit, fingerpost, guide, lardis, pagoda, trailhead, waterwheel } from './diggings.js';
import { hall } from './hall.js';
import { barbecue, cairn, landing, launch, mast, platform } from './heights.js';
import { Place } from './joinery.js';
import { library } from './library.js';
import { bigM, boards, shelter } from './mystic.js';
import { packing, shop } from './nightingale.js';
import { bandstand, gate, pavilion, playground } from './park.js';
import { pub } from './pub.js';
import { banks } from './ribbons.js';
import { school } from './school.js';
import { Solid } from './solid.js';

const RAD = Math.PI / 180;
const NEAR = 260; // metres from which the smallest things show

// Where each stands, east and north of the map's origin, the compass bearing it faces, and
// the middles of the surveyed outlines it takes the place of.
const LANDMARKS = [
  { build: pub, at: [247.5, 192.6], faces: 106.6, instead: [[247.5, 192.6]] },
  { build: shop, at: [-291, -823], faces: 88, instead: [] }, // too new to be in the survey: see docs/VALLEY.md
  { build: packing, at: [-375.2, -900.7], faces: 6.8, instead: [[-390.2, -957.6]] },
  { build: cafe, at: [-167.8, 1349.6], faces: 78.5, instead: [[-167.8, 1349.6]] },
  { build: rotunda, at: [-160.8, 1378.6], faces: 95, instead: [[-160.8, 1378.6]] },
  { build: school, at: [280, 1195.3], faces: 273.2, instead: [[280, 1195.3]] },
  { build: hall, at: [103.1, 1322.4], faces: 76.2, instead: [[103.1, 1322.4]] },
  { build: library, at: [159.1, 1172.6], faces: 273, instead: [[159.1, 1172.6]] },
  { build: pavilion, at: [-235.2, 1517.5], faces: 71.3, instead: [[-235.2, 1517.5]] },
  { build: bandstand, at: [-214.2, 1495.2], faces: 167, instead: [[-214.2, 1495.2]] },
  { build: gate, at: [-146, 1476], faces: 180, instead: [] },
  { build: playground, at: [-50, 1560], faces: 90, instead: [] },
  { build: lardis, at: [10, 652.5], faces: 100, instead: [] },
  { build: guide, at: [-84.5, 981], faces: 277, instead: [] },
  { build: trailhead, at: [-15.3, 1311.8], faces: 322, instead: [] },
  { build: fingerpost, at: [-143.2, 1053], faces: 215, instead: [] },
  { build: adit, at: [78, 796.4], faces: 262, instead: [] },
  { build: pagoda, at: [107.6, 710], faces: 325, instead: [] },
  { build: waterwheel, at: [-324.5, 1342], faces: 272, instead: [] },
  { build: launch, at: [-1259.2, 2391.2], faces: 357.2, instead: [] },
  { build: platform, at: [-1508.5, 4479], faces: 345, instead: [] },
  { build: cairn, at: [-3929, 2493], faces: 0, instead: [] },
  { build: mast, at: [-3981, 2398], faces: 20, instead: [] },
  { build: landing, at: [-122, 3925], faces: 0, instead: [] },
  { build: barbecue, at: [-203, 3982], faces: 240, instead: [] },
  { build: compound, at: [-234.35, 4125.3], faces: 180, instead: [] },
  { build: stamps, at: [-241, 4139.47], faces: 232.8, instead: [[-240.2, 4144]] },
  { build: office, at: [-227.56, 4126.03], faces: 193.1, instead: [[-226.6, 4131.2]] },
  { build: boards, at: [-346.7, 4228.15], faces: 216, instead: [] },
  { build: bigM, at: [-342.2, 4219], faces: 294, instead: [] },
  { build: shelter, at: [-338, 4256], faces: 215, instead: [] },
];

export function buildLandmarks(features, dem, signs) {
  const { buildings } = features;
  const yards = [];
  const out = { made: new Set(), solids: [], footprints: [], roofs: [], decks: [], yards, ground: banks(features, yards, dem), plants: [], stones: [], lamps: [] };
  for (const { build, at: [x, north], faces, instead } of LANDMARKS) {
    for (const [u, v] of instead) out.made.add(buildings.reduce((a, b) => (off(a, u, v) < off(b, u, v) ? a : b)));
    const site = { ...out, coarse: new Solid(), fine: new Solid(), lamps: [], signs };
    build(new Place(site, [x, dem.at(x, -north), -north], faces * RAD));
    for (const [m, reach] of [[site.coarse, 9000], [site.fine, NEAR]]) {
      m.lamplight(site.lamps);
      if (m.n) out.solids.push({ reach, ...m.arrays() });
    }
    out.lamps.push(...gathered(site.lamps));
  }
  return out;
}

// Lamps [x, y, z, strength], with those close together, as along a string of bulbs, made into one.
function gathered(lamps) {
  const out = [];
  for (const [x, y, z, strength] of lamps) {
    const near = out.find((l) => Math.hypot(l[0] - x, l[1] - y, l[2] - z) < 2);
    if (!near) out.push([x, y, z, strength]);
    else {
      near[3] += strength;
      [x, y, z].forEach((v, i) => (near[i] += ((v - near[i]) * strength) / near[3]));
    }
  }
  return out;
}

const off = ({ r: [[x, y]] }, u, v) => Math.hypot(x / 10 - u, y / 10 - v);
