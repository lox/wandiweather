import { Weather } from './weather.js';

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

// Times are local to the valley in summer. The five view numbers are the
// arguments to Viewer.stand: east, south, height, bearing and tilt.
export const WEATHER_SCENES = [
  { id: 'rays', name: 'Sunbeams', place: 'Chinese Swing Bridge', at: '07:06', view: [-119, -627, 3.7, 116, 4], cloud: 10, dewpoint: 11.05, off: { sunbeams: false } },
  { id: 'mist', name: 'Creek mist', place: 'Morses Creek', at: '06:58', view: [-129, -616, 2.25, 150, -7], cloud: 8, dewpoint: 11.42, off: { creekMist: 0 } },
  { id: 'fog', name: 'Valley fog', place: 'Above the village', at: '06:37', view: [-420, -760, 122, 176, -9], cloud: 30, dewpoint: 11.6, off: { fog: 0, creekMist: 0 } },
  { id: 'clouds', name: 'Clouds', place: 'Above Mystic', at: '13:00', view: [-1100, -2250, 120, 152, -1], cloud: 40, off: { cover: 0, high: 0, gloom: 0 } },
  { id: 'gold', name: 'Golden light', place: 'Western ridges', at: '19:26', view: [-420, -760, 165, 181, -5], cloud: 26, off: { warmSun: false } },
  { id: 'rain', name: 'Rain', place: 'Wandi Pub', at: '13:30', view: [268, -189, 1.7, 281, 3], cloud: 98, dewpoint: 11.58, rain: 8, off: { rain: 0 } },
  { id: 'wind', name: 'Summer gusts', place: 'Among the gums', at: '14:00', view: [-1820, -2210, 1.6, 90, -10], cloud: 18, temp: 29, dewpoint: 11, wind: 19, gust: 41, off: { wind: [0, 0], speed: 0, gust: 0 } },
  { id: 'storm', name: 'Thunderstorm', place: 'Wandi Pub verandah', at: '16:00', view: [249, -187, 1.7, 175, -6], cloud: 100, dewpoint: 11.5, rain: 13, storm: true, off: { rain: 0, storm: false } },
  { id: 'night', name: 'Evening shower', place: 'Morses Creek', at: '21:55', view: [-136, -611, 1.7, 276, -17], cloud: 48, temp: 21, dewpoint: 17, rain: 0.55, off: { rain: 0 } },
].map(({ at, ...scene }) => ({ ...scene, time: `2026-12-27T${at}:00+11:00` }));

export class WeatherPreview {
  constructor(viewer, explorer) {
    this.viewer = viewer;
    this.explorer = explorer;
    this.scene = null;
  }

  start(scene) {
    const { viewer, explorer } = this;
    const { cloud, mistDrift } = viewer.air;
    if (!this.scene) {
      const { x, z } = viewer.camera.position;
      const degrees = 180 / Math.PI;
      this.saved = {
        view: [x, z, viewer.clearance, viewer.yaw * degrees, viewer.pitch * degrees], mode: explorer.mode,
        cloud: cloud.uCloudDrift.value.clone(), mist: mistDrift.value.clone(),
      };
    }
    // Keep test readings out of the station history and forecast.
    const { time, rain = 0, temp = 12, wind = 2 } = scene;
    const weather = new Weather({
      readings: [{ time, temp, dewpoint: scene.dewpoint, wind_speed: wind, wind_gust: scene.gust, wind_dir: 'NW', rain_rate: rain }],
      hours: [{ time, cloud_cover: scene.cloud }], past: [], rain_rate: rain, inversion: { active: true, strength: 3 },
    });
    this.scene = scene;
    this.enabled = true;
    viewer.time = Date.parse(time);
    viewer.pace = 1;
    viewer.setSeason(viewer.time);
    this.on = weather.at(viewer.time, viewer.sky.ephemeris.sun(viewer.time).altitude);
    this.on.storm = !!scene.storm;
    this.off = { ...this.on, ...scene.off };
    viewer.setWeather(this.state);
    this.resetView();
  }

  resetView() {
    const { cloud, mistDrift } = this.viewer.air;
    cloud.uCloudDrift.value.x = cloud.uCloudDrift.value.y = 0;
    mistDrift.value.set(0, 0, 0);
    this.explorer.jump(this.scene.view, 'fly');
  }

  get state() {
    return this.enabled ? this.on : this.off;
  }

  toggle() {
    this.enabled = !this.enabled;
    this.viewer.setWeather(this.state);
    this.viewer.post.reset = true;
  }

  // The regular timeline supplies the time, season and weather again on exit.
  stop() {
    const { view, mode, cloud, mist } = this.saved;
    this.viewer.air.cloud.uCloudDrift.value.copy(cloud);
    this.viewer.air.mistDrift.value.copy(mist);
    this.explorer.jump(view, mode);
    this.scene = null;
  }
}
