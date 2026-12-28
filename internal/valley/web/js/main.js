// Boots the valley, ties the page to it and runs the frame loop.
import { Viewer } from './viewer.js';
import { Explorer } from './explore.js';
import { STALE, Weather } from './weather.js';
import { Timeline } from './timeline.js';
import { Labels } from './labels.js';
import { Quality } from './quality.js';
import { FrameStats, WEATHER_SCENES, WeatherPreview } from './debug.js';
import { LOW_START, PLACES, SEASONS, START, SUMMITS, TOUR, view } from './places.js';
import { address, cameraPlace, openPlaces, readPlace, samePlace, storePlace } from './saved-place.js';

const MINUTE = 60e3;
const REFRESH = 5 * MINUTE; // the station reports every five minutes
const COMPASS = ['N', 'NNE', 'NE', 'ENE', 'E', 'ESE', 'SE', 'SSE', 'S', 'SSW', 'SW', 'WSW', 'W', 'WNW', 'NW', 'NNW'];
const DEG = 180 / Math.PI;

const $ = (id) => document.getElementById(id);
const say = (node, text) => {
  if (node.textContent !== text) node.textContent = text;
};
const press = (node, on) => node.setAttribute('aria-pressed', on);
const compass = (degrees) => COMPASS[Math.round((((degrees % 360) + 360) % 360) / 22.5) % 16];
const clock = new Intl.DateTimeFormat('en-AU', { timeZone: 'Australia/Melbourne', hour: 'numeric', minute: '2-digit' });

const canvas = $('view');
const cover = $('cover');
const panels = [...document.querySelectorAll('.now, .top > *, .deck > *')];

// A dialog that also closes on a click beside it.
function opens(button, dialog) {
  button.addEventListener('click', () => dialog.showModal());
  dialog.addEventListener('click', (e) => e.target === dialog && dialog.close());
}

function choices(list, items, choose) {
  list.append(...items.map((item) => {
    const button = document.createElement('button');
    button.append(item.name, Object.assign(document.createElement('small'), { textContent: item.about ?? '' }));
    button.addEventListener('click', () => {
      list.closest('dialog').close();
      choose(item);
    });
    const row = document.createElement('li');
    row.append(button);
    return row;
  }));
}

function secretPlace(current, visit) {
  const save = $('save-place'), remove = $('remove-place'), go = $('visit-place');
  const status = $('secret-status');
  let saved, pending = false;
  const show = (place, changed = false) => {
    saved = place;
    go.hidden = remove.hidden = !saved;
    say(save, saved ? 'Replace' : 'Save this view');
    say(status, changed ? 'Place changed in another tab' : saved ? 'Saved in this browser' : 'Only in this browser');
  };
  const act = async (button) => {
    if (pending) return;
    pending = save.disabled = remove.disabled = go.disabled = true;
    let db;
    try {
      db = await openPlaces();
      const place = await readPlace(db);
      if (!button) return show(place);
      if (!samePlace(place, saved)) return show(place, true);
      if (!$('places').open) return;
      if (button === go) {
        $('places').close();
        visit(place);
        canvas.focus();
        return;
      }
      if (saved && !confirm(button === save ? 'Replace your secret place with this view?' : 'Remove your secret place from this browser?')) return;
      const next = button === save ? current() : null;
      if (await storePlace(db, next, saved)) show(next);
      else show(await readPlace(db), true);
    } catch (error) {
      console.warn('Secret place storage unavailable', error);
      if (!button) show(null);
      say(status, 'Browser storage unavailable');
    } finally {
      db?.close();
      pending = save.disabled = remove.disabled = go.disabled = false;
      if (button && $('places').open) (saved ? go : save).focus();
    }
  };
  $('open-places').addEventListener('click', () => act());
  for (const button of [save, remove, go]) button.addEventListener('click', () => act(button));
}

