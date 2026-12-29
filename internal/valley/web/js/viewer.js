// The scene and its frame: owns every system and runs them in order.
import { THREE, loadTexture, target, vec2, vec3 } from './gpu.js';
import { clamp, smoothstep } from './maths.js';
import { Dem, HeightGrid } from './dem.js';
import { Ephemeris } from './ephemeris.js';
import { frame } from './frame.js';
import { Ground } from './ground.js';
import { GroundLight } from './bounce.js';
import { Terrain } from './terrain.js';
import { Trees } from './trees.js';
import { Air } from './air.js';
import { Thermals } from './thermals.js';
import { Built } from './built.js';
import { Stones } from './stones.js';
import { Current } from './current.js';
import { Habitat } from './habitat.js';
import { Wildlife } from './wildlife.js';
import { waterMesh } from './water.js';
import { Rain } from './rain.js';
import { Meadow } from './meadow.js';
import { bankHabitat } from './creekbank.js';
import { Roots } from './roots.js';
import { NearShadows, TerrainShadow, noClouds } from './shadows.js';
import { Sky } from './sky.js';
import { Post } from './post.js';
import { OVERCAST, season } from './weather.js';

// Average reflectance of paddock and forest, for light bounced off the ground.
const BOUNCE = [0.085, 0.082, 0.045];

// Light from a covered sky, brightest overhead. It puts 2.4435 on level ground.
const VEILED = [1.1816, 1.1939, 0, 0, 0, 0, -0.1652, 0, -0.286];

// Texture widths in pixels. Phones have less memory to share.
const FULL = { shadow: 4096, ground: 768, bark: 512, leaves: 512, tree: 128, bounce: 512 };
const LIGHT = { shadow: 2048, ground: 512, bark: 256, leaves: 256, tree: 96, bounce: 256 };

const halton = (i, b) => {
  let f = 1;
  let r = 0;
  for (; i > 0; i = Math.floor(i / b)) r += (f /= b) * (i % b);
  return r;
};

export class Viewer {
  constructor(canvas, manifest, light = false) {
    this.canvas = canvas;
    this.manifest = manifest;
    this.pixels = light ? LIGHT : FULL;
    const renderer = (this.renderer = new THREE.WebGLRenderer({ canvas, antialias: false, alpha: false, depth: false, stencil: false, powerPreference: 'high-performance', reversedDepthBuffer: true }));
    renderer.outputColorSpace = THREE.LinearSRGBColorSpace;
    renderer.toneMapping = THREE.NoToneMapping;
    renderer.info.autoReset = false;
    // three warns past the per-stage limit, but vertex and fragment stages each have their own.
    const gl = renderer.getContext();
    renderer.capabilities.maxTextures = gl.getParameter(gl.MAX_COMBINED_TEXTURE_IMAGE_UNITS);
    this.reversed = renderer.capabilities.reversedDepthBuffer;
    frame.uFarZ.value = this.reversed ? 0 : 1;
    this.camera = new THREE.PerspectiveCamera(62, 1, 0.15, 260000);
    this.camera._reversedDepth = this.reversed;
    this.camera.position.set(200, 700, -200);
    this.yaw = Math.PI;
    this.pitch = -0.1;
    this.scale = 1;
    this.frameIndex = 0;
    this.time = Date.now();
    this.clouds = { cover: 0, gloom: 0 }; // gloom: how dark the cloud is, 1 for heavy rain
    this.warmSun = true;
    this.haze = 5; // aerosol, 1 for the cleanest air
    this.pace = 1; // seconds of weather that pass in a second
    this.scene = new THREE.Scene();
    this.scene.matrixWorldAutoUpdate = false;
    this.nextId = 0;
    this.pending = new Map();
    this.worker = new Worker(new URL('./worker.js', import.meta.url), { type: 'module' });
    this.worker.onmessage = ({ data }) => {
      const { resolve, reject, part } = this.pending.get(data.id);
      if (data.part) {
        part(data.part);
        return;
      }
      this.pending.delete(data.id);
      if (data.error) reject(new Error(data.error));
      else resolve(data.result);
    };
    // A script that never arrived, or a browser that cannot run it as a module.
    this.worker.onerror = () => {
      this.broken = new Error('The worker did not start.');
      this.pending.forEach(({ reject }) => reject(this.broken));
    };
  }

  // Runs a worker task; part receives anything it sends along the way.
  ask(task, args, part) {
    return new Promise((resolve, reject) => {
      if (this.broken) throw this.broken;
      const id = this.nextId++;
      this.pending.set(id, { resolve, reject, part });
      this.worker.postMessage({ id, task, args });
    });
  }

