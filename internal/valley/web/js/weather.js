// Turns /api/valley into what the weather looks like at any moment from a day
// ago to two days ahead: cloud, rain, fog, haze, wind and wet ground.
//
// Readings from the station come first. The forecast takes over past the last
// reading, and supplies cloud cover whenever the station's light sensor cannot.
import { clamp, lerp, smoothstep } from './maths.js';

const MINUTE = 60e3;
const HOUR = 60 * MINUTE;
const COMPASS = ['N', 'NNE', 'NE', 'ENE', 'E', 'ESE', 'SE', 'SSE', 'S', 'SSW', 'SW', 'WSW', 'W', 'WNW', 'NW', 'NNW'];
const GROUND = 382; // metres above the sea at the station
const RAINING = 0.05; // mm/h
export const STALE = 60 * MINUTE; // when the site stops calling a reading current

// Share of clear-sky light under full cloud, as in Viewer.cloudLight.
export const OVERCAST = 0.26;

// A series of [time, value] pairs in order: at() joins them with straight lines,
// and is undefined further than reach from any of them.
class Track {
  constructor(points, reach) {
    this.points = points.filter(([, v]) => v != null && !Number.isNaN(v));
    this.reach = reach;
  }

  at(ms) {
    const { points: p, reach } = this;
    let lo = 0;
    let hi = p.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (p[mid][0] <= ms) lo = mid + 1;
      else hi = mid;
    }
    const a = p[lo - 1];
    const b = p[lo];
    const nearA = a && ms - a[0] <= reach;
    const nearB = b && b[0] - ms <= reach;
    if (a && b && b[0] - a[0] <= 2 * reach) return lerp(a[1], b[1], (ms - a[0]) / (b[0] - a[0]));
    if (nearA && (!nearB || ms - a[0] < b[0] - ms)) return a[1];
    return nearB ? b[1] : undefined;
  }
}

// Metres a second towards east and south, from a speed in km/h and where it blows from.
function windVector(speed, from) {
  const k = COMPASS.indexOf(from);
  if (speed == null || (k < 0 && speed > 0)) return [null, null];
  const angle = (k * Math.PI) / 8;
  return [(-Math.sin(angle) * speed) / 3.6, (Math.cos(angle) * speed) / 3.6];
}

export class Weather {
  constructor(data) {
    const readings = data.readings.map((r) => ({ ...r, ms: Date.parse(r.time) }));
    const hours = data.hours.map((h) => ({ ...h, ms: Date.parse(h.time) }));
    const past = data.past.map((h) => ({ ...h, ms: Date.parse(h.time) }));
    const track = (rows, value, reach) => new Track(rows.map((r) => [r.ms, value(r)]), reach);
    this.last = readings.length ? readings[readings.length - 1].ms : -Infinity;
    this.end = hours.length ? hours[hours.length - 1].ms : this.last;
    this.haze = data.air_quality?.pm25 ?? 5; // µg/m³; country air when nobody is measuring
    this.inversion = data.inversion?.active ? data.inversion.strength : 0;

    const seen = {};
    const due = {};
    for (const key of ['temp', 'dewpoint', 'wind_gust']) {
      seen[key] = track(readings, (r) => r[key], 40 * MINUTE);
      due[key] = track(hours, (h) => h[key], HOUR);
    }
    [0, 1].forEach((k) => {
      seen[`wind${k}`] = track(readings, (r) => windVector(r.wind_speed, r.wind_dir)[k], 40 * MINUTE);
      due[`wind${k}`] = track(hours, (h) => windVector(h.wind_speed, h.wind_dir)[k], HOUR);
    });
    // The gauge tips in steps, so spread each half hour's rain evenly over it.
    const total = track(readings, (r) => r.rain_total, 20 * MINUTE);
    seen.rain = track(readings, (r) => {
      const before = total.at(r.ms - 30 * MINUTE);
      return Math.max(r.rain_rate ?? 0, before == null || r.rain_total == null || r.rain_total < before ? 0 : 2 * (r.rain_total - before));
    }, 40 * MINUTE);
    // From the last reading on, rain or no rain is the site's call.
    if (Date.now() - this.last < STALE) seen.rain.points.push([this.last + 1, data.rain_rate]);
    // A trace spread over three hours is a passing shower somewhere, not drizzle all day.
    due.rain = track(hours, (h) => {
      const rate = (h.precip_max ?? 0) / (h.precip_window_hours || 1);
      return rate < 0.12 || (h.precip_chance ?? 100) < 30 ? 0 : rate;
    }, HOUR);
    this.cover = track([...past.filter((h) => !hours.length || h.ms < hours[0].ms), ...hours], (h) => h.cloud_cover / 100, 2 * HOUR);
    this.seen = seen;
    this.due = due;
    this.lights = readings.filter((r) => r.sun != null);
    // Ten minutes apart from the last reading on, or rain due in an hour would wet the ground now.
    const ahead = hours.flatMap((h) => [0, 10, 20, 30, 40, 50].map((m) => h.ms + m * MINUTE));
    this.damp = this.soak([...readings.map((r) => r.ms), ...ahead.filter((ms) => ms > this.last)]);
  }

