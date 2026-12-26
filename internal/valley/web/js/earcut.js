// Fill for a simple polygon by cutting off ears.
export function earcut(ring) {
  const n = ring.length / 2;
  const id = Array.from({ length: n }, (_, i) => i);
  const area = (a, b, c) => (ring[2 * b] - ring[2 * a]) * (ring[2 * c + 1] - ring[2 * a + 1]) - (ring[2 * c] - ring[2 * a]) * (ring[2 * b + 1] - ring[2 * a + 1]);
  let whole = 0;
  for (let i = 0; i < n; i++) whole += ring[2 * i] * ring[2 * ((i + 1) % n) + 1] - ring[2 * ((i + 1) % n)] * ring[2 * i + 1];
  const sign = whole > 0 ? 1 : -1;
  const out = [];
  for (let guard = 0; id.length > 3 && guard < n * n; guard++) {
    let cut = false;
    for (let i = 0; i < id.length; i++) {
      const a = id[(i + id.length - 1) % id.length];
      const b = id[i];
      const c = id[(i + 1) % id.length];
      if (area(a, b, c) * sign <= 0) continue;
      if (id.some((p) => p !== a && p !== b && p !== c && area(a, b, p) * sign >= 0 && area(b, c, p) * sign >= 0 && area(c, a, p) * sign >= 0)) continue;
      out.push(a, b, c);
      id.splice(i, 1);
      cut = true;
      break;
    }
    if (!cut) break;
  }
  if (id.length === 3) out.push(...id);
  return out;
}