  // Fetches and builds everything; tell hears how far along it is, from 0 to 1.
  async load(tell = () => {}) {
    const { manifest } = this;
    const { grids, half, floor } = await this.ask('terrain', { manifest });
    tell(0.2);
    const wrap = (g) => HeightGrid.wrap(g, g.coef);
    this.dem = new Dem(wrap(grids.core), wrap(grids.mid), wrap(grids.far));
    this.terrain = new Terrain(this.renderer, this.dem, half);
    this.ridges = new TerrainShadow(this.renderer, this.terrain.demUniforms);
    this.sky = new Sky(this.renderer, new Ephemeris(manifest.origin.lat, manifest.origin.lon));
    this.post = new Post(this.renderer);
    await this.sky.load(manifest.files);
    this.near = new NearShadows(this.renderer, this.pixels.shadow, this.reversed);
    this.ground = new Ground(this.renderer, this.terrain, manifest);
    this.trees = new Trees(this.renderer, manifest);
    const eye = this.camera.position;
    const [, { map }, shapes, { places }] = await Promise.all([this.ground.load(this.pixels.ground), this.ask('ground'), this.ask('trees', { leafSize: this.pixels.leaves }), this.ask('features')]);
    this.places = places;
    this.thermals = new Thermals(this.dem, manifest.cover, map);
    this.ground.setMap(map);
    tell(0.5);
    this.setSeason(this.time);
    await this.trees.load(shapes, { barkSize: this.pixels.bark, frame: this.pixels.tree });
    tell(0.65);
    this.ground.paint.add(await this.ask('ribbons'));
    const clouds = noClouds();
    this.air = new Air(this.renderer, { sky: this.sky, ridges: this.ridges, near: this.near, ground: this.ground, floor, shared: clouds });
    this.bounce = new GroundLight(this.renderer, this.ground, this.ridges, this.pixels.bounce);
    const shared = { ...this.ridges.shared, ...this.near.shared, ...this.near.toLight, ...clouds, ...this.bounce.shared };
    this.trees.materials({ ...shared, uAlbedo: this.ground.shared.uAlbedo, uCanopy: this.ground.shared.uCanopy, uNormalCore: this.ground.shared.uNormalCore, uShell: this.ground.shared.uShell });
    const { uCanopy, uGroundA, uGroundMean, uAlbedo, uNormalCore, uPaintKind, uPaintShape, uPaintWindow } = this.ground.shared;
    const { uLeafInk, uLeafMean, uBarkA, uBarkN, uLeafTilt } = this.trees.shared;
    this.roots = new Roots(this.trees, this.dem, { ...shared, uCanopy, uPaintKind, uPaintWindow, uBarkA, uBarkN });
    this.scene.add(this.ground.mesh({ ...shared, ...this.roots.shared }, 32), this.trees.group, this.roots.mesh, this.sky.group);
    this.near.scene.add(this.trees.casters, this.roots.caster);
    const [structures, signs] = await Promise.all([this.ask('structures'), loadTexture(manifest.files[manifest.signs.file], { anisotropy: 8 })]);
    tell(0.75);
    this.footprints = structures.footprints;
    this.roofs = structures.roofs;
    this.verandas = structures.verandas;
    this.decks = structures.decks;
    this.lamps = structures.lamps;
    this.built = new Built(structures, signs, { ...shared, uCanopy, uGroundA, uGroundMean });
    this.current = new Current(structures.water, structures.tiles);
    this.habitat = new Habitat(this, map, structures.tiles, structures.paddocks);
    this.rain = new Rain(this.habitat);
    this.wildlife = new Wildlife(this, { ...shared, ...this.near.mob.shared, uCanopy });
    this.terrain.setCreeks(structures.water);
    this.water = waterMesh(structures.water, {
      ...shared, ...this.terrain.demUniforms, ...this.current.shared, uCanopy, uGroundA, uGroundMean, uPaintWindow, uPaintShape,
      uSkyView: this.sky.uniforms.uSkyView, uRain: this.rain.amount,
    }, this.post, this.air);
    this.scene.add(this.built.group, this.water);
    this.near.scene.add(this.built.casters);
    const bank = { ...shared, ...this.terrain.demUniforms, uPaintKind, uPaintShape, uPaintWindow };
    this.stones = new Stones(structures.tiles, { ...bank, uCanopy });
    this.scene.add(this.stones.group);
    this.near.scene.add(this.stones.casters);
    this.meadow = new Meadow({
      ...bank, ...this.wildlife.grazing, ...this.roots.shared, uAlbedo, uNormalCore,
      uLeafInk, uLeafMean, uBarkA, uBarkN, uLeafTilt,
    }, structures.water, this.terrain, { ...manifest.cover, map }, bankHabitat(this.dem, manifest.cover, map));
    this.scene.add(this.meadow.group);
    this.near.scene.add(this.meadow.casters);
    this.planted = this.ask('forest', { from: [eye.x, eye.z] }, (block) => {
      this.trees.addBlock(block);
      this.roots.addBlock(block);
      if (block.raster) this.ground.setCanopy(block.raster);
      this.near.forget();
      this.selection = null;
    }).finally(() => this.worker.terminate());
    // Link ground-level programs while the worker plants the forest. The
    // first descent otherwise compiles the whole understory mid-flight.
    this.renderer.compile(this.scene, this.camera);
    this.ground.selectMaterial(0, 0);
    this.renderer.compile(this.ground.surface, this.camera);
    this.renderer.compile(this.near.scene, this.near.camera);
    this.resize();
    addEventListener('resize', () => this.resize());
    this.loaded = true;
  }

