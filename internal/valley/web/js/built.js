// Draws what people have built: houses and bridges as solid blocks, and fence
// posts, wires and cables as instances near enough to see.
import { THREE, HEADER, settled, unbounded, uniform } from './gpu.js';
import { CAMERA_GLSL, LIGHT_GLSL, NOISE_GLSL, pick } from './frame.js';
import { COVER_GLSL, SURFACE_GLSL, TREETOP_GLSL } from './ground.js';
import { LINES_GLSL } from './ribbons.js';
import { CAST_GLSL, SHADOW_GLSL } from './shadows.js';
import { WIND_GLSL } from './trees.js';

const SOLID_VERTEX = /* glsl */ `${HEADER}${CAMERA_GLSL}${NOISE_GLSL}${TREETOP_GLSL}${WIND_GLSL}
in vec3 position; in vec4 normal; in vec4 uv; in vec4 tint; in vec4 info;
out vec3 vWorld, vNormal; out vec4 vUv; out vec4 vTint; flat out vec4 vInfo; out float vOpen, vLamp;
// A windsock, with every corner of it given at the hook: k is how far along it and round it the
// corner lies, then its radius and length. The wind's drag lifts it, and without any it hangs slack.
void fly(vec3 hook, vec4 k, out vec3 at, out vec3 n) {
  float w = windAt(hook.xz), lift = atan(0.11 * w * w), slack = 1.0 - lift / 1.5708, a = lift + 0.7 * slack, b = lift - 0.5 * slack * lift;
  vec2 way = normalize(uWind.xy + vec2(-uWind.y, uWind.x) * min(0.03 * w, 0.2) * sin(uTime * 4.0 - k.x * 5.0) * k.x);
  vec3 from = vec3(way * sin(a), -cos(a)).xzy, to = vec3(way * sin(b), -cos(b)).xzy, side = vec3(-way.y, 0.0, way.x);
  n = cos(k.y) * side + sin(k.y) * normalize(cross(mix(from, to, k.x), side)) * (1.0 - 0.65 * slack * smoothstep(0.0, 0.3, k.x));
  at = hook + vec3(way * k.z, 0.0).xzy + k.w * k.x * (from + 0.5 * k.x * (to - from)) + n * k.z * (1.0 - 0.45 * k.x);
}
void main() {
  vWorld = position; vNormal = normal.xyz; if (tint.a * 255.0 > 16.5) fly(position, uv, vWorld, vNormal); vUv = uv; vTint = vec4(tint.rgb * tint.rgb, normal.w); vInfo = vec4(tint.a * 255.0, info.xyz * 255.0); vLamp = 4.0 * info.w * info.w;
  vOpen = 1.0 - 0.5 * smoothstep(3.0, 14.0, treetop(position.xz, 3.0));
  gl_Position = uViewProj * vec4(fromCamera(vWorld), 1.0);
}`;

