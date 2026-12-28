// Fit detail to the frames the browser actually delivers.
const TIERS = [
  { scale: 0.5, trees: 0.55, grass: 0.35, air: 3 },
  { scale: 0.67, trees: 0.75, grass: 0.6, air: 2 },
  { scale: 0.85, trees: 0.9, grass: 0.85, air: 2 },
  { scale: 1, trees: 1, grass: 1, air: 2 },
];
const KEY = 'valley-detail';
const TARGET = 1 / 60;
const WINDOW = 20;
const MIN_SAMPLES = 5;
const JITTER = 0.001 + Number.EPSILON; // include a full 1 ms after converting timestamps to seconds

// Ignore a few short or late intervals. Keep the native rate here so
// we can recognise missed refreshes even on screens faster than 60 Hz.
function cadence(frames) {
  frames.sort((a, b) => a - b);
  // For a short load use the lower median. A single late callback
  // must not set the budget when we only have five intervals.
  const median = Math.floor((frames.length - 1) / 2);
  return Math.min(1 / 30, frames[Math.min(median, MIN_SAMPLES - 1)]);
}

// Browsers can forbid storage; then a choice lasts as long as the page.
const recall = () => {
  try {
    return localStorage.getItem(KEY);
  } catch {
    return null;
  }
};
const keep = (choice) => {
  try {
    localStorage.setItem(KEY, choice);
  } catch { /* as above */ }
};

export class Quality {
  constructor(viewer) {
    this.viewer = viewer;
    this.choice = recall() ?? 'auto';
    this.retry = TIERS.map(() => 2);
    this.interval = 1 / 30;
    this.frames = [];
  }

  // Sample while the model loads. Once drawing starts, a missed refresh
  // on every frame looks just like a slower display.
  measureRefresh() {
    const { frames } = this;
    let last;
    const tick = (now) => {
      if (this.tier !== undefined || document.hidden) return;
      if (last !== undefined) frames.push((now - last) / 1000);
      last = now;
      if (frames.length < WINDOW) requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  }

  set(tier) {
    // Loading can finish before the last measurement callback.
    if (this.tier === undefined && this.frames.length >= MIN_SAMPLES) this.interval = cadence(this.frames);
    this.tier = tier;
    const { scale, trees, grass, air } = TIERS[tier];
    const { viewer } = this;
    viewer.trees.setDetail(trees);
    viewer.meadow.setDetail(grass);
    viewer.air.divide = air;
    // Allow temporal antialiasing 25% more resolution than the scene
    // before the final upscale. Keep manual choices at full output.
    viewer.setScale(scale, this.choice === 'auto' ? Math.min(1, scale * 1.25) : 1);
    this.frames.length = 0;
    this.elapsed = 0;
    this.steady = 0;
    this.regular = 0;
    this.settling = 4; // let frames submitted at the previous size drain
  }

  choose(choice) {
    this.choice = choice;
    keep(choice);
    this.start();
  }

  start() {
    this.retry.fill(2);
    this.set(this.choice === 'auto' ? 1 : Number(this.choice));
  }

  // A missed frame takes a whole number of display ticks. To recognise
  // a slower display without pausing the renderer, require a different
  // cadence for three windows, allowing 1 ms of timestamp jitter.
  trackRefresh() {
    const observed = cadence(this.frames);
    this.interval = Math.min(this.interval, observed);
    const ticks = observed / this.interval;
    const wholeTicks = Math.abs(ticks - Math.round(ticks)) <= 0.05 * ticks;
    if (!this.regular) this.candidate = observed;
    // Hitting the 60 FPS target tells us nothing about a faster screen.
    if (observed <= TARGET + JITTER || wholeTicks || this.frames.some(dt => Math.abs(dt - this.candidate) > JITTER)) {
      this.regular = 0;
      return;
    }
    if (++this.regular === 3) {
      this.interval = this.candidate;
      this.retry.fill(2);
      this.regular = 0;
    }
  }

  // The browser can deliver several short intervals followed by a
  // long wait for the GPU. Count that wait even when the median is 16 ms,
  // but don't drop detail for one shader compilation or tab switch.
  watch(dt) {
    if (this.choice !== 'auto' || document.hidden) return;
    if (this.settling > 0) {
      this.settling--;
      return;
    }
    this.frames.push(dt);
    this.elapsed += Math.min(dt, 0.06);
    if (this.frames.length < WINDOW) return;
    this.trackRefresh();
    const pace = this.elapsed / WINDOW / Math.max(TARGET, this.interval);
    this.steady = pace < 1.08 ? this.steady + this.elapsed : 0;
    this.frames.length = 0;
    this.elapsed = 0;
    if (pace > 1.2 && this.tier > 0) {
      // A tour can move back into open air. Try higher detail again once
      // it runs smoothly, backing off if the same upgrade keeps failing.
      this.retry[this.tier] = Math.min(60, this.retry[this.tier] * 2);
      this.set(this.tier - 1);
    } else if (this.tier + 1 < TIERS.length && this.steady >= this.retry[this.tier + 1]) {
      this.set(this.tier + 1);
    }
  }
}
