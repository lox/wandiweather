// Small helpers over three.js for fullscreen passes and shared shader state.
import * as THREE from '../vendor/three.js';

export { THREE };

export const HEADER = /* glsl */ `
precision highp float;
precision highp int;
precision highp sampler2D;
precision highp sampler3D;
precision highp sampler2DArray;
precision highp sampler2DShadow;
#define PI 3.14159265359
#define saturate(x) clamp(x, 0.0, 1.0)
`;

const TRIANGLE = new THREE.BufferGeometry();
TRIANGLE.boundingSphere = new THREE.Sphere();
TRIANGLE.setAttribute('position', new THREE.BufferAttribute(new Float32Array([-1, -1, 0, 3, -1, 0, -1, 3, 0]), 3));

const quadScene = new THREE.Scene();
const quadCamera = new THREE.Camera();
quadCamera.updateProjectionMatrix = () => {}; // three calls this when depth is reversed
const quad = new THREE.Mesh(TRIANGLE);
quad.frustumCulled = false;
quadScene.add(quad);

// Geometry three.js should neither cull nor measure.
export function unbounded(geometry) {
  geometry.boundingSphere = new THREE.Sphere();
  return geometry;
}

// Memory is short, so what never changes is dropped here once the GPU has its copy.
const forget = (texture) => { texture.image.data = null; };
function forgetArray() { this.array = null; }
export function settled(geometry) {
  for (const a of [geometry.index, ...Object.values(geometry.attributes)]) (a.data ?? a).onUpload(forgetArray);
  return geometry;
}

export function pass({ fragment, uniforms = {}, defines = {}, blend, depthTest = false }) {
  const material = new THREE.RawShaderMaterial({
    glslVersion: THREE.GLSL3,
    uniforms,
    defines,
    depthTest,
    depthWrite: false,
    blending: blend ? THREE.CustomBlending : THREE.NoBlending,
    vertexShader: `${HEADER}
in vec3 position; out vec2 vUv;
void main() { vUv = position.xy * 0.5 + 0.5; gl_Position = vec4(position.xy, 1.0, 1.0); }`,
    fragmentShader: `${HEADER}\nin vec2 vUv;\n${fragment}`,
  });
  if (blend) Object.assign(material, blend);
  return material;
}

export function draw(renderer, material, target = null, layer = 0) {
  quad.material = material;
  renderer.setRenderTarget(target, layer);
  renderer.render(quadScene, quadCamera);
}

export function target(width, height, { type = THREE.HalfFloatType, format = THREE.RGBAFormat, filter = THREE.LinearFilter, wrap = THREE.ClampToEdgeWrapping, depth = false, mips = false, count = 1 } = {}) {
  const rt = new THREE.WebGLRenderTarget(width, height, {
    type, format, count,
    minFilter: mips ? THREE.LinearMipmapLinearFilter : filter,
    magFilter: filter,
    wrapS: wrap,
    wrapT: wrap,
    generateMipmaps: mips,
    depthBuffer: depth,
    colorSpace: THREE.NoColorSpace,
  });
  return rt;
}

export function dataTexture(data, width, height, { format = THREE.RGBAFormat, type = THREE.UnsignedByteType, filter = THREE.LinearFilter, wrap = THREE.ClampToEdgeWrapping, mips = false, anisotropy = 1 } = {}) {
  const t = new THREE.DataTexture(data, width, height, format, type);
  t.minFilter = mips ? THREE.LinearMipmapLinearFilter : filter;
  t.magFilter = filter;
  t.wrapS = t.wrapT = wrap;
  t.generateMipmaps = mips;
  t.anisotropy = anisotropy;
  t.unpackAlignment = 1;
  t.onUpdate = forget;
  t.needsUpdate = true;
  return t;
}

async function loadImage(url, options = {}) {
  const response = await fetch(url);
  if (!response.ok) throw new Error(`${url}: ${response.status}`);
  return createImageBitmap(await response.blob(), { colorSpaceConversion: 'none', premultiplyAlpha: 'none', ...options });
}

export async function loadTexture(url, { mips = true, wrap = THREE.ClampToEdgeWrapping, anisotropy = 1, resize } = {}) {
  const image = await loadImage(url, resize ? { resizeWidth: resize, resizeHeight: resize, resizeQuality: 'high' } : {});
  const t = new THREE.Texture(image);
  t.flipY = false;
  t.generateMipmaps = mips;
  t.minFilter = mips ? THREE.LinearMipmapLinearFilter : THREE.LinearFilter;
  t.magFilter = THREE.LinearFilter;
  t.wrapS = t.wrapT = wrap;
  t.anisotropy = anisotropy;
  t.needsUpdate = true;
  return t;
}

export function arrayTexture(data, size, layers, { wrap = THREE.ClampToEdgeWrapping, anisotropy = 4, format = THREE.RGBAFormat } = {}) {
  const t = new THREE.DataArrayTexture(data, size, size, layers);
  t.format = format;
  t.type = THREE.UnsignedByteType;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  t.magFilter = THREE.LinearFilter;
  t.wrapS = t.wrapT = wrap;
  t.generateMipmaps = true;
  t.anisotropy = anisotropy;
  t.onUpdate = forget;
  t.needsUpdate = true;
  return t;
}

// Images of one size stacked into a texture array.
export async function loadArray(urls, size, anisotropy) {
  const canvas = new OffscreenCanvas(size, size);
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  const data = new Uint8Array(size * size * 4 * urls.length);
  const images = await Promise.all(urls.map((u) => loadImage(u)));
  images.forEach((image, k) => {
    ctx.drawImage(image, 0, 0, size, size);
    data.set(ctx.getImageData(0, 0, size, size).data, k * size * size * 4);
    image.close();
  });
  return arrayTexture(data, size, urls.length, { wrap: THREE.RepeatWrapping, anisotropy });
}

export const vec2 = (x = 0, y = 0) => new THREE.Vector2(x, y);
export const vec3 = (x = 0, y = 0, z = 0) => new THREE.Vector3(x, y, z);
export const vec4 = (x = 0, y = 0, z = 0, w = 0) => new THREE.Vector4(x, y, z, w);
export const uniform = (value) => ({ value });