const SOLID_FRAGMENT = /* glsl */ `${HEADER}${NOISE_GLSL}${LIGHT_GLSL}${SURFACE_GLSL}${SHADOW_GLSL}${LINES_GLSL}${COVER_GLSL}
in vec3 vWorld, vNormal; in vec4 vUv; in vec4 vTint; flat in vec4 vInfo; in float vOpen, vLamp;
uniform vec3 uCamera, uGroundMean[8]; uniform float uFrame, uWet, uNightLights;
uniform sampler2DArray uGroundA; uniform sampler2D uSigns;
out vec4 o;
float seen(float period, float px) { return smoothstep(0.55 * period, 0.18 * period, px); } // is a repeat big enough to draw?
float inside(vec2 p, vec2 half_, float soft) { vec2 d = abs(p) - half_; return smoothstep(soft, -soft, max(d.x, d.y)); }
// How far broken rock stands out at a point on one of its faces, in metres: parted along its joints, then chipped, then grained.
float broken(vec2 q, float seed, float px) {
  q += 0.10 * vec2(valueNoise(q * 3.1 + seed * 70.0), valueNoise(q * 3.1 + seed * 70.0 + 40.0));
  float joint = abs(valueNoise(q * vec2(2.2, 5.0) + seed * 90.0) - 0.5), chip = abs(valueNoise(q * vec2(8.0, 19.0) + seed * 50.0) - 0.5);
  return 0.03 * smoothstep(0.0, 0.10, joint) + 0.06 * joint + seen(0.06, px) * (0.008 * smoothstep(0.0, 0.2, chip) + 0.012 * chip) + seen(0.025, px) * (0.006 * valueNoise(q * vec2(17.0, 52.0)) + 0.005 * valueNoise(q * 71.0));
}
// Glass: the sky or trees opposite, over what shows of the room behind.
vec3 glazed(vec3 room, vec3 n, vec3 toEye, float sun, float open) {
  float f = 0.04 + 0.96 * pow(1.0 - max(dot(n, toEye), 0.0), 5.0);
  vec3 r = reflect(-toEye, n);
  return room + skyLight(normalize(r + vec3(0.0, 0.15, 0.0))) * vOpen * open * f * 1.6 + uSunLight * pow(max(dot(n, normalize(toEye + uSunDir)), 0.0), 900.0) * 12.0 * sun;
}
// A plain room as seen through a point on its front wall: panelled below, with pictures
// and tables. rgb is what it reflects; by day light falls off away from the glass, and by
// night it comes from lamps that hang down the middle.
vec3 room(vec3 at, vec3 way, vec2 size, float seed, out float day, out float night) {
  float deep = 4.0 + 2.0 * fract(seed * 7.0);
  way += vec3(1e-5); at.xy = clamp(at.xy, vec2(0.01), size - 0.01);
  vec3 t3 = (vec3(step(0.0, way.x) * size.x, step(0.0, way.y) * size.y, deep) - at) / way;
  float t = min(t3.x, min(t3.y, t3.z));
  vec3 hit = at + way * t, wood = vec3(0.13, 0.066, 0.034), c = mix(vec3(0.50, 0.42, 0.28), vec3(0.46, 0.45, 0.41), step(0.5, fract(seed * 3.0)));
  if (t == t3.y) c = way.y < 0.0 ? wood * 0.7 : c * 1.1;
  else {
    vec2 w = t == t3.z ? hit.xy : hit.zy;
    float h = hash1(uint(w.x / 0.9 + 64.0 + seed * 255.0));
    vec2 d = abs(vec2(fract(w.x / 0.9) - 0.5, w.y - 1.62)) - vec2(0.2 + 0.1 * h, 0.15 + 0.13 * h);
    if (w.y < 0.95) c = wood * (w.y > 0.89 ? 1.7 : 1.0);
    else if (max(d.x, d.y) < 0.0 && h > 0.35) c = max(d.x, d.y) > -0.03 ? vec3(0.03, 0.024, 0.02) : vec3(0.08) + 0.34 * hash23(ivec2(h * 900.0, 3));
  }
  float down_ = (0.75 - at.y) / way.y;
  if (way.y < 0.0 && down_ > 0.0 && down_ < t) {
    vec3 q = at + way * down_;
    vec2 f = abs(fract(q.xz / vec2(2.0, 1.8) - 0.1) - 0.5);
    if (f.x < 0.3 && f.y < 0.22) { hit = q; t = down_; c = wood * 2.1; }
  }
  vec3 bulb = vec3((floor(hit.x / 2.2) + 0.5) * 2.2, size.y - 0.45, deep * 0.5), away = bulb - hit, past = bulb - at;
  day = 0.16 * exp(-0.55 * hit.z);
  night = 0.22 + 1.6 / (dot(away, away) + 0.7);
  float along = dot(past, way);
  if (along > 0.0 && along < t && length(past - way * along) < 0.07) { c = vec3(1.0, 0.9, 0.7); night = 9.0; }
  return c;
}
void main() {
  int material = int(vInfo.x + 0.5), opening = int(vInfo.y + 0.5); bool cloth = material == 12 || material == 17;
  float seed = vInfo.z / 255.0, lit = vInfo.w / 255.0, noise = dither(gl_FragCoord.xy, uFrame), eye = distance(uCamera, vWorld);
  vec3 n = normalize(vNormal), toEye = normalize(uCamera - vWorld), albedo = vTint.rgb, glow = vec3(0.0);
  vec2 uv = vUv.xy, ux = dFdx(uv), uy = dFdy(uv);
  vec3 dx = dFdx(vWorld), dy = dFdy(vWorld);
  float det = ux.x * uy.y - ux.y * uy.x, px = max(length(ux), length(uy));
  vec3 across = (dx * uy.y - dy * ux.y) * sign(det), down = (dy * ux.x - dx * uy.x) * sign(det);
  across /= max(length(across), 1e-9); down /= max(length(down), 1e-9);
  float cloud = cloudSun(vWorld), sun = ridgeSun(vWorld.xz, 3.0) * cloud;
  float gloss = 0.0, ao = vTint.a * vOpen; vec2 bump = vec2(0.0); vec3 dapple = vec3(0.0);
  float stain = valueNoise(uv * vec2(1.7, 0.35) + seed * 91.0);
  if (material == 0 || material == 3) { // corrugated iron, ribs running down the sheet
    float period = material == 0 ? 0.076 : 0.19, rib = seen(period, px);
    bump.x = cos(uv.x / period * 6.2832) * 0.7 * rib;
    float sheet = abs(fract(uv.x / 0.762) - 0.5);
    albedo *= 1.0 - 0.18 * smoothstep(0.485, 0.497, sheet) * seen(0.05, px);
    albedo *= 0.86 + 0.26 * stain;
    // Old galvanising blooms with rust along its streaks.
    float streaks = 0.45 * valueNoise(uv * vec2(1.1, 0.22) + seed * 40.0) + 0.3 * valueNoise(uv * vec2(9.0, 0.5) + seed * 13.0) + 0.25 * valueNoise(uv * vec2(34.0, 1.6));
    streaks += 0.3 * (hash1(uint(floor(uv.x / 0.762) + 4096.0 + seed * 255.0)) - 0.5); // some sheets are newer than others
    float rust = smoothstep(0.55, 0.95, streaks + 0.3 * step(0.72, seed) - 0.06);
    rust *= 1.0 - lit; // unless it has a baked finish
    albedo = mix(albedo, vec3(0.19, 0.075, 0.035), rust * 0.55);
    gloss = 0.32 * (1.0 - rust);
    if (opening == 0 && vUv.z > 1.5) { // paint flaking off a roof along its ribs, or lichen growing over it: see FLAKING in joinery.js
      bool grown = vUv.z > 2.5; float patch_ = 0.4 * valueNoise(uv * vec2(1.3, 0.7) + seed * 61.0) + 0.6 * valueNoise(uv * vec2(5.3, grown ? 0.9 : 1.9) + seed * 37.0);
      float fleck = 0.6 * valueNoise(uv * vec2(13.2, grown ? 1.3 : 3.0) + seed * 23.0) + 0.4 * valueNoise(uv * vec2(31.0, grown ? 4.0 : 9.0)), soft = grown ? 0.08 : 0.025;
      albedo = mix(albedo, grown ? vec3(0.088, 0.068, 0.026) : vec3(0.52, 0.52, 0.48), (grown ? 0.8 : 0.9) * smoothstep(vUv.w - soft, vUv.w + soft, 0.45 * patch_ + 0.55 * mix(0.5, fleck, seen(0.09, px))));
      gloss *= grown ? 0.0 : 0.3;
    }
  } else if (material == 1) { // weatherboard
    float row = uv.y / 0.165, f = fract(row), b = seen(0.165, px);
    bump.y = mix(0.0, -0.22, b);
    albedo *= mix(0.93, 1.0 - 0.6 * smoothstep(0.10, 0.0, f), b);
    albedo *= 0.94 + 0.1 * hash2(ivec2(floor(row), floor(uv.x / 3.4 + hash1(uint(max(floor(row), 0.0))) * 7.0)));
    albedo *= 0.88 + 0.16 * stain;
  } else if (material == 2) { // brick in running bond
    vec2 k = uv / vec2(0.24, 0.086); k.x += 0.5 * mod(floor(k.y), 2.0);
    vec2 f = fract(k); float b = seen(0.086, px);
    float mortar = 1.0 - smoothstep(0.02, 0.05, min(f.x, 1.0 - f.x)) * smoothstep(0.05, 0.13, min(f.y, 1.0 - f.y));
    float tone = 0.72 + 0.56 * hash2(ivec2(floor(k)));
    albedo = mix(albedo * 1.06, mix(albedo * tone, vec3(0.36, 0.33, 0.28), mortar), b);
  } else if (material == 15) { // old brickwork, a long brick and a short one by turns, no two fired alike
    vec2 fade = vec2(seen(0.115, length(vec2(ux.x, uy.x))), seen(0.0765, length(vec2(ux.y, uy.y))));
    float row = floor(uv.y / 0.0765), k = uv.x / 0.345 + 0.5 * mod(row, 2.0), u = fract(k) * 0.345, end = step(0.23, u), wide = mix(0.23, 0.115, end);
    vec2 f = vec2(u - 0.23 * end, fract(uv.y / 0.0765) * 0.0765), d = min(f, vec2(wide, 0.0765) - f), joint = 1.0 - smoothstep(vec2(0.003), vec2(0.009), d);
    ivec2 which = ivec2(floor(k) * 2.0 + end, row); float a = hash2(which), b = hash2(which + 977), gap = max(joint.x * fade.x, joint.y * fade.y);
    vec3 fired = mix(vec3(1.10, 0.94, 0.84), vec3(0.88, 1.04, 1.14), b) * (0.85 + 0.3 * a) * (a < 0.1 ? 0.8 : 1.0);
    albedo *= mix(vec3(0.94), fired, fade.x * fade.y) * (0.86 + 0.28 * stain);
    albedo = mix(albedo, mix(albedo, vec3(0.33, 0.275, 0.205), 0.62), mix(0.26, gap, fade.y));
    bump.y = joint.y * (f.y < 0.038 ? 0.45 : -0.45) * fade.y;
  } else if (material == 4) { // sawn timber, grain along it
    float g = valueNoise(vec2(uv.x * 1.6, uv.y * 46.0) + seed * 9.0);
    albedo *= mix(1.0, 0.7 + 0.6 * g, seen(0.03, px)) * (0.85 + 0.3 * valueNoise(uv * vec2(0.6, 7.0)));
    if (opening == 0) { float board = fract(uv.y / 0.14); albedo *= 1.0 - 0.6 * smoothstep(0.06, 0.0, min(board, 1.0 - board)) * seen(0.14, px); }
    else { // or whole, silvered by the weather with the red wood showing here and there, and cracked along the grain
      albedo *= mix(vec3(1.0), vec3(1.5, 0.92, 0.55), 0.8 * (1.0 - lit) * smoothstep(0.6, 0.95, valueNoise(uv * vec2(0.7, 5.0) + seed * 31.0)));
      albedo *= 1.0 - 0.65 * smoothstep(0.80, 0.93, valueNoise(vec2(uv.x * 1.1, uv.y * 27.0) + seed * 5.0)) * seen(0.04, px);
    }
  } else if (material == 5) {
    if (opening == 0) albedo *= (0.8 + 0.4 * fbm(uv * 3.0)) * mix(1.0, 0.72 + 0.56 * valueNoise(uv * 85.0), seen(0.03, px));
    else { // or rock, darker in its breaks, with dust and lichen where it faces the sky
      float e = max(px, 0.003), h = broken(uv, seed, px);
      bump = (h - vec2(broken(uv + vec2(e, 0.0), seed, px), broken(uv + vec2(0.0, e), seed, px))) / e;
      albedo *= (0.42 + 11.0 * h) * (0.7 + 0.6 * valueNoise(uv * 6.0 + seed * 20.0)) * mix(1.0, 0.75 + 0.5 * valueNoise(uv * 90.0), seen(0.03, px));
      float grown = 0.4 * valueNoise(uv * 4.3 + seed * 33.0) + 0.35 * valueNoise(uv * 17.0) + 0.25 * valueNoise(uv * 63.0);
      albedo = mix(albedo, vec3(0.20, 0.175, 0.135) * (0.5 + 9.0 * h), 0.7 * smoothstep(0.2, 0.85, n.y) * smoothstep(0.40, 0.60, grown));
    }
  } else if (material == 8) { // palings, each cut a little differently
    float k = uv.x / 0.105, f = fract(k), h = hash1(uint(max(floor(k) + 4096.0, 0.0)));
    if (uv.y > 1.58 + 0.07 * h && px < 0.05) discard;
    albedo *= (0.72 + 0.5 * h) * (1.0 - 0.75 * smoothstep(0.07, 0.02, min(f, 1.0 - f)) * seen(0.1, px)) * (0.75 + 0.35 * smoothstep(0.0, 0.5, uv.y));
  } else if (material == 6) albedo *= 0.82 + 0.26 * valueNoise(uv * vec2(2.2, 9.0) + seed * 17.0);
  else if (material == 7) gloss = 0.4;
  else if (material == 14) { // a clipped hedge: small leaves with dark gaps between
    vec3 leaf = vec3(valueNoise(uv * 38.0 + seed), valueNoise(uv * 38.0 + 17.0 + seed), valueNoise(uv * 9.0 + seed)), near = vec3(seen(0.05, px), seen(0.05, px), 1.0);
    leaf = mix(vec3(0.5), leaf, near);
    albedo *= (0.35 + 1.3 * leaf.x * leaf.y * 2.0) * (0.7 + 0.6 * leaf.z);
    bump = (leaf.xy - 0.5) * 2.2;
  }
  else if (material == 10) {
    vec4 sign_ = textureGrad(uSigns, uv, ux, uy);
    if (sign_.a < 0.04 + 0.92 * noise) discard;
    if (opening == 0) albedo *= pow(sign_.rgb, vec3(2.2)); // or it is the back of one
  } else if (material == 16) { // chain mesh of 3 mm wire, crossing every 50 mm: as much of it as falls within a pixel
    vec2 k = vec2(uv.x + uv.y, uv.x - uv.y) * 0.7071 / 0.05, off = (0.5 - abs(fract(k) - 0.5)) * 0.05;
    vec2 wire = mix(vec2(0.064), clamp((0.0016 + 0.5 * px - off) / px, 0.0, min(1.0, 0.0032 / px)), seen(0.05, px));
    if (1.0 - (1.0 - wire.x) * (1.0 - wire.y) < noise) discard;
    gloss = 0.3;
  } else if (material == 13) glow = vec3(1.0, 0.72, 0.38) * uNightLights * 16.0;
  else if (material == 9) { // the road's own seal, carried over a bridge with its lines, and shaded as the road is
    Cover c = coverNear(vWorld.xz, px); ao = skyUnder(c); dapple = leafLight(c, sun);
    vec3 a = pow(textureGrad(uGroundA, vec3(vWorld.xz / 2.6, 5.0), dx.xz / 2.6, dy.xz / 2.6).rgb, vec3(2.2)) / uGroundMean[5];
    albedo *= mix(vec3(dot(a, vec3(0.3, 0.55, 0.15))), a, 0.55) * mix(0.875, 1.125, valueNoise(vWorld.xz * 0.045 + 9.0));
    if (vInfo.z > 0.5) albedo = mix(albedo, vec3(0.62, 0.61, 0.57), 0.85 * roadLines(int(vInfo.z + 0.5), abs(uv.x - vUv.w), vUv.z, uv.y, px));
  }

  if (cloth && dot(n, toEye) < 0.0) n = -n;
  if (sun > 0.001) sun *= nearSun(vWorld, cloth ? n * sign(dot(n, uSunDir)) : n, eye, noise);
  if (material == 11) {
    float day, night;
    vec3 look = vec3(dot(-toEye, across), dot(-toEye, down), dot(toEye, n)), inside_ = room(vec3(uv, 0.0), look, vUv.zw, seed, day, night);
    if (opening == 1) { inside_ = vTint.rgb * (0.8 + 0.4 * valueNoise(vec2(uv.x * 26.0, seed * 50.0))); day = 0.6; night = 0.8; } // a blind drawn down behind it
    // No old pane is quite flat, so the Sun shows in it as a small crooked patch.
    vec2 wave = (vec2(valueNoise(uv * 2.7 + seed * 50.0), valueNoise(uv * 2.7 + seed * 50.0 + 40.0)) - 0.5) * 0.035;
    float glint = 25.0 * pow(max(dot(normalize(n + across * wave.x + down * wave.y), normalize(toEye + uSunDir)), 0.0), 16000.0);
    o = vec4(glazed(inside_ * day * skyLight(n) * vTint.a, n, toEye, 0.0, vTint.a * vTint.a) + uSunLight * glint * sun + inside_ * night * vec3(1.0, 0.60, 0.29) * uNightLights * lit, 1.0);
    return;
  }
  if (opening > 0 && uv.y < vUv.w && uv.y > 0.0) {
    float L = vUv.z, H = vUv.w, soft = max(px * 0.6, 0.004);
    if (opening == 3) { // roller door
      float w = min(L * 0.36, 2.3), h = min(H - 0.35, 2.9), d = inside(vec2(uv.x - L * 0.5, uv.y - h * 0.5), vec2(w, h * 0.5), soft);
      vec3 door = vec3(0.30, 0.31, 0.30) * (0.85 + 0.2 * step(0.5, fract(uv.y / 0.09)) * seen(0.09, px));
      albedo = mix(albedo, door, d); bump *= 1.0 - d;
    } else {
      float storey = H > 4.6 ? 2.7 : 10.0, y = mod(uv.y, storey), floor_ = floor(uv.y / storey);
      float bays = max(1.0, floor(L / (opening == 4 ? 3.4 : 2.9))), bw = L / bays, bay = clamp(floor(uv.x / bw), 0.0, bays - 1.0), x = uv.x - (bay + 0.5) * bw;
      float h = hash2(ivec2(bay + 17.0 * floor_, seed * 255.0 + 31.0 * vNormal.x * 3.0));
      bool door = opening != 1 && floor_ == 0.0 && bay == floor(bays * 0.5);
      vec2 half_ = opening == 4 ? vec2(bw * 0.44, 1.0) : vec2(min(bw * 0.36, 0.45 + 0.42 * h), 0.62);
      float mid = opening == 4 ? 1.45 : 1.55;
      if (door) { half_ = vec2(0.46, 1.04); mid = 1.04; }
      float there = opening == 4 || door || (h > 0.16 && L > 1.7) ? 1.0 : 0.0;
      vec2 p = vec2(x, y - mid);
      float frame = inside(p, half_ + 0.075, soft) * there, pane = inside(p, half_, soft) * there;
      albedo = mix(albedo, vec3(0.62, 0.60, 0.55), frame); bump *= 1.0 - frame; ao = mix(ao, vOpen, frame);
      if (door) {
        vec3 paint = h < 0.4 ? vec3(0.05, 0.10, 0.075) : h < 0.7 ? vec3(0.20, 0.05, 0.035) : vec3(0.32, 0.27, 0.2);
        albedo = mix(albedo, paint * (1.0 - 0.3 * inside(p - vec2(0.0, 0.42), vec2(0.28, 0.4), 0.02)), pane);
      } else if (pane > 0.0) {
        // A dim room, with a curtain either side.
        float bars = 1.0 - (1.0 - smoothstep(0.012, 0.022 + soft, abs(p.x))) * step(0.5, half_.x) * (opening == 4 ? 0.0 : 1.0);
        bars *= opening == 4 ? 1.0 : smoothstep(0.012, 0.022 + soft, abs(p.y));
        float curtain = smoothstep(0.55, 0.62, abs(p.x) / half_.x) * step(0.35, h);
        vec3 glass = glazed(mix(vec3(0.018), vec3(0.24, 0.22, 0.18), curtain) * skyLight(n) * 0.9, n, toEye, sun, 1.0);
        float on = step(1.0 - lit * 0.75, hash2(ivec2(bay * 7.0 + floor_ * 3.0, seed * 255.0)));
        vec3 warm = mix(vec3(1.0, 0.40, 0.10), vec3(1.0, 0.62, 0.38), h); // bulbs of 2700 to 4000 K
        glow = warm * uNightLights * on * (0.35 + 0.65 * (1.0 - curtain) + 0.3 * curtain) * pane * bars;
        vec3 L_ = mix(albedo * (uSunLight / PI * max(dot(n, uSunDir), 0.0) * sun + skyLight(n)), glass, bars);
        if (pane > noise) { o = vec4(L_ + glow, 1.0); return; }
      }
    }
  }
  n = normalize(n + across * bump.x + down * bump.y);
  if (dot(n, toEye) < -0.2) n = -n;
  albedo *= 1.0 - 0.35 * uWet * (material == 0 || material == 3 ? 0.3 : 1.0);
  // What reaches the underside of a thing has come off walls and paths as well as grass.
  vec3 bounce = bounceAt(vWorld.xz, cloud, uWet);
  vec3 under = skyLight(n, bounce); albedo *= mix(vec3(1.0), dot(under, vec3(0.3, 0.5, 0.2)) / max(under, vec3(1e-6)), 0.6 * max(-n.y, 0.0));
  glow += albedo * vec3(1.0, 0.60, 0.29) * uNightLights * vLamp;
  if (cloth) glow += albedo * 0.4 * (uSunLight / PI * max(-dot(n, uSunDir), 0.0) * sun + skyLight(-n, bounce)); // light comes through cloth
  o = lightSurface(albedo, n, toEye, sun, ao, gloss, uWet * 0.45 * max(n.y, 0.0), bounce, albedo * dapple + glow);
}`;