  resize(width = this.canvas.clientWidth, height = this.canvas.clientHeight, ratio = Math.min(devicePixelRatio, 2)) {
    const w = Math.max(2, Math.round(width * ratio));
    const h = Math.max(2, Math.round(height * ratio));
    this.renderer.setPixelRatio(1);
    this.renderer.setSize(w, h, false);
    this.camera.aspect = w / h;
    this.output = [w, h];
    // A window resize can change the projection. Detail changes alone keep it.
    this.post.reset = true;
    this.setScale(this.scale, this.resolveScale);
  }

  // Render resolution as a share of output resolution.
  setScale(scale, resolveScale = 1) {
    this.scale = scale;
    this.resolveScale = resolveScale;
    const [w, h] = this.output;
    // Keep at least a 1080p pixel budget for history and bloom. The final
    // sharpening and tone mapping pass still draws at native resolution.
    const resolve = Math.min(1, Math.max(resolveScale, Math.sqrt(1920 * 1080 / (w * h))));
    const width = Math.round(w * resolve), height = Math.round(h * resolve);
    if (width !== this.post.width || height !== this.post.height) this.post.resize(width, height);
    this.size = vec2(Math.max(2, Math.round(w * scale)), Math.max(2, Math.round(h * scale)));
    this.buffer?.dispose();
    this.buffer?.depthTexture.dispose();
    this.buffer = target(this.size.x, this.size.y, { filter: THREE.LinearFilter, depth: true });
    const depth = new THREE.DepthTexture(this.size.x, this.size.y, THREE.FloatType);
    depth.format = THREE.DepthFormat;
    depth.minFilter = depth.magFilter = THREE.NearestFilter;
    this.buffer.depthTexture = depth;
    this.air.resize(this.size, !this.post.reset);
    this.selection = null;
  }

  // Latitude and longitude to scene metres, to within a few metres in the valley.
  toWorld(lat, lon) {
    const { origin } = this.manifest;
    return { x: (lon - origin.lon) * 111320 * Math.cos((origin.lat * Math.PI) / 180), z: (origin.lat - lat) * 110975 };
  }

  // Puts the eye above a point, looking along a compass bearing in degrees.
  stand(x, z, height = 1.7, bearing = 0, tilt = 0) {
    this.camera.position.set(x, this.dem.at(x, z) + height, z);
    this.yaw = (bearing * Math.PI) / 180;
    this.pitch = (tilt * Math.PI) / 180;
  }

  // Leaves and paddocks as they are at this time of year.
  setSeason(ms) {
    const [full, turned, fresh] = season(ms);
    const { x, y, z } = frame.uLeaf.value;
    this.ground.setDate(ms);
    if (Math.max(Math.abs(full - x), Math.abs(turned - y), Math.abs(fresh - z)) < 0.03) return;
    frame.uLeaf.value.set(full, turned, fresh, 0);
    if (this.loaded) this.trees.bake(this.pixels.tree);
  }

  get contactShadows() {
    return this.air.march.uniforms.uContacts.value;
  }

  set contactShadows(enabled) {
    if (this.contactShadows === enabled) return;
    this.air.march.uniforms.uContacts.value = enabled;
    this.post.reset = true;
  }

