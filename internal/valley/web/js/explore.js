// Walking, free flight and paragliding share the same camera and input.
// Keyboard, mouse, trackpad and touch all end up as one wish to move and turn.
import { clamp, lerp, smoothstep } from './maths.js';
import { AIR, Paraglider } from './paraglider.js';
import { GlideView } from './flight.js';

const EYE = 1.7; // metres from the ground to the eye
const BODY = 0.35;
const WALK = 3.4; // metres a second: brisk, because the valley is long
const RUN = 11;
const CEILING = 6000;
const LAND = { x0: -5000, x1: 5000, z0: -10100, z1: 7500 }; // surveyed ground

function canWalk(x, z) {
  return x >= LAND.x0 && x <= LAND.x1 && z >= LAND.z0 && z <= LAND.z1;
}

const KEYS = {
  KeyW: 'ahead', ArrowUp: 'ahead', KeyS: 'back', ArrowDown: 'back', KeyA: 'left', KeyD: 'right',
  ArrowLeft: 'turnLeft', ArrowRight: 'turnRight', Space: 'up', KeyE: 'up', KeyC: 'down', KeyQ: 'down', ShiftLeft: 'fast', ShiftRight: 'fast',
};

const near = (from, to) => ((((to - from) % (2 * Math.PI)) + 3 * Math.PI) % (2 * Math.PI)) - Math.PI;
const ease = (rate, dt) => 1 - Math.exp(-rate * dt);

export class Explorer extends EventTarget {
  constructor(viewer, surface) {
    super();
    this.viewer = viewer;
    this.surface = surface;
    this.mode = 'fly';
    this.pilot = null;
    this.held = new Set();
    this.turn = [0, 0]; // look still to be made, radians
    this.velocity = [0, 0, 0];
    this.pointers = new Map();
    this.stick = null;
    this.stride = 0;
    this.calm = matchMedia('(prefers-reduced-motion: reduce)');
    addEventListener('keydown', (e) => this.key(e, true));
    addEventListener('keyup', (e) => this.key(e, false));
    addEventListener('blur', () => this.release());
    for (const type of ['pointerdown', 'pointermove', 'pointerup', 'pointercancel']) surface.addEventListener(type, (e) => this[type](e));
    surface.addEventListener('wheel', (e) => this.wheel(e), { passive: false });
  }

  release() {
    this.held.clear();
    this.pointers.clear();
    this.tap = this.stick = null;
    this.dispatchEvent(new CustomEvent('stick', { detail: null }));
  }

  controls() {
    const { held, stick } = this;
    const wing = this.mode === 'glide';
    const right = held.has('right') || (wing && held.has('turnRight'));
    const left = held.has('left') || (wing && held.has('turnLeft'));
    // Glide keys default to circling, half bar and light brakes.
    // Shift uses full travel. A drag is already analogue.
    const gentle = wing && !held.has('fast');
    let ahead = held.has('ahead') - held.has('back');
    if (gentle) ahead *= ahead > 0 ? 0.5 : 0.2;
    return {
      ahead: clamp(ahead - (stick?.y ?? 0), -1, 1),
      aside: clamp((right - left) * (gentle ? 0.6 : 1) + (stick?.x ?? 0), -1, 1),
    };
  }

  key(e, down) {
    const name = KEYS[e.code];
    if (!name || e.ctrlKey || e.metaKey || e.altKey) return;
    // A dialog has all its keys, and the time strip its arrows.
    if (down && e.target.closest?.(e.code.startsWith('Arrow') ? 'dialog[open], input' : 'dialog[open]')) return;
    if (!down) {
      this.held.delete(name);
      return;
    }
    // Closing Help can leave focus on its button during the sprint.
    const launch = e.code === 'Space' && this.mode === 'walk' && this.held.has('fast') && this.controls().ahead > 0;
    if (e.code === 'Space' && !launch && e.target.closest?.('button, a')) return;
    e.preventDefault();
    if (e.repeat) return; // A held run key must not reappear as speed bar or Fly.
    if (launch) {
      this.startGlide(true);
      return;
    }
    // A tap can start and finish between two frames.
    if (name === 'back' && this.pilot?.running && !this.pilot.result) {
      this.setMode('walk');
      return;
    }
    this.held.add(name);
    if (name !== 'fast') this.leave();
    if (name === 'up' && this.mode === 'walk') this.setMode('fly');
  }