const THIN_COMMON = /* glsl */ `
uniform float uPerRadian; // pixels to a radian at the middle of the view
out vec3 vWorld, vNormal, vShow; flat out int vKind; out float vUp; // vShow is how much of it to draw, and for a wire the metres along it and -1 to 1 across
`;

const POST_VERTEX = /* glsl */ `${HEADER}${CAMERA_GLSL}${THIN_COMMON}
in vec3 position; in vec3 normal; in vec4 post;
void main() {
  int kind = int(post.w); float tall = fract(post.w) * 10.0;
  vec3 at = post.xyz;
  float eye = distance(at, uCamera), a = fract(sin(dot(at.xz, vec2(12.99, 78.23))) * 43758.5) * 6.2832;
  vec2 size = kind == 0 ? vec2(0.12) : kind == 1 ? vec2(0.035) : kind == 2 ? vec2(0.11) : vec2(0.10, 0.025);
  float least = 0.8 * eye / uPerRadian;
  vShow = vec3(min(1.0, size.x / least) * (1.0 - smoothstep(kind == 1 ? 90.0 : 230.0, kind == 1 ? 120.0 : 290.0, eye)), 0.0, 0.0);
  size = max(size, vec2(least));
  float c = cos(a), s = sin(a); mat2 turn = kind == 3 ? mat2(1.0) : mat2(c, s, -s, c);
  vec3 p = vec3(turn * (position.xz * size), position.y * tall - 0.05 * (1.0 - position.y)).xzy;
  p.xz += (kind == 0 ? 0.05 : 0.02) * vec2(sin(a * 7.0), cos(a * 5.0)) * position.y * tall;
  vWorld = at + p; vNormal = vec3(turn * normal.xz, normal.y).xzy; vKind = kind; vUp = position.y;
  gl_Position = uViewProj * vec4(fromCamera(vWorld), 1.0);
}`;

