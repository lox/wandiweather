// Decoders for the pipeline's packed rasters (tools/valley/pack.py), shared by
// the main thread and the worker.

export async function gunzip(url) {
  const response = await fetch(url);
  if (!response.ok) throw new Error(`${url}: ${response.status}`);
  const stream = response.body.pipeThrough(new DecompressionStream('gzip'));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

// 16-bit heights: planar-predictor residuals, zigzag, low bytes then high bytes.
export function decodeHeights(bytes, { width, height, base, step }) {
  const n = width * height;
  const q = new Int32Array(n);
  const out = new Float32Array(n);
  for (let r = 0, i = 0; r < height; r++) {
    for (let c = 0; c < width; c++, i++) {
      const z = bytes[i] | (bytes[n + i] << 8);
      const d = z & 1 ? -(z + 1) / 2 : z / 2;
      let p = 0;
      if (r && c) p = q[i - 1] + q[i - width] - q[i - width - 1];
      else if (r) p = q[i - width];
      else if (c) p = q[i - 1];
      q[i] = d + p;
      out[i] = base + q[i] * step;
    }
  }
  return out;
}

// 8-bit planes of left differences, each width * height.
export function decodePlanes(bytes, width, height, count) {
  const planes = [];
  const n = width * height;
  for (let k = 0; k < count; k++) {
    const out = new Uint8Array(n);
    for (let r = 0, i = 0; r < height; r++) {
      let v = 0;
      for (let c = 0; c < width; c++, i++) out[i] = v = (v + bytes[k * n + i]) & 255;
    }
    planes.push(out);
  }
  return planes;
}

// Polylines are stored as a first point then deltas, in tenths of a metre.
export function decodeLine(flat, dims = 2) {
  const out = new Float32Array(flat.length);
  for (let i = 0; i < flat.length; i++) out[i] = flat[i] + (i >= dims ? out[i - dims] : 0);
  for (let i = 0; i < out.length; i++) out[i] /= 10;
  return out;
}
