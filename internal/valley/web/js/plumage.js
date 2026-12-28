// Small birds share a skeleton. Measurements are in centimetres in a local
// right, up, forward frame. Keep the feet at the origin as the bird bends.
import { lerp } from './maths.js';

const ink = 0x191c24, white = 0xedece7, blue = 0x20384c, rust = 0xb86137;
// Side profile of the breast in a relaxed perch, from the rump to the chin.
// Each pair is centimetres forward and above the feet, one per keel ring.
const bib = [
  [-9.2, 4.57], [-6.8, 3.79], [-3.2, 3.12], [0.6, 2.92], [4.4, 3.41], [7.72, 4.84],
  [10.17, 6.69], [11.92, 9.23], [12.5, 12.25], [12.25, 15.07], [11.82, 17.79],
];
// Crown vanes run from the forehead over the brow. Each pair of
// coordinates follows the skull, keeping only the trailing edge free.
const crest = [
  [[0.29, 4.21, 3.21], [0.49, 5.97, -3.22], 0x5d3827],
  [[0.73, 4.15, 3.15], [1.23, 5.92, -3.91], 0x80553b],
  [[1.21, 3.82, 3.19], [1.88, 5.5, -4.97], 0xb38b61],
  [[2.17, 3.54, 3.36], [2.55, 5.15, -5.27], 0xe9d6b9],
  [[2.9, 3.23, 3.09], [3.27, 4.66, -5.85], 0xf3e8d5],
  [[3.68, 2.77, 2.95], [3.75, 4.14, -6.01], 0xf0e3ca],
  [[4.16, 2.28, 2.32], [4.33, 3.23, -5.97], 0xe5cfac],
];
const plumage = {
  magpie: { size: 1, hip: 13, tilt: 0.49, span: 40, tail: 22, bill: 9.1,
    breast: ink, crown: ink, back: white, shoulder: white, wing: 0x202533, iris: 0x9e4726 },
  currawong: { size: 1.1, hip: 12, tilt: 0.45, span: 40, tail: 23, bill: 9.6,
    breast: 0x23252b, crown: ink, back: ink, shoulder: 0x242934, wing: ink, iris: 0xffcf25 },
  kookaburra: { size: 1, hip: 12.3, tilt: 0.60, span: 34, tail: 22, bill: 14.3,
    breast: 0xe8dec9, crown: 0xeee6d4, back: 0x5b4231, shoulder: 0x755138, wing: 0x432d25, iris: 0x794522 },
  rosella: { size: 0.67, hip: 11.8, tilt: 0.54, span: 36.5, tail: 29.5, bill: 6.5,
    breast: 0xcd1f2b, crown: 0xe3272d, back: 0x67202c, shoulder: 0x347bd6, wing: 0x1a3782, iris: 0x39221b },
  swallow: { size: 0.37, hip: 9, tilt: 0.26, span: 40.5, tail: 24, bill: 5.7,
    breast: 0xd9d6ca, crown: blue, back: blue, shoulder: blue, wing: 0x202637, iris: ink },
};

