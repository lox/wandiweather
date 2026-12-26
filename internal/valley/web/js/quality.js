// Fits the detail to the machine: measures once when the scene is ready, then
// steps down if frames drag, or up while they keep pace.
const TIERS = [
  { scale: 0.5, trees: 0.55, grass: 0.35, air: 3 },
  { scale: 0.67, trees: 0.75, grass: 0.6, air: 2 },
  { scale: 0.85, trees: 0.9, grass: 0.85, air: 2 },
  { scale: 1, trees: 1, grass: 1, air: 2 },
];
const BUDGET = 13; // milliseconds of drawing in a 60 Hz frame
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

const median = (list) => [...list].sort((a, b) => a - b)[list.length >> 1];

export class Quality {
  constructor(viewer) {
    this.viewer = viewer;
    this.choice = recall() ?? 'auto';
    this.frames = [];
  }

  set(tier) {
    this.tier = tier;
    const { scale, trees, grass, air } = TIERS[tier];
    const { viewer } = this;
    viewer.trees.setDetail(trees);
    viewer.meadow.setDetail(grass);
    viewer.air.divide = air;
    viewer.setScale(scale);
    this.frames = [];
  }

  choose(choice) {
    this.choice = choice;
    keep(choice);
    if (choice === 'auto') this.measure();
    else this.set(Number(choice));
  }

  start() {
    this.choose(this.choice);
  }

  // Times a few frames at medium detail, waiting for the GPU to finish each, and
  // picks the best tier that should fit.
  measure() {
    const { viewer } = this;
    this.set(1);
    const gl = viewer.renderer.getContext();
    const pixel = new Uint8Array(4);
    const times = [];
    for (let k = 0; k < 7; k++) {
      const start = performance.now();
      viewer.render(0);
      gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, pixel);
      if (k > 1) times.push(performance.now() - start);
    }
    this.most = TIERS.length - 1;
    this.steady = 0;
    const cost = median(times);
    // About a third of a frame does not depend on how many pixels it has.
    const fits = (t) => cost * (0.35 + 0.65 * (t.scale / TIERS[1].scale) ** 2) < BUDGET;
    this.set(Math.max(0, TIERS.findLastIndex(fits)));
  }

  // Call once a frame with the time since the last.
  watch(dt) {
    if (this.choice !== 'auto' || document.hidden) return;
    this.frames.push(dt);
    if (this.frames.length < 90) return;
    const pace = median(this.frames.slice(20));
    this.frames = [];
    if (pace > 0.024 && this.tier > 0) {
      this.most = this.tier - 1; // no use trying that again
      this.steady = 0;
      this.set(this.most);
    } else if (pace < 0.018 && this.tier < this.most && ++this.steady > 2) {
      this.steady = 0;
      this.set(this.tier + 1);
    }
  }
}
