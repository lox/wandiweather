// How the animals hold themselves and move: angles for each joint, turned into
// one matrix per bone. A positive pitch tips a part forward and down.
import { THREE } from './gpu.js';
import { BIRD, ROO, ROO_PARENT } from './fauna.js';
import { clamp, lerp, smoothstep } from './maths.js';

export const TAU = 2 * Math.PI;
const turn = new THREE.Matrix4();
const shift = new THREE.Matrix4();

// Rolls, then pitches, then turns to face yaw.
export function rotation(out, pitch, yaw, roll) {
  const [a, b, c, d, e, f] = [Math.cos(pitch), Math.sin(pitch), Math.cos(yaw), Math.sin(yaw), Math.cos(roll), Math.sin(roll)];
  return out.set(
    c * e + d * b * f, d * b * e - c * f, d * a, 0,
    a * f, a * e, -b, 0,
    c * b * f - d * e, d * f + c * b * e, c * a, 0,
    0, 0, 0, 1,
  );
}

function hinge(out, parent, [x, y, z], pitch, yaw = 0, roll = 0) {
  rotation(turn, pitch, yaw, roll).setPosition(x, y, z).multiply(shift.makeTranslation(-x, -y, -z));
  if (parent) out.multiplyMatrices(parent, turn);
  else out.copy(turn);
}

// Joint angles of a kangaroo, head to tail.
const PARTS = ['hips', 'chest', 'neck', 'head', 'look', 'arm', 'hand', 'thigh', 'shin', 'foot', 'tail', 'tailMiddle', 'tailTip'];
const stance = (angles) => PARTS.map((part) => angles[part] ?? 0);
export const STANCE = {
  alert: stance({}),
  // Hunched on all fours with the tail behind, muzzle in the grass.
  graze: stance({ hips: 1.13, chest: 0.36, neck: 0.50, head: -0.74, arm: -1.00, hand: -0.40, thigh: 0.02, tail: -1.56, tailMiddle: 0.24, tailTip: 0.18 }),
};

// One bound, by the share of it that has passed: landing, sinking, pushing
// off, folding the legs and reaching for the ground again.
const HOP = [
  [0.00, { thigh: -0.15, shin: -0.35, foot: 0.46, hips: 0.70, tail: -0.42, arm: -0.55 }],
  [0.16, { thigh: 0.10, shin: -0.15, foot: 0.06, hips: 0.80, tail: -0.68, arm: -0.40 }],
  [0.32, { thigh: 0.72, shin: -0.50, foot: 0.85, hips: 0.66, tail: -0.84, arm: -0.50 }],
  [0.55, { thigh: 0.36, shin: 0.42, foot: 0.20, hips: 0.72, tail: -0.60, arm: -0.70 }],
  [0.84, { thigh: -0.36, shin: 0.02, foot: 0.40, hips: 0.76, tail: -0.36, arm: -0.62 }],
].map(([at, a]) => [at, stance({ chest: 0.10, neck: -0.28, head: -0.50, hand: -0.45, tailMiddle: 0.12, tailTip: 0.14, ...a })]);
export const PUSH = 0.32; // share of a bound spent on the ground

export function hopStance(phase, out) {
  let k = HOP.length - 1;
  while (HOP[k][0] > phase) k--;
  const [from, a] = HOP[k];
  const [to, b] = HOP[(k + 1) % HOP.length];
  const t = smoothstep(0, 1, (phase - from) / ((to || 1) - from));
  for (let i = 0; i < PARTS.length; i++) out[i] = lerp(a[i], b[i], t);
  return out;
}

// Fills bones and returns how far below the hips' own ground the feet reach.
const SOLE = [[0, 0.056, -0.115], [0, 0.006, 0.155], [0, 0.004, 0.300]];
const point = new THREE.Vector3();
export function poseKangaroo(joints, angles, bones, { ears = 0 } = {}) {
  const [hips, chest, neck, head, look, arm, hand, thigh, shin, foot, tail, tailMiddle, tailTip] = angles;
  const set = (bone, pitch, yaw, roll) => hinge(bones[bone], bones[ROO_PARENT[bone]], joints[bone], pitch, yaw, roll);
  set(ROO.hips, hips);
  set(ROO.chest, chest);
  set(ROO.neck, neck, look * 0.35);
  set(ROO.head, head, look * 0.65);
  for (const s of [0, 1]) {
    const way = s ? 1 : -1;
    set(ROO.leftEar + s, 0, way * 0.5 * ears * (s ? 1 : 0.4), -way * 0.10 * ears);
    set(ROO.leftArm + s, arm);
    set(ROO.leftHand + s, hand);
    set(ROO.leftThigh + s, thigh);
    set(ROO.leftShin + s, shin);
    set(ROO.leftFoot + s, foot);
  }
  set(ROO.tail, tail);
  set(ROO.tailMiddle, tailMiddle);
  set(ROO.tailTip, tailTip);
  let low = Infinity;
  for (const p of SOLE) low = Math.min(low, point.set(...p).applyMatrix4(bones[ROO.leftFoot]).y);
  return low;
}

// A standing bird turns its head in quick steps, flicks its tail and stoops.
export function posePerched(joints, bones, { look = 0, nod = 0, tail = 0, crest = 0, stride = 0 }) {
  bones[BIRD.body].identity();
  hinge(bones[BIRD.head], null, joints[BIRD.head], nod, look);
  hinge(bones[BIRD.tail], null, joints[BIRD.tail], tail);
  hinge(bones[BIRD.crest], bones[BIRD.head], joints[BIRD.crest], -crest);
  for (const b of [BIRD.left, BIRD.leftTip, BIRD.right, BIRD.rightTip]) bones[b].identity();
  for (const [k, b] of [BIRD.leftLeg, BIRD.rightLeg].entries()) hinge(bones[b], null, joints[b], 0.5 * Math.sin(stride + k * Math.PI));
}

// Wings beat from the shoulder. The hand trails behind, and folds on the way up.
export function poseFlying(joints, bones, { beat, strength, spread = 0.12, tail = 0 }) {
  bones[BIRD.body].identity();
  hinge(bones[BIRD.head], null, joints[BIRD.head], 0);
  hinge(bones[BIRD.tail], null, joints[BIRD.tail], tail);
  hinge(bones[BIRD.crest], null, joints[BIRD.crest], 0);
  bones[BIRD.leftLeg].identity();
  bones[BIRD.rightLeg].identity();
  const up = Math.sin(beat);
  const rising = clamp(Math.cos(beat));
  const arm = spread + strength * (0.72 * up + 0.08);
  const hand = strength * (0.55 * Math.sin(beat - 1.1) - 0.30 * rising);
  for (const [bone, s] of [[BIRD.left, -1], [BIRD.right, 1]]) {
    hinge(bones[bone], null, joints[bone], -0.10 * strength * Math.cos(beat), 0, s * arm);
    hinge(bones[bone + 1], bones[bone], joints[bone + 1], 0, s * 0.35 * strength * rising, s * hand);
  }
}

// Height of the hips once a bound has thrown them clear of the ground.
export function hopHeight(phase, height, push, land) {
  const t = (phase - PUSH) / (1 - PUSH);
  return lerp(push, land, t) + 4 * height * t * (1 - t);
}
