// The Bright State Battery on Coronation Avenue, where the government crushed small miners' ore,
// now a museum of it: the shed over the stamps, the office with its veranda and forge, and the
// fence about them. Two photographs, matched to each other and to the surveyed outlines, gave the
// size and place of everything seen from the road. The other sides of the fence, and the pole that
// the power comes from, are guesses.
import { DARK, FLAKING, GALVANISED, LICHENED, MESH, chainlink, door, gable, gutter, iron, lean, log, paint, pane, pediment, sheet, spread, timber, wall } from './joinery.js';
import { YARD } from './ribbons.js';
import { MATERIAL, skin } from './solid.js';

const BEIGE = iron(0.43, 0.35, 0.255, { seed: 95, lit: 205 });
const CREAM = iron(0.50, 0.435, 0.31, { seed: 60, lit: 150 });
const PAINTED = paint(0.50, 0.40, 0.245, { seed: 30 });
const GREEN = paint(0.035, 0.075, 0.05);
const FADED = paint(0.145, 0.17, 0.115, { seed: 50 });
const SLATE = paint(0.085, 0.092, 0.085);
const LAP = paint(0.13, 0.095, 0.065);
const SOOT = iron(0.045, 0.038, 0.032, { seed: 20, lit: 255 });
const OLD = timber(0.075, 0.06, 0.05, { seed: 44 });

// Corrugated iron over this place's front in courses, each lapped over the one below it. levels are
// how high each begins, and the last ends.
function courses(p, x0, x1, levels, look, { holes = [], shade = 1 } = {}) {
  levels.slice(1).forEach((high, i) => {
    const [low, z] = [levels[i], 0.008 * i];
    wall(p.on(0, 0, z), { x0, x1, low, high, holes, look: { ...look, seed: (look.seed + 47 * i) % 180 }, ao: (_, y) => shade * (0.7 + 0.3 * Math.min(1, (y - levels[0]) / 1.4)) });
    if (i && !holes.some((h) => h.y < low && h.y + h.h > low)) p.small.box([x0, low - 0.014, z - 0.008], [x1, low, z + 0.001], LAP);
  });
}