const WIRE_VERTEX = /* glsl */ `${HEADER}${CAMERA_GLSL}${THIN_COMMON}
in vec3 position; // along, side, which wire
in vec3 from, to; in float kind;
uniform vec2 uRange;
void main() {
  float up, r;
  int k = int(position.z + 0.5);
  if (CABLE) { up = 0.0; r = kind; }
  else if (kind < 0.5) { up = k == 0 ? 0.24 : k == 1 ? 0.45 : k == 2 ? 0.67 : k == 3 ? 0.90 : 1.12; r = 0.0022; }
  else { up = k == 0 ? 1.0 : k == 1 ? 1.9 : 2.9; r = k > 2 ? 0.0 : 0.002; }
  vec3 a = fromCamera(from + vec3(0.0, up, 0.0)), b = fromCamera(to + vec3(0.0, up, 0.0)), p = mix(a, b, position.x);
  float eye = length(p), least = 0.55 * eye / uPerRadian;
  vShow = vec3(min(1.0, r / least) * 1.3 * (1.0 - smoothstep(uRange.x, uRange.y, eye)), position.x * distance(from, to), position.y);
  vec3 side = normalize(cross(b - a, p) + 1e-6);
  p += side * position.y * max(r, least);
  vWorld = p + uCamera; vNormal = -p / eye + side * position.y * 1.5 + vec3(0.0, 0.3, 0.0); vKind = CABLE ? 9 : 8; vUp = 1.0;
  gl_Position = r <= 0.0 ? vec4(0.0, 0.0, -9.0, 1.0) : uViewProj * vec4(p, 1.0);
}`;

