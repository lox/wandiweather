// Landing drills use the ordinary Glide pilot, controls, wind and terrain.
// Only the start and weather are prescribed. The pilot flies every metre.
import { headingError } from './guidance.js';
import { PADDOCK } from './soaring.js';
import { practiceWeather } from './weather.js';

const DOWNWIND = PADDOCK.bearing - 180;
const STARTS = [
  [-129, -3828, 10, 334, -9],     // already on final beside the windsock
  [165, -3319, 80, 344, -12],     // intercept final from the right
  [PADDOCK.x, PADDOCK.z, 250, DOWNWIND, -16], // downwind over the field
];

const distance = p => Math.hypot(p.x - PADDOCK.x, p.z - PADDOCK.z);

export class LandingPractice {
  constructor(explorer) {
    this.explorer = explorer;
    const { viewer } = explorer;
    this.gusts = viewer.blow(0);
    this.previous = this.gusts.clone();
    this.fieldHeight = viewer.dem.at(PADDOCK.x, PADDOCK.z);
  }

  start(stage = this.stage ?? 0) {
    const e = this.explorer;
    this.stage = stage;
    this.downwind = stage === 2;
    this.ticks = 0;
    // Changing cloud shadows must not seed new lift between attempts.
    const sunny = practiceWeather(e.viewer.sky.ephemeris);
    this.gusts.set(0, 0);
    this.weather = { ...sunny, name: 'Landing practice', heap: 0, gusts: this.gusts };
    e.viewer.setWeather(this.weather);
    // Go through the normal mode change so the old wing, stick, sound
    // and landing camera are released even on a mid-flight retry.
    this.pilot = null;
    e.jump(STARTS[stage], 'fly');
    e.release();
    e.startGlide();
    this.pilot = e.pilot;
    e.glideView.open(true);
    e.glideView.follow(this.pilot, 0, e.calm.matches, this.weather);
  }

  keepsWeather(previousMode) {
    // A retry passes through Fly and Glide before the new pilot is ready.
    // Restoring valley weather here would rebake the trees twice.
    if (!this.pilot) return true;
    // After a collision we descend through Fly before reaching Walk.
    const { result } = this.pilot;
    if (previousMode === 'glide' && (result === 'trees' || result === 'building')) return true;
    return Boolean(result) && this.explorer.mode === 'walk';
  }

  close() {
    this.gusts.copy(this.previous);
  }

  // Sample gusts and the wing together at 60 Hz. A slower display can
  // render fewer frames without changing which gust reaches each tip.
  advance(dt) {
    const { explorer: e, pilot: p } = this;
    this.ticks += dt * 60;
    while (this.ticks >= 1 - 1e-9 && e.pilot === p) {
      this.ticks--;
      e.viewer.blow(1 / 60);
      e.update(1 / 60, this.weather);
      // Allow for the distance flown in a gentle turn before turning
      // back towards the field, using height above the landing paddock.
      if (this.downwind && p.y - this.fieldHeight < distance(p) / 8 + 17) this.downwind = false;
    }
  }

  cue(touch = false) {
    const p = this.pilot;
    if (p.touchdown) {
      const { impact, groundSpeed } = p.touchdown;
      const metres = Math.round(distance(p.touchdown));
      const note = this.stage === 0 && p.flare ? 'Flare at ' + p.flare.from.toFixed(1) + ' m' : metres + ' m from centre';
      const detail = impact.toFixed(1) + ' m/s impact · ' + note;
      let action = 'Soft landing';
      if (metres > 50) action = 'Outside the paddock';
      else if (p.stall > 0.15 && impact > 0.85) action = 'Stalled · braked too early';
      else if (!p.flare) action = 'Try a flare just before touchdown';
      else if (!p.flare.active && p.flare.height > 0) action = 'Hold the flare until touchdown';
      else if (!p.flare.active && impact > 0.85) action = 'Flared early · wait a little longer';
      else if (impact > 1.5) action = 'Hard landing · level the wing';
      else if (groundSpeed > 7.5) action = 'Fast landing · flare a little sooner';
      return { detail, action };
    }
    if (p.result) return { detail: 'Approach ended', action: 'Aim for the open grass' };

    const detail = p.height < 5 ? p.height.toFixed(1) + ' m above ground'
      : Math.round(p.height) + ' m up · ' + Math.round(distance(p)) + ' m to field';
    if (p.height < 5) {
      if (p.stall > 0.15) return { detail, action: 'Wing stalling' };
      if (p.flare?.active) return { detail, action: 'Hold the flare' };
      if (p.flare) return { detail, action: 'Flare ended' };
      if (p.height <= 0.65) return { detail, action: touch ? 'Flare now · drag down' : 'Flare now · Shift + S', flare: true };
      return { detail, action: 'Get ready to flare' };
    }
    const course = this.downwind ? DOWNWIND * Math.PI / 180 : Math.atan2(PADDOCK.x - p.x, p.z - PADDOCK.z);
    const error = headingError(p, course, this.weather.wind);
    const degrees = Math.round(Math.abs(error) * 180 / Math.PI);
    const turn = (error < 0 ? 'Left ' : 'Right ') + degrees + '°';
    const straight = this.downwind ? 'Fly downwind' : 'Hold steady';
    return { detail, action: degrees < 5 ? straight : turn, error };
  }
}
