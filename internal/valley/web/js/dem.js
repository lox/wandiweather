// Terrain heights. The DEM is evaluated as an interpolating cubic B-spline so
// slopes are continuous at walking scale. The GLSL in HEIGHT_GLSL and the
// functions here use the same coefficients and give the same answer.
//
// World space: x east, y up (metres AHD), z south, about the manifest origin.

const POLE = Math.sqrt(3) - 2;

function filterLine(a, start, stride, n) {
  // Unser's recursive prefilter: turns samples into interpolating coefficients.
  const horizon = Math.min(n, 24);
  let sum = a[start];
  for (let k = 1, p = POLE; k < horizon; k++, p *= POLE) sum += a[start + k * stride] * p;
  a[start] = sum;
  for (let k = 1; k < n; k++) a[start + k * stride] += POLE * a[start + (k - 1) * stride];
  const last = start + (n - 1) * stride;
  a[last] = (POLE / (POLE * POLE - 1)) * (a[last] + POLE * a[last - stride]);
  for (let k = n - 2; k >= 0; k--) {
    const i = start + k * stride;
    a[i] = POLE * (a[i + stride] - a[i]);
  }
}

export class HeightGrid {
  constructor(meta, samples) {
    Object.assign(this, meta);
    this.z0 = -meta.y1;
    this.coef = samples;
    for (let r = 0; r < this.height; r++) filterLine(this.coef, r * this.width, 1, this.width);
    for (let c = 0; c < this.width; c++) filterLine(this.coef, c, this.width, this.height);
    for (let i = 0; i < this.coef.length; i++) this.coef[i] *= 36;
    this.x1 = this.x0 + this.width * this.cell;
    this.z1 = this.z0 + this.height * this.cell;
  }

  // Rebuild around coefficients computed elsewhere (the worker).
  static wrap(meta, coef) {
    const grid = Object.create(HeightGrid.prototype);
    Object.assign(grid, meta, { coef });
    return grid;
  }

  // Metres inside the edge; negative outside.
  inset(x, z) {
    return Math.min(x - this.x0, this.x1 - x, z - this.z0, this.z1 - z);
  }

  at(x, z, slope) {
    const { width: w, height: h, cell, coef } = this;
    const u = (x - this.x0) / cell - 0.5;
    const v = (z - this.z0) / cell - 0.5;
    const i = Math.floor(u);
    const j = Math.floor(v);
    const wx = weights(u - i, bufA);
    const wz = weights(v - j, bufB);
    let sum = 0;
    let dx = 0;
    let dz = 0;
    for (let b = 0; b < 4; b++) {
      const row = Math.min(h - 1, Math.max(0, j - 1 + b)) * w;
      let line = 0;
      let dline = 0;
      for (let a = 0; a < 4; a++) {
        const c = coef[row + Math.min(w - 1, Math.max(0, i - 1 + a))];
        line += c * wx[a];
        dline += c * wx[4 + a];
      }
      sum += line * wz[b];
      dx += dline * wz[b];
      dz += line * wz[4 + b];
    }
    if (slope) {
      slope[0] = dx / cell;
      slope[1] = dz / cell;
    }
    return sum;
  }
}

const bufA = new Float64Array(8);
const bufB = new Float64Array(8);

function weights(f, out) {
  const g = 1 - f;
  out[0] = (g * g * g) / 6;
  out[1] = (4 - 6 * f * f + 3 * f * f * f) / 6;
  out[2] = (4 - 6 * g * g + 3 * g * g * g) / 6;
  out[3] = (f * f * f) / 6;
  out[4] = -0.5 * g * g;
  out[5] = 1.5 * f * f - 2 * f;
  out[6] = -(1.5 * g * g - 2 * g);
  out[7] = 0.5 * f * f;
  return out;
}

const smooth = (a, b, v) => {
  const t = Math.min(1, Math.max(0, (v - a) / (b - a)));
  return t * t * (3 - 2 * t);
};

export const BLEND_CORE = 300;
const BLEND_MID = 2500;

export class Dem {
  constructor(core, mid, far) {
    this.core = core;
    this.mid = mid;
    this.far = far;
  }

  at(x, z, slope) {
    const wc = smooth(0, BLEND_CORE, this.core.inset(x, z));
    if (wc >= 1) return this.core.at(x, z, slope);
    const wm = smooth(0, BLEND_MID, this.mid.inset(x, z));
    let h = wm > 0 ? this.mid.at(x, z, slope) : 0;
    if (wm < 1) h = h * wm + this.far.at(x, z, wm > 0 ? null : slope) * (1 - wm);
    if (wc > 0) h = this.core.at(x, z, slope) * wc + h * (1 - wc);
    return h;
  }
}