  pointerdown(e) {
    if (e.button > 0) return;
    this.surface.setPointerCapture(e.pointerId);
    const p = { x: e.clientX, y: e.clientY, x0: e.clientX, y0: e.clientY, at: e.timeStamp };
    // On a touch screen the left thumb steers. Under the wing any drag steers.
    const wing = this.mode === 'glide';
    if (wing && this.stick) return;
    if (wing || (e.pointerType === 'touch' && !this.stick && e.clientX < innerWidth * 0.42 && e.clientY > innerHeight * 0.42)) {
      p.stick = true;
      this.stick = { x: 0, y: 0 };
      this.leave();
      this.dispatchEvent(new CustomEvent('stick', { detail: p }));
    }
    this.pointers.set(e.pointerId, p);
    this.spread = null;
    this.surface.focus({ preventScroll: true });
  }

  pointermove(e) {
    const p = this.pointers.get(e.pointerId);
    if (!p) return;
    const dx = e.clientX - p.x;
    const dy = e.clientY - p.y;
    p.x = e.clientX;
    p.y = e.clientY;
    if (p.stick) {
      const x = (p.x - p.x0) / 56;
      const y = (p.y - p.y0) / 56;
      const k = 1 / Math.max(1, Math.hypot(x, y));
      this.stick = { x: x * k, y: y * k };
      this.dispatchEvent(new CustomEvent('stick', { detail: { ...p, dx: x * k, dy: y * k } }));
      return;
    }
    const looking = [...this.pointers.values()].filter((q) => !q.stick);
    if (looking.length === 2) {
      const [a, b] = looking;
      const spread = Math.hypot(a.x - b.x, a.y - b.y);
      if (this.spread) this.push((spread - this.spread) * 1.6);
      this.spread = spread;
      return;
    }
    if (Math.hypot(p.x - p.x0, p.y - p.y0) > 3) this.leave();
    // Drag the scene, so what was under the pointer stays under it.
    const perPixel = ((this.viewer.camera.fov * Math.PI) / 180 / this.surface.clientHeight) * (e.pointerType === 'touch' ? 1.5 : 1.15);
    this.turn[0] -= dx * perPixel;
    this.turn[1] += dy * perPixel;
  }

  pointerup(e) {
    const p = this.pointers.get(e.pointerId);
    this.pointers.delete(e.pointerId);
    this.spread = null;
    if (p?.stick) {
      this.stick = null;
      this.dispatchEvent(new CustomEvent('stick', { detail: null }));
    }
    // Two quick taps in one spot. iOS sends no dblclick for touch.
    if (!p || this.mode === 'glide' || e.type === 'pointercancel' || e.timeStamp - p.at > 300 || Math.hypot(e.clientX - p.x0, e.clientY - p.y0) > 8) return;
    const { tap } = this;
    this.tap = p;
    if (!tap || p.at - tap.at > 450 || Math.hypot(p.x0 - tap.x0, p.y0 - tap.y0) > 24) return;
    this.tap = null;
    this.visit(e.clientX, e.clientY);
  }

  pointercancel(e) {
    this.pointerup(e);
  }

  wheel(e) {
    e.preventDefault();
    if (this.mode === 'glide') return;
    this.leave();
    this.push(-e.deltaY * (e.deltaMode ? 24 : 1));
  }

  // Moves along the line of sight, further the higher up.
  push(amount) {
    const reach = this.mode === 'walk' ? 0.02 : clamp(this.viewer.clearance, 12, 1500) * 0.006;
    const d = this.ahead();
    this.velocity = this.velocity.map((v, k) => (k === 1 && this.mode === 'walk' ? v : v + d[k] * amount * reach));
  }

  ahead() {
    const { yaw, pitch } = this.viewer;
    return [Math.sin(yaw) * Math.cos(pitch), Math.sin(pitch), -Math.cos(yaw) * Math.cos(pitch)];
  }

  setMode(mode) {
    if (mode === this.mode) return;
    if (this.pilot && mode !== 'glide') {
      this.glideView.close(this.pilot, mode === 'walk' ? EYE : 0);
      this.pilot = null;
      this.guide = null;
      this.release();
    }
    this.mode = mode;
    this.dispatchEvent(new CustomEvent('mode'));
  }

