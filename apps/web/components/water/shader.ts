export const VERT = /* glsl */ `
attribute vec2 position;
attribute vec2 uv;
varying vec2 vUv;
void main() { vUv = uv; gl_Position = vec4(position, 0.0, 1.0); }
`;

/**
 * Light through water. Everything is computed as one brightness value and only then
 * coloured with the palette gradient map, so no other colour can appear.
 */
export const FRAG = /* glsl */ `
precision highp float;
varying vec2 vUv;
uniform vec2 uRes;
uniform float uTime;
uniform vec2 uLight;      // light centre, 0..1
uniform vec3 uPointer;    // x, y in 0..1, strength
uniform vec4 uRipple[4];  // x, y in 0..1, age in seconds, strength
uniform float uParticles;
uniform float uGain;

float hash(vec2 p) {
  p = fract(p * vec2(123.34, 456.21));
  p += dot(p, p + 45.32);
  return fract(p.x * p.y);
}
float noise(vec2 p) {
  vec2 i = floor(p), f = fract(p);
  vec2 u = f * f * f * (f * (f * 6.0 - 15.0) + 10.0);
  return mix(mix(hash(i), hash(i + vec2(1.0, 0.0)), u.x),
             mix(hash(i + vec2(0.0, 1.0)), hash(i + vec2(1.0, 1.0)), u.x), u.y);
}
float fbm(vec2 p) {
  float s = 0.0, a = 0.5;
  mat2 m = mat2(0.8, 0.6, -0.6, 0.8);
  for (int i = 0; i < 4; i++) { s += a * noise(p); p = m * p * 2.03 + 7.7; a *= 0.5; }
  return s;
}

vec3 palette(float v) {
  v = clamp(v, 0.0, 1.0);
  vec3 c0 = vec3(0.0078, 0.0549, 0.0471);
  vec3 c1 = vec3(0.0118, 0.1294, 0.1098);
  vec3 c2 = vec3(0.0588, 0.2235, 0.2000);
  vec3 c3 = vec3(0.1176, 0.4314, 0.3882);
  vec3 c4 = vec3(0.3137, 0.8235, 0.7569);
  vec3 c5 = vec3(0.5922, 0.9882, 0.8941);
  vec3 c6 = vec3(0.9647, 0.9961, 0.9922);
  vec3 c = mix(c0, c1, clamp(v / 0.20, 0.0, 1.0));
  c = mix(c, c2, clamp((v - 0.20) / 0.20, 0.0, 1.0));
  c = mix(c, c3, clamp((v - 0.40) / 0.20, 0.0, 1.0));
  c = mix(c, c4, clamp((v - 0.60) / 0.18, 0.0, 1.0));
  c = mix(c, c5, clamp((v - 0.78) / 0.14, 0.0, 1.0));
  c = mix(c, c6, clamp((v - 0.92) / 0.08, 0.0, 1.0));
  return c;
}

void main() {
  float aspect = uRes.x / uRes.y;
  vec2 uv = vUv;
  vec2 p = vec2(uv.x * aspect, uv.y);
  vec2 L = vec2(uLight.x * aspect, uLight.y);
  float t = uTime;

  // Pointer ripples bend what is behind them.
  vec2 bend = vec2(0.0);
  float crest = 0.0;
  for (int i = 0; i < 4; i++) {
    vec4 r = uRipple[i];
    vec2 d = p - vec2(r.x * aspect, r.y);
    float dist = length(d) + 1e-4;
    float front = r.z * 0.22;
    float env = exp(-pow((dist - front) * 13.0, 2.0)) * exp(-r.z * 1.5) * r.w;
    float w = sin((dist - front) * 64.0) * env;
    bend += d / dist * w * 0.012;
    crest += w;
  }
  p += bend;
  uv += vec2(bend.x / aspect, bend.y);

  float H = 0.83 + 0.012 * (fbm(vec2(p.x * 1.6 + t * 0.03, t * 0.04)) - 0.5);                      // where the surface meets the column
  float below = H - uv.y;
  float lx = p.x - L.x;

  // Column: deep at the top, abyss at the bottom, the left side a touch darker.
  float v = mix(0.030, 0.200, smoothstep(-0.05, 1.0, uv.y));
  v += 0.040 * (fbm(vec2(p.x * 1.1 - t * 0.012, uv.y * 1.4 + t * 0.016)) - 0.5);
  v *= mix(0.74, 1.0, smoothstep(-0.95, 0.10, lx));

  // Body of light under the surface.
  float lean = lx - max(below, 0.0) * 0.22;
  float body = exp(-lean * lean * 3.2) * exp(-max(below, 0.0) * max(below, 0.0) * 3.0);
  v += body * 0.27;
  float core = exp(-lean * lean * 13.0) * exp(-max(below, 0.0) * 2.6) * smoothstep(-0.10, 0.02, below);
  v += core * 0.20;

  // Shafts. Nearly parallel, spreading from a source far above the frame.
  vec2 src = vec2(L.x - 0.26, 2.15);
  vec2 dir = p - src;
  float ang = dir.x / max(-dir.y, 0.05);
  float wob = 0.030 * noise(vec2(uv.y * 2.2 - t * 0.10, ang * 3.0));
  float a1 = noise(vec2((ang + wob) * 17.0 + t * 0.050, t * 0.060));
  float a2 = noise(vec2((ang - wob) * 41.0 - t * 0.085, 3.0 + t * 0.090));
  float a3 = noise(vec2(ang * 92.0 + t * 0.120, 9.0 - t * 0.070));
  float rays = smoothstep(0.38, 1.0, a1 * 0.58 + a2 * 0.42);
  rays = rays * 0.72 + rays * a3 * 0.60;
  float reach = exp(-max(below, 0.0) * (1.75 + 1.3 * a1));
  float side = exp(-lean * lean * 2.3);
  float shade = smoothstep(-0.12, 0.14, below);
  v += rays * reach * side * shade * 0.60;

  // The surface from below, in perspective.
  float up = max(uv.y - H, 0.0) / (1.0 - H);
  if (up > 0.0) {
    float d = 1.0 / (up * 0.9 + 0.16);
    vec2 q = vec2((p.x - L.x) * (d * 0.46 + 0.5), d * 1.05);
    q += 0.30 * vec2(fbm(q * 0.8 + t * 0.06), fbm(q * 0.8 + 31.0 - t * 0.05));
    float n = fbm(vec2(q.x * 1.05 + t * 0.045, q.y * 1.75 - t * 0.13));
    float n2 = fbm(vec2(q.x * 2.0 - t * 0.07, q.y * 2.9 + t * 0.10) + 13.0);
    float ridge = pow(1.0 - abs(2.0 * n - 1.0), 3.4);
    float lace = pow(1.0 - abs(2.0 * n2 - 1.0), 7.0);
    float spread = exp(-lx * lx * 1.7);
    float near = smoothstep(0.04, 0.62, up);
    float dark = smoothstep(0.60, 0.30, n);
    float s = ridge * 0.30 + lace * 0.24;
    v += near * s * (0.10 + 0.95 * spread);
    v -= near * dark * 0.15 * (0.30 + 0.70 * spread);
  }
  // No seam where the surface meets the column.
  v += 0.050 * exp(-pow((uv.y - H) * 9.0, 2.0)) * exp(-lx * lx * 1.8);

  // Suspended particles, brighter inside the light.
  if (uParticles > 0.5) {
    for (int k = 0; k < 3; k++) {
      float fk = float(k);
      float scale = 9.0 + fk * 7.0;
      vec2 drift = vec2(t * (0.010 - 0.004 * fk), -t * (0.012 + 0.006 * fk));
      vec2 par = (uPointer.xy - 0.5) * (0.030 - 0.009 * fk) * uPointer.z;
      vec2 g = (p + drift + par) * scale + fk * 17.3;
      vec2 id = floor(g);
      vec2 f = fract(g) - 0.5;
      float h = hash(id + fk * 3.1);
      if (h > 0.80) {
        vec2 o = vec2(hash(id + 1.7), hash(id + 5.2)) - 0.5;
        float r = length(f - o * 0.62);
        float size = mix(0.030, 0.075, hash(id + 9.4));
        float tw = 0.55 + 0.45 * sin(t * (0.5 + h) + h * 40.0);
        float lit = 0.22 + 1.25 * side * exp(-max(below, 0.0) * 1.5);
        v += smoothstep(size, 0.0, r) * tw * lit * (0.34 - 0.07 * fk) * smoothstep(0.05, 0.16, below);
      }
    }
  }

  // The pointer carries a soft patch of light.
  vec2 pd = p - vec2(uPointer.x * aspect, uPointer.y);
  v += uPointer.z * (0.105 * exp(-dot(pd, pd) * 9.0) + 0.055 * exp(-dot(pd, pd) * 60.0));
  v += crest * 0.05;

  v *= uGain;
  // Ordered by eye: keep detail in the darks, let only the shafts reach mint.
  v = v / (1.0 + max(v - 0.62, 0.0) * 0.55);

  vec3 col = palette(v);
  float dither = (hash(gl_FragCoord.xy + fract(t) * 61.0) - 0.5) / 255.0;
  gl_FragColor = vec4(col + dither * 1.6, 1.0);
}
`;