// The shed: a steep roof grown over with lichen, its gable to the road, and a lean-to beside it.
export function stamps(at) {
  const p = at.on(0, 0.06);
  const [half, deep, eaves, rise] = [3.1, 6.74, 4.2, 2.3];
  const [end, high, low] = [-9.2, 3.1, 1.55]; // of the lean-to, and how high its roof meets the shed and ends
  const levels = [0, 2.17, eaves];
  p.yard([[end - 1.5, 1.5], [half + 1.5, 1.5], [half + 1.5, -deep - 1.5], [end - 1.5, -deep - 1.5]], { y: null, soft: 1, clear: true });

  p.box([-half - 0.01, -1.2, -deep - 0.01], [half + 0.01, 0.02, 0.015], skin(MATERIAL.concrete, [0.33, 0.30, 0.24]), 0.7);
  const roller = { x: 2.875 - deep / 2, y: 0, w: 1.95, h: 2.07 };
  const right = p.on(half, 0, -deep / 2, -Math.PI / 2);
  courses(p, -half, half, levels, BEIGE);
  courses(right, -deep / 2, deep / 2, levels, BEIGE, { holes: [roller] });
  courses(p.on(0, 0, -deep, Math.PI), -half, half, levels, BEIGE);
  courses(p.on(-half, 0, -deep / 2, Math.PI / 2), -deep / 2, deep / 2, levels, BEIGE);
  for (const [z, turn] of [[0.016, 0], [-deep - 0.016, Math.PI]]) pediment(p.on(0, 0, z, turn), half, eaves, rise, { ...BEIGE, seed: 12 });
  p.small.box([-half, eaves - 0.014, 0.006], [half, eaves, 0.017], LAP);
  gable(p.on(0, 0, -deep / 2, Math.PI / 2), {
    x0: -deep / 2, x1: deep / 2, z0: -half, z1: half, eaves, rise, look: iron(0.040, 0.031, 0.023, { seed: 130, lit: 235, span: LICHENED(0.565) }), trim: FADED, cap: paint(0.04, 0.042, 0.03), over: 0.27, ends: 0.1, gutters: false, board: 0.17,
  });
  const foot = eaves - (0.27 * rise) / half;
  gutter(p, [half + 0.33, foot - 0.01, 0.12], [half + 0.33, foot - 0.01, -deep - 0.12], FADED);
  p.small.tube([[half + 0.33, foot - 0.05, -deep - 0.02], [half + 0.33, foot - 0.22, -deep - 0.02], [half + 0.12, foot - 0.4, -deep - 0.02]], 0.04, paint(0.62, 0.62, 0.60), 8);

  // The roller door, in slats, and the meter box beside it.
  const { x, w, h } = roller;
  const [a, b] = [x - w / 2, x + w / 2];
  right.face([[b, 0, -0.14], [b, h, -0.14], [a, h, -0.14], [a, 0, -0.14]], iron(0.014, 0.036, 0.034, { lit: 255 }), { ao: [0.6, 0.45, 0.45, 0.6] });
  right.face([[a, 0, 0], [a, 0, -0.14], [a, h, -0.14], [a, h, 0]], GREEN, { ao: 0.6 });
  right.face([[b, 0, -0.14], [b, 0, 0], [b, h, 0], [b, h, -0.14]], GREEN, { ao: 0.6 });
  right.face([[b, h, 0], [a, h, 0], [a, h, -0.14], [b, h, -0.14]], GREEN, { ao: 0.4 });
  const box = paint(0.40, 0.41, 0.40);
  right.box([0.1 - deep / 2, 1.2, 0], [0.6 - deep / 2, 1.95, 0.17], box);
  right.box([0.07 - deep / 2, 1.94, 0], [0.63 - deep / 2, 1.97, 0.22], box);
  right.small.tube([[0.35 - deep / 2, -0.2, 0.05], [0.35 - deep / 2, 1.2, 0.05]], 0.022, box, 6);

  // The lean-to: its front is one wall with the shed's.
  const lee = p.on(-half, 0, -deep / 2, Math.PI / 2);
  const wide = -half - end;
  lean(lee, { x0: -deep / 2 - 0.06, x1: deep / 2 + 0.06, z0: 0, z1: wide + 0.2, y0: high + 0.03, y1: low + 0.03 - (0.2 * (high - low)) / wide, look: iron(0.050, 0.041, 0.031, { seed: 90, lit: 235, span: LICHENED(0.57) }) });
  const side = { ...BEIGE, seed: 150 };
  p.face([[end, -1.5, 0], [-half, -1.5, 0], [-half, high, 0], [end, low, 0]], side, { ao: [0.6, 0.6, 1, 1] });
  p.face([[-half, -1.5, -deep], [end, -1.5, -deep], [end, low, -deep], [-half, high, -deep]], side, { ao: [0.6, 0.6, 1, 1] });
  courses(lee.on(0, 0, wide), -deep / 2, deep / 2, [-1.5, low], side);
  for (const z of [0.05, -deep - 0.05]) p.bar([end - 0.24, low - 0.13, z], [-half, high - 0.06, z], 0.035, 0.16, FADED);
  p.solid(end, half, -deep, 0, eaves);

  // A floodlight under the eaves, and the wire that brings the power from over the road.
  p.box([2.05, 4.02, 0.1], [2.32, 4.2, 0.3], DARK);
  p.box([2.14, 4.06, 0], [2.23, 4.12, 0.12], DARK);
  const [px, pz] = [44.8, 11];
  const top = p.ground(px, pz);
  const wire = spread(0, 1, 17).map((t) => [2.55 + (px - 2.7) * t, 4.25 + (top + 6.2 - 4.25) * t * (0.18 + 0.82 * t), 0.12 + (pz - 0.12) * t]);
  p.small.tube(wire, 0.013, paint(0.42, 0.42, 0.40), 5);
  p.yard([[px - 1, pz - 1], [px + 1, pz - 1], [px + 1, pz + 1], [px - 1, pz + 1]], { y: null, soft: 0.6, clear: true });
  p.tube([[px, top - 0.6, pz, 0.15], [px, top + 9.2, pz, 0.105]], 0.12, log(0.17, 0.145, 0.115, 80, 0.8), 10);
  const arm = p.on(px, top, pz, 0.6);
  arm.box([-1.1, 8.55, 0.1], [1.1, 8.67, 0.2], timber(0.15, 0.13, 0.105));
  for (const u of [-0.95, -0.35, 0.35, 0.95]) arm.turned(u, 0.15, [[0.03, 8.67], [0.05, 8.75], [0.025, 8.83]], paint(0.30, 0.17, 0.11), 8);
}

