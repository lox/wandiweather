// What the ground is made of: satellite colour at a distance, scanned materials
// up close, and roads and creeks painted around the viewer at falling detail.
import { THREE, HEADER, dataTexture, draw, loadArray, loadTexture, pass, settled, target, unbounded, uniform, vec3, vec4 } from './gpu.js';
import { clamp, lerp, smoothstep } from './maths.js';
import { BOUNCE_LIGHT_GLSL, BOUNCE_MAP_GLSL, OBJECT_BOUNCE_GLSL } from './bounce.js';
import { HEIGHT_GLSL } from './dem.js';
import { CAMERA_GLSL, LAMP_GLSL, LAMP_THRESHOLD, LIGHT_GLSL, NOISE_GLSL, pick } from './frame.js';
import { BED_GLSL, LINES_GLSL, ribbonRange } from './ribbons.js';
import { SHADOW_GLSL } from './shadows.js';
import { CUT_REACH, PATCH_GLSL } from './terrain.js';

const EXTENTS = [128, 512, 2048, 8192]; // metres across each level of the painted textures
const PATCH_SIZE = 24; // texels read back under the eye

const RIBBON_VERTEX = /* glsl */ `${HEADER}
in vec3 position; // x, z, height
in vec4 ribbon; // distance from the centre line, half width, distance along or bar offset, surface + 8 * marks
uniform vec3 uWindow; // x0, z0, 1 / extent
out vec3 vPos; out vec4 vRibbon;
void main() {
  vPos = position; vRibbon = ribbon;
  gl_Position = vec4((position.xy - uWindow.xy) * uWindow.z * 2.0 - 1.0, 0.0, 1.0);
}`;

const RIBBON_FRAGMENT = /* glsl */ `${HEADER}${NOISE_GLSL}${HEIGHT_GLSL}${BED_GLSL}${LINES_GLSL}
in vec3 vPos; in vec4 vRibbon;
uniform float uTexel; // metres
layout(location = 0) out vec4 oKind; // asphalt, gravel, dirt, and all of them plus creek bed; concrete is asphalt and gravel both at once
layout(location = 1) out vec4 oShape; // height change, road paint (+) or bank (-), signed water depth, weight
void main() {
  int code = int(vRibbon.w + 0.5), surface = code & 7, marks = code >> 3;
  float d = abs(vRibbon.x), half_ = vRibbon.y, along = vRibbon.z;
  float rag = (valueNoise(vPos.xy * 1.7) + 0.5 * valueNoise(vPos.xy * 5.0) - 0.75), soft = uTexel * 0.7;
  vec4 kind = vec4(0.0); float cover = 0.0, paint = 0.0, water = 0.0, w, high = vPos.z - demHeight(vPos.xy);
  if (surface == 5) {
    float edge = half_ + rag * min(0.95, half_ * 0.4) + (valueNoise(vPos.xy * 0.38) - 0.5) * min(half_ * 0.6, 1.6);
    w = 1.0 - smoothstep(half_ * 0.7, half_ + creekBank(half_), d);
    // Both dry gullies and flowing creeks have a fringe. Carry its extent
    // in the unused negative range of the road marking channel.
    paint = -w;
    // Stones show a little way above the water, then the bank is grassed.
    float above = -high * (1.0 - w) - creekLevel(half_);
    cover = (1.0 - smoothstep(edge - soft - 0.15, edge + soft + 0.35, d)) * (1.0 - smoothstep(0.0, 0.25, above - 0.2 * rag));
    if (half_ > 1.4) {
      float bed = creekBed(vRibbon.x, half_, vRibbon.z, vPos.xy);
      // A cut bank can be green all the way down to the water. Expose
      // long shelves only on the side that actually collects sediment.
      float deposit = smoothstep(-0.32, 0.55, sign(vRibbon.x) * (vRibbon.z + creekDrift(vPos.xy)));
      float lip = half_ * (0.58 + 0.5 * deposit) + 0.78 * rag;
      cover *= 1.0 - smoothstep(lip - soft, lip + 0.24 + soft, d);
      high += bed;
      // On the slope use the bed after it blends into the valley floor.
      float depth = creekLevel(half_) + high * (1.0 - w) - bed;
      // Fade dry ground with the bank so its fringe can't drain another reach.
      water = depth < 0.0 ? max(-0.5, depth) * w : depth * (1.0 - smoothstep(half_ * 0.75, half_ + 0.5, d));
    }
  } else if (surface == 6) {
    w = 1.0 - smoothstep(0.0, 1.0, d);
    if (marks == 0) { cover = 1.0 - smoothstep(0.4, 0.75, d + rag * 0.2); kind.b = cover; water = step(d, 0.02) * 0.8; }
    else if (along > 0.5) w = 0.0; // only painted on the ground as it lies
    if (marks != 0 && marks != 4) { // a yard, with d a share of half_ metres
      bool loose = marks == 1 || marks == 3;
      cover = 1.0 - smoothstep(loose ? 0.1 : 0.0, loose ? 0.7 : 0.02 + soft, d * half_ * (loose ? 1.2 + rag : 1.0));
      if (loose) cover *= clamp(0.95 + 0.5 * rag, 0.0, 1.0);
      kind = cover * (marks == 1 ? vec4(0.0, 1.0, 0.0, 0.0) : marks == 2 ? vec4(1.0, 1.0, 0.0, 0.0) : marks == 3 ? vec4(0.0, 0.0, 1.0, 0.0) : vec4(1.0, 0.0, 0.0, 0.0));
    }
  } else if (surface == 7) {
    // Marked 1 where the bridge hangs over it, and 2 back from a bridge's end.
    if (marks != 2) cover = kind.b = 0.75 * (1.0 - smoothstep(half_ - 0.1, half_ + 0.4, d + rag * 0.3));
    high = min(high, 0.0); w = marks == 1 ? 0.0 : undercut(d, half_) * (marks == 2 ? approach(along) : 1.0);
  } else {
    vec2 edge = roadEdge(surface);
    if (surface == 3) { cover = 1.0 - smoothstep(half_ - soft, half_ + soft, d); kind.r = cover * 0.75; kind.g = cover * 0.25; }
    else if (surface == 0) {
      float seal = 1.0 - smoothstep(half_ - soft, half_ + soft + 0.05, d + rag * 0.12);
      float shoulder = (1.0 - smoothstep(half_ + 0.45, half_ + 1.25 + soft, d + rag * 0.7)) * 0.92;
      kind.r = seal; kind.g = (1.0 - seal) * shoulder * step(2.4, half_);
      cover = kind.r + kind.g;
      if (marks == 1 || marks == 2) paint = roadLines(marks, d, half_, along, uTexel);
    } else {
      // Two wheel tracks with grass struggling up between them.
      float rut = exp(-pow((d - 0.78) / 0.42, 2.0));
      float worn = surface == 1 ? 0.72 : 0.38;
      float share = clamp(mix(worn + 0.35 * rag, 1.0, rut), 0.0, 1.0);
      cover = share * (1.0 - smoothstep(half_ - 0.35, half_ + 0.35 + soft, d + rag * 0.8));
      if (surface == 1) kind.g = cover; else kind.b = cover;
    }
    w = 1.0 - smoothstep(half_ + edge.x, half_ + edge.x + edge.y, d);
    if (marks >= 4) { // past its end, under a deck
      float left = 1.0 - smoothstep(1.0, 1.4, along);
      w *= landing(along, marks == 5); kind *= left; cover *= left;
    }
  }
  // Alpha says how much of what lies beneath to replace.
  oKind = vec4(kind.rgb, cover);
  oShape = vec4(high * w, paint, water, w);
}`;