  // Shows a state from weather.js.
  setWeather(w) {
    this.clouds = { cover: w.cover, gloom: w.gloom };
    this.warmSun = w.warmSun ?? true;
    this.haze = w.haze;
    this.air.setWeather(w);
    this.rain.set(w.rain);
    const still = w.speed < 0.05;
    frame.uWind.value.set(still ? 1 : w.wind[0] / w.speed, still ? 0 : w.wind[1] / w.speed, w.speed, w.gust);
    frame.uWet.value = w.wet;
  }

  // The wind carries the clouds, the fog and the gusts along.
  blow(dt) {
    const { x, y, z: speed } = frame.uWind.value;
    const cloud = this.air.cloud.uCloudDrift.value;
    const aloft = (4 + 2 * speed) * dt * this.pace;
    cloud.x += x * aloft;
    cloud.y += y * aloft;
    const drift = this.air.mistDrift.value;
    const slow = 0.4 * speed * dt * this.pace;
    drift.x += x * slow;
    drift.z += y * slow;
    drift.y += 0.16 * dt * this.pace;
    frame.uGusts.value.x += x * (1.5 + speed) * dt;
    frame.uGusts.value.y += y * (1.5 + speed) * dt;
    return frame.uGusts.value;
  }

  updateLight() {
    const { sky } = this;
    sky.update(this.time, { mie: this.haze, cameraHeight: this.camera.position.y, live: !this.post.reset });
    const lit = sky.useMoon ? sky.moon : sky.sun;
    frame.uSunDir.value.set(...lit.dir);
    frame.uSunLight.value.set(...(sky.useMoon ? sky.moonLight : sky.sunLight));
    this.air.lightTop.value.copy(sky.useMoon ? sky.uniforms.uMoonTop.value : sky.uniforms.uSunTop.value);
    this.air.afterglow.value.set(sky.useMoon ? sky.exposure : 0, sky.sun.dir[1]);
    // Hold a little more amber in the direct beam at grazing angles. Keep
    // skylight independent so slopes out of the Sun stay cool.
    const altitude = sky.sun.altitude;
    const amber = this.warmSun ? smoothstep(-2, 5, altitude) * smoothstep(28, 10, altitude) * smoothstep(0.9, 0.45, this.clouds.cover) : 0;
    if (amber > 0) {
      const tint = vec3(1 + 0.22 * amber, 1 - 0.06 * amber, 1 - 0.35 * amber);
      frame.uSunLight.value.multiply(tint);
      this.air.lightTop.value.multiply(tint);
    }
    const sh = frame.uSH.value;
    if (sky.clearSky) {
      // A scrub through dusk can put a daylight readback under the night's
      // vastly higher exposure. Leave only the night glow until it catches
      // up, then let the eye settle on the first frame of the new light.
      const stale = sky.exposure > 4 * (sky.ambientView?.exposure ?? sky.exposure);
      if (this.waitingForSky && !stale) this.post.reset = true;
      this.waitingForSky = stale;
      for (let n = 0; n < 9; n++) sh[n].fromArray(sky.clearSky, n * 3).multiplyScalar(stale ? 0 : sky.exposure);
      // The night sky's own faint light, evenly over the upper half, and three times
      // over: eyes used to the dark make out more of the ground than it shows.
      // Cloud hides it, but sends back the light of the towns.
      const glow = 3 + 7 * smoothstep(0.3, 0.9, this.clouds.cover);
      sh[0].addScaledVector(sky.uniforms.uNightGlow.value, 1.7725 * glow);
      sh[1].addScaledVector(sky.uniforms.uNightGlow.value, 1.535 * glow);
      this.cloudLight(sh, frame.uSunLight.value, Math.max(0, lit.dir[1]));
      this.fogLight(sh, frame.uSunLight.value, Math.max(0, lit.dir[1]));
    } else {
      // The first sky reading is asynchronous. Never bounce last frame's light again.
      for (const coefficient of sh) coefficient.set(0, 0, 0);
    }
    // Light bounced up off the valley fills shade and the undersides of things.
    const down = Math.max(0, lit.dir[1]);
    const sun = frame.uSunLight.value;
    const beam = down * this.air.cloud.uDirect.value;
    BOUNCE.forEach((albedo, c) => {
      // skyLight for an upward normal, before adding the lower hemisphere.
      const level = 0.886227 * sh[0].getComponent(c) + 1.023328 * sh[1].getComponent(c)
        - 0.247708 * sh[6].getComponent(c) - 0.429043 * sh[8].getComponent(c);
      const diffuse = Math.max(level, 0.05 * sh[0].getComponent(c)) / Math.PI;
      const up = albedo * (sun.getComponent(c) * beam / Math.PI + diffuse);
      frame.uBounceSky.value.setComponent(c, diffuse);
      frame.uMeanBounce.value.setComponent(c, up);
      sh[0].setComponent(c, sh[0].getComponent(c) + 1.7725 * up);
      sh[1].setComponent(c, sh[1].getComponent(c) - 1.535 * up);
    });
    // A lit room is about 100 cd/m2, against 128,000 lux of sunlight above the air.
    frame.uNightLights.value = Math.min(7.8e-4 * sky.exposure, 0.03);
    // By day the eye takes Sun and sky together as white; low Sun stays golden.
    const total = [0, 1, 2].map((c) => sun.getComponent(c) * down + Math.max(0, 0.886227 * sh[0].getComponent(c) + 1.023328 * sh[1].getComponent(c)));
    const mean = (total[0] + total[1] + total[2]) / 3;
    const trust = 0.75 * smoothstep(2, 30, altitude) * (1 - amber);
    this.post.finish.uniforms.uWhite.value.set(...total.map((t) => (mean / Math.max(t, 1e-9)) ** trust));
    return this.ridges.update(lit.dir);
  }

