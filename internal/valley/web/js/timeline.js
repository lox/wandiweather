// The time control: a strip from a day ago to two days ahead, painted with the
// daylight, cloud, rain and temperature the scene will show, and a slider on it.
import { clamp, lerp } from './maths.js';

const MINUTE = 60e3;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
const PLAY = 0.4 * HOUR; // time that passes in a second of playing

const ZONE = { timeZone: 'Australia/Melbourne' };
const format = (options) => new Intl.DateTimeFormat('en-AU', { ...ZONE, ...options });
const CLOCK = format({ hour: 'numeric', minute: '2-digit' });
const LONG = format({ weekday: 'long', hour: 'numeric', minute: '2-digit' });
const WEEKDAY = format({ weekday: 'short' });
const HOUR24 = format({ hour: '2-digit', hourCycle: 'h23' });

// Sky colour by the height of the Sun in degrees.
const SKY = [
  [-18, 10, 15, 32], [-9, 24, 34, 76], [-3.5, 88, 78, 124], [0.5, 226, 146, 100],
  [6, 158, 186, 214], [20, 98, 158, 220], [75, 72, 140, 214],
];

const offset = (ms) => Date.parse(`${new Date(ms).toLocaleString('en-US', { ...ZONE, hourCycle: 'h23' })} UTC`) - 1000 * Math.floor(ms / 1000);

function skyColour(altitude, cover) {
  let k = 0;
  while (k < SKY.length - 2 && SKY[k + 1][0] < altitude) k++;
  const [a, b] = [SKY[k], SKY[k + 1]];
  const t = clamp((altitude - a[0]) / (b[0] - a[0]));
  const rgb = [1, 2, 3].map((i) => lerp(a[i], b[i], t));
  const grey = 0.86 * (0.25 * rgb[0] + 0.6 * rgb[1] + 0.15 * rgb[2]);
  return rgb.map((c) => Math.round(lerp(c, grey, 0.88 * cover)));
}

export class Timeline {
  constructor({ input, strip, clock, play, live }, ephemeris) {
    Object.assign(this, { input, strip, clock, play, live, ephemeris });
    this.at = null; // null while following the clock
    this.playing = false;
    this.shift = 0; // whole days from today to the date whose Sun and leaves are shown
    input.addEventListener('input', () => {
      const ms = Number(input.value);
      this.setPlaying(false);
      this.at = Math.abs(ms - Date.now()) < 8 * MINUTE ? null : ms;
    });
    play.addEventListener('click', () => this.setPlaying(!this.playing));
    live.addEventListener('click', () => {
      this.setPlaying(false);
      this.at = null;
      input.focus();
    });
    new ResizeObserver(() => this.paint()).observe(strip);
  }

  // The moment whose weather is shown.
  get time() {
    return this.at ?? Date.now();
  }

  // The moment whose Sun, stars and leaves go with it: the same time by the
  // clock, on the date of the chosen season.
  date(ms) {
    if (!this.shift) return ms;
    const then = ms + this.shift * DAY;
    return then + offset(ms) - offset(then);
  }

  setWeather(weather) {
    this.weather = weather;
    this.paint();
  }

  // Shows the Sun and leaves of a day such as [4, 25], or of today.
  setSeason(day) {
    this.shift = 0;
    if (day) {
      const [m, d] = new Date().toLocaleDateString('en-US', ZONE).split('/').map(Number);
      const from = (a, b) => (Date.UTC(2001, a - 1, b) - Date.UTC(2001, 0, 1)) / DAY;
      const days = from(...day) - from(m, d);
      this.shift = days > 183 ? days - 365 : days < -182 ? days + 365 : days;
    }
    this.paint();
  }

  setPlaying(playing) {
    // Playing on from the end starts again at the present.
    if (playing && this.time > this.end - HOUR) this.at = null;
    this.playing = playing;
    this.play.setAttribute('aria-pressed', playing);
  }