  startGlide(running = false) {
    if (this.pilot) return;
    const { camera, yaw, trees } = this.viewer;
    const forward = this.velocity[0] * Math.sin(yaw) - this.velocity[2] * Math.cos(yaw);
    const fallSpeed = this.fall ?? 0;
    // Drop movement keys on launch, keeping Shift for the next input.
    const shift = this.held.has('fast');
    this.leave();
    this.release();
    if (shift) this.held.add('fast');
    this.velocity.fill(0);
    this.turn.fill(0);
    this.fall = 0;
    const { x, z } = camera.position;
    const y = camera.position.y - (running ? EYE : 0);
    this.pilot = new Paraglider(this, { x, y, z, heading: yaw });
    // Reduced motion can finish the rise before the first audio sample.
    const { height } = this.pilot;
    this.pilot.groundStart = !fallSpeed && height < 3 ? { x, y, z, height } : null;
    this.glideView ??= new GlideView(this.viewer);
    this.launch = null;
    if (running) {
      this.pilot.startRun(forward, fallSpeed);
    } else {
      // The Glide button assists a start from the ground or among trees.
      const top = trees.top(x, z, 9);
      if (this.mode === 'walk' || height < 4 || y <= top) {
        this.launch = { from: y, to: Math.max(y, this.floor(x, z, Infinity) + 45, top + 8), elapsed: 0 };
      }
    }
    this.glideView.open();
    this.setMode('glide');
  }

  switchView() {
    if (this.pilot) this.glideView.switchView();
  }

  soar(dt, air) {
    const { pilot: p, launch } = this;
    if (p.fallSpeed && !p.result) {
      p.drop(dt, air);
    } else if (p.running && !p.result) {
      const { aside, ahead } = this.controls();
      if (ahead < 0) p.result = 'aborted';
      else p.run(dt, aside, air, ahead);
    } else if (launch) {
      launch.elapsed += dt;
      const t = this.calm.matches ? 1 : smoothstep(0, 1.6, launch.elapsed);
      p.y = lerp(launch.from, launch.to, t);
      p.height = p.y - this.floor(p.x, p.z, p.y);
      if (t === 1) this.launch = null;
    } else if (!p.result) {
      const { aside, ahead } = this.controls();
      if (this.guide && (aside || ahead || this.stick)) this.guide.following = false;
      const steering = this.guide?.update(p, air, dt) ?? 0;
      p.fly(dt, aside || steering, ahead, air);
    }
    if (!canWalk(p.x, p.z) && (p.running || p.result)) return this.setMode('fly');
    // The first touchdown frame has already spent dt in flight.
    if (!p.result || (p.result === 'landed' && !p.runOut(p.running ? dt : 0))) {
      this.glideView.follow(p, dt, this.calm.matches, air);
      return;
    }
    // Walking outside the detailed map would snap the visitor back to its edge.
    if (p.result === 'boundary') {
      this.setMode('fly');
    } else if (p.result === 'landed' || p.result === 'aborted') {
      this.setMode('walk');
    } else {
      this.land();
    }
  }

  // The visitor takes over from a journey or a tour.
  leave() {
    if (!this.route && !this.stops) return;
    this.route = null;
    this.stops = null;
    this.dispatchEvent(new CustomEvent('leave'));
  }

  // A test view is an immediate cut. Leave no momentum or image history
  // from the previous view, even if a tour was in progress.
  jump(view, mode) {
    this.leave();
    this.velocity.fill(0);
    this.turn.fill(0);
    this.fall = 0;
    this.setMode(mode);
    this.viewer.stand(...view);
    this.viewer.post.reset = true;
  }

  // Comes down from flight to stand on the ground below.
  land() {
    if (this.pilot?.running) return this.setMode('walk');
    if (this.pilot) this.setMode('fly');
    const { x, z } = this.viewer.camera.position;
    this.leave();
    if (!canWalk(x, z)) return;
    this.goTo({ x, z, bearing: this.viewer.yaw, tilt: this.slope(x, z, this.viewer.yaw) });
  }

  // Tilt that looks along the ground ahead rather than into it.
  slope(x, z, bearing) {
    const { dem } = this.viewer;
    const rise = dem.at(x + 15 * Math.sin(bearing), z - 15 * Math.cos(bearing)) - dem.at(x, z);
    return clamp(Math.atan(rise / 15), -0.35, 0.35);
  }