// Height of the nearest valley floor over the middle grid, which is where cold
// air and fog settle: the lowest ground within a kilometre, smoothed.
export function valleyFloor(dem, toHalf, size = 384) {
  const { x0, z0, width, cell } = dem.mid;
  const step = (width * cell) / size;
  let h = new Float32Array(size * size);
  for (let j = 0, k = 0; j < size; j++) for (let i = 0; i < size; i++, k++) h[k] = dem.at(x0 + (i + 0.5) * step, z0 + (j + 0.5) * step);
  const sweep = (reach, stride, across, fold) => {
    const out = new Float32Array(h.length);
    for (let j = 0; j < size; j++) {
      for (let i = 0; i < size; i++) out[j * across + i * stride] = fold(j * across, stride, Math.max(0, i - reach), Math.min(size - 1, i + reach));
    }
    h = out;
  };
  const lowest = (o, s, a, b) => { let v = Infinity; for (let i = a; i <= b; i++) v = Math.min(v, h[o + i * s]); return v; };
  const mean = (o, s, a, b) => { let v = 0; for (let i = a; i <= b; i++) v += h[o + i * s]; return v / (b - a + 1); };
  for (const [reach, fold] of [[6, lowest], [3, mean], [3, mean]]) {
    sweep(reach, 1, size, fold);
    sweep(reach, size, 1, fold);
  }
  return { data: Uint16Array.from(h, toHalf), size };
}

// Split so each channel survives 16-bit floats and still filters linearly.
export function encodeHalf(coef, toHalf) {
  const out = new Uint16Array(coef.length * 2);
  for (let i = 0; i < coef.length; i++) {
    const hi = Math.round(coef[i] / 8) * 8;
    out[2 * i] = toHalf(hi);
    out[2 * i + 1] = toHalf(coef[i] - hi);
  }
  return out;
}

export const HEIGHT_GLSL = /* glsl */ `
uniform sampler2D uDemCore, uDemMid, uDemFar;
uniform vec4 uCoreGrid, uMidGrid, uFarGrid; // x0, z0, cell, 0

float demSpline(sampler2D t, vec4 grid, vec2 xz) {
  ivec2 size = textureSize(t, 0) - 1;
  vec2 p = (xz - grid.xy) / grid.z - 0.5;
  ivec2 i = ivec2(floor(p));
  vec2 f = fract(p), g = 1.0 - f;
  vec4 wx = vec4(g.x*g.x*g.x, 4.0-6.0*f.x*f.x+3.0*f.x*f.x*f.x, 4.0-6.0*g.x*g.x+3.0*g.x*g.x*g.x, f.x*f.x*f.x) / 6.0;
  vec4 wz = vec4(g.y*g.y*g.y, 4.0-6.0*f.y*f.y+3.0*f.y*f.y*f.y, 4.0-6.0*g.y*g.y+3.0*g.y*g.y*g.y, f.y*f.y*f.y) / 6.0;
  float sum = 0.0;
  for (int b = 0; b < 4; b++) {
    vec4 line;
    for (int a = 0; a < 4; a++) {
      vec2 e = texelFetch(t, clamp(i + ivec2(a - 1, b - 1), ivec2(0), size), 0).rg;
      line[a] = e.r + e.g;
    }
    sum += dot(line, wx) * wz[b];
  }
  return sum;
}
float gridInset(sampler2D t, vec4 grid, vec2 xz) {
  vec2 a = xz - grid.xy, b = grid.xy + vec2(textureSize(t, 0)) * grid.z - xz;
  return min(min(a.x, a.y), min(b.x, b.y));
}
float demHeight(vec2 xz) {
  float wc = smoothstep(0.0, ${BLEND_CORE}.0, gridInset(uDemCore, uCoreGrid, xz));
  if (wc >= 1.0) return demSpline(uDemCore, uCoreGrid, xz);
  float wm = smoothstep(0.0, ${BLEND_MID}.0, gridInset(uDemMid, uMidGrid, xz));
  float h = wm > 0.0 ? demSpline(uDemMid, uMidGrid, xz) : 0.0;
  if (wm < 1.0) h = mix(demSpline(uDemFar, uFarGrid, xz), h, wm);
  if (wc > 0.0) h = mix(h, demSpline(uDemCore, uCoreGrid, xz), wc);
  return h;
}
`;