  // How wet the ground is through time: 1 mm soaks it, and it dries in hours.
  soak(times) {
    let wet = 0;
    return new Track(times.map((ms, i) => {
      const passed = i ? (ms - times[i - 1]) / HOUR : 0;
      wet = clamp(wet + this.value('rain', ms, 0) * passed);
      const hour = new Date(ms + 10 * HOUR).getUTCHours();
      const day = hour >= 8 && hour < 18;
      if (this.value('rain', ms, 0) < RAINING) wet *= Math.exp(-passed / (day ? 1 + 2.5 * this.sky(ms).cover : 6));
      return [ms, wet];
    }), 2 * HOUR);
  }

  // Readings hold until now, then ease into the forecast by the time the last one
  // is stale. Where there is no forecast, that one serves until then.
  value(key, ms, otherwise) {
    const now = Date.now();
    const end = this.last + STALE;
    const was = ms < end ? this.seen[key].at(Math.min(ms, this.last + 1)) : null;
    const will = this.due[key].at(ms);
    if (was == null || will == null) return was ?? will ?? otherwise;
    return lerp(was, will, smoothstep(now < end ? Math.max(now, this.last) : this.last, end, ms));
  }

  // Cloud over the valley. The station's light sensor says how much of the last
  // hour the Sun was out, and how dark it was when it was not.
  sky(ms) {
    const model = this.cover.at(ms) ?? 0.4;
    let out = 0;
    let dim = 0;
    let shade = 0;
    let total = 0;
    for (const r of this.lights) {
      const w = 1 - Math.abs(r.ms - ms) / (35 * MINUTE);
      if (w <= 0) continue;
      const sunny = smoothstep(0.42, 0.7, r.sun);
      out += w * sunny;
      dim += w * (1 - sunny) * r.sun;
      shade += w * (1 - sunny);
      total += w;
    }
    const trust = total ? smoothstep(0, 1, total) : 0;
    const hidden = total ? 1 - out / total : model;
    // The Sun crosses only one line of sky, so let the model speak for the rest.
    const partly = hidden > 0.03 && hidden < 0.97 ? 0.3 : 0.1;
    const cover = lerp(model, lerp(hidden, model, partly), trust);
    const dark = shade > 0.2 ? (1 - dim / shade / OVERCAST) / 0.72 : null;
    // Cloud the model has but the Sun shone through is thin and high.
    return { cover: clamp(cover), dark, trust, veil: clamp((model - hidden) * trust + 0.12 * model) };
  }

