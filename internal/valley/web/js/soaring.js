// Other pilots launch at Mystic, work a climb on the way out and fly
// a circuit at their field. Only drawing distance depends on the camera.
import { Eagles } from './eagles.js';
import { circleBank, guidedTurn, headingError } from './guidance.js';
import { clamp, smoothstep } from './maths.js';
import { BANK, Paraglider } from './paraglider.js';
import { placeWing, wing } from './wing.js';

const COLOURS = [[0.04, 0.35, 1], [0.98, 0.09, 0.03], [0.62, 0.9, 0.015], [0.93, 0.025, 0.22]];
const LAUNCH = { x: -1259, z: -2393, heading: -2.8 * Math.PI / 180 };
const NOSE = { x: -1275, z: -2760 };
const SPUR = { x: -585, z: -3050 };
const VALLEY = { x: -357, z: -2470 };

// Open ground in the model. The last straight follows a clear lane between
// trees. Only the first field has a windsock beside it.
const FIELDS = [
  { x: -173, z: -3904, bearing: 330, via: [NOSE] },
  { x: -35, z: -2175, bearing: 0, via: [NOSE, SPUR] },
  { x: -645, z: -4595, bearing: 330, via: [NOSE] },
  { x: -135, z: -1245, bearing: 320, via: [NOSE, SPUR, VALLEY] },
];

export const PADDOCK = FIELDS[0];

function population(air) {
  const speed = Math.hypot(...air.wind);
  if (air.day < 0.2 || air.base < 870 || air.rain >= 0.1 || air.wet > 0.8 ||
      speed >= 6 || air.wind[1] < -2.5 || air.gust >= 11) return 0;
  // A dry, grey afternoon still attracts the occasional pilot.
  const quality = air.heap * (1 - air.wet) * smoothstep(6, 2, speed) * smoothstep(870, 1200, air.base);
  return 1 + Math.round(7 * quality);
}

const RADIUS = 42;
const FINAL = 100;
const distance = (a, b) => Math.hypot(a.x - b.x, a.z - b.z);
const bearing = (a, b) => Math.atan2(b.x - a.x, a.z - b.z);

function launch(explorer, f, n, air) {
  // The southern routes need height in hand to clear the eastern spur.
  // Stay north in a headwind, and avoid crossing the valley in an easterly.
  const [east, south] = air.wind;
  let field = FIELDS[n % FIELDS.length];
  if (south < 0 || (east < -2 && south < 2)) field = FIELDS[east < -2 ? 2 : 0];
  const { dem } = explorer.viewer;
  const x = LAUNCH.x + (n * 7 % 17) - 8, z = LAUNCH.z;
  f.p = new Paraglider(explorer, { x, z, y: dem.at(x, z) + 1.8, heading: LAUNCH.heading });
  f.field = field;
  f.leg = 0;
  f.scan = 0;
  f.climbTime = n % 3 === 0 ? 0 : 46 + n % 5 * 8;
  f.source = null;
  const a = field.bearing * Math.PI / 180;
  // The tangent at the end of the right-hand circuit lines up with final.
  f.circuit = {
    x: field.x - FINAL * Math.sin(a) + RADIUS * Math.cos(a),
    z: field.z + FINAL * Math.cos(a) + RADIUS * Math.sin(a),
    y: dem.at(field.x, field.z), heading: a,
  };
  f.holding = f.final = false;
  f.remaining = null;
}

function travel(f, air) {
  const { p, field } = f;
  const next = field.via[f.leg];
  if (next && distance(p, next) < 45) f.leg++;
  const to = field.via[f.leg] ?? f.circuit;
  if (to === f.circuit && distance(p, to) < 105) f.holding = true;
  return guidedTurn(headingError(p, bearing(p, to), air.wind));
}

function climb(f, air, dt) {
  const { p } = f;
  if (!f.climbTime || !f.leg) return null;
  if (p.height < 95 || p.y > air.base - 120) {
    f.source = null;
    return null;
  }
  const { thermals } = air;
  if (!f.source) {
    f.scan -= dt;
    if (f.scan > 0) return null;
    f.scan = 1;
    f.source = thermals.sources.find(s => s.strength > 2 && s.y + 90 < p.y &&
      distance(p, thermals.centre(s, p.y)) < 145);
    if (!f.source) return null;
  }
  const c = thermals.centre(f.source, p.y);
  if (thermals.lift(c.x, p.y, c.z) < 1.8 || distance(p, c) > 230) {
    f.source = null;
    f.climbTime = 0;
    return null;
  }
  f.climbTime = Math.max(0, f.climbTime - dt);
  const turn = guidedTurn(circleBank(p, c, 36, air.wind));
  if (!f.climbTime) f.source = null;
  return turn;
}

