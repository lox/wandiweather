// Fit detail to the frames the browser actually delivers.
const TIERS = [
  { scale: 0.5, trees: 0.55, grass: 0.35, air: 3 },
  { scale: 0.67, trees: 0.75, grass: 0.6, air: 2 },
  { scale: 0.85, trees: 0.9, grass: 0.85, air: 2 },
  { scale: 1, trees: 1, grass: 1, air: 2 },
];
const KEY = 'valley-detail';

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
  }

  set(tier) {
    this.tier = tier;
    const { scale, trees, grass, air } = TIERS[tier];
    const { viewer } = this;
    viewer.trees.setDetail(trees);
    viewer.meadow.setDetail(grass);
    viewer.air.divide = air;
    // Allow temporal antialiasing 25% more resolution than the scene
    // before the final upscale. Keep manual choices at full output.
    viewer.setScale(scale, this.choice === 'auto' ? Math.min(1, scale * 1.25) : 1);
    this.frames = 0;
    this.elapsed = 0;
    this.steady = 0;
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

  // The browser can deliver several short intervals followed by a
  // long wait for the GPU. Count that wait even when the median is 16 ms,
  // but don't drop detail for one shader compilation or tab switch.
  watch(dt) {
    if (this.choice !== 'auto' || document.hidden) return;
    if (this.settling > 0) {
      this.settling--;
      return;
    }
    this.elapsed += Math.min(dt, 0.06);
    if (++this.frames < 20) return;
    const pace = this.elapsed / this.frames;
    this.steady = pace < 0.018 ? this.steady + this.elapsed : 0;
    this.frames = this.elapsed = 0;
    if (pace > 0.020 && this.tier > 0) {
      // A tour can move back into open air. Try higher detail again once
      // it runs smoothly, backing off if the same upgrade keeps failing.
      this.retry[this.tier] = Math.min(60, this.retry[this.tier] * 2);
      this.set(this.tier - 1);
    } else if (this.tier + 1 < TIERS.length && this.steady >= this.retry[this.tier + 1]) {
      this.set(this.tier + 1);
    }
  }
}