const THIN_FRAGMENT = /* glsl */ `${HEADER}${NOISE_GLSL}${LIGHT_GLSL}${SHADOW_GLSL}
in vec3 vWorld, vNormal, vShow; flat in int vKind; in float vUp;
uniform vec3 uCamera; uniform float uFrame, uWet;
out vec4 o;
void main() {
  float noise = dither(gl_FragCoord.xy, uFrame);
  if (noise > vShow.x) discard;
  vec3 n = normalize(vNormal), albedo = vec3(0.24, 0.24, 0.235);
  if (vKind == 0 || vKind == 2) albedo = vec3(0.185, 0.155, 0.125) * (0.7 + 0.6 * valueNoise(vec2(vWorld.x * 30.0 + vWorld.z * 30.0, vWorld.y * 3.0)));
  else if (vKind == 1) albedo = vec3(0.055, 0.05, 0.045);
  else if (vKind == 3) albedo = vUp > 0.78 && vUp < 0.88 ? vec3(0.45, 0.02, 0.015) : vec3(0.68);
  else if (vKind == 9) albedo *= 1.0 - 0.6 * smoothstep(0.3, 0.9, sin((vShow.y / 0.034 + 0.45 * vShow.z) * 6.2832)) * smoothstep(0.014, 0.005, fwidth(vShow.y));
  float sun = ridgeSun(vWorld.xz, 1.0) * cloudSun(vWorld);
  if (sun > 0.001) sun *= nearSun(vWorld, n, distance(uCamera, vWorld), noise);
  vec3 direct = uSunLight / PI * max(dot(n, uSunDir), 0.0) * sun, sky = skyLight(n) * (0.55 + 0.45 * vUp);
  albedo *= 1.0 - 0.3 * uWet;
  o = contactLight(albedo * (direct + sky), albedo * sky, albedo * direct);
}`;