class GroundPaint {
  constructor(renderer, demUniforms, size = 2048) {
    this.renderer = renderer;
    this.size = size;
    this.rt = target(size, size, { count: 2 });
    this.rt.textures[0].type = THREE.UnsignedByteType;
    this.scene = new THREE.Scene();
    this.scene.matrixWorldAutoUpdate = false;
    this.window = uniform(vec3());
    this.texel = uniform(1);
    this.camera = new THREE.Camera();
    this.camera.updateProjectionMatrix = () => {};
    this.material = new THREE.RawShaderMaterial({
      glslVersion: THREE.GLSL3, vertexShader: RIBBON_VERTEX, fragmentShader: RIBBON_FRAGMENT, uniforms: { ...demUniforms, uWindow: this.window, uTexel: this.texel },
      depthTest: false, depthWrite: false, transparent: true, side: THREE.DoubleSide,
      blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneMinusSrcAlphaFactor,
    });
    this.windows = EXTENTS.map((extent) => ({ extent, x: NaN, z: NaN }));
    this.shared = {
      uPaintKind: uniform(this.rt.textures[0]),
      uPaintShape: uniform(this.rt.textures[1]),
      uPaintWindow: uniform(EXTENTS.map((e) => vec4(0, 0, 1 / e, 0))),
    };
  }

  add({ data, index, ranges }) {
    const g = unbounded(new THREE.BufferGeometry());
    const b = new THREE.InterleavedBuffer(data, 7);
    g.setAttribute('position', new THREE.InterleavedBufferAttribute(b, 3, 0));
    g.setAttribute('ribbon', new THREE.InterleavedBufferAttribute(b, 4, 3));
    g.setIndex(new THREE.BufferAttribute(index, 1));
    const mesh = new THREE.Mesh(settled(g), this.material);
    this.select = (x, z, half) => g.setDrawRange(...ribbonRange(ranges, x, z, half));
    mesh.frustumCulled = false;
    this.scene.add(mesh);
    for (const w of this.windows) w.x = NaN;
  }

  // How far roads and creeks raise or lower the ground at a point.
  lift(x, z) {
    return this.shape(x, z, 0) ?? 0;
  }

  // The blue channel holds signed water depth. A zero means dry ground,
  // whereas a missing sample means the patch hasn't caught up yet.
  waterDepth(x, z) {
    return this.shape(x, z, 2);
  }

  // Match the linear filtering of uPaintShape on the finest level around
  // the eye. Readback lags by a frame or two, so the patch spans several steps.
  shape(x, z, channel) {
    const { window: w, values } = this.patch || {};
    if (!w) return;
    const cell = 128 / (this.size / 2);
    const u = (x - w[0]) / cell - 0.5;
    const v = (z - w[1]) / cell - 0.5;
    if (Math.min(u, v) < 0 || Math.max(u, v) >= PATCH_SIZE - 1) return;
    const at = (i, j) => THREE.DataUtils.fromHalfFloat(values[(j * PATCH_SIZE + i) * 4 + channel]);
    const i = Math.floor(u);
    const j = Math.floor(v);
    return lerp(lerp(at(i, j), at(i + 1, j), u - i), lerp(at(i, j + 1), at(i + 1, j + 1), u - i), v - j);
  }

  readLift(x, z) {
    if (this.reading) return;
    const { x: cx, z: cz } = this.windows[0];
    const cell = 128 / (this.size / 2);
    const corner = [x - cx + 64, z - cz + 64].map((v) => clamp(Math.round(v / cell) - PATCH_SIZE / 2, 0, this.size / 2 - PATCH_SIZE));
    // Road and creek heights are fixed in world space, even when the texture scrolls.
    const left = cx - 64 + corner[0] * cell;
    const top = cz - 64 + corner[1] * cell;
    // Keep half the patch in reserve for interpolation and movement while
    // the next GPU read is in flight.
    if (this.patch && Math.max(Math.abs(left - this.patch.window[0]), Math.abs(top - this.patch.window[1])) <= PATCH_SIZE / 4 * cell) return;
    this.reading = true;
    const values = new Uint16Array(PATCH_SIZE * PATCH_SIZE * 4);
    this.renderer.readRenderTargetPixelsAsync(this.rt, corner[0], corner[1], PATCH_SIZE, PATCH_SIZE, values, undefined, 1).then(() => {
      this.patch = { window: [left, top], values };
    }).finally(() => { this.reading = false; });
  }

