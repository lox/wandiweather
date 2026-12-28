// Cockatoos share a deep keel, a movable crest and a hooked bill. As in
// plumage.js, dimensions are centimetres along right, up and forward.
import { lerp } from './maths.js';

const plumage = {
  sulphur: { size: 1, tail: 28, breast: 0xf5f2e6, back: 0xf9f9f7, head: 0xfefdfa,
    crown: 0xffdb29, wing: 0xe5e5e1, edge: 0xfffff5, under: 0xffed9e },
  ganggang: { size: 0.75, tail: 23, breast: 0x62636a, back: 0x494a50, head: 0xc33121,
    crown: 0xdc3c29, wing: 0x37383d, edge: 0x989799, under: 0x525158 },
  galah: { size: 0.74, tail: 26, breast: 0xd35780, back: 0x858a95, head: 0xe26890,
    crown: 0xffe1df, wing: 0x59616d, edge: 0xb9c1ca, under: 0x9da1aa },
  yellowtail: { size: 1.12, tail: 36, breast: 0x34302d, back: 0x292728, head: 0x383330,
    crown: 0x3e3934, wing: 0x201f22, edge: 0x63584c, under: 0x2a2626 },
};

const vector = (a, b) => [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
function ring(c, right, top, upper, lower = upper, ao = 1) {
  return [c, vector(c, right), vector(c, top), upper, lower, ao];
}

// Distance at which a full-sized sulphur would occupy the same angle.
export function cockatooRange(bird) {
  return bird.distance / (plumage[bird.species].size * (bird.scale ?? 1));
}

export function drawCockatoo(batch, bird, distance = bird.distance ?? 0) {
  const { species, x, y, z, female, scale = 1, heading = 0, pitch = 0, bank = 0,
    turn = 0, crest = 0, blink = 0, call = 0, peck = 0, step = 0, spread = 0, stroke = 0, tail = 0 } = bird;
  const p = plumage[species], unit = p.size * scale / 100;
  const white = species === 'sulphur', gang = species === 'ganggang';
  const galah = species === 'galah', black = species === 'yellowtail';
  const face = gang && female ? 0x707175 : p.head, cap = gang && female ? 0x858589 : p.crown;
  const close = distance < 10, detail = distance < 23, far = distance >= 55;
  const sides = close ? 18 : detail ? 10 : far ? 4 : 6;

  const ch = Math.cos(heading), sh = Math.sin(heading), cp = Math.cos(pitch), sp = Math.sin(pitch);
  const cb = Math.cos(bank), sb = Math.sin(bank);
  const up = [ch * sb - sh * sp * cb, cp * cb, sh * sb + ch * sp * cb];
  function point(r, h, f) {
    const lateral = cb * r + sb * h, vertical = cb * h - sb * r;
    const ahead = cp * f - sp * vertical;
    return [x + unit * (ch * lateral + sh * ahead), y + unit * (cp * vertical + sp * f),
      z + unit * (sh * lateral - ch * ahead)];
  }
  function oval(a, b, w, h, colour, taper = 0) {
    batch.oval(a, b, w * unit, h * unit, colour, up, taper);
  }

  const hip = 13.5 - 1.5 * peck;
  const tilt = lerp(0.72, 0.04, spread) - peck * 1.06;
  const ct = Math.cos(tilt), st = Math.sin(tilt);
  const body = (r, h, f) => point(r, hip + ct * h + st * f, ct * f - st * h);
  const look = 0.31 * call - 0.86 * peck;
  const sl = Math.sin(look), cl = Math.cos(look), sr = Math.sin(turn), cr = Math.cos(turn);
  const bill = black ? 1.2 : galah ? 0.9 : 1;
  const headY = lerp(hip + 4 * ct + 13 * st, 0.15 + bill * 4.45 * cl - (4 + bill * 2.65) * sl, peck);
  const headF = 13 * ct - 4 * st + peck * 2;
  function head(r, h, f) {
    const reach = cl * f - sl * h;
    return point(cr * r + sr * reach, headY + cl * h + sl * f, headF + cr * reach - sr * r);
  }

  // Sweep the down on the crest, breast and wings. Leave the bill,
  // eyes and feet bare, and skip the extra shells entirely at distance.
  function coat(rows, crown, count = sides, direction) {
    if (distance < 6.2) {
      const sweep = direction ?? (crown ? vector(head(0, 0, 0), head(0, -0.1, -0.39))
        : vector(body(0, 0, 0), body(0, -0.41, -0.38)));
      for (const row of rows) (row[6] ??= {}).sweep = sweep;
      rows[0][6].feathers = true;
      rows[0][6].crown = crown;
    }
    batch.loft(rows, count);
  }

  const keel = (f, h, w, d, underside = p.breast, above = p.back, ao = 1) =>
    ring(body(0, h, f), body(w, h, f), body(0, h + d, f), above, underside, ao);
  const throat = galah ? face : p.breast;
  const chest = [keel(-14, 0.1, 1.2, 0.9, p.under)];
  if (detail) chest.push(keel(-11.8, -0.1, 3.4, 3.05));
  chest.push(keel(-8.6, -0.35, 4.8, 4.9));
  if (detail) chest.push(keel(-5.5, -0.55, 5.87, 6.48));
  chest.push(keel(-0.8, -0.61, 6.39, 7.33));
  if (detail) chest.push(keel(3, -0.37, 6.35, 7.35));
  chest.push(keel(6, -0.03, 5.98, 6.84, throat));
  if (detail) chest.push(keel(8.5, 0.41, 5.47, 5.9, throat),
    keel(10.8, 1.39, 4.79, 4.86, throat, galah ? face : p.back, 0.91));
  chest.push(keel(13, 2.94, 3.95, 3.45, throat, face, 0.79));
  if (close && gang) {
    // Two extra rings per row of scallops give each overlapping feather
    // a dark fold and a pale rim. The hen has a wash of salmon below.
    for (let i = 8; i >= 4; i--) {
      const row = (t, rim) => {
        const a = chest[i - 1], b = chest[i];
        const blend = k => a[k].map((v, j) => lerp(v, b[k][j], t));
        const tints = [];
        const edge = female ? (i % 2 ? 0xe99875 : 0xf1cea9) : 0xb7b4aa;
        for (let j = 10; j < sides; j++) {
          tints[j] = rim ? ((i + j) % 2 ? edge : 0x88888b) : 0x3f3f43;
        }
        return [blend(0), blend(1), blend(2), p.back, p.breast, 1, { tints }];
      };
      chest.splice(i, 0, row(0.31, false), row(0.48, true));
    }
  }
  coat(chest, false);

  const skull = (h, f, w, d, tint = face) =>
    ring(head(0, h, f), head(w, h, f), head(0, h, f - d), tint);
  const crown = [skull(-5.6, -1, 3.5, 4.0)];
  if (detail) crown.push(skull(-4.35, -0.54, 4.39, 4.96), skull(-2.3, -0.33, 4.99, 5.52));
  crown.push(skull(0, -0.46, 5.12, 5.68));
  if (detail) crown.push(skull(1.46, -0.54, 5.04, 5.46));
  crown.push(skull(3.1, -0.6, 4.53, 4.94, galah ? 0xf6b5c1 : face));
  if (detail) crown.push(skull(4.39, -0.69, 3.45, 3.94, galah ? cap : face),
    skull(5.18, -0.75, 2.12, 2.55, galah ? cap : face));
  crown.push(skull(5.55, -0.89, 0.75, 1.08, galah ? cap : face));
  coat(crown, true);

  // Start each plume inside the forehead. The sulphur crest opens into
  // a tall recurved fan, the shorter Gang-gang crest curls over the nape.
  const pairs = close ? 4 : detail ? 2 : 0;
  for (let i = -pairs; i <= pairs; i++) {
    const offset = i / (pairs || 1), edge = Math.abs(offset);
    // Stagger neighbouring shafts and taper the fan at the temples.
    const stagger = Math.sin(i * 2.41);
    const length = (white ? 10.3 : gang ? 6 : 4.8) * (1 - 0.32 * edge + 0.066 * stagger);
    const tint = white && edge > 0.72 ? 0xffec7c : cap;
    const width = pairs ? (gang ? 1.57 : 4.2) / pairs : 2.6;
    const vane = (t, breadth, depth) => {
      const r = offset * (2.36 + t * (1 + 1.18 * crest)) + (gang ? 0.54 * Math.sin(i + 4 * t) * t : 0);
      const arch = Math.sin(Math.PI * t);
      const raised = 3.95 + length * t + (gang ? 2.94 + 0.53 * stagger : 0.39) * arch;
      const low = 4.05 + (white ? 1.82 : 1.06) * t + 1.33 * arch;
      const h = lerp(low, raised, crest) - 1.18 * edge * edge + 0.27 * stagger * t;
      const curl = white ? 0.6 * t - 2.82 * arch : gang ? -6.45 * t + 1.13 * arch : -4.15 * t;
      const spacing = (white ? 2.85 : 1.44) * edge - (gang ? 0.95 : 0.39) * stagger;
      const f = 2.08 - edge * 1.38 + lerp(-(white ? 12 : 9) * t, curl - spacing * t, crest);
      return ring(head(r, h, f), head(r + breadth * width, h, f),
        head(r, h + depth * (1 - 0.67 * crest), f + depth * crest), t < 0.1 ? face : tint);
    };
    const blade = [vane(0, 0.71, 0.69), vane(0.31, 1, 0.63)];
    if (detail) blade.push(vane(0.51, 0.96, 0.53), vane(0.71, 0.85, 0.39));
    blade.push(vane(0.88, 0.52, 0.23), vane(1, 0.07, 0.08));
    const sweep = close ? vector(blade.at(-2)[0], blade.at(-1)[0]).map(v => 0.23 * v) : null;
    coat(blade, true, detail ? 6 : 4, sweep);
  }

  // A deep upper mandible hooks down and back over the moving lower jaw.
  const horn = gang || galah || (black && female);
  const beak = horn ? 0xdabf97 : 0x43444a, tip = horn ? 0x907760 : 0x222126;
  const mouth = (r, h, f) => head(r * bill, h * bill, 4 + (f - 4) * bill);
  if (detail) {
    const mandible = (h, f, width, depth, colour, curl = 0) => ring(mouth(0, h, f),
      mouth(width, h, f), mouth(0, h + depth, f + curl), colour, tip);
    batch.loft([
      mandible(-0.45, 3.69, 2.14, 1.75, beak), mandible(-0.36, 4.91, 2.07, 1.74, beak),
      mandible(-0.54, 5.94, 1.78, 1.54, beak, 0.22), mandible(-0.94, 6.78, 1.34, 1.11, beak, 0.43),
      mandible(-1.79, 7.17, 0.92, 0.61, beak, 0.67), mandible(-2.91, 7.15, 0.55, 0.13, tip, 0.52),
      mandible(-3.86, 6.92, 0.28, -0.09, tip, 0.24), mandible(-4.45, 6.65, 0.07, -0.03, tip, 0.06),
    ], close ? 12 : 6);
    const jaw = (h, f, w, d) => mandible(h - call * (f - 3.3) * 0.79, f - 0.54 * call, w, d, tip);
    batch.loft([jaw(-2.63, 3.56, 1.67, 0.98), jaw(-2.98, 4.87, 1.84, 1.18),
      jaw(-2.83, 5.86, 1.41, 0.91), jaw(-2.41, 6.56, 0.81, 0.33)], close ? 10 : 6);
  } else {
    oval(mouth(0, -0.3, 3.3), mouth(0, -1.15, 7.8), 1.97, 1.8, beak);
    oval(mouth(0, -1.24, 6.85), mouth(0, -4.45, 6.65), 1.16, 1.16, tip, 0.68);
  }

  // The outer tail feathers carry yellow panels on either side of the
  // dark central pair. Open the fan as the wings unfold.
  const angle = tilt * (bird.site?.grass ? 0.29 : 0.41) - tail * 0.07;
  function fan(t, r, h = 0) {
    const run = (p.tail - 8) * t;
    return point(r * lerp(2.6, 4.29 + spread * 5.6, t),
      hip + 0.8 * ct - 8 * st - run * Math.sin(angle) + h, -8 * ct - 0.8 * st - run * Math.cos(angle));
  }
  const bar = black ? 0xffdc66 : p.wing;
  const stops = [[0, 1.15, p.back], [0.38, 1, p.wing], [0.46, 1, bar],
    [0.84, 0.99, bar], [0.9, 0.97, p.wing], [close ? 0.97 : 1, 0.69, p.wing]];
  const shaft = ([t, w, tint]) => ring(fan(t, 0), fan(t, w), fan(t, 0, 1.67 - 0.84 * t),
    tint, white ? p.under : tint);
  batch.loft(stops.map(shaft), far ? 4 : detail ? 10 : 6);
  if (detail && black) {
    batch.loft(stops.map(([t]) => ring(fan(t, 0), fan(t, 0.38), fan(t, 0, 1.81 - 0.73 * t), p.wing)), 6);
  }

  if (close) {
    // The blunt, overlapping ends of the rectrices sit beyond the band.
    for (let i = -3; i <= 3; i++) {
      const r = i / 3.5, reach = 1.06 - 0.09 * Math.abs(r);
      const lift = (black ? 0.37 : 0.6) * (1 - r * r);
      oval(fan(black ? 0.8 : 0.51, r, lift), fan(reach, r, lift),
        0.92 + spread * 0.79, 0.54, i % 2 ? p.wing : p.back, 0.13);
    }
  }

  for (const side of [-1, 1]) {
    const cheek = (r, h, f) => head(side * r, h, f);
    if (black || (white && detail)) {
      oval(cheek(5.02, -1.41, 0.72), cheek(3.52, -1.24, -4.51),
        black ? 0.68 : 0.6, 1.76, black ? (female ? 0xffe782 : 0xf4c43d) : 0xfff7d7);
    }
    const eye = (depth, h = 0, f = 0) => cheek(4.47 + depth * 0.84, 0.95 + h, 2.04 + f + depth * 0.43);
    if (close) {
      const orbital = black ? (female ? 0x827b73 : 0xe78782) : galah ? 0xcb9b9b : gang ? 0x554044 : 0xb7c9d8;
      const aperture = 1 - blink * 0.95;
      oval(eye(-0.39), eye(0.4), 1.21, 1.12, orbital);
      oval(eye(-0.14), eye(0.52), 0.94, 0.93 * aperture, 0x201d20);
      oval(eye(0.11), eye(0.64), 0.82, 0.81 * aperture, female && !black ? 0x93382b : 0x442817);
      oval(eye(0.28), eye(0.75), 0.62, 0.62 * aperture, 0x06060a);
      if (blink < 0.48) {
        oval(eye(0.57, 0.33, 0.13), eye(0.89, 0.33, 0.13), 0.225, 0.18, 0xf4faff);
      }
      oval(mouth(side * 1.38, 0.79, 5.26), mouth(side * 1.73, 0.47, 5.57), 0.16, 0.19, tip);
    } else {
      oval(eye(-0.25), eye(0.76), 0.86, 0.86, 0x131219);
    }

    // Two toes forward and two back, wrapped around the same branch.
    if (spread < 0.88) {
      const stride = side * step;
      function leg(r, h, f) {
        const joint = point(side * (2.43 + r), lerp(h, 9, spread), lerp(f + 3 * stride, -7, spread));
        const slope = bird.site?.slope;
        if (slope && spread < 0.24 && h < 3) {
          const contact = (1 - spread / 0.24) * Math.min(1, (3 - h) / 2);
          joint[1] += contact * ((joint[0] - x) * slope[0] + (joint[2] - z) * slope[1] - 0.22 * unit);
        }
        return joint;
      }
      const lift = stride > 0 ? 5 * stride * (1 - stride) : 0;
      const foot = leg(0, 0.33 + lift, 0);
      oval(leg(0, 5.76, -1.94), foot, 0.86, 0.85, 0x575458, 0.15);
      if (detail) oval(body(side * 2.46, -3, 0), leg(0, 2.96, -1.23), 2.26, 2.21, p.breast, 0.28);
      if (close && spread < 0.65) {
        oval(leg(0, 1.82 + lift, -0.51), foot, 0.82, 0.84, 0x656163);
        for (let j = 0; j < 3; j++) {
          const h = 1.49 + 0.49 * j;
          oval(leg(-0.59, h + lift, 0.69 - h * 0.33), leg(0.59, h + lift, 0.69 - h * 0.33),
            0.18, 0.18, 0x817873);
        }
        for (const [r, f] of [[-0.65, 2.83], [1.2, 2.38], [-0.94, -1.97], [0.92, -2.53]]) {
          const knuckle = leg(r, 0.33 + lift, f);
          oval(foot, knuckle, 0.49, 0.42, 0x716c6b);
          const nail = leg(r, 0.09 + lift, f * 1.24);
          oval(leg(r, 0.45 + lift, f * 0.75), nail, 0.36, 0.34, 0x89817a);
          oval(nail, leg(r, -0.78 + lift, f * 1.32), 0.24, 0.22, 0x302c2b, 0.52);
        }
      }
    }

    // A folded wing wraps around the flank. As the elbow lifts, sweep
    // the wrist out and roll the coverts onto the upper surface.
    function wing(s, chord, lift = 0) {
      const a = stroke * (1.12 - 0.39 * s) + 0.17 * (1 - s);
      const radial = 48 * s;
      const out = 2 + Math.min(1, s * 2) + radial * Math.cos(a);
      const above = 2.4 + radial * Math.sin(a) - 2.33 * chord + lift;
      const forward = 6.7 + 6.0 * Math.sin(Math.PI * s) - 5.7 * s - (18 + s) * chord;
      const folded = 6.15 + lift - 11.8 * (s - 0.32) ** 2 - 1.73 * Math.max(0, 1 - 4 * s);
      return body(side * lerp(folded, out, spread),
        lerp(5.71 - 10.36 * chord + s * s * (7.0 * chord - 1.05 + 4.6 * tilt), above, spread),
        lerp(7.9 - 24.67 * s - 5.86 * chord, forward, spread));
    }
    const section = (s, v, w, h, colour, lift = 0) => ring(
      wing(s, v, lift), wing(s, v - w, lift), wing(s, v, lift + h), colour, p.under);
    const mantle = [section(0, 0.43, 0.4, 0.97, p.back)];
    if (detail) mantle.push(section(0.14, 0.46, 0.47, 1.63, p.back));
    mantle.push(section(0.29, 0.48, 0.55, 1.94, p.back),
      section(0.52, 0.51, 0.5, 1.39, p.wing));
    if (detail) mantle.push(section(0.61, 0.48, 0.49, 0.87, p.wing),
      section(0.7, 0.44, 0.43, 0.59, p.wing));
    mantle.push(section(0.81, 0.4, 0.28, 0.41, p.wing), section(0.90, 0.34, 0.09, 0.19, p.wing));
    const sweep = close ? vector(wing(0.41, 0.4), wing(0.42, 0.41)) : null;
    coat(mantle, true, close ? 12 : detail ? 8 : sides, sweep);

    if (close) {
      // Smaller coverts shingle over the bases of the long flight feathers.
      for (let row = 0; row < 2; row++) {
        for (let k = 0; k < 6 - row; k++) {
          const v = 0.115 + k * 0.133 + 0.054 * row;
          const curve = Math.sin(Math.PI * (v + 0.05));
          const end = 0.68 - 0.156 * v - 0.21 * row;
          const arch = (1.13 + row * 0.95) * curve;
          const base = k % 2 || row ? p.back : p.wing;
          coat([
            section(end - 0.37, v - 0.06, 0.041, 0.16, p.back, 1.08 * curve),
            section(end - 0.17, v, 0.113, 0.31, base, arch + 0.57 * curve),
            section(end - 0.046, v + 0.064, 0.094, 0.23, p.back, arch),
            section(end, v + 0.105, 0.023, 0.079, p.edge, arch - 0.21),
          ], true, 6, sweep);
        }
      }
    }

    // Keep gaps between the outer primaries visible when gliding.
    // Round only the closest tips. The whole flock shares one sheet buffer.
    const fingers = close ? 8 : detail ? 5 : 4;
    for (let i = 0; i < fingers; i++) {
      const v = i / fingers, w = (i + 1) / fingers, mid = (v + w) / 2;
      const end = 1 - 0.78 * (mid - 0.35) ** 2;
      const gap = (spread * 0.13 - 0.052) / fingers;
      const root = wing(0.55, v), next = wing(0.55, w);
      const a = wing(end - (close ? 0.05 : 0), v + gap), b = wing(end - 0.036, w - gap);
      const colour = i % 2 ? p.wing : p.back;
      batch.tri(root, a, b, colour);
      batch.tri(root, b, next, colour);
      if (close) batch.tri(a, wing(end, mid), b, colour);
    }
  }
}