export function drawBird(batch, bird, distance = bird.distance ?? 0) {
  const { species, x, y, z, scale = 1, heading = 0, pitch = 0, bank = 0, spread = 0,
    stroke = 0, peck = 0, call = 0, turn = 0, step = 0, tail = 0 } = bird;
  const p = plumage[species];
  const magpie = species === 'magpie', pied = species === 'currawong';
  const kook = species === 'kookaburra', swallow = species === 'swallow';
  const rosella = species === 'rosella';
  const unit = p.size * scale / 100;
  const close = distance < 1150 * unit, detail = distance < 2600 * unit;

  // Pitch the nose up, bank the right wing down, then turn to the heading.
  const ch = Math.cos(heading), sh = Math.sin(heading), cp = Math.cos(pitch), sp = Math.sin(pitch);
  const cb = Math.cos(bank), sb = Math.sin(bank);
  const up = [ch * sb - sh * sp * cb, cp * cb, sh * sb + ch * sp * cb];
  function point(r, h, f) {
    const lateral = cb * r + sb * h, vertical = cb * h - sb * r;
    const ahead = cp * f - sp * vertical;
    return [x + unit * (ch * lateral + sh * ahead), y + unit * (cp * vertical + sp * f),
      z + unit * (sh * lateral - ch * ahead)];
  }
  function oval(a, b, width, height, colour, taper = 0, normal = up) {
    batch.oval(a, b, width * unit, height * unit, colour, normal, taper);
  }
  // Use the same local frame for the rim of each cross section as its
  // centre. That keeps the feather layers attached through a roll.
  const vector = (a, b) => [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
  function ring(centre, side, top, colour, beneath = colour, ao = 1) {
    return [centre, vector(centre, side), vector(centre, top), colour, beneath, ao];
  }

  const hip = p.hip - peck * 1.4;
  const tilt = lerp(p.tilt, 0.04, spread) - 0.85 * peck;
  const st = Math.sin(tilt), ct = Math.cos(tilt);
  const body = (r, h, f) => point(r, hip + ct * h + st * f, ct * f - st * h);
  const width = kook ? 5.85 : swallow ? 4.1 : 4.8;
  const neck = kook ? 10.5 : 11.4;
  const look = 0.32 * call - 1.12 * peck;
  const sl = Math.sin(look), cl = Math.cos(look), sr = Math.sin(turn), cr = Math.cos(turn);
  const headY = lerp(hip + 2.7 * ct + neck * st, 0.15 - p.bill * sl + (rosella ? 2.36 * cl : 0), peck);
  const headF = neck * ct - 2.7 * st + peck * 1.6;
  function head(r, h, f) {
    const reach = cl * f - sl * h;
    return point(cr * r + sr * reach, headY + cl * h + sl * f, headF + cr * reach - sr * r);
  }

  // Starting at the rump, the keel bows out under the shoulders. The
  // last sections narrow behind the jaw as the bird reaches down.
  const skull = kook ? 5.38 : rosella ? 4.4 : 3.75;
  const throat = swallow ? rust : p.breast;
  const nape = kook ? 0xe0cfb0 : magpie ? white : p.crown;
  // The loose bib fills out the throat below the bill and hangs low
  // over the hocks. Draw it in as the bird stretches out in flight.
  let rib = 0;
  const keel = (f, h, w, d, back = p.back, belly = p.breast, ao = 1) => {
    let centre = f, height = h;
    if (kook) {
      const [x, y] = bib[rib++];
      const reach = ct * x + st * (y - hip), drop = ct * (y - hip) - st * x;
      centre = lerp((f + reach) / 2, f, spread);
      height = lerp((h + width * d + drop) / 2, h, spread);
    }
    const row = ring(body(0, height, centre), body(width * w, height, centre), body(0, h + width * d, f), back, belly, ao);
    if (rosella && close && f > -9 && f < 6) {
      // Stagger the dark centres of the mantle feathers between scarlet rims.
      const tints = [];
      for (let j = 1; j < 9; j++) tints[j] = (j + rib) % 2 ? 0x241c28 : 0xd42d38;
      row[6] = { tints };
      rib++;
    }
    return row;
  };
  const coat = (rings, sides, crown = false) => {
    if ((kook || rosella) && distance < 640 * unit) {
      // Feather tips sweep back over the crown but hang below the bib.
      // The short feathers round the eye must leave the stripe clear.
      const sweep = crown ? vector(head(0, 0, 0), head(0, 0.12, -0.94))
        : vector(point(0, 0, 0), point(0, -0.63, -0.21));
      rings[0][6] = { ...rings[0][6], feathers: true, crown };
      for (const row of rings) {
        const profile = row[6] ??= {};
        const amount = crown ? Math.min(1, Math.max(0, profile.height - 0.3) / 0.5) : 1;
        profile.sweep = crown ? sweep.map(d => d * amount) : sweep;
        if (crown && profile.height < -0.18) {
          profile.sweep = vector(head(0, 0, 0), head(0, -0.44, -0.24));
        }
      }
    }
    batch.loft(rings, sides);
  };
  coat([
    keel(-12.6, 0.6, 0.19, 0.18, p.back, pied ? white : p.breast, 0.75),
    keel(-10.4, 0.33, 0.51, 0.47, p.back, pied ? white : p.breast),
    keel(-7.7, 0.14, 0.74, 0.77),
    keel(-4.2, -0.08, 0.92, 1.04),
    keel(-0.6, -0.12, 1, 1.16),
    keel(2.8, 0.04, 0.99, 1.21),
    keel(5, 0.21, 0.93, 1.1, p.back, throat),
    keel(6.6, 0.5, 0.85, 0.98, nape, throat, 0.96),
    keel(8.2, 0.96, 0.8, 0.84, nape, throat, 0.91),
    keel(9.65, 1.42, 0.71, 0.69, nape, throat, 0.86),
    keel(neck + 0.8, 2.2, 0.52, 0.39, nape, throat, 0.82),
  ], close ? 18 : detail ? 12 : 8);

  // Horizontal sections of the skull. The kookaburra has a low, wide
  // crown, projecting brows and loose cream feathers over the nape.
  const crown = (y, centre, w, d, rear = p.crown, front = p.crown) => {
    const sweep = kook ? Math.max(0, y - 0.24) : 0;
    const h = skull * (y + 0.14 * sweep), f = skull * (centre - 0.23 * sweep);
    d += 0.16 * sweep;
    w += 0.13 * sweep;
    const row = ring(head(0, h, f), head(skull * w, h, f), head(0, h, f - skull * d), rear, front);
    if (kook && close && y > -0.52 && y < 0.93) {
      // Flecks of umber continue down the forehead to the bill. On the
      // 18-sided skull indices 13 and 14 straddle its centreline.
      const tints = new Array(18);
      tints[13] = tints[14] = y < 0 ? 0x765c43 : y < 0.54 ? 0x65452f : 0x65422e;
      tints[12] = tints[15] = y < 0.32 ? 0x8c684b : y < 0.8 ? 0xac815c : 0x815030;
      if (y === 0.12) {
        for (const i of [0, 1, 8, 9, 10, 11, 16, 17]) tints[i] = 0x52372b;
      } else if (y < 0) {
        tints[1] = tints[8] = 0xac8f73;
      } else if (y >= 0.32) {
        tints[11] = tints[16] = y < 0.7 ? 0xceac85 : 0xd4bd9d;
        tints[10] = tints[17] = 0xf3e7d2;
        tints[4] = tints[5] = y > 0.7 ? 0xb39875 : 0xe6d5b9;
      }
      row[6] = { tints };
    }
    if ((kook || rosella) && close) (row[6] ??= {}).height = y;
    return row;
  };
  const top = kook ? 0x67472e : p.crown;
  coat([
    crown(-1.22, -0.22, 0.38, 0.56, nape, throat),
    crown(-0.98, -0.16, 0.61, 0.78, nape, throat),
    crown(-0.78, -0.12, 0.73, 0.9, nape, throat),
    crown(-0.52, -0.13, 0.89, 1.08, nape, throat),
    crown(-0.18, -0.17, 0.99, 1.17, nape),
    crown(0.12, -0.18, 1, 1.18, nape),
    crown(0.32, -0.2, 0.98, 1.16, magpie ? 0xaeb1b1 : p.crown, swallow ? rust : p.crown),
    crown(0.54, -0.22, 0.89, 1.07, p.crown, swallow ? rust : p.crown),
    crown(0.71, -0.22, 0.74, 0.91),
    crown(0.84, -0.24, 0.55, 0.74, kook ? 0xd3bfa2 : p.crown),
    crown(0.93, -0.26, 0.35, 0.49, top, top),
    crown(0.98, -0.29, 0.14, 0.22, top, top),
  ], close ? (kook ? 18 : 20) : detail ? 12 : 8, true);

  // Each mandible has a thick base where the nostrils sit, a slender
  // cutting edge and a tip. Only the lower one hinges open when calling.
  const base = skull * 0.58;
  const thickness = kook ? 1.93 : swallow ? 0.67 : 1.14;
  const billColour = magpie ? 0xb6c6d1 : kook ? 0x433b3c : 0x25262a;
  if (rosella) {
    // The upper mandible curves down over the lower one. Turn the
    // cross sections through the hook as the tip points earthward.
    const bill = (h, f, w, d, tint, curve = 0) => ring(head(0, h, f), head(w, h, f),
      head(0, h + d * Math.cos(curve), f + d * Math.sin(curve)), tint, 0x8e7d78);
    batch.loft([
      bill(0.58, 2.94, 2.01, 1.73, 0xe3dace), bill(0.88, 4.12, 1.84, 1.46, 0xe9e1d7),
      bill(0.72, 5.18, 1.64, 1.24, 0xece7de, 0.48), bill(0.09, 6.07, 1.24, 0.94, 0xe0daca, 0.99),
      bill(-0.83, 6.54, 0.81, 0.59, 0xc2b6ad, 1.34), bill(-1.67, 6.63, 0.45, 0.34, 0xb4a696, 1.63),
      bill(-2.36, p.bill, 0.09, 0.07, 0x94847d, 1.9),
    ], close ? 12 : 6);
    batch.loft([
      bill(-1.28, 2.62, 1.68, 1.14, 0xa49992), bill(-1.46, 4.05, 1.58, 1.08, 0xb6aea6),
      bill(-1.45 - call, 5.12, 1.15, 0.72, 0xc2bdb9), bill(-1.12 - 1.35 * call, 6, 0.43, 0.18, 0x5b4b46),
    ], close ? 10 : 6);
  } else for (const upper of [true, false]) {
    const length = p.bill - base - (upper ? 0 : 0.32);
    const jaw = upper ? 0 : 0.34 * call;
    const colour = kook && !upper ? 0xd6af80 : billColour;
    function beak(t, width, depth, tint = colour) {
      const f = base + t * length * Math.cos(jaw);
      const height = depth * thickness * (upper ? 1 : 0.78);
      const h = upper ? height * (kook ? 0.79 : 0.93) : -height + 0.036 - length * t * Math.sin(jaw);
      return ring(head(0, h, f), head(thickness * width, h, f), head(0, h + height, f),
        tint, upper ? 0x34272a : tint, upper ? 1 : kook ? 0.99 : 0.83);
    }
    const tip = magpie || pied ? ink : colour;
    batch.loft([
      beak(0, 1.46, 0.61), beak(0.18, 1.29, 0.64), beak(0.46, 0.88, 0.48),
      beak(0.66, 0.6, 0.36), beak(0.72, 0.52, 0.32, tip),
      beak(0.93, 0.22, 0.14, tip), beak(1, 0.056, 0.035, tip),
    ], close ? 12 : 6);
  }

  // Tail depth and camber taper along the shafts. The broad chestnut
  // bands on the kingfisher follow the same fan as it opens in flight.
  const tailY = hip + 0.9 * ct - 8 * st, tailF = -8 * ct - 0.9 * st;
  const angle = tilt * 0.51 - tail * (rosella ? 0.075 : 0.14);
  function fan(side, t, height = 0) {
    const length = (p.tail - 8) * t;
    const camber = (1 - Math.abs(side)) * (kook ? 1.05 : 0.72);
    return point(side * lerp(1.8, 3.55 + spread * 3.1, t), tailY - length * Math.sin(angle) + camber + height,
      tailF - length * Math.cos(angle));
  }
  if (swallow) {
    const fork = fan(0, 0.48);
    for (const s of [-1, 1]) {
      batch.tri(fan(0, 0), fan(s, 0), fork, blue);
      batch.tri(fan(s, 0), fork, fan(s, 1), blue);
      if (close) {
        for (const f of [0.28, 0.66]) oval(fan(s * f, 0.28), fan(s * f, 0.36), 0.45, 0.25, white);
      }
    }
  } else {
    const shaft = (t, breadth, colour) => {
      const centre = fan(0, t);
      const radius = fan(breadth, t, breadth * (kook ? 1.05 : 0.72));
      return ring(centre, radius, fan(0, t, (kook ? 1.59 : 0.88) - 0.52 * t), colour);
    };
    const edge = kook ? 0x332521 : rosella ? 0x3265b0 : pied ? white : ink;
    const vane = kook ? 0xc37338 : rosella ? 0x1e3872 : magpie ? white : ink;
    const bars = [shaft(0, 0.88, p.back), shaft(0.24, 1.19, vane)];
    if (kook && detail) {
      for (const t of [0.31, 0.53, 0.75]) {
        bars.push(shaft(t, 1.14, edge), shaft(t + 0.066, 1.12, edge), shaft(t + 0.12, 1.08, vane));
      }
    } else bars.push(shaft(0.69, 1.1, vane));
    bars.push(shaft(0.9, 1, edge), shaft(0.96, 0.85, edge), shaft(1, 0.45, edge));
    batch.loft(bars, close ? 12 : 6);
  }

  for (const side of [-1, 1]) {
    // Trace the cheek around the skull to the gape. The eye stripe is
    // widest behind the eye and splinters to a point behind the ear.
    function cheek(a, h, lift = 0) {
      return head(side * (skull + lift) * Math.cos(a), h, (skull * 1.18 + lift) * Math.sin(a) - skull * 0.18);
    }
    if (rosella && detail) {
      // A soft blue bib runs from the lower mandible back over each cheek.
      // Tuck the ends into the skin so they move with the turning head.
      const patch = (a, h, width, lift, tint) => ring(cheek(a, h, lift),
        cheek(a, h, lift + 0.33), cheek(a, h + width, lift), tint);
      const cheeks = [
        patch(-0.56, -1.34, 0.18, -0.49, 0x397cd4), patch(-0.27, -1.68, 0.99, -0.29, 0x508bd2),
        patch(0.11, -1.81, 1.27, -0.32, 0x4c93dd), patch(0.51, -1.82, 1.49, -0.21, 0x4287da),
        patch(0.92, -1.74, 1.27, -0.27, 0x336bc7), patch(1.35, -1.52, 0.68, -0.46, 0x2952a7),
      ];
      if (distance < 640 * unit) {
        const sweep = vector(head(0, 0, 0), head(0, -0.18, -0.31));
        for (const row of cheeks) row[6] = { feathers: true, sweep };
      }
      batch.loft(cheeks, close ? 8 : 6);
    } else if (kook && detail) {
      function mask(a, h, r, colour, lift = 0.26) {
        return ring(cheek(a, h), cheek(a, h, lift), cheek(a, h + r), colour);
      }
      const brown = 0x482f24, dark = 0x251b19;
      const stripe = [
        mask(-1.14, -1.07, 0.06, 0xd8c4a6, 0.04), mask(-0.98, -0.79, 0.42, 0x9a7855, 0.1),
        mask(-0.82, -0.59, 0.89, brown, 0.16),
        mask(-0.52, -0.15, 1.08, brown, 0.39), mask(-0.2, 0.21, 1.13, 0x392014, 0.42),
        mask(0.22, 0.79, 1.43, dark, 0.35), mask(0.48, 0.95, 1.28, dark, 0.31),
        mask(0.78, 0.89, 0.74, brown), mask(1.18, 0.67, 0.56, 0x73553e),
      ];
      if (distance < 640 * unit) {
        const sweep = vector(head(0, 0, 0), head(0, -0.12, -0.31));
        for (const row of stripe) row[6] = { feathers: true, sweep };
      }
      batch.loft(stripe, 6);
      if (close) {
        oval(cheek(-0.44, -0.62, 0.16), cheek(-1.04, -1.37, 0), 0.19, 0.22, brown, 0.5);
        oval(cheek(0.56, 1.48, 0.11), cheek(-0.99, 0.42), 0.36, 0.52, 0xe5d3b8, 0.31);
        // The soft crest sweeps down onto the forehead. The tips touch
        // the head even when seen from the back or during a call.
        for (const [[r0, h0, f0], [r1, h1, f1], tint] of crest) {
          const root = head(side * r0, h0, f0);
          const tip = head(side * r1, h1 + 0.055 * side, f1);
          oval(root, tip, 0.74, 0.69, tint, 0.11);
        }
        // Barbs catch the light on either side of the central streak.
        for (let k = 0; k < 5; k++) {
          const r = 0.48 + k * 0.66;
          const h = 1.92 + 0.21 * Math.sin(k * 2.41);
          const f = 4.98 - k * k * 0.084;
          const start = head(side * r, h, f);
          const edge = head(side * (r + 0.48), h + 0.94, f - 0.47);
          const middle = head(side * (r + 0.12), h + 1.24, f - 0.56);
          const end = head(side * (r + 0.77), h + 2.29, f - 1.92);
          batch.tri(start, edge, middle, crest[k][2]);
          batch.tri(middle, edge, end, crest[k][2]);
        }
        // Umber feathers sweep out from the nostrils onto the brow.
        oval(head(side * 1.43, 1.21, 5.19), head(side * 2.22, 3.34, 3.56), 0.35, 0.44, 0x997556, 0.26);
        oval(head(side * 2.69, 1.52, 4.27), head(side * 4.03, 2.69, 2.4), 0.5, 0.42, 0xdbbf9f, 0.34);
      }
    } else if (kook) {
      oval(head(4.3 * side, 0.62, 3.1), head(3.59 * side, -1, -6.4), 1.24, 1.15, 0x39251a);
    }
    if (detail) {
      // Set the pupil in a ring of iris, then pick up a glint of sky.
      const eye = (depth, h = 0, f = 0) => cheek((kook ? 0.18 : 0.4) + f / skull, (kook ? 1.09 : 0.81) + h, depth);
      if (close) oval(eye(-0.4), eye(0.44), kook ? 1.04 : 0.85, kook ? 1.02 : 0.81, kook ? 0x37241a : 0x393739);
      oval(eye(-0.04), eye(0.56), kook ? 0.82 : 0.74, kook ? 0.8 : 0.71, p.iris);
      if (close) {
        const radius = kook ? 0.57 : 0.46;
        oval(eye(0.13), eye(0.72), radius, radius, 0x060809);
        oval(eye(0.45, 0.22, 0.21), eye(0.8, 0.22, 0.21), 0.17, 0.16, 0xf4f9ff);
        if (kook) oval(eye(0.58, 0.29, -0.46), eye(0.58, 0.29, 0.4), 0.13, 0.14, 0x788090);
        if (rosella) {
          oval(head(side * 1.55, 1.7, 4.39), head(side * 1.66, 1.81, 4.57), 0.19, 0.15, 0x504342);
        } else if (!swallow) {
          oval(head(side * thickness * 1.05, 0.94 * thickness, base + 1.5),
            head(side * thickness * 0.93, 0.82 * thickness, base + 2.6), 0.105, 0.13, 0x1b1513);
        }
      }
    }

    // Stagger the ankles and flex the toes, then tuck the legs under the rump.
    if (spread < 0.88) {
      const stride = side * step;
      const leg = (r, h, f) => {
        const joint = point(side * (kook ? 2.7 : 1.9) + r, lerp(h, 0.76 * hip, spread),
          lerp(f + (kook ? side * 1.04 : 0), -7, spread));
        const slope = bird.site?.slope;
        if (slope && !bird.flight && h < 1) {
          // Set the pads just into the bark to allow for its faceted surface.
          joint[1] += (joint[0] - x) * slope[0] + (joint[2] - z) * slope[1] - 0.22 * unit;
        }
        return joint;
      };
      const lift = stride > 0 ? 5 * stride * (1 - stride) : 0;
      const foot = leg(0, 0.23 + lift, 3.3 * stride);
      // Feathers drape down the thigh almost to the scales of the hock.
      oval(body(side * 1.8, -2.5, 1.2), leg(0, (kook ? 0.30 : 0.39) * hip, -1.8 + stride),
        1.61, 1.64, p.breast, 0.32);
      const shank = kook ? 0.48 : 0.41;
      oval(leg(0, 0.45 * hip, (kook ? -2.9 : -1.6) + stride), foot, shank, shank, kook ? 0x756356 : 0x393638);
      // The toes disappear in the belly feathers before the ankles do.
      if (close && spread < 0.72) {
        oval(leg(0, 0.75 + lift, 3.3 * stride - 0.2), foot, 0.42, 0.4, 0x484441);
        for (const [r, f] of [[0, 2.85], [-1.12, 2], [1.22, rosella ? -1.83 : 1.94], [0.32 * side, -1.72]]) {
          const knuckle = leg(r, 0.35 + lift, 3.3 * stride + f);
          oval(foot, knuckle, kook ? 0.29 : 0.25, kook ? 0.27 : 0.23, kook ? 0x685648 : 0x564d45, 0.18);
          if (Math.abs(f) > 2.5 || f < 0) {
            const tip = leg(r, (kook ? -0.67 : 0.03) + lift, 3.3 * stride + f * (kook ? 1.225 : 1.27));
            const claw = kook ? leg(r, -0.04 + lift, 3.3 * stride + f * 1.21) : knuckle;
            if (kook) oval(knuckle, claw, 0.21, 0.21, 0x312724);
            oval(claw, tip, 0.16, 0.16, 0x231f1e, 0.56);
          }
        }
      }
    }

    // Chord runs from leading edge to trailing edge. The same arched
    // cross sections wrap the flank at rest and sweep out into the air.
    function wing(span, chord, camber = 0) {
      const a = stroke * (1.1 - 0.33 * span) + 0.18 * (1 - span);
      const radial = (p.span - 3) * span;
      const sweep = swallow ? 13 * span * span : 1.6 * span;
      const out = 1.4 + 1.6 * Math.min(1, span * 2) + radial * Math.cos(a);
      const above = 1.6 + radial * Math.sin(a) - 2.6 * chord + camber;
      const forward = 5.6 + 2 * Math.sin(span * Math.PI) - sweep - (swallow ? 9 : 13) * chord;
      const folded = width - 0.27 + camber - 7.9 * (span - 0.34) ** 2 - 1.8 * Math.max(0, 1 - span * 4);
      return body(side * lerp(folded, out, spread),
        lerp(4.2 - 8.35 * chord + span * 1.4 + span * span * (2.7 * chord + 0.4), above, spread),
        lerp(7.1 - 20.1 * span - 3.4 * chord + (kook ? 1.13 * (1 - span) : 0), forward, spread));
    }
    const section = (s, v, w, h, colour, lift = 0) => ring(
      wing(s, v, lift), wing(s, v - w, lift), wing(s, v, lift + h), colour, p.wing);
    const mantle = p.shoulder;
    const outer = pied ? white : p.wing;
    const contour = [
      section(0, 0.32, 0.15, 0.56, mantle),
      section(0.16, 0.44, 0.44, 1.57, mantle),
      section(0.31, 0.47, 0.54, 1.84, mantle),
      section(0.51, 0.46, 0.51, 1.26, p.wing),
    ];
    if (detail) {
      contour.push(section(0.59, 0.46, 0.47, 0.83, p.wing),
        section(0.66, 0.45, 0.4, 0.53, outer),
        section(0.71, 0.43, 0.35, 0.39, p.wing));
    }
    contour.push(section(0.82, 0.36, 0.21, 0.28, p.wing),
      section(swallow ? 1 : 0.93, swallow ? 0.07 : 0.31, 0.032, 0.09, p.wing));
    batch.loft(contour, close ? (kook ? 10 : 14) : detail ? 10 : 6);

    if (close && !swallow) {
      // Scalloped rows of overlapping coverts. The little blue flashes
      // on the kookaburra sit at the ends of brown feathers.
      const fringe = magpie ? 0xd6d6d3 : kook ? 0x956849 : rosella ? 0x5195e5 : 0x32353e;
      for (let k = 0; k < 4; k++) {
        const v = 0.22 + 0.148 * k, end = 0.62 - 0.038 * k;
        const tip = kook && k > 0 ? (k === 2 ? 0x4295a8 : 0x347484) : rosella ? 0x204191 : fringe;
        const arc = Math.sin(v * Math.PI);
        batch.loft([
          section(0.12, v - 0.08, 0.036, 0.14, mantle, arc * 1.16),
          section(0.29, v, 0.121, 0.34, k % 2 ? mantle : fringe, arc * 1.68),
          section(end - 0.11, v + 0.042, 0.11, 0.29, mantle, arc * 1.46),
          section(end - 0.046, v + 0.1, 0.078, 0.18, tip, arc * 1.14),
          section(end, v + 0.15, 0.012, 0.07, tip, arc * 0.9),
        ], kook || rosella ? 6 : 8);
      }
    }

    // Overlap the blue tips with another row of rounded chestnut feathers.
    if (close && kook) {
      for (let k = 0; k < 5; k++) {
        const v = 0.14 + k * 0.14, arch = Math.sin(Math.PI * v);
        const s = 0.34 + 0.028 * Math.sin(2.5 * k);
        const shade = k % 2 ? 0x835435 : 0x63422d;
        batch.loft([
          section(0.08, v - 0.04, 0.04, 0.11, mantle, arch * 0.64),
          section(0.19, v + 0.03, 0.107, 0.29, shade, arch * 1.77),
          section(s - 0.035, v + 0.09, 0.082, 0.23, shade, arch * 2.12),
          section(s + 0.04, v + 0.14, 0.022, 0.06, 0xa27751, arch * 2.16),
        ], 6);
        if (k % 2) oval(wing(s, v + 0.09, 2.28 * arch), wing(s + 0.122, v + 0.17, 1.84 * arch),
          0.28, 0.15, 0xdfc9a5, 0.41);
        // Long vanes overlap the flight feathers in a second row.
        const root = wing(0.47, v, 1.45 * arch);
        const tip = wing(0.88 - k * 0.025, v + 0.16, 0.41);
        const edge = wing(0.72, v + 0.19, 0.45);
        batch.tri(root, edge, tip, 0x48322a);
        batch.tri(root, wing(0.69, v + 0.068, 0.49), tip, k % 2 ? 0x553c2d : 0x51382c);
        batch.tri(root, edge, wing(0.73, v + 0.13, 0.52), shade);
      }
    }

    // Separated primary tips beyond the wrist. Swallows close theirs
    // together, keeping a long, sharply pointed flying silhouette.
    if (swallow) continue;
    const fingers = close ? 8 : detail ? 6 : 4;
    for (let i = 0; i < fingers; i++) {
      const v = i / fingers, w = (i + 1) / fingers;
      const span = 1 - 0.73 * ((v + w) / 2 - 0.35) ** 2;
      const notch = (spread * 0.14 - 0.055) / fingers;
      const a = wing(span - 0.045, v + notch), b = wing(span - 0.035, w - notch);
      const root = wing(0.53, v), next = wing(0.53, w);
      const colour = i % 2 ? p.wing : kook ? 0x513d34 : rosella ? 0x171d3d : 0x262c34;
      batch.tri(root, a, b, colour);
      batch.tri(root, b, next, colour);
      batch.tri(a, wing(span, (v + w) / 2), b, colour);
    }
  }
}