function debugPanel(viewer, enabled, onHide) {
  const fps = $('fps');
  fps.hidden = !enabled;
  let stats;
  const reset = () => {
    stats?.dispose();
    stats = fps.hidden || document.hidden ? null : new FrameStats(viewer);
    say($('rate'), '– FPS');
    for (const id of ['frame-ms', 'gpu-ms', 'draw-calls', 'window-size', 'render-size']) say($(id), '–');
  };
  const shadows = $('contact-shadows');
  const setShadows = (enabled) => {
    viewer.contactShadows = enabled;
    press(shadows, enabled);
    say(shadows, `AO + shadows · ${enabled ? 'On' : 'Off'}`);
  };
  setShadows(viewer.contactShadows);
  shadows.addEventListener('click', () => {
    setShadows(!viewer.contactShadows);
    reset(); // never average GPU timings from both sides of the comparison
  });
  reset();
  document.addEventListener('visibilitychange', reset);
  addEventListener('keydown', (e) => {
    if (e.code !== 'KeyF' || e.repeat || e.ctrlKey || e.metaKey || e.altKey || e.target.closest?.('dialog[open]')) return;
    fps.hidden = !fps.hidden;
    if (fps.hidden) {
      setShadows(true);
      onHide();
    }
    reset();
  });
  return (now, dt) => {
    if (!stats) return viewer.render(dt);
    const sample = stats.render(now, dt);
    if (!sample) return;
    const windowSize = `${canvas.clientWidth}×${canvas.clientHeight}`;
    say($('rate'), `${sample.fps} FPS`);
    say($('frame-ms'), `${sample.frameMs.toFixed(1)} ms`);
    say($('gpu-ms'), sample.gpuMs === null ? '–' : `${sample.gpuMs.toFixed(1)} ms`);
    say($('draw-calls'), sample.calls.toLocaleString('en-AU'));
    say($('window-size'), windowSize);
    say($('render-size'), `${viewer.size.x}×${viewer.size.y}`);
  };
}