  // Repaints any level the eye has moved away from the middle of.
  update(eye, { fineOnly = false } = {}) {
    const { rt, renderer } = this;
    const tile = this.size / 2;
    this.windows.forEach((w, k) => {
      if (fineOnly && k !== 0) return;
      const snap = w.extent / 16;
      const x = Math.round(eye.x / snap) * snap;
      const z = Math.round(eye.z / snap) * snap;
      if (x === w.x && z === w.z) return;
      w.x = x;
      w.z = z;
      const half = w.extent / 2;
      this.select?.(x, z, half);
      this.window.value.set(x - half, z - half, 1 / w.extent);
      this.texel.value = w.extent / tile;
      this.shared.uPaintWindow.value[k].set(x - half, z - half, 1 / w.extent, 0);
      rt.viewport.set((k & 1) * tile, (k >> 1) * tile, tile, tile);
      rt.scissor.copy(rt.viewport);
      rt.scissorTest = true;
      renderer.setRenderTarget(rt);
      renderer.setClearColor(0x000000, 0);
      renderer.clear(true, false, false);
      renderer.render(this.scene, this.camera);
    });
  }
}

export const PAINT_GLSL = /* glsl */ `
uniform sampler2D uPaintKind, uPaintShape;
uniform vec4 uPaintWindow[4];
// Finest painted level covering a point: its texture coordinate, and texel size in metres.
vec2 paintUv(vec2 xz, out float texel) {
  for (int k = 0; k < 4; k++) {
    vec2 p = (xz - uPaintWindow[k].xy) * uPaintWindow[k].z;
    if (min(min(p.x, p.y), min(1.0 - p.x, 1.0 - p.y)) > 0.012) {
      texel = 2.0 / (uPaintWindow[k].z * float(textureSize(uPaintKind, 0).x));
      return (p + vec2(k & 1, k >> 1)) * 0.5;
    }
  }
  texel = 0.0;
  return vec2(-1.0);
}
`;

export const COVER_GLSL = /* glsl */ `
// uGroundMap holds class, canopy top, canopy cover and sky view.
struct Cover { float weight[15]; float top; float canopy; float sky; };
Cover coverAt(vec2 xz) {
  vec2 p = clamp((xz - vec2(-5120.0, -7680.0)) / 10.0 - 0.5, vec2(0.0), vec2(1022.0, 1790.0));
  ivec2 i = ivec2(p); vec2 f = p - vec2(i);
  Cover c;
  for (int k = 0; k < 15; k++) c.weight[k] = 0.0;
  vec3 sum = vec3(0.0);
  for (int k = 0; k < 4; k++) {
    ivec2 o = ivec2(k & 1, k >> 1);
    vec4 t = texelFetch(uGroundMap, i + o, 0) * 255.0;
    float w = (o.x == 1 ? f.x : 1.0 - f.x) * (o.y == 1 ? f.y : 1.0 - f.y);
    int kind = int(t.r + 0.5);
    // Each texel belongs to one class. Stop once it has contributed.
    // Writing to c.weight[kind] directly does not compile on Direct3D.
    for (int j = 0; j < 15; j++) {
      if (j == kind) {
        c.weight[j] += w;
        break;
      }
    }
    sum += t.gba * w;
  }
  c.top = sum.x * 0.5; c.canopy = sum.y / 255.0; c.sky = sum.z / 255.0;
  return c;
}
// The same, with the edges between one kind and the next broken up as growth breaks them.
Cover coverNear(vec2 xz, float footprint) {
  if (footprint >= 12.0) return coverAt(xz);
  vec2 warp = (vec2(valueNoise(xz * 0.13), valueNoise(xz * 0.13 + 31.7)) - 0.5) * 9.0 + (vec2(valueNoise(xz * 0.8 + 7.1), valueNoise(xz * 0.8 + 57.3)) - 0.5) * 2.0;
  return coverAt(xz + warp * (1.0 - smoothstep(3.0, 12.0, footprint)));
}
float forestShare(Cover c) { return c.weight[7] + c.weight[8] + c.weight[9] + 0.8 * c.weight[10] + 0.6 * c.weight[11]; }
// What trees leave the ground of the sky's light, and the sunlight that comes down through their leaves.
float skyUnder(Cover c) { return c.sky * (1.0 - 0.62 * c.canopy * smoothstep(0.35, 0.8, forestShare(c) + c.canopy)); }
vec3 leafLight(Cover c, float sun) { return uSunLight * (0.05 / PI * uSunDir.y * sun * c.canopy) * vec3(0.95, 1.1, 0.5); }
`;

// Large-scale colour and slope, blended across the three nested grids.
const MAP_GLSL = /* glsl */ `
uniform sampler2D uAlbedo, uAlbedoMid, uAlbedoFar, uNormalCore, uNormalMid, uNormalFar;
void mapAt(vec2 xz, out vec3 colour, out vec3 normal, out float inCore) {
  vec2 a = (xz - vec2(-5120.0, -7680.0)) / vec2(10240.0, 17920.0), b = (xz - vec2(-30720.0, -29720.0)) / 61440.0, c = (xz - vec2(-122880.0, -121760.0)) / 245760.0;
  vec2 ea = min(a, 1.0 - a), eb = min(b, 1.0 - b);
  inCore = smoothstep(0.0, 0.02, min(ea.x, ea.y));
  float mid = smoothstep(0.0, 0.05, min(eb.x, eb.y));
  // Inside the fine survey the other four anisotropic reads have zero
  // weight. Take gradients before branching so the seams keep their mip levels.
  vec2 bx = dFdx(b), by = dFdy(b), cx = dFdx(c), cy = dFdy(c);
  vec3 t = texture(uAlbedo, a).rgb;
  vec2 n = texture(uNormalCore, a).rg;
  if (inCore < 1.0) {
    vec3 outer = mix(textureGrad(uAlbedoFar, c, cx, cy).rgb, textureGrad(uAlbedoMid, b, bx, by).rgb, mid);
    vec2 slope = mix(textureGrad(uNormalFar, c, cx, cy).rg, textureGrad(uNormalMid, b, bx, by).rg, mid);
    t = mix(outer, t, inCore);
    n = mix(slope, n, inCore);
  }
  colour = t * t * 0.5;
  normal = vec3(n.x, sqrt(max(0.01, 1.0 - dot(n, n))), n.y);
}
`;

