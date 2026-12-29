// Boots the valley, ties the page to it and runs the frame loop.
import { Viewer } from './viewer.js';
import { Explorer } from './explore.js';
import { TRIM } from './paraglider.js';
import { LandingPractice } from './landing-practice.js';
import { LiftGuide } from './guidance.js';
import { Soaring } from './soaring.js';
import { Vario } from './vario.js';
import { practiceWeather, STALE, Weather } from './weather.js';
import { Timeline } from './timeline.js';
import { Labels } from './labels.js';
import { Quality } from './quality.js';
import { FrameStats, WEATHER_SCENES, WeatherPreview } from './debug.js';
import { LOW_START, PLACES, SEASONS, START, SUMMITS, TOUR, view } from './places.js';
import { address, cameraPlace, parseAddress, placeActions } from './saved-place.js';
import { ValleySound } from './sound.js';
import { soundPanel } from './sound-panel.js';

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
const panels = [...document.querySelectorAll('.now, .top > *, .deck > *, #instruments')];

// A dialog that also closes on a click beside it.
function opens(button, dialog) {
  button.addEventListener('click', () => dialog.showModal());
  dialog.addEventListener('click', (e) => e.target === dialog && dialog.close());
}

function setupHelp(explorer, touch) {
  const help = $('help');
  for (const list of help.querySelectorAll(touch ? '[data-mouse]' : '[data-touch]')) list.hidden = true;
  const answers = help.querySelectorAll('details');
  for (const answer of answers) {
    answer.addEventListener('toggle', () => {
      if (answer.open) answer.scrollIntoView({ block: 'nearest' });
    });
  }
  const tabs = [...help.querySelectorAll('[role="tab"]')];
  const select = (tab) => {
    for (const t of tabs) {
      const active = t === tab;
      t.setAttribute('aria-selected', active);
      t.tabIndex = active ? 0 : -1;
      const panel = $(t.getAttribute('aria-controls'));
      panel.hidden = !active;
      if (active) panel.scrollTop = 0;
    }
    tab.focus();
  };
  for (const [i, tab] of tabs.entries()) {
    tab.addEventListener('click', () => select(tab));
    tab.addEventListener('keydown', (e) => {
      const next = { ArrowLeft: i - 1, ArrowRight: i + 1, Home: 0, End: tabs.length - 1 }[e.key];
      if (next == null) return;
      e.preventDefault();
      select(tabs[(next + tabs.length) % tabs.length]);
    });
  }
  opens($('open-help'), help);
  $('open-help').addEventListener('click', () => {
    for (const answer of answers) answer.open = false;
    select(explorer.pilot ? $('glide-tab') : $('explore-tab'));
  });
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
  const act = placeActions({ dialog: $('places'), save, remove, go, status }, current, visit);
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
  reset();
  document.addEventListener('visibilitychange', reset);
  addEventListener('keydown', (e) => {
    if (e.code !== 'KeyF' || e.repeat || e.ctrlKey || e.metaKey || e.altKey || e.target.closest?.('dialog[open]')) return;
    fps.hidden = !fps.hidden;
    if (fps.hidden) onHide();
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
  const manifest = JSON.parse($('manifest').textContent); // model/manifest.json, with the address of each file
  const viewer = new Viewer(canvas, manifest, touch);
  window.valley = viewer; // for the console and for automated captures
  canvas.addEventListener('webglcontextlost', () => fail('The drawing stopped. Reload the page to carry on.'));
  // Browsers keep a page you leave, and all its graphics memory, for the back
  // button. This one holds too much for that, so it lets go and starts afresh.
  addEventListener('pagehide', () => viewer.renderer.forceContextLoss());
  addEventListener('pageshow', (e) => e.persisted && location.reload());

  // The address holds the view, so a reload or a shared link comes back to it.
  const linked = parseAddress(location.hash);
  const start = linked?.view ?? [START.x, -START.north, START.height, START.bearing, START.tilt];
  viewer.camera.position.set(start[0], 0, start[1]); // trees nearest here arrive first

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
  const quality = new Quality(viewer);
  quality.measureRefresh();
  await viewer.load((share) => { $('progress').value = share; });
  const sound = new ValleySound(viewer);
  document.addEventListener('visibilitychange', () => sound.visibility(document.hidden));
  addEventListener('pagehide', () => sound.disable());

  timeline = new Timeline({ input: $('when'), strip: $('strip'), clock: $('clock'), play: $('play'), live: $('live') }, viewer.sky.ephemeris);
  labels = new Labels($('labels'), viewer);
  const explorer = new Explorer(viewer, canvas);
  const preview = new WeatherPreview(viewer, explorer);
  addEventListener('resize', () => preview.resize());
  const soaring = new Soaring(explorer);
  const vario = new Vario();
  let varioEnabled = false;
  viewer.stand(...start);
  explorer.mode = linked?.mode ?? 'fly';

  const reach = { peak: 14000, village: 12000, place: 2500 };
  for (const p of viewer.places) labels.put(p.n, { name: p.n, detail: p.k === 'peak' ? `${p.z} m` : '', x: p.x, z: -p.y, lift: p.k === 'village' ? 40 : 14, reach: reach[p.k] });
  for (const p of SUMMITS) labels.put(p.n, { name: p.n, detail: `${p.z} m`, x: p.x, z: -p.y, lift: 30, reach: 60000 });

  // Practice borrows the sky, leaving the visitor's time strip intact.
  let practice = null, landing = null;
  const practiceControls = () => {
    const on = Boolean(practice);
    const label = landing ? (landing.pilot.result ? 'Continue' : 'Exit') : on ? 'Valley weather' : 'Sunny practice';
    const button = $('practice');
    button.hidden = !explorer.pilot && !landing;
    press(button, on);
    say(button.lastElementChild, label);
    button.title = label;
    button.setAttribute('aria-label', label);
    $('landing').hidden = !landing && (!explorer.pilot || on);
    $('landing').title = landing ? 'Try again (R)' : 'Landing practice';
    $('landing').setAttribute('aria-label', landing ? 'Try again' : 'Landing practice');
    $('lesson').hidden = !landing;
    $('timeline').classList.toggle('landing', Boolean(landing));
  };
  const setPractice = (weather) => {
    if (practice === weather) return;
    if (!weather && landing) {
      landing.close();
      landing = null;
    }
    practice = weather;
    const on = Boolean(practice);
    soaring.resetAir();
    explorer.guide = on && !landing ? new LiftGuide() : null;
    $('follow-lift').hidden = true;
    $('practice-time').hidden = !on;
    $('practice-time').classList.remove('flare');
    $('play').hidden = $('clock').hidden = $('strip').parentElement.hidden = on;
    $('live').hidden = on || timeline.at == null;
    $('open-seasons').disabled = on || Boolean(preview.scene);
    viewer.setSeason(practice?.time ?? timeline.date(timeline.time));
    viewer.post.reset = true;
    practiceControls();
  };
  const beginLanding = () => {
    const next = landing ?? new LandingPractice(explorer);
    // A restart passes through Fly. Keep the lesson while the old pilot leaves.
    landing = null;
    next.start($('lesson').selectedIndex);
    landing = next;
    setPractice(next.weather);
    canvas.focus();
  };
  $('landing').addEventListener('click', beginLanding);
  // Keep the select's arrows and space bar out of the flight controls.
  $('lesson').addEventListener('keydown', e => e.stopPropagation());
  $('lesson').addEventListener('change', beginLanding);
  $('practice').addEventListener('click', () => {
    setPractice(practice ? null : practiceWeather(viewer.sky.ephemeris));
    canvas.focus();
  });
  $('follow-lift').addEventListener('click', () => {
    const { guide } = explorer;
    if (guide?.source) guide.following = !guide.following;
    canvas.focus();
  });

  const guideLift = (p, guide) => {
    const { source, following, distance, error, circling } = guide;
    const button = $('follow-lift');
    const folded = Math.max(p.frontFold, p.leftFold, p.rightFold);
    const upset = p.stall > 0.15 || folded > 0.12;
    button.hidden = !source || p.running || (upset && !following);
    press(button, following);
    say(button, following ? 'Take over' : 'Follow lift');
    const spiral = !following && p.spiral > 0.1;
    const guiding = source && !p.running && !spiral && !upset;
    const arrow = $('lift-arrow');
    arrow.toggleAttribute('hidden', !guiding);
    arrow.classList.toggle('circle', circling);
    arrow.style.transform = circling || !source ? '' : `rotate(${error}rad)`;
    if (!guiding) {
      say($('lift-detail'), practice.name);
      if (p.running) {
        say($('lift-action'), p.result ? 'Wing settling' : 'Running downhill');
        return;
      }
      if (p.fallSpeed) return say($('lift-action'), 'Inflating');
      if (p.stall > 0.15) return say($('lift-action'), explorer.controls().ahead < -0.8 ? 'Wing stalling' : 'Wing refilling');
      if (folded > 0.12) {
        const tip = p.leftFold > p.rightFold ? 'Left tip folded' : 'Right tip folded';
        return say($('lift-action'), p.frontFold === folded ? 'Frontal collapse' : tip);
      }
      say($('lift-action'), spiral ? 'Ease out of turn' : explorer.launch ? 'Launching' : 'No thermal in reach');
      return;
    }
    const gain = circling ? Math.round(p.y - guide.entry) : 0;
    const degrees = Math.round(Math.abs(error) * DEG);
    const turn = degrees < 4 ? 'Straight ahead' : `${error < 0 ? 'Left' : 'Right'} ${degrees}°`;
    let action = circling ? (following ? 'Circling' : 'Gentle right') : turn;
    const { ahead } = explorer.controls();
    if (ahead > 0.5 && p.speed > TRIM + 2) action = 'Ease off speed';
    if (ahead < -0.5 && p.speed < TRIM - 2) action = 'Release brakes';
    say($('lift-action'), action);
    say($('lift-detail'), gain > 0 ? `+${gain} m gained` : `Thermal · ${Math.round(distance)} m`);
  };

  // The scene at a moment, and the words for it.
  const show = () => {
    if (preview.scene) return preview.state;
    const ms = timeline.time;
    const date = timeline.date(ms);
    const state = practice ?? weather.at(ms, viewer.sky.ephemeris.sun(date).altitude);
    // The hourly forecast supplies rain but doesn't report thunder.
    state.storm = !practice && timeline.at == null && ms - weather.last < STALE && data?.condition?.base === 'storm';
    viewer.time = practice?.time ?? date;
    viewer.pace = !practice && timeline.playing ? 40 : 1;
    viewer.setWeather(state);
    return state;
  };
  // Is there nothing to see from a point but the inside of a cloud?
  const clouded = (p, state) => state.cover > 0.7 && viewer.dem.at(p.x, -p.north) + p.height > state.base - 40;
  const report = (state) => {
    const live = !practice && timeline.at == null;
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
    if (practice) source = practice.name + ' · 2 pm · Simulated weather';
    else if (timeline.shift) source += `, under the Sun of ${season.about.split(',')[0]}`;
    say($('source').lastChild, source);
    $('source').classList.toggle('live', Boolean(now) && !timeline.shift);
  };
  const guideLanding = () => {
    const { action, detail, error, flare } = landing.cue(touch);
    say($('lift-detail'), detail);
    say($('lift-action'), action);
    $('practice-time').classList.toggle('flare', Boolean(flare));
    const arrow = $('lift-arrow');
    arrow.toggleAttribute('hidden', error == null);
    arrow.classList.remove('circle');
    arrow.style.transform = error == null ? '' : 'rotate(' + error + 'rad)';
  };
  const tell = (state) => {
    if (!preview.scene) report(state);
    labels.keepOff = panels.map((panel) => panel.getBoundingClientRect()).map((r) => [r.left, r.top, r.right, r.bottom]);
    const wing = explorer.glideView?.labelBox();
    if (wing) labels.keepOff.push(wing);
    const { position } = viewer.camera;
    say($('facing'), `Facing ${compass(viewer.yaw * DEG)}`);
    const p = explorer.pilot;
    if (p?.running) say($('height'), p.result ? 'Landed' : p.inflation < 1 ? 'Inflating' : 'Running');
    else say($('height'), explorer.mode === 'walk' ? `${Math.round(position.y - viewer.clearance)} m above sea` : `${Math.round(p?.height ?? viewer.clearance)} m up`);
    if (p) {
      if (explorer.guide) guideLift(p, explorer.guide);
      say($('airspeed').previousElementSibling, p.result ? 'Ground' : 'Airspeed');
      say($('airspeed'), `${Math.round(p.speed * 3.6)} km/h`);
      say($('climb'), `${p.climb > 0 ? '+' : ''}${p.climb.toFixed(1)} m/s`);
      $('climb').classList.toggle('rising', p.climb > 0);
      const [east, south] = p.wind ?? state.wind;
      const speed = Math.round(Math.hypot(east, south) * 3.6);
      const flow = Math.atan2(east, -south);
      $('wind-arrow').style.display = speed ? '' : 'none';
      $('wind-arrow').style.transform = `rotate(${flow - p.heading}rad)`;
      say($('wind-speed'), speed ? `${speed} km/h` : 'Calm');
      $('wind').title = speed ? `Wind blowing towards ${compass(flow * DEG)}` : 'Calm';
    }
    $('dial').lastElementChild.setAttribute('transform', `rotate(${(-viewer.yaw * DEG).toFixed(1)} 17 17)`);
  };

  // Getting about.
  const controls = canvas.getAttribute('aria-label');
  let previousMode = explorer.mode;
  const modes = () => {
    const gliding = explorer.mode === 'glide';
    // Clipping a tree or building passes through Fly on the way to Walk.
    // Keep the result for that descent, then leave practice on departure.
    const result = landing?.pilot.result;
    const collision = previousMode === 'glide' && (result === 'trees' || result === 'building');
    previousMode = explorer.mode;
    if (!collision && !(result && explorer.mode === 'walk')) setPractice(null);
    for (const m of ['walk', 'fly', 'glide']) press($(m), explorer.mode === m);
    $('instruments').hidden = !gliding;
    practiceControls();
    canvas.setAttribute('aria-label', gliding ? 'Gliding. Drag or use A and D to turn gently, W for half speed bar and S for light braking. Hold Shift for hard turns, full speed bar or full brakes. Use Shift and S to flare on landing. V switches views. M toggles valley sounds. Esc returns to Fly.' : controls);
    if (!gliding) vario.silence();
  };
  modes();
  explorer.addEventListener('mode', modes);
  $('walk').addEventListener('click', () => {
    if (explorer.mode !== 'walk') explorer.land();
    canvas.focus();
  });
  $('fly').addEventListener('click', () => explorer.mode !== 'fly' && explorer.takeOff());
  $('glide').addEventListener('click', () => {
    explorer.startGlide();
    canvas.focus();
  });
  const viewButton = $('camera');
  viewButton.addEventListener('click', () => {
    explorer.switchView();
    const { firstPerson } = explorer.glideView;
    press(viewButton, firstPerson);
    viewButton.title = firstPerson ? 'Switch to chase view (V)' : 'Switch to pilot view (V)';
    canvas.focus();
  });
  addEventListener('keydown', (e) => {
    if (e.repeat || e.ctrlKey || e.metaKey || e.altKey || e.target.closest?.('dialog[open]')) return;
    if (landing && e.code === 'KeyR') return beginLanding();
    if (!explorer.pilot) return;
    if (e.code === 'KeyV') viewButton.click();
    if (e.code === 'Escape') explorer.takeOff();
  });
  const beeps = $('vario');
  beeps.addEventListener('click', async () => {
    try {
      if (!varioEnabled) await vario.enable();
      else vario.silence();
      varioEnabled = !varioEnabled;
      press(beeps, varioEnabled);
      beeps.title = varioEnabled ? 'Mute lift and sink beeps' : 'Enable lift and sink beeps';
    } catch (error) {
      console.warn('Audio variometer unavailable', error);
      beeps.title = 'Audio unavailable in this browser';
      beeps.disabled = true;
    }
  });
  addEventListener('blur', () => vario.silence());
  $('tour').addEventListener('click', () => {
    if (explorer.stops) return explorer.leave();
    if (explorer.pilot) explorer.takeOff();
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
  let arrival = linked;
  // Reopen a saved airborne view hovering, with no controls held.
  const current = () => cameraPlace(viewer, explorer.pilot ? 'fly' : explorer.mode, arrival);
  const remember = (place) => {
    if (preview.scene) return;
    const hash = address(place);
    if (hash !== location.hash) history.replaceState(null, '', hash);
  };
  secretPlace(current, (place) => {
    if (!preview.scene) arrival = place;
    explorer.jump(place.view, place.mode);
    remember(place);
    canvas.focus();
  });
  opens($('open-places'), $('places'));
  choices($('place-list'), PLACES, (p) => {
    explorer.leave();
    explorer.goTo(view(p));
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
  setupHelp(explorer, touch);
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
  viewer.post.reset = true; // The warm-up frame predates the first sky reading and nearby trees.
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
    if (explorer.pilot) explorer.takeOff();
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
  else if (params.has('paraglide')) {
    // One-shot compatibility with links to the original simulator.
    const url = new URL(location.href);
    url.searchParams.delete('paraglide');
    history.replaceState(null, '', url);
    const flight = params.get('paraglide');
    if (flight === 'landing') beginLanding();
    else {
      explorer.startGlide();
      if (flight === 'practice' || flight === 'gusts') setPractice(practiceWeather(viewer.sky.ephemeris, flight === 'gusts'));
    }
  }
  let last = performance.now();
  let told = 0;
  const loop = (now) => {
    requestAnimationFrame(loop);
    const dt = Math.min(0.1, (now - last) / 1000);
    last = now;
    if (!preview.scene && !practice) {
      // Check for a scrub before playback advances the clock. At 15 FPS
      // a single ordinary frame plays through 96 seconds of weather.
      if (Math.abs(timeline.date(timeline.time) - viewer.time) > MINUTE) soaring.resetAir();
      timeline.tick(dt);
    }
    const state = show();
    const paused = explorer.pilot && (document.hidden || document.querySelector('dialog[open]'));
    if (paused && !landing) explorer.pilot.resetAir();
    const sun = viewer.sky.ephemeris.sun(viewer.time);
    viewer.thermals.update(dt, state, sun.dir, viewer.air, viewer.time);
    const drill = landing && explorer.pilot;
    const air = { ...state, thermals: viewer.thermals, gusts: drill ? landing.gusts : viewer.blow(dt) };
    if (!paused) {
      if (drill) landing.advance(dt);
      else explorer.update(dt, air);
    }
    if (varioEnabled && explorer.pilot && !paused && document.hasFocus()) vario.update(explorer.pilot.climb);
    soaring.update(dt, air, viewer.time);
    viewer.wildlife.update(dt, sun, state, explorer.calm.matches);
    draw(now, dt);
    sound.update(now, state, explorer, soaring.pilots);
    labels.update(!preview.scene && !practice);
    quality.watch(dt);
    // A flare lasts only a fraction of a second. Show the cue on that frame.
    if (landing && (now - told >= 100 || explorer.pilot?.height < 5)) guideLanding();
    if (now - told < 100) return;
    told = now;
    tell(state);
  };
  requestAnimationFrame(loop);
  setTimeout(() => {
    cover.classList.add('done');
    soundPanel(sound);
  }, 400); // let the eye settle first

  setInterval(() => remember(current()), 1500);
  addEventListener('hashchange', () => location.reload()); // a link to another view, opened here
}

const painting = $('painting');
painting.addEventListener('load', () => painting.classList.add('loaded'));
painting.src = `/weather-image?format=jpg&w=1024${innerHeight > innerWidth ? '&shape=portrait' : ''}`;
await boot(); // index.html hears of any failure