const REACH = { posts: 300, wires: 130 };

export class Built {
  constructor({ solids, tiles, cables }, signs, shared) {
    this.group = new THREE.Group();
    this.casters = new THREE.Group();
    this.perRadian = uniform(1000);
    const common = { ...shared, ...pick('uViewProj', 'uCamera', 'uSunDir', 'uSunLight', 'uSH', 'uFrame', 'uWet', 'uNightLights', 'uWind', 'uGusts', 'uTime'), uPerRadian: this.perRadian };
    const material = (vertexShader, fragmentShader, defines = {}, uniforms = {}) => new THREE.RawShaderMaterial({ glslVersion: THREE.GLSL3, side: THREE.DoubleSide, vertexShader, fragmentShader, defines, uniforms: { ...common, ...uniforms } });

    const solid = material(SOLID_VERTEX, SOLID_FRAGMENT, {}, { uSigns: uniform(signs) });
    const cast = material(`${HEADER}${CAST_GLSL}\nin vec3 position; in vec4 tint; void main() { gl_Position = tint.a * 255.0 > 15.5 ? vec4(0.0, 0.0, -9.0, 1.0) : castPosition(position); }`, // all but chain mesh and windsocks
      `${HEADER}\nout vec4 o; void main() { o = vec4(1.0); }`);
    cast.colorWrite = false;
    this.blocks = solids.map(({ reach, position, normal, uv, tint, info, index }) => {
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.BufferAttribute(position, 3));
      g.setAttribute('normal', new THREE.BufferAttribute(normal, 4, true));
      g.setAttribute('uv', new THREE.BufferAttribute(uv, 4));
      g.setAttribute('tint', new THREE.BufferAttribute(tint, 4, true));
      g.setAttribute('info', new THREE.BufferAttribute(info, 4, true));
      g.setIndex(new THREE.BufferAttribute(index, 1));
      g.computeBoundingBox();
      const box = g.boundingBox.clone();
      settled(unbounded(g));
      const mesh = new THREE.Mesh(g, solid);
      const shade = new THREE.Mesh(g, cast);
      mesh.frustumCulled = shade.frustumCulled = false;
      this.group.add(mesh);
      this.casters.add(shade);
      return { reach, box, mesh, shade };
    });