async function boot() {
  const touch = matchMedia('(pointer: coarse)').matches;
  const viewer = new Viewer(canvas, new URL('../model', import.meta.url).href, touch);
  window.valley = viewer; // for the console and for automated captures
  canvas.addEventListener('webglcontextlost', () => fail('The drawing stopped. Reload the page to carry on.'));
  // Browsers keep a page you leave, and all its graphics memory, for the back
  // button. This one holds too much for that, so it lets go and starts afresh.
  addEventListener('pagehide', () => viewer.renderer.forceContextLoss());
  addEventListener('pageshow', (e) => e.persisted && location.reload());

  // The address holds the view, so a reload or a shared link comes back to it.
  const [x, north, height, bearing, tilt] = location.hash.slice(1).split(',').map(Number);
  const linked = [x, north, height, bearing, tilt].every(Number.isFinite);
  const start = linked ? { x, north, height, bearing, tilt } : START;
  viewer.camera.position.set(start.x, 0, -start.north); // trees nearest here arrive first

  let data = null; // the last good answer from /api/valley
  let asked = 0;
  let weather = new Weather({ readings: [], hours: [], past: [], current: {}, rain_rate: 0 });
  let timeline = null;
  let labels = null;
  const place = () => data?.stations.forEach((s) => labels.put(s.id, {
    name: s.temp == null ? '–' : `${Math.round(s.temp)}°`, detail: s.name.replace(/ \(.*\)/, ''),
    ...viewer.toWorld(s.lat, s.lon), lift: 16, reach: 16000, station: true,
  }));
  const refresh = async () => {
    asked = Date.now();
    try {
      const response = await fetch('/api/valley', { signal: AbortSignal.timeout(20e3) });
      if (!response.ok) throw new Error(`/api/valley answered ${response.status}`);
      data = await response.json();
      weather = new Weather(data);
      timeline?.setWeather(weather);
      if (labels) place();
    } catch (error) {
      console.warn(error); // carry on with what there is; the page says how old it is
    }
  };
  const first = refresh();
  await viewer.load((share) => { $('progress').value = share; });

  timeline = new Timeline({ input: $('when'), strip: $('strip'), clock: $('clock'), play: $('play'), live: $('live') }, viewer.sky.ephemeris);
  labels = new Labels($('labels'), viewer);
  const explorer = new Explorer(viewer, canvas);
  const preview = new WeatherPreview(viewer, explorer);
  const quality = new Quality(viewer);
  viewer.stand(start.x, -start.north, start.height, start.bearing, start.tilt);
  explorer.mode = start.height > 4 ? 'fly' : 'walk';

  const reach = { peak: 14000, village: 12000, place: 2500 };
  for (const p of viewer.places) labels.put(p.n, { name: p.n, detail: p.k === 'peak' ? `${p.z} m` : '', x: p.x, z: -p.y, lift: p.k === 'village' ? 40 : 14, reach: reach[p.k] });
  for (const p of SUMMITS) labels.put(p.n, { name: p.n, detail: `${p.z} m`, x: p.x, z: -p.y, lift: 30, reach: 60000 });

  // The scene at a moment, and the words for it.
  const show = () => {
    if (preview.scene) return preview.state;
    const ms = timeline.time;
    const date = timeline.date(ms);
    const state = weather.at(ms, viewer.sky.ephemeris.sun(date).altitude);
    viewer.time = date;
    viewer.pace = timeline.playing ? 40 : 1;
    viewer.setWeather(state);
    return state;
  };
  // Is there nothing to see from a point but the inside of a cloud?
  const clouded = (p, state) => state.cover > 0.7 && viewer.dem.at(p.x, -p.north) + p.height > state.base - 40;
  const report = (state) => {
    const live = timeline.at == null;
    const now = live && Date.now() - weather.last < STALE ? data.current : null;
    const { temp, humidity, wind_speed: speed } = now ?? state;
    const from = now ? now.wind_dir : compass(Math.atan2(-state.wind[0], state.wind[1]) * DEG);
    const label = now ? data.condition.label : state.label;
    say($('temp'), temp == null ? '' : `${Math.round(temp)}°`);
    say($('cond'), label ?? '');
    const air = [speed != null && (Math.round(speed) ? `${from ?? 'Wind'} ${Math.round(speed)} km/h` : 'Calm'), humidity != null && `${Math.round(humidity)}% humidity`];
    const rain = now ? now.precip_today > 0 && `${now.precip_today} mm today` : state.rain > 0.05 && `${state.rain.toFixed(1)} mm/h`;
    say($('detail'), [...air, rain].filter(Boolean).join(' · '));
    const ago = Math.max(0, Math.round((Date.now() - weather.last) / MINUTE));
    let source = state.observed ? 'Recorded at the station' : state.held ? 'The last reading, as there is no forecast' : 'Forecast';
    if (now) source = `Live from the station, ${ago < 1 ? 'just now' : `${ago} min ago`}`;
    else if ([temp, label, speed].every((v) => v == null)) source = live ? 'No live weather just now, so this is a fair day' : 'No weather on record for this time';
    else if (live) source = `Forecast. The station ${weather.last > 0 ? `went quiet at ${clock.format(weather.last)}` : 'has been quiet all day'}`;
    if (timeline.shift) source += `, under the Sun of ${season.about.split(',')[0]}`;
    say($('source').lastChild, source);
    $('source').classList.toggle('live', Boolean(now) && !timeline.shift);
  };
  const tell = (state) => {
    if (!preview.scene) report(state);
    labels.keepOff = panels.map((panel) => panel.getBoundingClientRect()).map((r) => [r.left, r.top, r.right, r.bottom]);
    const { position } = viewer.camera;
    say($('facing'), `Facing ${compass(viewer.yaw * DEG)}`);
    say($('height'), explorer.mode === 'walk' ? `${Math.round(position.y - viewer.clearance)} m above sea` : `${Math.round(viewer.clearance)} m up`);
    $('dial').lastElementChild.setAttribute('transform', `rotate(${(-viewer.yaw * DEG).toFixed(1)} 17 17)`);
  };

  // Getting about.
  const modes = () => ['walk', 'fly'].forEach((m) => press($(m), explorer.mode === m));
  modes();
  explorer.addEventListener('mode', modes);
  $('walk').addEventListener('click', () => explorer.mode !== 'walk' && explorer.land());
  $('fly').addEventListener('click', () => explorer.mode !== 'fly' && explorer.takeOff());
  $('tour').addEventListener('click', () => {
    if (explorer.stops) return explorer.leave();
    const state = show();
    explorer.tour(TOUR.filter((p) => !clouded(p, state)).map(view));
    press($('tour'), true);
  });
  explorer.addEventListener('leave', () => press($('tour'), false));
  explorer.addEventListener('stick', ({ detail }) => {
    const stick = $('stick');
    stick.hidden = !detail;
    if (!detail) return;
    stick.style.left = `${detail.x0}px`;
    stick.style.top = `${detail.y0}px`;
    stick.firstChild.style.transform = `translate(${32 * (detail.dx ?? 0)}px, ${32 * (detail.dy ?? 0)}px)`;
  });

  // Places, seasons, names, help and detail.
  let arrival = linked ? { view: [x, -north, height, bearing, tilt], mode: explorer.mode } : null;
  const current = () => cameraPlace(viewer, explorer.mode, arrival);
  const remember = (place) => {
    if (preview.scene) return; // keep the return view in the address
    const hash = address(place);
    if (hash !== location.hash) history.replaceState(null, '', hash);
  };
  secretPlace(current, (place) => {
    if (!preview.scene) arrival = place;
    explorer.jump(place.view, place.mode);
    remember(place);
  });
  opens($('open-places'), $('places'));
  choices($('place-list'), PLACES, (p) => {
    explorer.leave();
    explorer.glide(view(p));
    canvas.focus();
  });
  let season = SEASONS[0];
  opens($('open-seasons'), $('seasons'));
  choices($('season-list'), SEASONS, (s) => {
    season = s;
    press($('open-seasons'), Boolean(s.day));
    timeline.setSeason(s.day);
    viewer.setSeason(timeline.date(timeline.time));
  });
  $('names').addEventListener('click', () => {
    labels.shown = !labels.shown;
    press($('names'), labels.shown);
  });
  $('keys-touch').hidden = !touch;
  $('keys-mouse').hidden = touch;
  opens($('open-help'), $('help'));
  const tiers = [...$('detail-choice').children];
  const detail = () => tiers.forEach((b) => press(b, b.dataset.tier === quality.choice));
  tiers.forEach((b) => b.addEventListener('click', () => {
    quality.choose(b.dataset.tier);
    detail();
  }));

  await first;
  timeline.setWeather(weather);
  place();
  viewer.setSeason(timeline.time);
  setInterval(() => document.hidden || refresh(), REFRESH);
  document.addEventListener('visibilitychange', () => document.hidden || (Date.now() - asked > REFRESH && refresh()));
  const params = new URLSearchParams(location.search);
  if (params.has('still')) return; // captures draw their own frames

  // Draw behind the cover until the shaders are built and the nearest trees are in.
  $('progress').value = 0.85;
  if (!linked && clouded(START, show())) viewer.stand(LOW_START.x, -LOW_START.north, LOW_START.height, LOW_START.bearing, LOW_START.tilt);
  show();
  viewer.render(0);
  await viewer.sky.ready;
  await Promise.race([viewer.planted, new Promise((done) => setTimeout(done, 6000))]);
  $('progress').value = 1;
  quality.start();
  detail();

  // Test scenes temporarily replace the time strip. The real weather keeps
  // refreshing, but neither it nor the clock can change the comparison.
  const effect = () => {
    press($('weather-effect'), preview.enabled);
    say($('weather-effect'), `${preview.scene.name} · ${preview.enabled ? 'On' : 'Off'}`);
  };
  const testing = (active) => {
    $('timeline').hidden = active;
    $('weather-controls').hidden = !active;
    $('open-seasons').disabled = active;
    const url = new URL(location.href);
    if (active) url.searchParams.set('debug', preview.scene.id);
    else if (params.has('debug')) url.searchParams.set('debug', '');
    else url.searchParams.delete('debug');
    history.replaceState(null, '', url);
    canvas.focus();
  };
  const startPreview = (scene) => {
    preview.start(scene);
    testing(true);
    effect();
    say($('temp'), '');
    say($('cond'), scene.name);
    say($('detail'), scene.place);
    $('source').classList.remove('live');
    say($('source').lastChild, `Simulated · ${clock.format(viewer.time)}`);
  };
  const exitPreview = () => {
    if (!preview.scene) return;
    preview.stop();
    testing(false);
    const state = show();
    viewer.setSeason(viewer.time);
    report(state);
  };
  opens($('open-weather'), $('weather-tests'));
  choices($('weather-list'), WEATHER_SCENES.map((scene) => ({ ...scene, about: `${scene.place} · ${clock.format(Date.parse(scene.time))}` })), startPreview);
  $('weather-effect').addEventListener('click', () => { preview.toggle(); effect(); });
  $('weather-reset').addEventListener('click', () => preview.resetView());
  $('weather-exit').addEventListener('click', exitPreview);
  const draw = debugPanel(viewer, params.has('debug'), exitPreview);
  const requested = WEATHER_SCENES.find((scene) => scene.id === params.get('debug'));
  if (requested) startPreview(requested);
  let last = performance.now();
  let told = 0;
  const loop = (now) => {
    requestAnimationFrame(loop);
    const dt = Math.min(0.1, (now - last) / 1000);
    last = now;
    if (!preview.scene) timeline.tick(dt);
    explorer.update(dt);
    const state = show();
    draw(now, dt);
    labels.update(!preview.scene);
    quality.watch(dt);
    if (now - told < 100) return;
    told = now;
    tell(state);
  };
  requestAnimationFrame(loop);
  setTimeout(() => cover.classList.add('done'), 400); // let the eye settle first

  setInterval(() => remember(current()), 1500);
  addEventListener('hashchange', () => location.reload()); // a link to another view, opened here
}

const painting = $('painting');
painting.addEventListener('load', () => painting.classList.add('loaded'));
painting.src = `/weather-image?format=jpg&w=1024${innerHeight > innerWidth ? '&shape=portrait' : ''}`;
await boot(); // index.html hears of any failure