// Direct and sky light on a surface. gloss is the sheen it has when dry, and wet the sheen water gives it.
const SURFACE = /* glsl */ `
vec4 lightSurface(vec3 albedo, vec3 n, vec3 toEye, float sun, float open, float gloss, float wet, vec3 bounce, vec3 extra) {
  float nl = max(dot(n, uSunDir), 0.0);
  vec3 direct = uSunLight * nl * sun / PI, sky = skyLight(n, bounce) * open;
  vec3 L = albedo * (direct + sky), sunGlint = vec3(0.0);
  // The Sun glints on anything that shines when dry, but only comes in slowly with the wet: ground
  // that has all but dried must not show pale puddles.
  float glint = smoothstep(0.0, 0.3, max(10.0 * gloss, wet));
  gloss = max(gloss, wet);
  if (gloss > 0.01) {
    float a = mix(0.7, 0.08, gloss); a *= a;
    vec3 h = normalize(toEye + uSunDir);
    float nh = max(dot(n, h), 0.0), nv = max(dot(n, toEye), 0.02), k = nh * nh * (a * a - 1.0) + 1.0;
    float f = 0.02 + 0.98 * pow(1.0 - max(dot(h, toEye), 0.0), 5.0), fv = 0.02 + 0.98 * pow(1.0 - nv, 5.0);
    float d = a * a / (PI * k * k);
    sunGlint = uSunLight * sun * nl * min(d * f * 0.25 / max(nl * nv, 0.05), 40.0) * glint;
    L += sunGlint + skyLight(reflect(-toEye, n), bounce) * fv * open * gloss;
  }
  return contactLight(L + extra, albedo * sky, albedo * direct + sunGlint);
}
`;

// Objects sample the field per pixel. The ground has no spare fragment
// samplers, so it interpolates the same coarse field from the vertices.
export const SURFACE_GLSL = OBJECT_BOUNCE_GLSL + SURFACE + /* glsl */ `
// Smaller objects can use the valley average without sampling the field.
vec4 lightSurface(vec3 albedo, vec3 n, vec3 toEye, float sun, float open, float gloss, float wet, vec3 extra) {
  return lightSurface(albedo, n, toEye, sun, open, gloss, wet, vec3(0.0), extra);
}
`;

export const BRACKEN_GLSL = /* glsl */ `
// How much of the ground bracken covers. It comes in stands, thickest in damp
// forest; share is how much of it there is in this kind of country.
float bracken(vec2 xz, float share) {
  float stand = valueNoise(xz * 0.055 + 3.0) * 0.65 + valueNoise(xz * 0.21) * 0.35;
  return share * smoothstep(0.62 - 0.5 * share, 0.85 - 0.45 * share, stand);
}
`;

// Local litter drifts and contact shade under the roots. Sample at vertices
// in all three layers (soil, plants, loose litter). The terrain's fragment
// shader already uses all 16 texture units guaranteed by WebGL 2.
export const ROOT_GLSL = /* glsl */ `
uniform sampler2D uRoots;
uniform vec3 uRootGrid;
vec2 rootCover(vec2 xz) {
  if (uRootGrid.z == 0.0) return vec2(0.0);
  float eye = distance(uCamera.xz, xz);
  if (eye >= 22.0) return vec2(0.0);
  vec2 uv = (xz - uRootGrid.xy) * uRootGrid.z + 0.5;
  return textureLod(uRoots, uv, 0.0).rg * (1.0 - smoothstep(14.0, 22.0, eye));
}
`;

export const TREETOP_GLSL = /* glsl */ `
uniform sampler2D uCanopy; // height of the treetops above the ground, 4 m texels, 0.2 m steps
float treetop(vec2 xz, float lod) {
  vec2 uv = (xz - vec2(-5120.0, -7680.0)) / vec2(10240.0, 17920.0);
  return any(lessThan(uv, vec2(0.0))) || any(greaterThan(uv, vec2(1.0))) ? 0.0 : textureLod(uCanopy, uv, lod).r * 51.0;
}
`;

export const CANOPY_SUN_GLSL = /* glsl */ `
// Sun left after passing the treetops between a point and the Sun; slope is the ground's.
float canopySun(vec2 xz, float up, vec2 slope, float jitter) {
  float flat_ = max(length(uSunDir.xz), 1e-3);
  vec2 s = uSunDir.xz / flat_;
  float rise = uSunDir.y / flat_ - dot(slope, s), light = 1.0, d = 3.0 + 4.0 * jitter;
  for (int k = 0; k < 6; k++) {
    float over = treetop(xz + s * d, 0.0) - (up + rise * d);
    light *= 1.0 - 0.75 * smoothstep(0.0, 5.0, over);
    d *= 1.55;
  }
  return light;
}
`;

const VERTEX = /* glsl */ `${HEADER}${CAMERA_GLSL}${HEIGHT_GLSL}${PATCH_GLSL}${PAINT_GLSL}${TREETOP_GLSL}${ROOT_GLSL}${BOUNCE_MAP_GLSL}
uniform vec2 uShell;
out vec4 vBounce;
out vec2 vRoots;
out vec3 vWorld; out vec2 vShell; // average crown height, share of it that shows
void main() {
  // Patches of two sizes meet only if both work out the same height there, so what is
  // added to the ground depends on where it is and never on the size of the patch.
  vec2 xz = patchVertex(PATCH);
  float texel, eye = eyeDistance(xz), h = demHeight(xz), cuts = smoothstep(${CUT_REACH}.0, 700.0, eye); // beyond, cells are too wide for a creek or a road
  vec2 uv = paintUv(xz, texel);
  if (uv.x >= 0.0 && cuts > 0.0) h += textureLod(uPaintShape, uv, 0.0).r * cuts;
  // The patch grid uses clearance under the eye. Match the trees on the
  // opposite slope by measuring to the ground they actually stand on.
  float range = distance(uCamera, vec3(xz.x, h, xz.y));
  float show = smoothstep(uShell.x, uShell.y, range);
  float top = show > 0.0 ? treetop(xz, clamp(log2(range / 500.0), 0.0, 5.0)) : 0.0;
  vShell = vec2(top, show);
  vRoots = rootCover(xz);
  vBounce = textureLod(uBounce, bounceUv(xz), 0.0);
  vWorld = vec3(xz.x, h + top * show * 0.92, xz.y);
  gl_Position = uViewProj * vec4(fromCamera(vWorld), 1.0);
}`;

