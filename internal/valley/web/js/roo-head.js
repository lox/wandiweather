import { lerp, smoothstep } from './maths.js';

// Paint from the cheek up to the crown, then back down the opposite side.
// The markings live on the skin, sharing its normals through the eye socket.
function cheekTints(fur, cheek, socket, brow, jaw) {
  return { tints: [
    cheek, socket, brow, fur, 0xaa9780, fur, 0x5d4d40, fur, 0xaa9780, fur, brow, socket,
    cheek, jaw, 0xb7a68e, 0xc7b8a3, 0xc7b8a3, 0xc7b8a3, 0xc7b8a3, 0xc7b8a3, 0xc7b8a3, 0xc7b8a3, 0xb7a68e, jaw,
  ] };
}

const delta = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const ring = (p, side, up, tint, underside = tint, profile) =>
  [p, delta(side, p), delta(up, p), tint, underside, 1, profile];

// Pivot at the atlas. Use the same local frame for the coat, muzzle and
// finer details so a joey can share the mesh at a different scale and pose.
export function drawHead(a, batch, point, neck, skull, shift, close) {
  const { phase, alert, gaze, running, fur, bite = 0, chew = 0, seed = 0.5 } = a;
  const feed = -0.99 - 0.17 * bite + 0.025 * Math.sin(phase * 5.2);
  const tilt = lerp(lerp(feed, -0.27 + 0.032 * Math.sin(phase * 1.6), alert), -0.26, running);
  const ct = Math.cos(tilt), st = Math.sin(tilt), cy = Math.cos(gaze), sy = Math.sin(gaze);
  const head = (f, h, w = 0) => {
    const along = f * ct - h * st;
    return point(neck + along * cy - w * sy, skull + f * st + h * ct, shift + along * sy + w * cy);
  };
  const up = delta(head(0, 1), head(0, 0));
  const scale = Math.hypot(...up);
  const oval = (start, end, width, height, tint, taper = 0) =>
    batch.oval(start, end, scale * width, scale * height, tint, up, taper);

  // Full cheeks behind the eyes, narrowing to a slightly dished bridge.
  // The short dark fur runs right over the nose of an eastern grey.
  const section = (f, h, w, d, tint = fur, under = 0xc7b8a3, offset = 0, profile) =>
    ring(head(f, h, offset), head(f, h, offset + w), head(f, h + d, offset), tint, under, profile);
  const mask = (f, h, w, d, base, cheek, socket, brow, jaw) =>
    section(f, h, w, d, base, 0xc7b8a3, 0, close ? cheekTints(base, cheek, socket, brow, jaw) : undefined);
  batch.loft([
    section(-0.079, 0, 0.014, 0.02),
    section(-0.061, 0.006, 0.054, 0.063),
    section(-0.032, 0.012, 0.073, 0.079),
    mask(0.003, 0.01, 0.087, 0.096, fur, 0x897965, fur, fur, 0x9c8c75),
    mask(0.032, 0.005, 0.091, 0.095, fur, 0xaa957a, 0x604e3e, 0x93816b, 0x9c886f),
    mask(0.056, -0.001, 0.082, 0.089, fur, 0x91785e, 0x564739, 0x544536, 0xbaa587),
    mask(0.071, -0.003, 0.071, 0.08, 0x827464, 0x7f6651, 0x372922, 0x352a20, 0x9b856f),
    mask(0.089, -0.005, 0.054, 0.067, 0x827464, 0x8c765f, 0x453328, 0x483329, 0xb9a27e),
    mask(0.105, -0.007, 0.046, 0.056, 0x8c7d69, 0x88735a, 0x675440, 0x97856d, 0xc5af8d),
    mask(0.13, -0.01, 0.041, 0.045, 0x8d7d6b, 0x83735f, 0x85715b, 0x92816d, 0xab9276),
    section(0.151, -0.014, 0.038, 0.04, 0x756554, 0xc2ac90),
    section(0.166, -0.013, 0.035, 0.036, 0x685949, 0x9b8369),
    section(0.18, -0.011, 0.029, 0.028, 0x4c4138, 0x645348),
    section(0.19, -0.011, 0.021, 0.02, 0x3b3029, 0x2a211d),
    section(0.194, -0.013, 0.011, 0.01, 0x262524, 0x2d2927),
  ], close ? 24 : 8);

  // The lower lip rolls under the fixed muzzle as the jaw moves down
  // and sideways to grind. Feather the hinge into the throat.
  const jaw = (f, h, w, d, tint = 0xb9a993, under = 0xd4c6b3) => {
    const opening = chew * (f - 0.03);
    return section(f - opening * 0.015, h - opening * 0.067, w, d, tint, under,
      opening * 0.024 * Math.sin(phase * 4));
  };
  batch.loft([
    jaw(0.031, -0.031, 0.035, 0.018),
    jaw(0.054, -0.039, 0.047, 0.025),
    jaw(0.077, -0.04, 0.039, 0.023),
    jaw(0.112, -0.04, 0.033, 0.019),
    jaw(0.144, -0.043, 0.03, 0.017),
    jaw(0.16, -0.045, 0.027, 0.017, 0x6a5749),
    jaw(0.173, -0.044, 0.02, 0.012, 0x453931, 0xb5a48e),
    jaw(0.179, -0.043, 0.008, 0.004, 0x392e27, 0x776755),
  ], close ? 10 : 6);

  const blink = 1 - 0.96 * smoothstep(0.995, 1, Math.sin(phase * 1.36 + seed * 5));
  for (const sign of [-1, 1]) {
    drawEar(batch, head, a, sign, tilt, close, oval);
    const cheek = (f, h, w) => head(f, h, sign * w);
    // The upper lid closes over the iris, including its sky reflection.
    const lid = 0.03 + 0.006 * blink;
    oval(cheek(0.055, lid - 0.008, 0.071), cheek(0.096, lid + 0.002, 0.035),
      0.014, 0.002 + 0.017 * blink, 0x33251b, 0.08);
    if (!close) continue;
    // A high brow over a pale orbital rim. The cornea looks slightly
    // forward, exposing its reflection to a front-facing observer.
    oval(cheek(0.043, 0.049, 0.057), cheek(0.086, 0.044, 0.026),
      0.009, 0.008, 0x715e4e, 0.22);
    oval(cheek(0.057, lid - 0.0045, 0.067), cheek(0.092, lid - 0.0015, 0.041),
      0.0142, 0.002 + 0.0175 * blink, 0xad9c88);
    oval(cheek(0.059, lid - 0.001, 0.067), cheek(0.097, lid, 0.034),
      0.0162, 0.002 + 0.015 * blink, 0x291e17);
    oval(cheek(0.066, lid, 0.067), cheek(0.096, lid, 0.039),
      0.014, 0.015 * blink, 0x150f0c);
    oval(cheek(0.072, lid, 0.064), cheek(0.094, lid, 0.045),
      0.0115, 0.012 * blink, 0x080708);
    if (blink > 0.25) {
      oval(cheek(0.078, lid + 0.006 * blink, 0.065), cheek(0.094, lid + 0.006 * blink, 0.051),
        0.003, 0.004 * blink, 0x636b75);
      oval(cheek(0.088, lid + 0.006 * blink, 0.061), cheek(0.094, lid + 0.006 * blink, 0.055),
        0.0028, 0.0028 * blink, 0xe4e4db);
    }
    // Flaring nostril with an upturned outer rim and divided upper lip.
    oval(cheek(0.175, -0.001, 0.029), cheek(0.195, -0.018, 0.009), 0.0054, 0.0073, 0x100d0c, 0.22);
    oval(cheek(0.169, 0.002, 0.031), cheek(0.192, -0.007, 0.016), 0.0034, 0.0038, 0x625142);
    oval(cheek(0.143, -0.028, 0.02), cheek(0.185, -0.036, 0.009), 0.014, 0.015, 0x705a46, 0.4);
    oval(cheek(0.123, -0.04, 0.027), cheek(0.181, -0.047 - 0.004 * chew, 0.009),
      0.0032, 0.002 + 0.0015 * chew, 0x392e27);
  }
}