  // Turns clear-sky light into light from under clouds. Fully overcast, about a
  // quarter of the clear-sky total gets through (Kasten and Czeplak 1980), and it
  // comes from all over, brightest overhead.
  cloudLight(sh, sun, down) {
    const { cover, gloom } = this.clouds;
    frame.uCloudy.value = smoothstep(0.35, 0.9, cover);
    if (cover <= 0) return;
    const share = smoothstep(0, 0.75, cover);
    const grey = [0.96, 1.0, 1.05];
    for (let c = 0; c < 3; c++) {
      const sky = Math.max(0, 0.886227 * sh[0].getComponent(c) + 1.023328 * sh[1].getComponent(c));
      const all = sky + sun.getComponent(c) * down;
      const mean = ((sun.x + sun.y + sun.z) / 3) * down + sky;
      const top = (OVERCAST * (1 - 0.72 * gloom) * (0.3 * all + 0.7 * mean * grey[c])) / 2.4435;
      for (let n = 0; n < 9; n++) sh[n].setComponent(c, sh[n].getComponent(c) * (1 - share) + VEILED[n] * top * share);
    }
  }

  // Fog over the eye takes light from the Sun and hands most of it on from all sides,
  // so shadows go soft and shade fills in.
  fogLight(sh, sun, down) {
    const taken = 0.6 * (1 - Math.exp(-this.air.fogOver(this.camera.position) / Math.max(down, 0.1)));
    const scattered = 0.8 * taken * down * this.air.cloud.uDirect.value / 2.4435;
    for (let n = 0; n < 9; n++) sh[n].addScaledVector(sun, VEILED[n] * scattered);
    sun.multiplyScalar(1 - taken);
  }

  // Picks the lamps nearest the eye to light the ground, each fading out before another takes its place.
  lightLamps() {
    const { x, y, z } = this.camera.position;
    const near = this.lamps.map((l) => [Math.hypot(l[0] - x, l[1] - y, l[2] - z), l]).sort((a, b) => a[0] - b[0]);
    const lit = frame.uLamps.value;
    const edge = near[lit.length]?.[0] ?? Infinity;
    near.slice(0, lit.length).forEach(([far, [u, v, w, strength]], i) => lit[i].set(u, v, w, strength * clamp(4 * (1 - far / edge))));
  }

  updateCamera() {
    const { camera } = this;
    camera.rotation.set(this.pitch, -this.yaw, this.roll ?? 0, 'YXZ');
    this.clearance = Math.max(0, camera.position.y - this.dem.at(camera.position.x, camera.position.z));
    if (!this.reversed) camera.near = clamp(this.clearance * 0.05, 0.15, 5);
    camera.updateProjectionMatrix();
    camera.updateMatrixWorld();
    const view = new THREE.Matrix4().extractRotation(camera.matrixWorldInverse);
    this.viewProj = new THREE.Matrix4().multiplyMatrices(camera.projectionMatrix, view);
    const k = (this.frameIndex % 16) + 1;
    this.jitter = vec2(halton(k, 2) - 0.5, halton(k, 3) - 0.5);
    const shift = new THREE.Matrix4().makeTranslation((2 * this.jitter.x) / this.size.x, (2 * this.jitter.y) / this.size.y, 0);
    frame.uViewProj.value.multiplyMatrices(shift, this.viewProj);
    // Sky and air look through the same jittered pixels as the terrain.
    frame.uInvViewProj.value.copy(frame.uViewProj.value).invert();
    frame.uCamera.value.copy(camera.position);
    const p = camera.projectionMatrix.elements;
    frame.uDepthParams.value.set(p[10], p[14], this.reversed ? 1 : 2, this.reversed ? 0 : -1);
  }