const FRAGMENT = /* glsl */ `${HEADER}${NOISE_GLSL}${LIGHT_GLSL}${LAMP_GLSL}${MAP_GLSL}
uniform sampler2D uGroundMap;
${COVER_GLSL}${PAINT_GLSL}${BOUNCE_LIGHT_GLSL}${SURFACE}${TREETOP_GLSL}${CANOPY_SUN_GLSL}${BRACKEN_GLSL}${SHADOW_GLSL}
in vec4 vBounce;
in vec3 vWorld; in vec2 vShell, vRoots;
uniform vec3 uCamera, uGroundMean[8];
uniform sampler2DArray uGroundA, uGroundN;
uniform float uFrame;
#ifdef DRY_DAY
const float uWet = 0.0;
#else
uniform float uWet;
#endif
out vec4 o;

vec2 gX, gY;
struct Mix { vec3 colour; vec2 bump; float weight; };
// Adds one scanned material, recoloured so its average is the given colour.
void lay(inout Mix m, int id, float weight, float size, vec2 xz, vec3 colour) {
  if (weight < 0.015) return;
  float s = 1.0 / size;
  const mat2 turn = mat2(0.8, 0.6, -0.6, 0.8);
  vec2 u = xz * s, v = turn * xz * s * 0.71 + 0.37;
  float blend = smoothstep(0.35, 0.65, valueNoise(xz * s * 0.55));
  vec3 a = vec3(0.0); vec3 n = vec3(0.0);
  if (blend < 1.0) { a += textureGrad(uGroundA, vec3(u, id), gX * s, gY * s).rgb * (1.0 - blend); n += (textureGrad(uGroundN, vec3(u, id), gX * s, gY * s).rgb) * (1.0 - blend); }
  if (blend > 0.0) {
    a += textureGrad(uGroundA, vec3(v, id), turn * gX * s * 0.71, turn * gY * s * 0.71).rgb * blend;
    vec3 k = textureGrad(uGroundN, vec3(v, id), turn * gX * s * 0.71, turn * gY * s * 0.71).rgb;
    n += vec3((k.xy - 0.5) * turn + 0.5, k.z) * blend;
  }
  // Taller parts of a material show through at its edges.
  float w = weight * exp2(5.0 * n.z * min(1.0, weight * 3.0));
  a = pow(a, vec3(2.2)) / uGroundMean[id];
  a = mix(vec3(dot(a, vec3(0.3, 0.55, 0.15))), a, 0.55); // keep the pattern, tame the scan's own hues
  m.colour += a * colour * w;
  m.bump += (n.xy * 2.0 - 1.0) * vec2(1.0, -1.0) * w;
  m.weight += w;
}

void main() {
  vec2 xz = vWorld.xz;
  vec3 toEye = normalize(uCamera - vWorld);
  float eye = distance(uCamera, vWorld), noise = dither(gl_FragCoord.xy, uFrame);
  gX = dFdx(xz); gY = dFdy(xz);
  float footprint = max(length(gX), length(gY));
  vec3 sat, n; float inCore;
  mapAt(xz, sat, n, inCore);
  vec2 slope = -n.xz / n.y;
  vec3 colour = sat, nGround = n;
  float cloud = cloudSun(vWorld), direct = ridgeSun(xz, 0.0) * cloud;
  vec3 bounce = vec3(0.0);
  float open = 1.0, gloss = 0.0, canopy = 0.0, forest = 0.0;
  vec3 dapple = vec3(0.0);

  if (inCore > 0.0) {
    Cover c = coverNear(xz, footprint);
    bounce = inCore * bounceChange(vBounce, c.sky, cloud, uWet);
    canopy = c.canopy;
    forest = forestShare(c);
    open = skyUnder(c);
    // Slopes and foliage that hide the sky also reflect some light back down.
    dapple = leafLight(c, direct) + 0.3 * (1.0 - open) * (uMeanBounce + bounce);
    vec2 shift = vec2(0.0);
    vec3 made = sat; float kept = 1.0, water = 0.0;
    if (vShell.y < 1.0 || forest < 0.99) {
      float patchy = fbm(xz * 0.35, footprint * 0.35), broad = valueNoise(xz * 0.045 + 9.0);
      float turf = c.weight[0] + c.weight[1] + c.weight[2] + c.weight[3] + c.weight[4] + c.weight[14] + 0.8 * c.weight[10] + 0.5 * c.weight[11] + 0.55 * c.weight[12] + 0.15 * c.weight[9];
      float gum = c.weight[8] + 0.85 * c.weight[9], other = 0.3 * c.weight[10] + 0.5 * c.weight[11] + 0.25 * c.weight[12];
      // Leaves lie where there are crowns above. Clearings are grass, but for gum
      // forest, where the bark and leaves blow everywhere.
      float lit = (0.35 * gum + other) * (1.0 - smoothstep(0.12, 0.6, canopy + 0.25 * (patchy - 0.5)));
      float litter = gum + other - lit;
      turf += lit;
      // Dense drifts break into islands of decomposing leaves and damp
      // moss between the roots. Keep bare ground and open pasture clear.
      float drift = smoothstep(0.15, 0.92, vRoots.r + 0.45 * (patchy - 0.5)) * smoothstep(0.0, 0.2, vRoots.r);
      litter += drift * turf;
      turf *= 1.0 - drift;
      float needles = c.weight[7], soil = c.weight[5] + c.weight[13], rubble = c.weight[6] + 0.2 * c.weight[12];
      // Under trees the satellite saw leaves, so the floor takes the scan's own colour.
      vec3 floorTint = clamp(sat / max(dot(sat, vec3(0.333)), 0.004), 0.6, 1.5);
      vec3 green = sat * vec3(0.82, 1.06, 0.76), straw = sat * vec3(1.13, 1.02, 0.85);
      vec3 grassColour = mix(green, straw, smoothstep(0.3, 0.72, patchy * 0.75 + broad * 0.25)) * mix(1.0, 1.45, forest);
      // Tussocks and hollows, finer than the satellite sees.
      if (turf > 0.0 && footprint < 4.0) {
        float tussock = 0.5 * valueNoise(xz * 0.55 + 4.0) + 0.3 * valueNoise(xz * 1.7 + 9.0) + 0.2 * valueNoise(xz * 4.1);
        grassColour *= 1.0 + 0.6 * (tussock - 0.5) * (1.0 - smoothstep(0.6, 4.0, footprint));
      }
      vec3 litterColour = mix(vec3(0.062, 0.049, 0.040), vec3(0.084, 0.061, 0.045), patchy) * mix(vec3(1.0), floorTint, 0.12);
      if (eye < 30.0 && litter > 0.0) {
        float fines = 0.51 * patchy + 0.31 * valueNoise(xz * 1.45) + 0.18 * valueNoise(xz * 6.2);
        float damp = clamp(0.7 * c.weight[9] + 0.82 * c.weight[10] + 0.3 * canopy + 0.2 * uWet, 0.0, 1.0);
        vec3 duff = mix(vec3(0.018, 0.012, 0.009), vec3(0.085, 0.044, 0.021), smoothstep(0.34, 0.7, fines));
        float moss = damp * smoothstep(0.58, 0.74, 1.0 - fines + vRoots.g * 0.13);
        duff = mix(duff, vec3(0.047, 0.061, 0.017), moss);
        litterColour = mix(litterColour, duff, 1.0 - smoothstep(14.0, 30.0, eye));
      }
      Mix m = Mix(vec3(0.0), vec2(0.0), 0.0);
      if (footprint < 1.5) {
        float bare = smoothstep(0.66, 0.8, fbm(xz * 0.9 + 40.0, footprint * 0.9)) * 0.5;
        lay(m, 0, turf * (1.0 - bare), 2.4, xz, grassColour);
        lay(m, 7, rubble + turf * bare * 0.6 + litter * (0.2 + bare), 3.0, xz, mix(mix(sat, vec3(0.13, 0.095, 0.06), 0.35), litterColour, litter));
        // From further off, the one dark clod in the litter scan repeats in rows.
        float far = smoothstep(10.0, 36.0, eye);
        lay(m, 1, litter * (1.0 - far), 1.7, xz, litterColour);
        lay(m, 2, litter * far, 2.0, xz, litterColour);
        lay(m, 2, needles, 2.0, xz, mix(sat * 1.15, vec3(0.095, 0.068, 0.045), smoothstep(0.3, 0.9, canopy)));
        float grey = smoothstep(0.55, 0.75, sat.b / max(sat.r, 0.01));
        lay(m, 3, soil * (1.0 - grey), 2.2, xz, sat);
        lay(m, 4, soil * grey, 1.8, xz, sat * vec3(1.08, 1.0, 0.92));
        made = m.colour / max(m.weight, 1e-4);
        shift = m.bump / max(m.weight, 1e-4);
      } else {
        made = grassColour * turf + (rubble + soil) * sat + litter * litterColour + needles * mix(sat * 1.15, vec3(0.095, 0.068, 0.045), smoothstep(0.3, 0.9, canopy));
        made /= max(turf + rubble + soil + litter + needles, 1e-3);
      }
      // Between the scans underfoot and the 10 m satellite pixels, break up
      // open ground. Reuse the grass patterns and fade the finest marks first.
      // The roads and creek beds painted below replace both colour and bump.
      float felled = c.weight[6], paddock = c.weight[1] + c.weight[3] + c.weight[4];
      float visible = smoothstep(10.0, 50.0, eye) * (1.0 - smoothstep(5.0, 12.0, footprint));
      float amount = visible * (felled + 0.64 * c.weight[5] + 0.44 * paddock);
      if (amount > 0.0) {
        float clumps = (broad - 0.5) * 0.65;
        float marks = 0.0, rows = 0.0;
        if (footprint < 4.0) {
          vec2 q = mat2(0.87, 0.493, -0.493, 0.87) * xz;
          float bend = valueNoise(q * 0.021);
          q += (vec2(bend, broad) - 0.5) * vec2(13.0, 6.0);
          float fine = 1.0 - smoothstep(1.3, 4.0, footprint);
          float field = valueNoise(q * vec2(0.27, 0.15)) - 0.5;
          marks = 0.62 * field * fine + (patchy - 0.5) * (1.0 - smoothstep(0.5, 2.0, footprint));
          // Broken windrows and green regrowth on harvested pine blocks.
          if (felled > 0.0) {
            float streak = valueNoise(q * vec2(0.46, 0.043)) - 0.5;
            float row = 0.55 - 1.3 * smoothstep(0.05, 0.47, abs(fract(q.x * 0.119 + 0.22 * field) - 0.5));
            rows = fine * felled * (0.30 * streak + 0.16 * row * smoothstep(0.40, 0.68, bend));
          }
        }
        float regrowth = smoothstep(0.10, 0.36, clumps + 0.24 * marks);
        made *= mix(vec3(1.0), vec3(0.57, 0.84, 0.62), regrowth * felled * visible);
        made *= 1.0 + amount * clamp(0.65 * clumps + marks + rows, -0.61, 0.78);
        shift += 0.38 * amount * vec2(marks, clumps - rows);
      }
      // Bracken too far off to draw plant by plant.
      float share = min(0.95, 0.4 * c.weight[8] + 0.95 * c.weight[9] + 0.22 * c.weight[10] + 0.35 * c.weight[12] + 0.25 * c.weight[6] + 0.12 * c.weight[7]);
      if (share > 0.0 && eye > 30.0) {
        float fern = bracken(xz, share);
        made = mix(made, vec3(0.034, 0.047, 0.016) * (0.7 + 0.6 * valueNoise(xz * 1.9)), 0.75 * fern * smoothstep(30.0, 48.0, eye));
      }
      float texel; vec2 uv = paintUv(xz, texel);
      if (uv.x >= 0.0) {
        vec4 kind = texture(uPaintKind, uv), shape = texture(uPaintShape, uv);
        // The painted height change tilts the ground too.
        float e = 1.0 / float(textureSize(uPaintShape, 0).x), reach = max(texel, 0.5);
        float k = reach / texel * e;
        vec2 cut = vec2(texture(uPaintShape, uv + vec2(k, 0.0)).r - texture(uPaintShape, uv - vec2(k, 0.0)).r, texture(uPaintShape, uv + vec2(0.0, k)).r - texture(uPaintShape, uv - vec2(0.0, k)).r) / (2.0 * reach);
        nGround = normalize(vec3(nGround.x / nGround.y - cut.x, 1.0, nGround.z / nGround.y - cut.y));
        if (kind.a > 0.01) {
          Mix r = Mix(vec3(0.0), vec2(0.0), 0.0);
          vec3 seal = mix(vec3(0.105, 0.100, 0.094), vec3(0.135, 0.127, 0.117), broad), gravel = vec3(0.27, 0.215, 0.155), dirt = mix(vec3(0.25, 0.165, 0.10), sat * 1.6, 0.35), stones = vec3(0.145, 0.117, 0.094), concrete = vec3(0.325, 0.312, 0.285) * (0.82 + 0.3 * valueNoise(xz * 0.9));
          float all_ = kind.r + kind.g + kind.b, slab = max(0.0, all_ - kind.a), bed = max(0.0, kind.a - all_), fallen = bed * smoothstep(0.62, 0.45, nGround.y);
          bed -= fallen; kind.a -= fallen; // no stones lie on the side of a road's fill
          kind.rg -= slab;
          float sand = 0.0;
          vec3 fine = vec3(0.0);
          if (bed > 0.01) {
            // Runs of grey gravel show through on the bar. Fine sand
            // collects in the flattest, siltiest patches.
            float silt = 0.45 * valueNoise(xz * 0.39) + 0.27 * valueNoise(xz * 1.5) + 0.18 * valueNoise(xz * 7.0) + 0.1 * valueNoise(xz * 18.0);
            float flat_ = smoothstep(0.88, 0.995, nGround.y);
            float rim = shape.b + 0.047 * (valueNoise(xz * 6.0) - 0.5);
            float wet = smoothstep(-0.13, -0.01, rim);
            sand = flat_ * smoothstep(0.56, 0.81, silt + 0.06 * (1.0 - wet)) * (1.0 - smoothstep(0.02, 0.23, rim));
            fine = mix(vec3(0.122, 0.104, 0.080), vec3(0.204, 0.173, 0.135), silt) * (1.0 - 0.64 * wet);
            stones = mix(vec3(0.153, 0.145, 0.134), vec3(0.089, 0.085, 0.082), silt);
            // Patches of earth and moss show on steeper cut banks.
            float slope = 1.0 - smoothstep(0.74, 0.98, nGround.y);
            stones = mix(stones, mix(vec3(0.049, 0.030, 0.016), vec3(0.037, 0.045, 0.013), silt), slope);
            stones *= 0.95 - 0.61 * wet;
            gloss = max(gloss, bed * wet * 0.35);
          }
          if (footprint < 1.0) {
            lay(r, 5, kind.r, 2.6, xz, seal);
            lay(r, 4, kind.g, 1.6, xz, gravel);
            lay(r, 3, kind.b, 2.1, xz, dirt);
            lay(r, 6, bed * (1.0 - sand), 1.23, xz, stones);
            lay(r, 4, bed * sand, 1.15, xz, fine);
            lay(r, 5, slab, 2.6, xz, concrete);
          } else { r.colour = seal * kind.r + gravel * kind.g + dirt * kind.b + mix(stones, fine, sand) * bed + concrete * slab; r.weight = kind.a; }
          vec3 roadColour = r.colour / max(r.weight, 1e-4);
          roadColour = mix(roadColour, vec3(0.62, 0.61, 0.57), clamp(shape.g, 0.0, 1.0) * 0.85);
          made = mix(made, roadColour, kind.a);
          shift = mix(shift, r.bump / max(r.weight, 1e-4), kind.a);
          kept = 1.0 - kind.a;
          water = shape.b;
          gloss = max(gloss, uWet * (0.55 * kind.r + 0.35 * kind.g + 0.4 * kind.b));
        }
      }
      made *= 1.0 - 0.65 * vRoots.g;
      // Rain darkens and seals; hollows hold water, and dry from their edges in.
      float puddle = 0.0;
      if (uWet > 0.0 && kept < 1.0 && nGround.y > 0.985) {
        float shore = mix(0.86, 0.62, uWet);
        puddle = smoothstep(0.0, 0.05, uWet) * smoothstep(shore, shore + mix(0.015, 0.08, uWet), fbm(xz * 0.7 + 3.0)) * smoothstep(0.985, 0.998, nGround.y) * (1.0 - kept);
        puddle = puddle > noise ? 1.0 : 0.0; // smooth right to its edge, or a half-wet rim would catch the Sun
      }
      made *= 1.0 - max(uWet, puddle) * mix(0.55, 0.32, clamp(turf, 0.0, 1.0));
      gloss = max(gloss, puddle);
      shift *= 1.0 - puddle;
      if (water > 0.0) { made *= mix(1.0, 0.5, smoothstep(0.0, 0.12, water)); gloss = max(gloss, 0.24 * smoothstep(0.01, 0.13, water)); }
    }
    nGround = normalize(vec3(nGround.x + shift.x * 0.75 * nGround.y, nGround.y, nGround.z + shift.y * 0.75 * nGround.y));
    colour = mix(sat, made, inCore);
  }

  vec4 surface = vec4(0.0);
  float shell = smoothstep(0.1, 0.9, vShell.y * smoothstep(0.35, 0.6, canopy + 0.25 * noise));
  if (shell < 1.0) {
    float s = direct;
    if (s > 0.001) {
      float near = nearSun(vWorld, n, eye, noise);
      s *= near < 1.0 || eye < uNearReach ? near : canopySun(xz, 0.3, slope, noise);
    }
    #ifndef DRY_DAY
    dapple += lampLight(vWorld, nGround);
    #endif
    surface = lightSurface(colour, nGround, toEye, s, open, 0.0, gloss, bounce, colour * dapple);
  }
  if (shell > 0.0) {
    // Once a pixel spans several crowns, use the filtered height already
    // sampled by the vertices. A single gap would flicker as the eye moves.
    float fine = 1.0 - smoothstep(2.0, 9.0, footprint);
    float h = vShell.x, s = direct;
    vec3 nc = n;
    if (fine > 0.0) {
      float crown = treetop(xz, 0.0), e = 4.0;
      vec2 g = vec2(treetop(xz + vec2(e, 0.0), 0.0) - treetop(xz - vec2(e, 0.0), 0.0), treetop(xz + vec2(0.0, e), 0.0) - treetop(xz - vec2(0.0, e), 0.0)) / (2.0 * e);
      nc = normalize(vec3(n.x / n.y - g.x * 0.8 * fine, 1.0, n.z / n.y - g.y * 0.8 * fine));
      h = mix(h, crown, fine);
      if (s > 0.0) s *= mix(1.0, canopySun(xz, crown * 0.95, slope, noise), 0.85 * fine);
    }
    float wrap = clamp((dot(nc, uSunDir) + 0.25) / 1.25, 0.0, 1.0);
    // The survey colour already includes the shade between crowns at midday.
    vec3 leaf = sat * mix(1.0, 1.4, fine);
    vec3 C = leaf * (uSunLight * wrap * s / PI + skyLight(normalize(nc + vec3(0.0, 0.6, 0.0)), bounce) * mix(0.85, 1.0, fine) * (0.55 + 0.45 * smoothstep(0.0, 18.0, h)));
    surface.rgb = mix(surface.rgb, C, shell);
  }
  o = surface;
}`;

