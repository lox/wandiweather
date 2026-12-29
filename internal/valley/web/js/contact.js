// Local shadows from the visible depth buffer. Air already visits a different
// pixel in each block every frame. Sample the horizons there too, so both use
// the same depth-aware reconstruction and temporal antialiasing.
const SETTINGS = /* glsl */ `
uniform bool uContacts;
const float CONTACT_RANGE = 80.0;
`;

export const CONTACT_GLSL = /* glsl */ `${SETTINGS}
uniform mat4 uViewProj;

vec3 surfaceAt(ivec2 at) {
  float depth = texelFetch(uDepth, at, 0).r;
  vec2 uv = (vec2(at) + 0.5) / uFull;
  vec4 p = uInvViewProj * vec4(uv * 2.0 - 1.0, depth * uDepthParams.z + uDepthParams.w, 1.0);
  return p.xyz / max(p.w, 1e-7);
}

// Use the side on the same surface at a silhouette.
vec3 slope(ivec2 at, vec3 p, ivec2 step_) {
  vec3 a = p - surfaceAt(at - step_), b = surfaceAt(at + step_) - p;
  return dot(a, a) < dot(b, b) ? a : b;
}

// GTAO: in one half of a slice, integrate the cosine-weighted light lost
// between the surface's own horizon and the highest neighbouring point.
float blocked(ivec2 at, vec3 p, vec3 eye, vec3 n, vec2 axis, vec2 normal, float radius, float jitter) {
  float baseline = clamp(-normal.y / max(length(normal), 1e-5), -1.0, 1.0), horizon = baseline;
  for (int k = 0; k < 5; k++) {
    float t = (float(k) + jitter) * 0.2;
    ivec2 q = at + ivec2(round(axis * (1.0 + t * t * radius)));
    if (any(lessThan(q, ivec2(0))) || any(greaterThanEqual(q, ivec2(uFull)))) break;
    vec3 v = surfaceAt(q) - p;
    float r2 = max(dot(v, v), 1e-8);
    float elevation = dot(v, eye) * inversesqrt(r2);
    // Fade the influence of surfaces beyond the contact, especially
    // foreground objects seen against a distant wall.
    float weight = smoothstep(0.001, 0.012, dot(n, v)) * (1.0 - smoothstep(0.04, 2.25, r2));
    horizon = max(horizon, mix(baseline, elevation - 0.035, weight));
  }
  float arc = acos(baseline) - acos(horizon);
  return 0.5 * (normal.x * horizon * horizon + normal.y * (arc + horizon * sqrt(max(0.0, 1.0 - horizon * horizon))));
}

// Trace the first half metre towards the Sun to catch gaps left by the
// shadow maps. Only a thin layer behind a visible surface can block light.
float contactSun(vec3 p, vec3 n, float pixel, float jitter) {
  float facing = dot(n, uSunDir);
  // The receiver already accounts for cloud shade. Skip the ray only
  // when no direct beam can reach it, even through a gap in the clouds.
  if (facing <= 0.0 || uSunDir.y <= 0.0 || uDirect <= 0.0) return 0.0;
  vec4 start = uViewProj * vec4(p + n * (pixel + 0.003), 1.0);
  vec4 toward = uViewProj * vec4(uSunDir, 0.0);
  float hit = 0.0;
  for (int k = 0; k < 7; k++) {
    float t = (float(k) + jitter) / 7.0;
    vec4 point = start + toward * (0.5 * t);
    if (point.w <= 0.0) break;
    vec2 uv = point.xy / point.w * 0.5 + 0.5;
    if (any(lessThan(uv, vec2(0.0))) || any(greaterThanEqual(uv, vec2(1.0)))) break;
    float stored = texelFetch(uDepth, ivec2(uv * uFull), 0).r;
    if (abs(stored - uFarZ) < 1e-7) continue;
    float dz = point.w - uDepthParams.y / (stored * uDepthParams.z + uDepthParams.w + uDepthParams.x);
    float solid = smoothstep(0.0, 0.012, dz) * (1.0 - smoothstep(0.07, 0.14, dz));
    hit = max(hit, solid * (1.0 - smoothstep(0.55, 1.0, t)));
  }
  return hit * smoothstep(0.04, 0.28, facing);
}

vec2 contactShadows(ivec2 at, vec3 p, float reach, float invDepth, float noise) {
  if (!uContacts || reach >= CONTACT_RANGE || any(lessThan(at, ivec2(1))) || any(greaterThanEqual(at, ivec2(uFull) - 1))) return vec2(0.0);
  vec3 dx = slope(at, p, ivec2(1, 0)), dy = slope(at, p, ivec2(0, 1));
  vec3 right = uInvViewProj[0].xyz * (2.0 / uFull.x), up = uInvViewProj[1].xyz * (2.0 / uFull.y);
  float pixel = length(right) / invDepth;
  if (max(dot(dx, dx), dot(dy, dy)) > 144.0 * pixel * pixel) return vec2(0.0);
  vec3 eye = -p / reach, n = normalize(cross(dx, dy));
  float nv = max(dot(n, eye), 0.0);
  // Two perpendicular slices. Rotate them and vary the radial samples
  // independently to avoid spokes and bands on long, flat surfaces.
  float angle = 0.5 * PI * noise;
  vec2 axis = vec2(cos(angle), sin(angle));
  float radius = min(1.5 / pixel, 0.12 * uFull.y);
  float jitter = fract(noise * 7.0 + uFrame * 0.618034);
  float ao = 0.0;
  for (int i = 0; i < 2; i++) {
    vec3 along = right * axis.x + up * axis.y;
    vec3 tangent = normalize(along - eye * dot(along, eye));
    float nt = dot(n, tangent);
    ao += blocked(at, p, eye, n, axis, vec2(nv, nt), radius, jitter);
    ao += blocked(at, p, eye, n, -axis, vec2(nv, -nt), radius, 1.0 - jitter);
    axis = vec2(-axis.y, axis.x);
    jitter = fract(jitter + 0.5);
  }
  float sun = contactSun(p, n, pixel, noise);
  return vec2(clamp(0.5 * ao, 0.0, 0.78), 0.78 * sun) * (1.0 - smoothstep(0.5 * CONTACT_RANGE, CONTACT_RANGE, reach));
}
`;

export const VISIBILITY_GLSL = /* glsl */ `${SETTINGS}
float contactVisibility(float alpha, vec2 p, ivec2 top, float reach, float moving) {
  // A slightly wider footprint quiets the horizon samples. Reject
  // neighbours on other surfaces so a shadow ends with its receiver.
  vec2 contact = vec2(0.0);
  float weight = 0.0;
  for (int y = -1; y <= 1; y++) for (int x = -1; x <= 1; x++) {
    ivec2 q = clamp(ivec2(floor(p + 0.5)) + ivec2(x, y), ivec2(0), top);
    vec4 where = texelFetch(uWhere, q, 0);
    vec2 delta = vec2(q) - p;
    float off = abs(where.r - reach) / reach;
    float w = max(0.0, 1.0 - 0.3 * dot(delta, delta)) * (1.0 - smoothstep(0.005, 0.04, off));
    contact += where.ba * w;
    weight += w;
  }
  vec2 weights = vec2(mod(-alpha, 32.0), floor(-alpha / 32.0)) / 31.0;
  contact /= max(weight, 1.0);
  // A boot can hide the same beam in both maps. Keep the stronger
  // shadow while preserving the independent loss of skylight.
  contact.y = max(contact.y, moving);
  return 1.0 - dot(weights, contact);
}
`;
