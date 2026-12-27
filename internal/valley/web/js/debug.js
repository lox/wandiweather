// Only active while the debug panel is visible. Keep a single timer query in
// flight and sample at most ten frames per second without waiting for the GPU.
export class FrameStats {
  constructor(viewer) {
    this.viewer = viewer;
    this.gl = viewer.renderer.getContext();
    this.timer = this.gl.getExtension('EXT_disjoint_timer_query_webgl2');
    this.query = this.timer && this.gl.createQuery();
    this.issued = null;
    this.reset(null);
  }

  reset(now) {
    this.start = now;
    this.frames = 0;
    this.calls = 0;
    this.gpuMs = 0;
    this.samples = 0;
  }

  dispose() {
    if (this.query) this.gl.deleteQuery(this.query);
  }

  // A clock change invalidates the outstanding measurement.
  sample(now) {
    const { gl, timer, query, issued } = this;
    if (!query) return false;
    if (issued !== null) {
      if (now - issued < 100 || !gl.getQueryParameter(query, gl.QUERY_RESULT_AVAILABLE)) return false;
      if (!gl.getParameter(timer.GPU_DISJOINT_EXT)) {
        this.gpuMs += gl.getQueryParameter(query, gl.QUERY_RESULT) / 1e6;
        this.samples++;
      }
    }
    this.issued = now;
    return true;
  }

  render(now, dt) {
    const { gl, timer, query, viewer } = this;
    const timed = this.sample(now);
    if (timed) gl.beginQuery(timer.TIME_ELAPSED_EXT, query);
    try {
      viewer.render(dt);
    } finally {
      if (timed) gl.endQuery(timer.TIME_ELAPSED_EXT);
    }

    // Movement caps long steps. Use the real frame timestamps for FPS.
    if (this.start === null) {
      this.start = now;
      return;
    }
    this.frames++;
    this.calls += viewer.renderer.info.render.calls;
    const elapsed = now - this.start;
    if (elapsed < 500) return;
    const stats = {
      fps: Math.round(this.frames * 1000 / elapsed),
      frameMs: elapsed / this.frames,
      calls: Math.round(this.calls / this.frames),
      gpuMs: this.samples ? this.gpuMs / this.samples : null,
    };
    this.reset(now);
    return stats;
  }
}
