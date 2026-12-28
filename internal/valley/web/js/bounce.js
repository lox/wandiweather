// One diffuse bounce from the neighbourhood of each point in the valley.
// Cache the colour and illumination geometry separately from the changing
// brightness of the sky, moving cloud shadows and wet ground.
import { THREE, draw, pass, target, uniform } from './gpu.js';
import { pick } from './frame.js';
import { RIDGE_VISIBILITY_GLSL } from './shadows.js';

const FIELD = /* glsl */ `${RIDGE_VISIBILITY_GLSL}
uniform sampler2D uAlbedo, uNormalCore, uGroundMap, uShadeCore;
uniform vec3 uSunDir;
uniform float uLod;
out vec4 o;
void main() {
  // Average the season and slope over a cell. The cover map also contains
  // class IDs so it has no mipmaps. Sample its four quadrants separately.
  vec3 colour = textureLod(uAlbedo, vUv, uLod).rgb;
  vec2 g = textureLod(uNormalCore, vUv, uLod).rg;
  vec3 n = vec3(g.x, sqrt(max(0.01, 1.0 - dot(g, g))), g.y);
  vec2 quarter = 0.25 * fwidth(vUv);
  float canopy = 0.0, sun = 0.0;
  for (int i = 0; i < 4; i++) {
    vec2 p = vUv + quarter * (2.0 * vec2(i & 1, i >> 1) - 1.0);
    canopy += textureLod(uGroundMap, p, 0.0).b;
    sun += ridgeVisibility(textureLod(uShadeCore, p, 0.0).rg, 0.0);
  }
  canopy *= 0.25;
  // RGB holds twice the linear reflectance. Leaves filter the light in
  // dense stands. Alpha holds the direct beam reaching the inclined ground.
  vec3 tint = mix(vec3(1.0), vec3(0.82, 1.0, 0.72), canopy);
  o = vec4(colour * colour * tint, 0.25 * sun * max(dot(n, uSunDir), 0.0) * (1.0 - 0.65 * canopy));
}`;

export class GroundLight {
  constructor(renderer, ground, ridges, width) {
    this.renderer = renderer;
    this.ground = ground;
    const { cover } = ground.manifest;
    const stride = cover.width / width;
    this.field = target(width, cover.height / stride, { type: THREE.UnsignedByteType });
    const { uAlbedo, uNormalCore, uGroundMap } = ground.shared;
    this.material = pass({
      fragment: FIELD,
      uniforms: { uAlbedo, uNormalCore, uGroundMap, uShadeCore: ridges.shared.uShadeCore, uLod: uniform(Math.log2(stride)), ...pick('uSunDir') },
    });
    this.shared = { uBounce: uniform(this.field.texture), uGroundMap, ...pick('uBounceSky', 'uMeanBounce') };
    this.dateKey = null;
  }

  update(ridgesChanged) {
    if (!ridgesChanged && this.dateKey === this.ground.dateKey) return;
    draw(this.renderer, this.material, this.field);
    this.dateKey = this.ground.dateKey;
  }
}

export const BOUNCE_MAP_GLSL = /* glsl */ `
uniform sampler2D uBounce;
vec2 bounceUv(vec2 xz) {
  return (xz - vec2(-5120.0, -7680.0)) / vec2(10240.0, 17920.0);
}
`;

export const BOUNCE_LIGHT_GLSL = /* glsl */ `
uniform vec3 uBounceSky, uMeanBounce;
// Sky view limits diffuse light. The ridge test in cell.a already accounts
// for any terrain between this patch and the Sun.
vec3 bounceChange(vec4 cell, float skyView, float cloud, float wet) {
  vec3 local = cell.rgb * (0.5 * (1.0 - 0.35 * wet)) * (uBounceSky * skyView + uSunLight * (cloud * cell.a / PI));
  return 0.8 * (local - uMeanBounce);
}
// The projection of the lower hemisphere on the receiver is (1 - n.y) / 2.
// Replace its contribution in the sky harmonics without adding it twice.
vec3 skyLight(vec3 n, vec3 change) {
  return max(vec3(0.0), skyLight(n) + change * (0.5 - 0.5 * n.y));
}
`;

export const OBJECT_BOUNCE_GLSL = /* glsl */ `${BOUNCE_MAP_GLSL}${BOUNCE_LIGHT_GLSL}
uniform sampler2D uGroundMap;
vec3 bounceAt(vec2 xz, float cloud, float wet) {
  vec2 uv = bounceUv(xz);
  return bounceChange(textureLod(uBounce, uv, 0.0), textureLod(uGroundMap, uv, 0.0).a, cloud, wet);
}
`;