// Swivel each pinna about its long axis. During a bound both lie back,
// while listening brings them forward and suppresses the idle flicks.
function drawEar(batch, head, a, sign, tilt, close, oval) {
  const { phase, running, alert, watch = 0, seed = 0.5, fur } = a;
  const pulse = Math.sin(phase * (1.75 + sign * 0.33) + seed * 6 + sign * 1.9);
  const flick = smoothstep(0.89, 1, pulse) * (1 - watch) * (1 - running);
  const lean = lerp(0.24 + sign * 0.146 + flick * 0.43 - watch * 0.21, 1.01, running) - tilt;
  const spread = lerp(0.8 - 0.194 * alert + sign * 0.072 + 0.19 * flick - watch * 0.09, 0.44, running);
  const turn = lerp(0.49 + sign * 0.43 + 0.38 * (1 - alert) + flick * 0.72 - watch * 0.19, 0.22, running);
  const sl = Math.sin(lean), cl = Math.cos(lean), ss = Math.sin(spread), cs = Math.cos(spread);
  const st = Math.sin(turn), ct = Math.cos(turn);
  const length = 0.167 + 0.017 * seed;
  const ear = (t, w, d) => {
    const across = w * ct + d * st;
    const front = d * ct - w * st;
    const rise = t * length * cs - across * ss;
    return head(-0.034 - sl * rise + cl * front, 0.06 + cl * rise + sl * front,
      sign * (0.039 + t * length * ss + across * cs));
  };
  // Raise the pale helix around the darker lining, curling the widest
  // part above the ear canal. Preserve the hollow as one continuous skin.
  const row = (t, w, d, cup, rim, inner, outer) => {
    const profile = { cup };
    if (close) profile.tints = [
      rim, rim, inner, inner, inner, inner, rim, rim, outer, outer, outer, outer, outer, outer,
    ];
    return ring(ear(t, 0, 0), ear(t, w, 0), ear(t, 0, d), inner, outer, profile);
  };
  batch.loft([
    row(0, 0.014, 0.013, 0.45, fur, fur, fur),
    row(0.16, 0.023, 0.012, 1.3, 0xb8a88e, 0x74604c, fur),
    row(0.35, 0.04, 0.01, 2, 0xe2d7c4, 0x2c211b, 0x948572),
    row(0.55, 0.041, 0.01, 2, 0xdfd0b6, 0x41332b, 0xa08f79),
    row(0.72, 0.036, 0.008, 1.7, 0xd4c5ae, 0x604f40, 0x998c77),
    row(0.86, 0.022, 0.006, 1.4, 0x74675b, 0x4b413b, 0x5e534b),
    row(0.96, 0.011, 0.005, 0.85, 0x453d36, 0x3e3530, 0x423a33),
    row(1, 0.003, 0.002, 0, 0x2e2b29, 0x2c2927, 0x2e2b29),
  ], close ? 14 : 6);
  if (close) {
    for (const edge of [-1, 1]) {
      for (let i = 0; i < 4; i++) {
        const start = 0.24 + 0.096 * i + 0.018 * edge + 0.019 * Math.sin(i * 2.2);
        oval(ear(start, edge * (0.028 + i * 0.002), 0.02),
          ear(start + 0.13 + edge * 0.024, edge * (0.009 + i * 0.004), 0.012), 0.0011, 0.0014, 0x786755, 0.58);
      }
    }
  }
}
