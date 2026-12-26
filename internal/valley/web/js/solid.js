// A growing mesh of flat faces, each with a material and a colour. Reflectances are linear.
export const MATERIAL = { iron: 0, boards: 1, brick: 2, sheet: 3, timber: 4, concrete: 5, trim: 6, steel: 7, palings: 8, seal: 9 };

export const skin = (material, colour, more) => ({ material, colour, opening: 0, seed: 128, lit: 0, span: [1, 1], ...more });
export const TIMBER = skin(MATERIAL.timber, [0.19, 0.155, 0.12]);
export const CONCRETE = skin(MATERIAL.concrete, [0.30, 0.285, 0.26]);
export const STEEL = skin(MATERIAL.steel, [0.27, 0.28, 0.285]);

const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];

export class Solid {
  constructor() {
    this.n = 0;
    this.position = [];
    this.normal = [];
    this.uv = [];
    this.tint = [];
    this.info = [];
    this.index = [];
  }

  vertex(p, n, ao, uv, skin) {
    this.position.push(p[0], p[1], p[2]);
    this.normal.push(n[0] * 127, n[1] * 127, n[2] * 127, ao * 127);
    this.uv.push(uv[0], uv[1], skin.span[0], skin.span[1]);
    const { colour: c } = skin;
    this.tint.push(Math.sqrt(c[0]) * 255, Math.sqrt(c[1]) * 255, Math.sqrt(c[2]) * 255, skin.material);
    this.info.push(skin.opening, skin.seed, skin.lit, 0);
    return this.n++;
  }

  // Corners in order round the face; uvs in metres.
  face(points, normal, uvs, skin, ao = 1) {
    const first = this.n;
    points.forEach((p, i) => this.vertex(p, normal, Array.isArray(ao) ? ao[i] : ao, uvs[i], skin));
    for (let i = 2; i < points.length; i++) this.index.push(first, first + i - 1, first + i);
  }

  // A straight member from a to b, w wide and t deep.
  beam(a, b, w, t, skin, up = [0, 1, 0]) {
    const d = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
    const l = Math.hypot(...d) || 1;
    const f = d.map((v) => v / l);
    let s = cross(f, Math.abs(dot(f, up)) > 0.98 ? [1, 0, 0] : up);
    const k = Math.hypot(...s);
    s = s.map((v) => v / k);
    const u = cross(s, f);
    const at = (p, i, j) => [0, 1, 2].map((c) => p[c] + (s[c] * i * w) / 2 + (u[c] * j * t) / 2);
    for (const [n, c1, c2, width] of [[s, [1, -1], [1, 1], t], [s.map((v) => -v), [-1, 1], [-1, -1], t], [u, [1, 1], [-1, 1], w], [u.map((v) => -v), [-1, -1], [1, -1], w]]) {
      this.face([at(a, ...c1), at(b, ...c1), at(b, ...c2), at(a, ...c2)], n, [[0, 0], [l, 0], [l, width], [0, width]], skin);
    }
  }

  arrays() {
    return {
      position: new Float32Array(this.position), normal: new Int8Array(this.normal), uv: new Float32Array(this.uv),
      tint: new Uint8Array(this.tint), info: new Uint8Array(this.info), index: new Uint32Array(this.index),
    };
  }
}