export class Ground {
  constructor(renderer, terrain, manifest) {
    this.renderer = renderer;
    this.terrain = terrain;
    this.manifest = manifest;
    this.paint = new GroundPaint(renderer, terrain.demUniforms);
    const { width, height } = manifest.cover;
    this.season = target(width, height, { type: THREE.UnsignedByteType, mips: true });
    this.season.texture.anisotropy = 4;
    this.canopy = dataTexture(new Uint8Array(2560 * 4480), 2560, 4480, { format: THREE.RedFormat, mips: true });
    this.shared = {
      ...this.paint.shared,
      uAlbedo: uniform(this.season.texture), uAlbedoMid: uniform(null), uAlbedoFar: uniform(null),
      ...terrain.normalUniforms,
      uGroundMap: uniform(null),
      uCanopy: uniform(this.canopy),
      uGroundA: uniform(null), uGroundN: uniform(null),
      uGroundMean: uniform(manifest.textures.ground.means.map((m) => vec3(...m))),
      uShell: uniform(new THREE.Vector2(3900, 4800)),
      uClearance: uniform(0),
    };
  }

  async load(size) {
    const { manifest, shared } = this;
    const { files } = manifest;
    const image = (n) => loadTexture(files[n], { anisotropy: 4 });
    const tex = (kind) => loadArray(Array.from({ length: manifest.textures.ground.count }, (_, i) => files[`tex/ground-${i}-${kind}.webp`]), size, 8);
    const [mid, far, a, n, latest, ...seasons] = await Promise.all([
      image(manifest.wideAlbedo.mid.file), image(manifest.wideAlbedo.far.file), tex('a'), tex('n'), image(manifest.albedo.latest), ...manifest.albedo.seasons.map(image),
    ]);
    shared.uAlbedoMid.value = mid;
    shared.uAlbedoFar.value = far;
    shared.uGroundA.value = a;
    shared.uGroundN.value = n;
    this.seasons = { latest, bins: seasons };
    const d = manifest.albedo.latestDate;
    this.latestDate = Date.UTC(d.slice(0, 4), d.slice(4, 6) - 1, d.slice(6, 8));
  }