// The office: a hut of the same iron with its gable to the road, a veranda along its left side, and a
// forge at the far end of that under a chimney of its own.
export function office(at) {
  const p = at.on(0, 0.07);
  const [half, deep, eaves, rise] = [1.745, 8.55, 2.45, 1.31];
  const [edge, last] = [-3.4, -9.65]; // of the veranda, and where it ends
  p.yard([[edge - 0.2, 0.7], [half + 0.4, 0.7], [half + 0.4, last - 0.7], [edge - 0.6, last - 0.7]], { y: -0.13, climb: [0, 0.012], surface: YARD.dirt, soft: 1, clear: true });

  p.box([-half + 0.03, -0.7, -deep + 0.03], [half - 0.03, 0, -0.03], DARK);
  courses(p, -half, half, [0, 2.43], CREAM);
  courses(p.on(half, 0, -deep / 2, -Math.PI / 2), -deep / 2, deep / 2, [0, eaves], CREAM);
  courses(p.on(0, 0, -deep, Math.PI), -half, half, [0, 2.43], CREAM);
  for (const [z, turn] of [[0.009, 0], [-deep - 0.009, Math.PI]]) {
    const q = p.on(0, 0, z, turn);
    q.face([[-half, 2.43, 0], [half, 2.43, 0], [half, eaves, 0], [0, eaves + rise, 0], [-half, eaves, 0]], { ...CREAM, seed: 130 });
    q.small.box([-half, 2.416, -0.009], [half, 2.43, 0.001], LAP);
  }
  // Its front window is covered with iron, under a ledge.
  const patch = { ...CREAM, seed: 170 };
  p.face([[-0.42, 0.82, 0.012], [0.44, 0.82, 0.012], [0.44, 1.6, 0.012], [-0.42, 1.6, 0.012]], patch);
  p.box([-0.47, 1.6, 0], [0.5, 1.65, 0.07], PAINTED);
  for (const [x, w] of [[-0.45, 0.05], [0.44, 0.03]]) p.small.box([x - w / 2, 0.8, 0], [x + w / 2, 1.6, 0.022], OLD);
  p.small.box([-0.95, 0.8, 0], [0.46, 0.812, 0.016], LAP);
  p.small.box([-0.95, 1.63, 0], [-0.47, 1.642, 0.012], LAP);

  const ridge = p.on(0, 0, -deep / 2, Math.PI / 2);
  gable(ridge, { x0: -deep / 2, x1: deep / 2, z0: -half, z1: half, eaves, rise, look: iron(0.155, 0.145, 0.082, { seed: 75, lit: 225, span: FLAKING(0.58) }), trim: SLATE, cap: paint(0.25, 0.225, 0.15), over: 0.24, ends: 0.3, gutters: false, board: 0.19 });
  const foot = eaves - (0.24 * rise) / half;
  for (const s of [-1, 1]) p.box([s * (half + 0.24) - 0.022, foot - 0.13, -deep - 0.28], [s * (half + 0.24) + 0.022, foot + 0.025, 0.28], GREEN);
  p.solid(-half, half, -deep, 0, eaves);

  // Behind the veranda the wall is flat sheets, painted, with their joints covered.
  const v = p.on(-half, 0, -deep / 2, Math.PI / 2);
  const s = (along) => deep / 2 - along; // from the front
  const shaded = v.shaded(0.8);
  const [first, second] = [{ x: s(1.15), y: 0.02, w: 0.98, h: 1.98 }, { x: s(7.1), y: 0.02, w: 0.74, h: 1.98 }];
  const slit = { x: s(6.2), y: 1.25, w: 0.62, h: 0.72 };
  const open = { x: s(8.05), y: 0.02, w: 0.62, h: 1.98 };
  wall(shaded, { x0: -deep / 2, x1: deep / 2, high: eaves, holes: [first, second, slit, open], look: PAINTED, ao: (_, y) => 0.75 + 0.25 * Math.min(1, y) });
  for (const x of [0.32, 2.6, 3.5, 4.4, 5.3]) v.small.box([s(x) - 0.02, 0.1, 0], [s(x) + 0.02, 2.2, 0.012], PAINTED);
  v.box([s(5.6), 0, 0], [s(1.7), 0.11, 0.022], GREEN);
  door(shaded, first, { trim: GREEN, look: PAINTED, kind: 'boarded', frame: 0.08, deep: 0.05 });
  door(shaded, second, { trim: GREEN, look: GREEN, kind: 'panelled', frame: 0.07 });
  pane(shaded, slit, { trim: GREEN, hung: false, cols: 2, frame: 0.06, room: { lit: 0, wide: 3, high: 2.4, seed: 33 } });
  shaded.face([[open.x - 0.31, 0.02, -0.03], [open.x + 0.31, 0.02, -0.03], [open.x + 0.31, 2, -0.03], [open.x - 0.31, 2, -0.03]], DARK, { ao: 0.25 });
  shaded.box([s(4.55), 1.28, 0], [s(4.1), 2.02, 0.03], timber(0.06, 0.042, 0.032)); // a notice board
  // Old things from the works stand along it.
  shaded.box([s(4.9), 0.42, 0.12], [s(2.6), 0.6, 0.38], OLD);
  for (const x of [2.95, 4.5]) shaded.box([s(x) - 0.1, 0, 0.14], [s(x) + 0.1, 0.42, 0.36], OLD);
  shaded.turned(s(2.1), 0.4, [[0.23, 0], [0.24, 0.05], [0.25, 0.42], [0.24, 0.8], [0.2, 0.86], [0.001, 0.84]], skin(MATERIAL.steel, [0.03, 0.028, 0.03]), 16);
  for (const y of [0.12, 0.42, 0.72]) shaded.small.turned(s(2.1), 0.4, [[0.245, y], [0.265, y + 0.02], [0.245, y + 0.04]], paint(0.055, 0.04, 0.034), 16);
  for (const [x, t] of [[2.62, 0.5], [2.9, 0.42]]) shaded.small.bar([s(x), 0, t], [s(x) - 0.05, 1.05, 0.06], 0.05, 0.03, timber(0.14, 0.10, 0.07));

  // The veranda: a painted slab, posts, and iron that has lost most of its paint.
  const [inner, outer] = [2.2, 1.97];
  const out = -half - edge;
  p.box([edge - 0.14, -0.6, last - 0.05], [-half, 0, 0.03], skin(MATERIAL.concrete, [0.42, 0.305, 0.17]));
  p.floor([(edge - half) / 2, 0, last], [(edge - half) / 2, 0, 0], out / 2 + 0.1);
  lean(v, { x0: s(-last + 0.12), x1: s(-0.06), z0: 0, z1: out + 0.17, y0: inner, y1: outer, look: iron(0.18, 0.155, 0.105, { seed: 100, lit: 170, span: FLAKING(0.5) }), rafter: timber(0.20, 0.15, 0.095), under: paint(0.20, 0.17, 0.12) });
  p.box([edge - 0.05, outer - 0.27, last], [edge + 0.03, outer - 0.1, 0.02], PAINTED);
  p.bar([edge - 0.2, outer - 0.07, last - 0.12], [edge - 0.2, outer - 0.07, 0.06], 0.11, 0.1, FADED);
  p.bar([-half, inner - 0.12, 0.03], [edge - 0.12, outer - 0.12, 0.03], 0.03, 0.15, timber(0.19, 0.095, 0.05));
  for (const z of [-0.1, -2.4, -4.6, -6.8]) p.box([edge - 0.05, 0, z - 0.05], [edge + 0.05, outer - 0.2, z + 0.05], PAINTED);

  // The forge, black inside, with a bench and what is left of its bellows.
  const dim = p.shaded(0.35);
  for (const [z, look, turn] of [[last, { ...CREAM, seed: 40 }, Math.PI], [last + 0.02, SOOT, 0]]) wall((turn ? p : dim).on((edge - half) / 2, 0, z, turn), { x0: -out / 2, x1: out / 2, high: outer, look });
  wall(p.on(-half, 0, (last - deep) / 2, -Math.PI / 2), { x0: (last + deep) / 2, x1: -(last + deep) / 2, high: inner, look: { ...CREAM, seed: 40 } });
  wall(dim.on(-half - 0.02, 0, (last - deep) / 2, Math.PI / 2), { x0: (last + deep) / 2, x1: -(last + deep) / 2, high: inner, look: SOOT });
  dim.box([edge + 0.15, 0, last + 0.05], [-half - 0.03, 0.7, last + 0.62], skin(MATERIAL.brick, [0.06, 0.04, 0.032]));
  dim.box([edge + 0.1, 0.7, last + 0.05], [-half - 0.03, 0.82, last + 0.68], timber(0.36, 0.27, 0.155));
  dim.tube([[edge + 0.4, 1.12, last + 0.35, 0.05], [edge + 0.55, 1.12, last + 0.35, 0.22], [edge + 1.05, 1.12, last + 0.35, 0.3], [edge + 1.2, 1.12, last + 0.35, 0.22]], 0.3, OLD, 12);

  // Its chimney: an iron box with a hood drawn in to a square flue.
  const flue = paint(0.075, 0.088, 0.058, { seed: 90 });
  const ring = (x, z, a, b, y) => [[x - a, y, z + b], [x + a, y, z + b], [x + a, y, z - b], [x - a, y, z - b]];
  const [cx, cz] = [edge - 0.42, last + 0.1];
  const rings = [ring(cx, cz, 0.28, 0.26, -0.6), ring(cx, cz, 0.28, 0.26, 1.42), ring(cx - 0.1, cz - 0.06, 0.11, 0.11, 2.05), ring(cx - 0.1, cz - 0.06, 0.11, 0.11, 4)];
  for (let i = 0; i < 3; i++) for (let k = 0; k < 4; k++) p.face([rings[i][k], rings[i][(k + 1) % 4], rings[i + 1][(k + 1) % 4], rings[i + 1][k]], i === 1 && k < 2 ? paint(0.21, 0.19, 0.145) : flue);
  p.face(rings[3], DARK);
  // And a red one for the stove inside.
  const red = paint(0.16, 0.035, 0.03);
  p.tube([[-0.18, 1.8, -deep - 0.2], [-0.18, 4.3, -deep - 0.2]], 0.075, red, 12);
  p.turned(-0.18, -deep - 0.2, [[0.08, 4.14], [0.115, 4.16], [0.115, 4.4], [0.09, 4.46], [0.001, 4.47]], red, 12);
}