  tick(dt) {
    if (this.playing) {
      this.at = this.time + dt * PLAY;
      if (this.at >= this.end) {
        this.at = this.end;
        this.setPlaying(false);
      }
    }
    if (Date.now() - this.painted > 5 * MINUTE) this.paint();
    const ms = this.time;
    if (Math.abs(ms - this.shown) < 20e3 && this.live.hidden === (this.at == null)) return;
    this.shown = ms;
    this.live.hidden = this.at == null;
    this.input.value = ms;
    const away = (ms - Date.now()) / HOUR;
    const hours = Math.abs(away) < 1 ? `${Math.round(Math.abs(away) * 60)} min` : `${Math.round(Math.abs(away))} h`;
    const [title, note] = this.at == null ? ['Now', CLOCK.format(ms)] : [LONG.format(ms), away > 0 ? `in ${hours}` : `${hours} ago`];
    this.clock.replaceChildren(title, Object.assign(document.createElement('span'), { textContent: note }));
    this.input.setAttribute('aria-valuetext', `${title}, ${note}`);
  }

  paint() {
    if (!this.weather) return;
    const { strip, weather, ephemeris, input } = this;
    this.painted = Date.now();
    this.shown = NaN;
    this.start = this.painted - DAY;
    this.end = Math.max(weather.end, this.painted + HOUR);
    input.min = this.start;
    input.max = this.end;
    const ratio = Math.min(devicePixelRatio, 2);
    const w = (strip.width = Math.round(strip.clientWidth * ratio));
    const h = (strip.height = Math.round(strip.clientHeight * ratio));
    if (!w || !h) return;
    const ctx = strip.getContext('2d');
    const when = (x) => lerp(this.start, this.end, x / w);
    const where = (ms) => ((ms - this.start) / (this.end - this.start)) * w;

    const temps = [];
    for (let x = 0; x < w; x += 2) {
      const ms = when(x + 1);
      const sun = ephemeris.sun(this.date(ms)).altitude;
      const { cover, rain, temp } = weather.at(ms, sun);
      ctx.fillStyle = `rgb(${skyColour(sun, cover)})`;
      ctx.fillRect(x, 0, 2, h);
      if (rain > 0.05) {
        const tall = Math.min(1, (rain / 8) ** 0.5) * h * 0.7;
        ctx.fillStyle = 'rgb(150 208 255 / 0.85)';
        ctx.fillRect(x, h - tall, 2, tall);
      }
      if (temp != null) temps.push([x + 1, temp]);
    }

    if (temps.length > 1) {
      const low = Math.min(...temps.map((t) => t[1]));
      const high = Math.max(...temps.map((t) => t[1]));
      ctx.beginPath();
      for (const [x, t] of temps) ctx.lineTo(x, h * lerp(0.84, 0.2, (t - low) / Math.max(4, high - low)));
      ctx.lineJoin = 'round';
      for (const [style, width] of [['rgb(0 0 0 / 0.3)', 4], ['rgb(255 255 255 / 0.95)', 1.6]]) {
        ctx.strokeStyle = style;
        ctx.lineWidth = width * ratio;
        ctx.stroke();
      }
    }

    // Midnights with the name of the day, and a notch at the present.
    ctx.font = `600 ${10.5 * ratio}px system-ui, sans-serif`;
    ctx.shadowColor = 'rgb(0 0 0 / 0.6)';
    ctx.shadowBlur = 3 * ratio;
    for (let ms = Math.ceil(this.start / HOUR) * HOUR; ms < this.end; ms += HOUR) {
      if (HOUR24.format(ms) !== '00') continue;
      ctx.fillStyle = 'rgb(255 255 255 / 0.4)';
      ctx.fillRect(where(ms), 0, ratio, h);
      ctx.fillStyle = '#fff';
      if (where(ms) < w - 34 * ratio) ctx.fillText(WEEKDAY.format(ms), where(ms) + 5 * ratio, 12 * ratio);
    }
    ctx.fillStyle = '#fff';
    ctx.beginPath();
    ctx.moveTo(where(this.painted) - 4 * ratio, h);
    ctx.lineTo(where(this.painted) + 4 * ratio, h);
    ctx.lineTo(where(this.painted), h - 6 * ratio);
    ctx.fill();
  }
}