  // Visibility uses the unjittered camera. Lighting, shadows and wind still
  // change on every frame, even when the same geometry stays in view.
  selectScene() {
    const { camera, viewProj, clearance, selection } = this;
    const eye = camera.position;
    const wind = frame.uWind.value;
    const gust = Math.ceil(Math.max(wind.z, wind.w));
    if (selection && selection.gust >= gust && selection.eye.equals(eye) && selection.view.equals(viewProj)) return;
    const frustum = new THREE.Frustum().setFromProjectionMatrix(viewProj, THREE.WebGLCoordinateSystem, this.reversed);
    const perRadian = this.size.y / (2 * Math.tan((camera.fov * Math.PI) / 360));
    this.lightLamps();
    this.terrain.select(eye, clearance, frustum);
    this.trees.select(eye, frustum, this.terrain, clearance, gust);
    this.built.select(eye, frustum, clearance, perRadian);
    this.stones.select(eye, clearance, frustum, perRadian);
    const plantsChanged = this.meadow.select(clearance, perRadian, viewProj, this.size.x);
    if (this.roots.select(this.meadow.bankEye, this.meadow.water) || plantsChanged) this.near.forget(1);
    const reaches = this.current.update(this.roots.bank);
    if (reaches) this.water.refine(reaches);
    this.selection = { eye: eye.clone(), view: viewProj, gust };
  }

  render(dt = 1 / 60) {
    const { renderer, camera } = this;
    renderer.info.reset();
    this.frameIndex++;
    frame.uFrame.value = this.frameIndex;
    frame.uTime.value += dt;
    frame.uResolution.value.copy(this.size);
    this.updateCamera();
    const ridgesChanged = this.updateLight();
    this.bounce.update(ridgesChanged);
    this.air.castShadows(this.camera.position, dt);
    this.ground.selectMaterial(frame.uWet.value, frame.uNightLights.value);
    this.ground.shared.uClearance.value = this.clearance;
    this.ground.paint.update(camera.position);
    if (this.clearance < 30) this.ground.paint.readLift(camera.position.x, camera.position.z);
    this.selectScene();
    // No surface or shaft of light samples a local shadow under solid cloud.
    const direct = this.air.cloud.uDirect.value > 0;
    if (direct) {
      this.near.update(camera.position, camera.getWorldDirection(vec3()), (x, z) => this.dem.at(x, z), this.clearance, frame.uSunDir.value.toArray(), (c) => {
        this.trees.cast(c); this.roots.cast(c); this.built.cast(c); this.meadow.cast(c); this.stones.cast(c);
      }, 4);
    }
    // Clear the last pose even when the cloud cover stops the shadow pass.
    const beam = direct && !this.sky.useMoon ? frame.uSunDir.value : null;
    this.near.mob.update(this.wildlife, camera.position, beam);
    this.near.moving.update(this.subject, beam);
    this.sky.uniforms.uPixel.value = Math.max(1, this.size.y / 1080);
    renderer.setRenderTarget(this.buffer);
    renderer.autoClear = false;
    renderer.clear(true, true, false);
    renderer.render(this.scene, camera);
    const seen = this.air.run(this.buffer.texture, this.buffer.depthTexture, this.frameIndex, this.jitter);
    this.post.run({
      focus: this.wildlife.focus(this.portrait),
      colour: seen, depth: this.buffer.depthTexture, size: this.size, jitter: this.jitter, viewProj: this.viewProj, camera: camera.position,
      tracked: this.tracked?.visible ? this.tracked.matrixWorld : null,
      cloudDrift: this.air.cloud.uCloudDrift.value, time: this.time, dt, night: this.sky.night, dusk: this.sky.dusk,
      low: smoothstep(8, -1, this.sky.sun.altitude), murk: frame.uCloudy.value * smoothstep(25, 3, this.sky.sun.altitude),
      overlay: this.rain.rate > 0.02 && ((into) => this.rain.draw(renderer, into, this.buffer.depthTexture, this.post.height / (2 * Math.tan((camera.fov * Math.PI) / 360)))),
    });
  }
}