// The yard: gravel from the road through a pair of gates, a fence with a sign on it, and an outhouse.
export function compound(p) {
  const [half, high] = [1.95, 1.65];
  const front = [[-19, -12.4], [-15.4, -9.9], [-7.6, -4.4], [-half, 0]];
  const wing = [[half, 0], [2.85, 2.8], [3.75, 5.7], [9.3, 11.6], [12.6, 15.2]];
  const back = [[12.6, 15.2], [14, 4], [14.5, -12], [-3, -30.5], [-13, -24.5], [-19, -12.4]];
  p.yard([...front, ...wing, ...back.slice(1, -1)], { y: null, soft: 0.8, clear: true });
  p.yard([[-4.6, 3.2], [-half + 0.1, 0.4], [-2.6, -4], [-5.4, -8.8], [-4.6, -11.2], [-1.3, -13.9], [1.6, -12.5], [2.2, -10], [2.2, -5], [2.3, -0.5], [half + 0.6, 2.4], [2.6, 7.6], [0.4, 8]], { y: null, surface: YARD.gravel, soft: 1.4 });
  p.yard([[2.2, -9.5], [2.4, -1.5], [3.4, 0.4], [5.6, 1], [4.6, 3], [2.2, 1.4], [0.9, -4], [0.6, -8.6]], { y: null, surface: YARD.dirt, soft: 1.6 });
  for (const line of [front, wing, back]) chainlink(p, line, { high });

  // The gates, closed: each a frame of pipe, with its ends carried up to hold the wire over it.
  const q = p.small;
  const [left, right] = [-half, half].map((x) => [x, p.ground(x, 0), 0]);
  const floor = (x) => left[1] + ((right[1] - left[1]) * (x + half)) / (2 * half);
  for (const [x, y, z] of [left, right]) p.tube([[x, y - 0.5, z], [x, y + 2.2, z]], 0.055, GALVANISED, 10);
  for (const s of [-1, 1]) {
    const [hinge, latch] = [s * (half - 0.1), s * 0.03];
    const on = (x, y) => [x, floor(x) + y, 0.02];
    const pipe = (a, b, r = 0.021) => q.tube([a, b], r, GALVANISED, 7);
    for (const x of [hinge, latch]) pipe(on(x, 0.06), on(x, 2.16));
    pipe(on((hinge + latch) / 2, 0.08), on((hinge + latch) / 2, high));
    for (const y of [0.08, 0.88, high]) pipe(on(hinge, y), on(latch, y));
    for (const [x, way] of [[hinge, -s], [latch, s]]) pipe(on(x, 2.1), on(x + way * 0.42, high), 0.013);
    for (const y of [1.82, 1.98, 2.13]) q.bar(on(hinge, y), on(latch, y), 0.0045, 0.0045, GALVANISED);
    const [a, b] = [Math.min(hinge, latch), Math.max(hinge, latch)];
    q.face([on(a, 0.08), on(b, 0.08), on(b, high), on(a, high)], MESH);
  }
  p.on(0.46, floor(0.46), 0.05).sign('opening', 0, 1.26, 0, { back: [0.35, 0.35, 0.34] });
  // Pipes brace the posts either side of them, and the sign hangs from one.
  const brace = (a, b) => q.tube([a, b].map(([x, z]) => [x, p.ground(x, z) + high, z]), 0.021, GALVANISED, 7);
  brace([-half, 0], [-4.75, -2.18]);
  brace([half, 0], [2.85, 2.8]);
  p.on(-3.36, p.ground(-3.36, -1.1), -1.1, 0.662).sign('battery', 0, 0.7, 0.04, { back: [0.42, 0.40, 0.30] });

  // The outhouse at the back.
  const hut = p.on(2.75, p.ground(2.75, -22.3), -22.3, 0.5);
  const slats = skin(MATERIAL.boards, [0.40, 0.34, 0.24], { seed: 20 });
  for (const [turn, out, a] of [[0, 0.7, 0.75], [-Math.PI / 2, 0.75, 0.7], [Math.PI, 0.7, 0.75], [Math.PI / 2, 0.75, 0.7]]) {
    const w = hut.on(0, 0, 0, turn).on(0, 0, out);
    w.face([[-a, -0.3, 0], [a, -0.3, 0], [a, turn === 0 || turn === Math.PI / 2 ? 2.25 : 1.95, 0], [-a, turn === 0 || turn === -Math.PI / 2 ? 2.25 : 1.95, 0]], slats, { ao: [0.6, 0.6, 1, 1] });
  }
  sheet(hut, [[0.9, 1.93, -0.85], [-0.9, 1.93, -0.85], [-0.9, 2.31, 0.85], [0.9, 2.31, 0.85]], iron(0.27, 0.30, 0.24, { lit: 200 }));
  hut.solid(-0.75, 0.75, -0.7, 0.7, 2.2);
}