  takeOff() {
    if (this.pilot) return this.setMode('fly');
    const { position } = this.viewer.camera;
    this.leave();
    this.goTo({ x: position.x, z: position.z, height: 45, bearing: this.viewer.yaw, tilt: -0.14 });
  }

  // Double-click or double-tap: go to the ground under the pointer.
  visit(px, py) {
    const at = this.under(px, py);
    if (!at) return;
    const { position } = this.viewer.camera;
    const [x, , z] = at;
    const far = Math.hypot(x - position.x, z - position.z);
    if (this.mode === 'walk') {
      const bearing = far > 4 ? this.toward(x, z) : this.viewer.yaw;
      this.goTo({ x, z, bearing, tilt: this.slope(x, z, bearing) });
      return;
    }
    // Stop short, looking at the spot.
    const back = Math.min(far * 0.4, 400);
    const k = far > 1 ? back / far : 0;
    const height = Math.max(EYE + 2, Math.min(back * 0.45, this.viewer.clearance));
    const end = { x: x + (position.x - x) * k, z: z + (position.z - z) * k };
    const drop = this.viewer.dem.at(end.x, end.z) + height - at[1];
    this.goTo({ ...end, height, bearing: this.toward(x, z), tilt: -Math.atan2(drop, Math.max(1, back)), mode: 'fly' });
  }

  toward(x, z) {
    const { position } = this.viewer.camera;
    return Math.atan2(x - position.x, -(z - position.z));
  }

  // Ground under a point on the screen, or null for sky.
  under(px, py) {
    const { camera, dem } = this.viewer;
    const rect = this.surface.getBoundingClientRect();
    const u = ((px - rect.left) / rect.width) * 2 - 1;
    const v = 1 - ((py - rect.top) / rect.height) * 2;
    const tall = Math.tan((camera.fov * Math.PI) / 360);
    const e = camera.matrixWorld.elements;
    const d = [0, 1, 2].map((k) => e[k] * u * tall * camera.aspect + e[4 + k] * v * tall - e[8 + k]);
    const l = Math.hypot(...d);
    const { x, y, z } = camera.position;
    const at = (t) => [x + (d[0] / l) * t, y + (d[1] / l) * t, z + (d[2] / l) * t];
    let last = 0;
    for (let t = 1; t < 16000; t += Math.max(1, t * 0.02)) {
      const p = at(t);
      if (p[1] < dem.at(p[0], p[2])) {
        let lo = last;
        let hi = t;
        for (let k = 0; k < 12; k++) {
          const mid = (lo + hi) / 2;
          const q = at(mid);
          if (q[1] < dem.at(q[0], q[2])) hi = mid;
          else lo = mid;
        }
        return at(hi);
      }
      last = t;
    }
    return null;
  }

  // A stop can be on a bridge or raised to clear the canopy.
  destination({ x, z, height = EYE, mode }) {
    const flying = (mode ?? (height > 4 ? 'fly' : 'walk')) === 'fly';
    const y = this.floor(x, z, Infinity) + height;
    return { flying, y: flying ? Math.max(y, this.viewer.trees.top(x, z, 9) + 5) : y };
  }

  // Travels to a point above the ground, rising over whatever lies between.
  // bearing and tilt are where to look on arrival, in radians.
  goTo(place) {
    if (this.pilot) this.setMode('fly');
    const { x, z, bearing, tilt = 0, seconds } = place;
    const { camera, dem, yaw, pitch } = this.viewer;
    const from = camera.position.clone();
    const { flying, y: end } = this.destination(place);
    const far = Math.hypot(x - from.x, z - from.z);
    const time = seconds ?? clamp(1.1 + 0.55 * Math.sqrt(far) * 0.22 + Math.abs(end - from.y) * 0.004, 1.2, 9);
    // Raise the middle of the path until it clears the ground by a margin.
    let arc = 0;
    if (far > 60) {
      for (let k = 1; k < 24; k++) {
        const s = k / 24;
        const line = lerp(from.y, end, smoothstep(0, 1, s));
        const clear = 8 + Math.min(60, far * 0.06) * Math.sin(Math.PI * s);
        arc = Math.max(arc, (dem.at(lerp(from.x, x, s), lerp(from.z, z, s)) + clear - line) / Math.sin(Math.PI * s) ** 0.8);
      }
    }
    if (flying || far > 60 || this.viewer.clearance > 4) this.setMode('fly');
    this.velocity = [0, 0, 0];
    this.turn = [0, 0];
    this.route = {
      from, to: [x, end, z], arc, time, passed: 0, yaw, pitch, bearing: bearing ?? yaw, tilt, mode: flying ? 'fly' : 'walk',
      along: far > 150 ? this.toward(x, z) : null,
    };
    if (this.calm.matches) this.route.passed = time;
  }

