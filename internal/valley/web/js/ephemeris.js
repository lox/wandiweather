// Sun, Moon and sidereal time for the valley (Meeus, Astronomical Algorithms,
// truncated series: about 0.01 degrees for the Sun, 0.1 for the Moon).
//
// Directions are unit vectors in world space: x east, y up, z south.

const RAD = Math.PI / 180;

const norm = (deg) => ((deg % 360) + 360) % 360;
const sind = (d) => Math.sin(d * RAD);
const cosd = (d) => Math.cos(d * RAD);

const julian = (ms) => ms / 86400000 + 2440587.5;

function sunEcliptic(T) {
  const L = 280.46646 + 36000.76983 * T + 0.0003032 * T * T;
  const M = 357.52911 + 35999.05029 * T - 0.0001537 * T * T;
  const C = (1.914602 - 0.004817 * T) * sind(M) + (0.019993 - 0.000101 * T) * sind(2 * M) + 0.000289 * sind(3 * M);
  const omega = 125.04 - 1934.136 * T;
  return { lon: L + C - 0.00569 - 0.00478 * sind(omega), lat: 0, omega };
}

// Largest periodic terms of the lunar theory: D, M, M', F, longitude, distance (km).
const MOON_LR = [
  [0, 0, 1, 0, 6.288774, -20905.355], [2, 0, -1, 0, 1.274027, -3699.111], [2, 0, 0, 0, 0.658314, -2955.968], [0, 0, 2, 0, 0.213618, -569.925],
  [0, 1, 0, 0, -0.185116, 48.888], [0, 0, 0, 2, -0.114332, -3.149], [2, 0, -2, 0, 0.058793, 246.158], [2, -1, -1, 0, 0.057066, -152.138],
  [2, 0, 1, 0, 0.053322, -170.733], [2, -1, 0, 0, 0.045758, -204.586], [0, 1, -1, 0, -0.040923, -129.62], [1, 0, 0, 0, -0.03472, 108.743],
  [0, 1, 1, 0, -0.030383, 104.755], [2, 0, 0, -2, 0.015327, 10.321], [0, 0, 1, 2, -0.012528, 0], [0, 0, 1, -2, 0.01098, 79.661],
];
const MOON_B = [
  [0, 0, 0, 1, 5.128122], [0, 0, 1, 1, 0.280602], [0, 0, 1, -1, 0.277693], [2, 0, 0, -1, 0.173237], [2, 0, -1, 1, 0.055413],
  [2, 0, -1, -1, 0.046271], [2, 0, 0, 1, 0.032573], [0, 0, 2, 1, 0.017198], [2, 0, 1, -1, 0.009266], [0, 0, 2, -1, 0.008822],
];

function moonEcliptic(T) {
  const Lp = 218.3164477 + 481267.88123421 * T;
  const D = 297.8501921 + 445267.1114034 * T;
  const M = 357.5291092 + 35999.0502909 * T;
  const Mp = 134.9633964 + 477198.8675055 * T;
  const F = 93.272095 + 483202.0175233 * T;
  let lon = Lp;
  let lat = 0;
  let r = 385000.56;
  for (const [d, m, mp, f, l, dist] of MOON_LR) {
    const a = d * D + m * M + mp * Mp + f * F;
    lon += l * sind(a);
    r += dist * cosd(a);
  }
  for (const [d, m, mp, f, b] of MOON_B) lat += b * sind(d * D + m * M + mp * Mp + f * F);
  return { lon, lat, distance: r };
}

function toEquatorial({ lon, lat }, eps) {
  return {
    ra: norm(Math.atan2(sind(lon) * cosd(eps) - Math.tan(lat * RAD) * sind(eps), cosd(lon)) / RAD),
    dec: Math.asin(sind(lat) * cosd(eps) + cosd(lat) * sind(eps) * sind(lon)) / RAD,
  };
}

// Refraction for a true altitude, degrees (Bennett, inverted). Below the horizon it
// fades as in NOAA's solar calculator, so the Sun sinks evenly through dusk.
const refraction = (alt) => (alt < -0.575 ? -0.00577 / Math.tan(alt * RAD) : 1.02 / Math.tan((alt + 10.3 / (alt + 5.11)) * RAD) / 60);

export class Ephemeris {
  constructor(lat, lon) {
    this.lat = lat;
    this.lon = lon;
  }

  siderealDegrees(ms) {
    const jd = julian(ms);
    const T = (jd - 2451545) / 36525;
    return norm(280.46061837 + 360.98564736629 * (jd - 2451545) + 0.000387933 * T * T + this.lon);
  }

  horizontal({ ra, dec }, lst, refract = true) {
    const H = lst - ra;
    const { lat } = this;
    let altitude = Math.asin(sind(lat) * sind(dec) + cosd(lat) * cosd(dec) * cosd(H)) / RAD;
    const azimuth = norm(Math.atan2(-cosd(dec) * sind(H), sind(dec) * cosd(lat) - cosd(dec) * cosd(H) * sind(lat)) / RAD);
    if (refract) altitude += refraction(altitude);
    return { altitude, azimuth, dir: direction(altitude, azimuth) };
  }

  sun(ms) {
    const T = (julian(ms) - 2451545) / 36525;
    const e = sunEcliptic(T);
    const eps = 23.439291 - 0.0130042 * T + 0.00256 * cosd(e.omega);
    return this.horizontal(toEquatorial(e, eps), this.siderealDegrees(ms));
  }

  moon(ms) {
    const T = (julian(ms) - 2451545) / 36525;
    const m = moonEcliptic(T);
    const s = sunEcliptic(T);
    const eps = 23.439291 - 0.0130042 * T;
    const h = this.horizontal(toEquatorial(m, eps), this.siderealDegrees(ms), false);
    // Seen from the valley rather than the centre of the Earth.
    h.altitude -= Math.asin(6378.14 / m.distance) / RAD * cosd(h.altitude);
    h.altitude += refraction(h.altitude);
    h.dir = direction(h.altitude, h.azimuth);
    const elongation = Math.acos(cosd(m.lat) * cosd(m.lon - s.lon)) / RAD;
    h.illumination = (1 - cosd(elongation)) / 2;
    return h;
  }

  // Rows of the rotation taking J2000-ish equatorial vectors into world space.
  skyMatrix(ms) {
    const lst = this.siderealDegrees(ms);
    const axis = (ra, dec) => this.horizontal({ ra, dec }, lst, false).dir;
    return [axis(0, 0), axis(90, 0), axis(0, 90)];
  }
}

function direction(altitude, azimuth) {
  return [sind(azimuth) * cosd(altitude), sind(altitude), -cosd(azimuth) * cosd(altitude)];
}