// Bleed off excess height over the paddock. Choose a last turn with
// enough room for a straight approach and a short flare over the grass.
function land(f, air, dt) {
  const { p, circuit, field } = f;
  const h = p.y - circuit.y;
  const angle = circuit.heading - bearing(circuit, p) - Math.PI / 2;
  const arc = Math.atan2(Math.sin(angle), Math.cos(angle));
  if (f.remaining == null && h < 62 && Math.abs(distance(p, circuit) - RADIUS) < 10) {
    f.remaining = arc + (arc < 3 ? 2 * Math.PI : 0);
  }
  let turn = guidedTurn(circleBank(p, circuit, RADIUS, air.wind));
  if (f.remaining != null) {
    f.remaining += Math.atan2(Math.sin(arc - f.remaining), Math.cos(arc - f.remaining));
    if (f.remaining < 0.13) f.final = true;
  }
  const d = distance(p, field);
  if (f.final) turn = d < 25 ? 0 : clamp(headingError(p, bearing(p, field), air.wind) / BANK, -0.45, 0.45);
  // Follow the descending circuit, then round out just above the grass.
  const left = f.final ? d : FINAL + Math.max(0, f.remaining) * RADIUS;
  const sink = f.remaining == null ? 1.45 : clamp((h - left * 0.15) * 0.6 + 1.4, 0.5, 3.8);
  const brakes = f.final ? 0.25 + 0.75 * smoothstep(18, 4, d) : 0;
  p.fly(dt, turn, -brakes, air, sink);
}

function fly(f, air, dt) {
  if (f.holding) land(f, air, dt);
  else {
    const turn = climb(f, air, dt) ?? travel(f, air);
    f.p.fly(dt, turn, 0, air);
  }
}

export class Soaring {
  constructor(explorer) {
    this.explorer = explorer;
    this.eagles = new Eagles(explorer);
    let canopy;
    this.pilots = Array.from({ length: 8 }, (_, i) => {
      const mesh = wing(COLOURS[i % COLOURS.length], canopy);
      canopy = mesh.geometry;
      mesh.name = 'Paraglider';
      mesh.visible = false;
      explorer.viewer.scene.add(mesh);
      return { mesh, p: null };
    });
    this.next = 0;
    this.departures = 0;
  }

  // A change of weather or a scrub of the time strip is shared by
  // every pilot, including flights that continue after a small jump.
  resetAir() {
    this.explorer.pilot?.resetAir();
    for (const { p } of this.pilots) p?.resetAir();
  }

  update(dt, air, time = 0) {
    this.eagles.update(dt, air);
    // A time jump (including Sunny practice) calls for a different day's
    // departures. Changing movement mode or turning the camera does not.
    if (Math.abs(time - this.time) > 15 * 60 * 1000) {
      this.departures = 0;
      for (const f of this.pilots) {
        f.mesh.visible = false;
        f.p = null;
      }
    }
    this.time = time;
    const { camera } = this.explorer.viewer;
    const target = population(air);
    const interval = 340 / Math.max(target, 1);
    if (!this.departures && target) {
      if (air.thermals.pending) return;
      // On arrival, replay staggered starts so existing pilots have
      // actually flown from the mat in the current air.
      for (let i = 0; i < target; i++) {
        const f = this.pilots[i];
        launch(this.explorer, f, this.departures++, air);
        for (let age = 0; age < i * interval && !f.p.result; age += 0.5) fly(f, air, 0.5);
      }
      this.next = interval;
    }
    this.next = Math.min(this.next, interval) - dt;
    if (this.next <= 0 && this.pilots.filter(f => f.p).length < target) {
      launch(this.explorer, this.pilots.find(f => !f.p), this.departures++, air);
      this.next = interval;
    }
    for (const f of this.pilots) {
      const { p, mesh } = f;
      if (!p) continue;
      if (dt > 0 && !p.result) fly(f, air, dt);
      if (p.result || air.day < 0.08 || air.rain >= 1.5 || Math.hypot(...air.wind) >= 10) {
        f.p = null;
        mesh.visible = false;
        continue;
      }
      mesh.position.set(p.x, p.y + 0.5, p.z);
      mesh.visible = mesh.position.distanceTo(camera.position) < 3800;
      if (mesh.visible) placeWing(mesh, p);
    }
  }
}