  // Visits places one after another until the visitor takes over.
  tour(stops) {
    if (this.pilot) this.setMode('fly');
    // The opening view is itself a stop. Leave from the current stop
    // even after a few steps or a turn, and keep it for the next lap.
    const eye = this.viewer.camera.position;
    const radius = 10;
    const here = stops.findIndex((stop) => {
      const distance = Math.hypot(stop.x - eye.x, stop.z - eye.z);
      return distance < radius && Math.hypot(distance, this.destination(stop).y - eye.y) < radius;
    });
    this.stops = { list: stops, next: here + 1, wait: 0 };
    this.route = null;
  }

  // Height to stand at: the ground with its roads and creeks, or a floor or the deck
  // of a bridge that is not above the feet.
  floor(x, z, feet, lift = this.viewer.ground.paint.lift(x, z)) {
    const { dem, decks } = this.viewer;
    let y = dem.at(x, z) + lift;
    for (let i = 0; i < decks.length; i += 7) {
      const ax = decks[i];
      const az = decks[i + 2];
      const dx = decks[i + 3] - ax;
      const dz = decks[i + 5] - az;
      const l = Math.hypot(dx, dz);
      const along = ((x - ax) * dx + (z - az) * dz) / l;
      if (along < -0.4 || along > l + 0.4) continue; // no gap opens between two pieces where a bridge bends
      const off = Math.abs((x - ax) * dz - (z - az) * dx) / l;
      const deck = lerp(decks[i + 1], decks[i + 4], clamp(along / l));
      if (off < decks[i + 6] + 0.2 && deck > y && deck < feet + 0.9) y = deck;
    }
    return y;
  }

  // Keeps a body out of walls and, on foot, out of tree trunks.
  bump(p, walking = false) {
    const { footprints, trees } = this.viewer;
    for (let i = 0; i < footprints.length; i += 6) {
      const ox = p.x - footprints[i];
      const oz = p.z - footprints[i + 1];
      const a = footprints[i + 2] + BODY;
      const b = footprints[i + 3] + BODY;
      if (Math.abs(ox) > a + b || Math.abs(oz) > a + b || p.y - 1 > footprints[i + 5]) continue;
      const c = Math.cos(footprints[i + 4]);
      const s = Math.sin(footprints[i + 4]);
      const u = ox * c - oz * s;
      const v = -ox * s - oz * c;
      if (Math.abs(u) >= a || Math.abs(v) >= b) continue;
      // Out through the nearest wall.
      const du = a - Math.abs(u);
      const dv = b - Math.abs(v);
      const [mu, mv] = du < dv ? [Math.sign(u || 1) * du, 0] : [0, Math.sign(v || 1) * dv];
      p.x += mu * c - mv * s;
      p.z += -mu * s - mv * c;
    }
    if (!walking) return;
    trees.around(p.x, p.z, 1.6, (t) => {
      if (t.height < 3) return;
      const r = BODY + 0.0095 * t.height;
      const d = Math.hypot(p.x - t.x, p.z - t.z);
      if (d >= r) return;
      const k = d > 1e-3 ? (r - d) / d : 0;
      p.x += d > 1e-3 ? (p.x - t.x) * k : r;
      p.z += (p.z - t.z) * k;
    });
  }