  setMap(map) {
    const { width, height } = this.manifest.cover;
    this.shared.uGroundMap.value = dataTexture(map, width, height, { filter: THREE.NearestFilter });
  }

  // Ground colour for a date: two-month composites, or the newest pass when it is recent.
  setDate(ms) {
    const date = new Date(ms);
    const start = Date.UTC(date.getUTCFullYear(), 0, 1);
    const key = Math.floor((ms - start) / 86400000);
    if (key === this.dateKey) return;
    this.dateKey = key;
    this.blend ||= pass({
      uniforms: { uA: uniform(null), uB: uniform(null), uC: uniform(null), uMix: uniform(0), uNew: uniform(0) },
      fragment: `uniform sampler2D uA, uB, uC; uniform float uMix, uNew; out vec4 o;
void main() {
  vec3 a = texture(uA, vUv).rgb, b = texture(uB, vUv).rgb, c = texture(uC, vUv).rgb;
  o = vec4(sqrt(mix(mix(a * a, b * b, uMix), c * c, uNew)), 1.0);
}`,
    });
    // Bin k covers two months centred on the first of its second month.
    const t = (key / 365.25) * 6 - 0.5;
    const i = Math.floor(t);
    const u = this.blend.uniforms;
    u.uA.value = this.seasons.bins[(i + 6) % 6];
    u.uB.value = this.seasons.bins[(i + 7) % 6];
    u.uC.value = this.seasons.latest;
    u.uMix.value = smoothstep(0, 1, t - i);
    u.uNew.value = 0.85 * smoothstep(75, 20, Math.abs(ms - this.latestDate) / 86400000);
    draw(this.renderer, this.blend, this.season);
  }