    // A post: four sides and a top, one unit tall.
    const post = { position: [], normal: [], index: [] };
    for (const [n, a, b] of [[[1, 0, 0], [0, 0, 1], 0], [[-1, 0, 0], [0, 0, -1], 0], [[0, 0, 1], [-1, 0, 0], 0], [[0, 0, -1], [1, 0, 0], 0], [[0, 1, 0], [1, 0, 0], 1]]) {
      const first = post.position.length / 3;
      for (const [i, j] of [[-1, 0], [1, 0], [1, 1], [-1, 1]]) {
        if (b) post.position.push(i / 2, 1, j - 0.5);
        else post.position.push(n[0] / 2 + (a[0] * i) / 2, j, n[2] / 2 + (a[2] * i) / 2);
        post.normal.push(...n);
      }
      post.index.push(first, first + 1, first + 2, first, first + 2, first + 3);
    }
    const postPosition = new THREE.BufferAttribute(new Float32Array(post.position), 3);
    const postNormal = new THREE.BufferAttribute(new Float32Array(post.normal), 3);
    const strand = (count) => {
      const p = [];
      const index = [];
      for (let k = 0; k < count; k++) {
        p.push(0, -1, k, 1, -1, k, 0, 1, k, 1, 1, k);
        index.push(...[0, 1, 2, 1, 3, 2].map((i) => i + 4 * k));
      }
      return { position: new THREE.BufferAttribute(new Float32Array(p), 3), index };
    };
    const instanced = (data, stride, attributes, base, mat) => {
      const g = unbounded(new THREE.InstancedBufferGeometry());
      for (const [name, a] of Object.entries(base.attributes)) g.setAttribute(name, a);
      g.setIndex(base.index);
      const buffer = new THREE.InstancedInterleavedBuffer(data, stride);
      for (const [name, size, offset] of attributes) g.setAttribute(name, new THREE.InterleavedBufferAttribute(buffer, size, offset));
      g.instanceCount = data.length / stride;
      const mesh = new THREE.Mesh(g, mat);
      mesh.frustumCulled = false;
      this.group.add(mesh);
      return mesh;
    };
    const posts = material(POST_VERTEX, THIN_FRAGMENT);
    const wires = material(WIRE_VERTEX, THIN_FRAGMENT, { CABLE: 'false' }, { uRange: uniform(new THREE.Vector2(90, 125)) });
    const hung = material(WIRE_VERTEX, THIN_FRAGMENT, { CABLE: 'true' }, { uRange: uniform(new THREE.Vector2(3000, 4500)) });
    const box = { attributes: { position: postPosition, normal: postNormal }, index: post.index };
    const five = strand(5);
    const one = strand(1);
    const ends = [['from', 3, 0], ['to', 3, 3], ['kind', 1, 6]];
    this.tiles = tiles.map(({ key: [x, z], posts: p, wires: w }) => ({
      x, z,
      posts: p.length ? instanced(p, 4, [['post', 4, 0]], box, posts) : null,
      wires: w.length ? instanced(w, 7, ends, { attributes: { position: five.position }, index: five.index }, wires) : null,
    }));
    if (cables.length) instanced(cables, 7, ends, { attributes: { position: one.position }, index: one.index }, hung);
  }

  select(eye, frustum, clearance, perRadian) {
    this.perRadian.value = perRadian;
    const box = new THREE.Box3();
    for (const { box: b, mesh, reach } of this.blocks) {
      box.copy(b).translate(new THREE.Vector3(-eye.x, -eye.y, -eye.z));
      box.min.y -= 12;
      mesh.visible = box.distanceToPoint(new THREE.Vector3()) < reach && frustum.intersectsBox(box);
    }
    for (const t of this.tiles) {
      const d = Math.hypot(Math.max(0, Math.abs(t.x - eye.x) - 128), Math.max(0, Math.abs(t.z - eye.z) - 128), clearance);
      if (t.posts) t.posts.visible = d < REACH.posts;
      if (t.wires) t.wires.visible = d < REACH.wires;
    }
  }

  cast({ centre, radius }) {
    for (const { box, shade, reach } of this.blocks) shade.visible = box.distanceToPoint(centre) < Math.min(radius * 1.6, reach);
  }
}