  // The weather at an instant, with the Sun at a height in degrees.
  at(ms, sunAltitude) {
    const temp = this.value('temp', ms);
    const dewpoint = this.value('dewpoint', ms);
    const spread = Math.max(0, (temp ?? 15) - (dewpoint ?? (temp ?? 15) - 6));
    const wind = [this.value('wind0', ms, 0.7), this.value('wind1', ms, 0.7)];
    const speed = Math.hypot(...wind);
    const gust = Math.max(speed, this.value('wind_gust', ms, speed * 5.4) / 3.6);
    const rain = this.value('rain', ms, 0);
    const { cover: open, dark, trust, veil } = this.sky(ms);
    const falling = rain > RAINING;
    const cover = Math.max(open, 0.92 * smoothstep(RAINING, 0.4, rain));
    const wet = Math.max(0.6 * smoothstep(RAINING, 0.4, rain), this.damp.at(ms) ?? 0);

    const day = smoothstep(-2, 14, sunAltitude);
    const forecastDark = 0.2 * cover ** 3 + 0.8 * (1 - Math.exp(-rain / 2.5));
    const gloom = clamp(dark == null ? forecastDark : lerp(forecastDark, dark, trust), -0.5, 1);
    // By day air rising off the valley condenses at the height its dewpoint
    // sets. At night cold air pools below, and says nothing about the cloud.
    const rising = clamp(125 * spread, 320, 3200);
    const settled = falling ? Math.min(rising, 700) : Math.max(rising, 1100);
    const heap = day * (1 - smoothstep(0.55, 0.92, cover));

    // Fog wants still, saturated air under a low Sun.
    const calm = 1 - smoothstep(1.2, 3, speed);
    const low = 1 - smoothstep(7, 20, sunAltitude);
    const past = ms <= this.last + 30 * MINUTE;
    const fog = falling ? 0 : (past ? 1 : 0.5) * smoothstep(1.3, 0.3, spread) * calm * low * (1 - 0.5 * smoothstep(0.8, 1, cover));
    // After rain, scraps of cloud hang on the wet hills.
    const scud = 0.2 * smoothstep(0.35, 0.8, wet) * smoothstep(3, 1, spread) * (1 - smoothstep(1, 4, rain));
    const humidity = 100 * Math.exp((17.62 * ((temp ?? 15) - spread)) / (243.12 + (temp ?? 15) - spread) - (17.62 * (temp ?? 15)) / (243.12 + (temp ?? 15)));
    // Smoke and dust swell as the air gets damp.
    const swell = ((1 - Math.min(humidity / 100, 0.96)) / 0.6) ** -0.45;
    const read = ms < this.last + STALE && this.seen.rain.at(Math.min(ms, this.last + 1)) != null; // every reading gives a rate

    return {
      rain, cover, gloom, wet, wind, speed, gust,
      observed: read && past,
      held: read && this.due.rain.at(ms) == null, // on the last reading, for want of a forecast
      base: GROUND + lerp(settled, falling ? Math.min(rising, 900) : rising, day),
      thick: 420 + 420 * heap + 900 * clamp(gloom) * (1 - heap),
      day, heap,
      density: 0.028 + 0.012 * clamp(gloom),
      high: Math.min(1, veil),
      fog: 0.007 * Math.max(fog, scud),
      creekMist: fog, // the shallow layer over water needs calm, saturated air even when there is scud
      fogDepth: fog >= scud ? 45 + 10 * Math.min(this.inversion, 7) : 170,
      fogTop: fog >= scud ? 620 : 900,
      haze: clamp(0.92 * this.haze * swell, 2, 160),
      // In words and numbers, only what the data give: the scene has to assume the rest.
      temp,
      humidity: temp == null || dewpoint == null ? null : humidity,
      wind_speed: this.value('wind0', ms) == null ? null : 3.6 * speed,
      label: fog > 0.3 ? 'Valley Fog' : falling || trust || this.cover.at(ms) != null ? describe(rain, cover) : null,
    };
  }
}

// Both practice flights use the ordinary weather and moving gust field.
// Only the station reading and time are fixed, never the motion of a wing.
export function practiceWeather(ephemeris, gusty = false) {
  const time = '2026-12-27T14:00:00+11:00';
  const ms = Date.parse(time);
  const wind = gusty ? { wind_speed: 36, wind_gust: 63, wind_dir: 'NW' } : { wind_speed: 5, wind_dir: 'N' };
  const state = new Weather({
    readings: [{ time, temp: 24, dewpoint: 13, ...wind, rain_rate: 0 }],
    past: [], hours: [{ time, cloud_cover: 22 }], rain_rate: 0,
  }).at(ms, ephemeris.sun(ms).altitude);
  return { ...state, practice: true, time: ms, name: gusty ? 'Gusty practice' : 'Sunny practice' };
}

// The words internal/forecast/now.go uses, by the same thresholds.
function describe(rain, cover) {
  if (rain >= 7.6) return 'Heavy Rain';
  if (rain >= 2.5) return 'Raining';
  if (rain > RAINING) return 'Light Rain';
  if (cover >= 0.7) return 'Mostly Cloudy';
  return cover >= 0.3 ? 'Partly Cloudy' : 'Clear';
}

// Leaves on the valley's elms, chestnuts and poplars through the year: how full
// they are, how far they have turned, and how new. They peak in colour around
// Anzac Day.
export function season(ms) {
  const d = new Date(ms + 10 * HOUR);
  const day = (Date.UTC(2001, d.getUTCMonth(), d.getUTCDate()) - Date.UTC(2001, 0, 0)) / (24 * HOUR);
  const full = day > 200 ? smoothstep(255, 300, day) : 1 - smoothstep(122, 158, day);
  const turned = day > 200 ? 0 : smoothstep(85, 116, day);
  const fresh = smoothstep(255, 275, day) * (1 - smoothstep(300, 345, day));
  return [full, turned, fresh];
}