  mesh(shared, patch) {
    const options = {
      glslVersion: THREE.GLSL3,
      defines: { PATCH: `${patch}.0` },
      uniforms: { ...this.terrain.demUniforms, ...this.shared, ...shared, ...pick('uViewProj', 'uCamera', 'uSunDir', 'uSunLight', 'uSH', 'uWet', 'uFrame', 'uNightLights', 'uLamps') },
      vertexShader: VERTEX,
      fragmentShader: FRAGMENT,
      depthFunc: this.renderer.capabilities.reversedDepthBuffer ? THREE.LessDepth : THREE.LessEqualDepth,
    };
    this.material = new THREE.RawShaderMaterial(options);
    this.dry = new THREE.RawShaderMaterial({ ...options, defines: { ...options.defines, DRY_DAY: 1 } });
    this.surface = this.terrain.mesh(this.material, patch);
    // Let trees and buildings hide ground before shading it. At equal depth
    // keep the object on top. Standard depth has too many ties between
    // distant hills for that rule, so keep the original order there.
    if (this.renderer.capabilities.reversedDepthBuffer) this.surface.renderOrder = 80; // after tree cards, before the sky
    return this.surface;
  }

  selectMaterial(wet, nightLights) {
    this.surface.material = wet === 0 && nightLights <= LAMP_THRESHOLD ? this.dry : this.material;
  }

  setCanopy(raster) {
    this.canopy.image.data = raster;
    this.canopy.needsUpdate = true;
  }
}