  update(dt, air) {
    if (this.pilot) return this.soar(dt, air);
    const { viewer } = this;
    const { position } = viewer.camera;
    if (this.stops && !this.route) {
      this.stops.wait -= dt;
      if (this.stops.wait <= 0) {
        const { list, next } = this.stops;
        const stop = list[next % list.length];
        this.stops.next++;
        this.stops.wait = stop.stay ?? 5;
        this.goTo(stop);
      } else viewer.yaw += 0.012 * dt * smoothstep(0, 1.5, this.stops.wait);
    }
    if (this.route) {
      this.follow(dt);
      return;
    }

    const k = ease(20, dt);
    const { held } = this;
    this.turn[0] += ((held.has('turnRight') ? 1 : 0) - (held.has('turnLeft') ? 1 : 0)) * 1.3 * dt;
    viewer.yaw += this.turn[0] * k;
    viewer.pitch = clamp(viewer.pitch + this.turn[1] * k, -1.5, 1.5);
    this.turn[0] *= 1 - k;
    this.turn[1] *= 1 - k;

    const walking = this.mode === 'walk';
    const { ahead, aside } = this.controls();
    const rise = (held.has('up') ? 1 : 0) - (held.has('down') ? 1 : 0);
    const fast = held.has('fast');
    const height = Math.max(1, viewer.clearance);
    const pace = walking ? (fast ? RUN : WALK) : clamp(9 + 0.55 * height, 9, 420) * (fast ? 3 : 1);
    const [fx, fy, fz] = this.ahead();
    const level = Math.hypot(fx, fz) || 1;
    const wish = walking
      ? [(fx / level) * ahead + (-fz / level) * aside, 0, (fz / level) * ahead + (fx / level) * aside]
      : [fx * ahead + (-fz / level) * aside, fy * ahead + rise * 0.8, fz * ahead + (fx / level) * aside];
    const size = Math.max(1, Math.hypot(...wish));
    const quick = ease(walking ? 9 : 2.6, dt);
    this.velocity = this.velocity.map((v, i) => lerp(v, (wish[i] / size) * pace, quick));

    const p = { x: position.x + this.velocity[0] * dt, y: position.y + this.velocity[1] * dt, z: position.z + this.velocity[2] * dt };
    if (viewer.clearance < 40) this.bump(p, walking);
    if (walking) {
      p.x = clamp(p.x, LAND.x0, LAND.x1);
      p.z = clamp(p.z, LAND.z0, LAND.z1);
      const floor = this.floor(p.x, p.z, position.y - EYE);
      // Legs take up small steps; a drop is a fall.
      this.fall = position.y - EYE > floor + 0.6 ? Math.min(40, (this.fall || 0) + 9.8 * dt) : 0;
      const speed = Math.hypot(this.velocity[0], this.velocity[2]);
      this.stride += speed * dt;
      const bob = this.calm.matches ? 0 : 0.022 * Math.sin(this.stride * 4.2) * smoothstep(0.5, 3, speed);
      p.y = this.fall ? Math.max(floor + EYE, position.y - this.fall * dt) : lerp(position.y, floor + EYE + bob, ease(14, dt));
    } else {
      p.x = clamp(p.x, -AIR, AIR);
      p.z = clamp(p.z, -AIR, AIR);
      const floor = this.floor(p.x, p.z, p.y - EYE);
      if (p.y < floor + EYE) {
        p.y = floor + EYE;
        this.velocity[1] = Math.max(0, this.velocity[1]);
        // Coming down to the ground is landing.
        if (held.has('down') && canWalk(p.x, p.z)) this.setMode('walk');
      }
      p.y = Math.min(p.y, CEILING);
    }
    position.set(p.x, p.y, p.z);
  }

  follow(dt) {
    const { viewer, route: r } = this;
    r.passed = Math.min(r.time, r.passed + dt);
    const t = r.passed / r.time;
    // Rounding near arrival can push the easing curve just past 1. The
    // fractional power of a negative sine would then poison camera height.
    const s = clamp(t * t * t * (t * (6 * t - 15) + 10));
    viewer.camera.position.set(lerp(r.from.x, r.to[0], s), lerp(r.from.y, r.to[1], smoothstep(0, 1, s)) + r.arc * Math.sin(Math.PI * s) ** 0.8, lerp(r.from.z, r.to[2], s));
    // On a long leg, look where it is going before turning to the view.
    let { yaw, pitch } = r;
    if (r.along != null) {
      const w = smoothstep(0, 0.3, t);
      yaw += near(r.yaw, r.along) * w;
      pitch = lerp(pitch, -0.16, w);
    }
    const w = r.along == null ? s : smoothstep(0.55, 1, t);
    viewer.yaw = yaw + near(yaw, r.bearing) * w;
    viewer.pitch = lerp(pitch, r.tilt, w);
    if (t < 1) return;
    this.route = null;
    this.setMode(r.mode);
  }
}
