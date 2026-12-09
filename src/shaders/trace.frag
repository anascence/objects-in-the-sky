#version 300 es
// Per-pixel null-geodesic ray tracer in the Kerr metric (Boyer–Lindquist
// coordinates, G = c = M = 1). Photons are integrated backwards from a ZAMO
// camera with adaptive Dormand–Prince 5(4) on the Hamiltonian
// H = g^{uv} p_u p_v / 2 (E = 1, L = p_phi conserved). Disk crossings add Novikov–Thorne blackbody emission shifted by
// the exact redshift g = E_obs / E_emit; escaping rays sample the sky.
precision highp float;
precision highp int;

in vec2 vUv;
out vec4 outColor;

uniform vec2 uResolution;
uniform float uTime;          // coordinate time at infinity, units of M
uniform float uSpin;          // a/M, signed
uniform float uRH;            // outer horizon radius
uniform vec3 uCam;            // camera (r, theta, phi)
uniform float uTanHalfFov;
uniform int uMaxSteps;
uniform float uTolerance;     // Dormand–Prince local error tolerance
uniform float uEscapeR;
uniform float uRPhoton;       // prograde equatorial photon orbit radius

uniform int uDiskOn;
uniform float uDiskIn;
uniform float uDiskOut;
uniform float uDiskTemp;      // peak emitted temperature (K)
uniform float uFluxNorm;      // 1 / max(F)
uniform vec4 uNT;             // Novikov–Thorne roots: x0 = sqrt(r_isco), x1, x2, x3
uniform float uNTSpin;        // spin used in the flux formula (never exactly 0)
uniform float uDiskOpacity;
uniform float uDiskTurb;
uniform float uDiskLogYRef;   // log10 Y(T_peak) relative to the table reference
uniform int uRedshift;        // 1: full relativistic g, 0: emitter-frame colours

uniform sampler2D uBlackbody;
uniform vec2 uBBLogT;         // log10 T range of the table
uniform int uSkyMode;         // 0 stars, 1 coordinate grid, 2 black
uniform float uStarBright;
uniform float uMilkyWay;
uniform float uPixelAngle;
uniform int uDebugSteps;

const float PI = 3.14159265358979;

// ---------------------------------------------------------------- utilities
bool notFinite(float x) {
  return (floatBitsToUint(x) & 0x7f800000u) == 0x7f800000u;
}

float hash13(vec3 p3) {
  p3 = fract(p3 * 0.1031);
  p3 += dot(p3, p3.zyx + 31.32);
  return fract((p3.x + p3.y) * p3.z);
}

vec3 hash33(vec3 p3) {
  p3 = fract(p3 * vec3(0.1031, 0.1030, 0.0973));
  p3 += dot(p3, p3.yxz + 33.33);
  return fract((p3.xxy + p3.yxx) * p3.zyx);
}

float vnoise(vec3 p) {
  vec3 i = floor(p);
  vec3 f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  return mix(
    mix(mix(hash13(i), hash13(i + vec3(1, 0, 0)), f.x),
        mix(hash13(i + vec3(0, 1, 0)), hash13(i + vec3(1, 1, 0)), f.x), f.y),
    mix(mix(hash13(i + vec3(0, 0, 1)), hash13(i + vec3(1, 0, 1)), f.x),
        mix(hash13(i + vec3(0, 1, 1)), hash13(i + vec3(1, 1, 1)), f.x), f.y), f.z);
}

float fbm(vec3 p) {
  float s = 0.0, amp = 0.5;
  for (int i = 0; i < 5; i++) {
    s += amp * vnoise(p);
    p = p * 2.03 + 17.17;
    amp *= 0.5;
  }
  return s;
}

// Linear-sRGB blackbody radiance seen at temperature T, normalised so that
// T = 10^(logYRef) table luminance maps to Y = 1.
vec3 blackbody(float T, float logYRef) {
  if (T <= 0.0) return vec3(0.0);
  float lt = log2(T) * 0.30102999566;
  float u = (lt - uBBLogT.x) / (uBBLogT.y - uBBLogT.x);
  if (u < 0.0) return vec3(0.0);
  vec4 s = texture(uBlackbody, vec2(clamp(u, 0.0, 1.0) * (1.0 - 1.0 / 1024.0) + 0.5 / 1024.0, 0.5));
  float lum = exp2((s.a - logYRef) * 3.32192809489);
  // Rayleigh–Jeans tail beyond the table: visible radiance grows ~ T.
  if (u > 1.0) lum *= T / exp2(uBBLogT.y * 3.32192809489);
  return s.rgb * lum;
}

// ---------------------------------------------------------------- geodesics
// pos = (r, theta, phi), mom = (p_r, p_theta).
void derivs(vec3 pos, vec2 mom, float L, out vec3 dpos, out vec2 dmom) {
  float a = uSpin;
  float r = pos.x;
  float s = sin(pos.y);
  float c = cos(pos.y);
  float u = max(s * s, 1e-14);
  float iu = 1.0 / u;
  float a2 = a * a;
  float sig = r * r + a2 * c * c;
  float isig = 1.0 / sig;
  float del = r * r - 2.0 * r + a2;
  float idel = 1.0 / del;
  float P = r * r + a2 - a * L;
  float lau = L - a * u;
  float PP = P * P * idel;
  float N = del * mom.x * mom.x + mom.y * mom.y - PP + lau * lau * iu;
  float dNdr = (2.0 * r - 2.0) * (mom.x * mom.x + PP * idel) - 4.0 * r * P * idel;
  float dNdth = 2.0 * s * c * (a2 - L * L * iu * iu);
  float inv2s2 = 0.5 * isig * isig;
  dpos = vec3(del * mom.x, mom.y, a * P * idel + L * iu - a) * isig;
  dmom = vec2(-(dNdr * sig - N * 2.0 * r) * inv2s2,
              -(dNdth * sig + N * 2.0 * a2 * s * c) * inv2s2);
}

// Boyer–Lindquist -> Kerr–Schild-like Cartesian direction of motion
// (y-up world, spin axis +y). At large r this is the photon's sky direction.
vec3 cartesianVelocity(vec3 pos, vec3 dpos) {
  float r = pos.x;
  float R = sqrt(r * r + uSpin * uSpin);
  float dR = r / R * dpos.x;
  float st = sin(pos.y), ct = cos(pos.y), sp = sin(pos.z), cp = cos(pos.z);
  return vec3(
    dR * st * cp + R * ct * cp * dpos.y - R * st * sp * dpos.z,
    dpos.x * ct - r * st * dpos.y,
    dR * st * sp + R * ct * sp * dpos.y + R * st * cp * dpos.z);
}

// Cubic Hermite interpolation of one coordinate across a step of length h.
float hermite(float y0, float d0, float y1, float d1, float h, float t) {
  float t2 = t * t, t3 = t2 * t;
  return (2.0 * t3 - 3.0 * t2 + 1.0) * y0 + (t3 - 2.0 * t2 + t) * h * d0
       + (-2.0 * t3 + 3.0 * t2) * y1 + (t3 - t2) * h * d1;
}

float hermiteSlope(float y0, float d0, float y1, float d1, float h, float t) {
  float t2 = t * t;
  return (6.0 * t2 - 6.0 * t) * y0 + (3.0 * t2 - 4.0 * t + 1.0) * h * d0
       + (-6.0 * t2 + 6.0 * t) * y1 + (3.0 * t2 - 2.0 * t) * h * d1;
}

// One Dormand–Prince 5(4) step. k1 is the derivative at the start (FSAL);
// k7 returns the derivative at the end. err is the scaled error estimate.
void dopriStep(vec3 x, vec2 p, float L, float h, vec3 k1x, vec2 k1p,
               out vec3 xn, out vec2 pn, out vec3 k7x, out vec2 k7p, out float err) {
  vec3 k2x, k3x, k4x, k5x, k6x;
  vec2 k2p, k3p, k4p, k5p, k6p;
  derivs(x + h * (0.2 * k1x), p + h * (0.2 * k1p), L, k2x, k2p);
  derivs(x + h * (3.0 / 40.0 * k1x + 9.0 / 40.0 * k2x),
         p + h * (3.0 / 40.0 * k1p + 9.0 / 40.0 * k2p), L, k3x, k3p);
  derivs(x + h * (44.0 / 45.0 * k1x - 56.0 / 15.0 * k2x + 32.0 / 9.0 * k3x),
         p + h * (44.0 / 45.0 * k1p - 56.0 / 15.0 * k2p + 32.0 / 9.0 * k3p), L, k4x, k4p);
  derivs(x + h * (19372.0 / 6561.0 * k1x - 25360.0 / 2187.0 * k2x + 64448.0 / 6561.0 * k3x - 212.0 / 729.0 * k4x),
         p + h * (19372.0 / 6561.0 * k1p - 25360.0 / 2187.0 * k2p + 64448.0 / 6561.0 * k3p - 212.0 / 729.0 * k4p),
         L, k5x, k5p);
  derivs(x + h * (9017.0 / 3168.0 * k1x - 355.0 / 33.0 * k2x + 46732.0 / 5247.0 * k3x + 49.0 / 176.0 * k4x - 5103.0 / 18656.0 * k5x),
         p + h * (9017.0 / 3168.0 * k1p - 355.0 / 33.0 * k2p + 46732.0 / 5247.0 * k3p + 49.0 / 176.0 * k4p - 5103.0 / 18656.0 * k5p),
         L, k6x, k6p);
  xn = x + h * (35.0 / 384.0 * k1x + 500.0 / 1113.0 * k3x + 125.0 / 192.0 * k4x - 2187.0 / 6784.0 * k5x + 11.0 / 84.0 * k6x);
  pn = p + h * (35.0 / 384.0 * k1p + 500.0 / 1113.0 * k3p + 125.0 / 192.0 * k4p - 2187.0 / 6784.0 * k5p + 11.0 / 84.0 * k6p);
  derivs(xn, pn, L, k7x, k7p);
  vec3 ex = h * (71.0 / 57600.0 * k1x - 71.0 / 16695.0 * k3x + 71.0 / 1920.0 * k4x
               - 17253.0 / 339200.0 * k5x + 22.0 / 525.0 * k6x - 1.0 / 40.0 * k7x);
  vec2 ep = h * (71.0 / 57600.0 * k1p - 71.0 / 16695.0 * k3p + 71.0 / 1920.0 * k4p
               - 17253.0 / 339200.0 * k5p + 22.0 / 525.0 * k6p - 1.0 / 40.0 * k7p);
  float r = max(x.x, 1e-3);
  err = max(max(abs(ex.x) / r, abs(ex.y)),
            max(abs(ex.z) * max(abs(sin(x.y)), 0.1),
                max(abs(ep.x) / (abs(p.x) + 1.0), abs(ep.y) / (abs(p.y) + r))));
}

// ---------------------------------------------------------------- disk
float novikovThorneFlux(float r) {
  float x = sqrt(r);
  float a = uNTSpin;
  float x0 = uNT.x, x1 = uNT.y, x2 = uNT.z, x3 = uNT.w;
  if (x <= x0) return 0.0;
  float b = x - x0 - 1.5 * a * log(x / x0)
    - 3.0 * (x1 - a) * (x1 - a) / (x1 * (x1 - x2) * (x1 - x3)) * log((x - x1) / (x0 - x1))
    - 3.0 * (x2 - a) * (x2 - a) / (x2 * (x2 - x1) * (x2 - x3)) * log((x - x2) / (x0 - x2))
    - 3.0 * (x3 - a) * (x3 - a) / (x3 * (x3 - x1) * (x3 - x2)) * log((x - x3) / (x0 - x3));
  return max(b, 0.0) / (x * x * x * x * (x * x * x - 3.0 * x + 2.0 * a));
}

// Turbulent surface density advected with the local Keplerian angular
// velocity. Two phase-shifted copies cross-fade so differential rotation never
// winds the pattern up indefinitely.
float diskDensity(float r, float phi, float omega) {
  const float PERIOD = 60.0;
  float f1 = fract(uTime / PERIOD);
  float f2 = fract(uTime / PERIOD + 0.5);
  float w = abs(2.0 * f1 - 1.0);
  float pa = phi - omega * f1 * PERIOD;
  float pb = phi - omega * f2 * PERIOD;
  float lr = log(r) * 9.0;
  float na = fbm(vec3(lr, 3.2 * cos(pa), 3.2 * sin(pa)));
  float nb = fbm(vec3(lr, 3.2 * cos(pb), 3.2 * sin(pb)) + 41.0);
  float n = mix(na, nb, w);
  float rings = 0.5 + 0.5 * sin(lr * 2.3 + 6.0 * n);
  return clamp(0.35 + 1.1 * n * (0.6 + 0.4 * rings), 0.0, 1.6);
}

// Returns premultiplied emission (rgb) and opacity (a) of the disk at a crossing.
vec4 diskEmission(float r, float phi, float L, float gCam) {
  if (r < uDiskIn || r > uDiskOut) return vec4(0.0);
  float a = uSpin;
  float omega = 1.0 / (pow(r, 1.5) + a);
  float gtt = -(1.0 - 2.0 / r);
  float gtp = -2.0 * a / r;
  float gpp = r * r + a * a + 2.0 * a * a / r;
  float ut = inversesqrt(max(-(gtt + 2.0 * gtp * omega + gpp * omega * omega), 1e-8));
  // E_emit = -p.u = u^t (E - omega L) with E = 1; E_obs = gCam.
  float g = gCam / (ut * (1.0 - omega * L));

  float flux = novikovThorneFlux(r) * uFluxNorm;
  float dens = mix(1.0, diskDensity(r, phi, omega), uDiskTurb);
  float Temit = uDiskTemp * pow(flux * mix(1.0, dens, 0.5), 0.25);
  float Tobs = uRedshift == 1 ? g * Temit : Temit;

  // Blackbody specific intensity transforms as I_nu / nu^3 = const, i.e. the
  // observed spectrum is exactly a blackbody at g*T: no extra g^4 factor needed.
  vec3 col = blackbody(Tobs, uDiskLogYRef) * dens;
  float edge = smoothstep(uDiskOut, uDiskOut * 0.75, r) * smoothstep(uDiskIn, uDiskIn * 1.04, r);
  float alpha = clamp(uDiskOpacity * edge * mix(1.0, smoothstep(0.1, 0.7, dens), uDiskTurb), 0.0, 1.0);
  return vec4(col * edge, alpha);
}

// ---------------------------------------------------------------- sky
vec3 starLayer(vec3 d, float scale, float density, float sizePx, float seed, float gCam) {
  vec3 cell = floor(d * scale);
  float h = hash13(cell + seed);
  if (h > density) return vec3(0.0);
  vec3 j = hash33(cell + seed * 1.7) - 0.5;
  vec3 sp = normalize(cell + 0.5 + j * 0.45);
  float ang = length(d - sp);
  float sigma = sizePx * uPixelAngle;
  float mag = pow(1.0 - h / density, 6.0);
  float T = mix(3000.0, 25000.0, pow(hash13(cell + seed + 7.3), 3.0));
  float core = exp(-0.5 * ang * ang / (sigma * sigma));
  return blackbody(T * gCam, 0.0) * mag * core * 4.0;
}

vec3 skyColor(vec3 d, float gCam) {
  if (uSkyMode == 2) return vec3(0.0);
  if (uSkyMode == 1) {
    float th = acos(clamp(d.y, -1.0, 1.0));
    float ph = atan(d.z, d.x);
    vec2 g = vec2(ph / PI * 12.0, th / PI * 12.0);
    vec2 f = abs(fract(g) - 0.5);
    float line = smoothstep(0.47, 0.5, max(f.x, f.y));
    float check = mod(floor(g.x) + floor(g.y), 2.0);
    vec3 base = mix(vec3(0.05, 0.06, 0.12), vec3(0.12, 0.09, 0.05), check);
    return (base + line * vec3(0.5, 0.6, 0.9)) * 0.6;
  }
  vec3 col = vec3(0.0);
  float px = uPixelAngle / 0.0012;
  col += starLayer(d, 45.0, 0.10, 1.1 * px, 1.0, gCam);
  col += starLayer(d, 110.0, 0.10, 0.8 * px, 13.0, gCam) * 0.3;
  col += starLayer(d, 240.0, 0.08, 0.65 * px, 29.0, gCam) * 0.1;

  // Milky Way: a dusty band around a tilted great circle.
  vec3 n = normalize(vec3(0.25, 0.9, -0.35));
  float lat = dot(d, n);
  float band = exp(-lat * lat * 18.0);
  float neb = fbm(d * 3.5 + 3.0);
  float dust = smoothstep(0.35, 0.75, fbm(d * 7.0 + 11.0));
  vec3 glow = mix(vec3(0.55, 0.45, 0.38), vec3(0.35, 0.42, 0.6), neb);
  col += uMilkyWay * band * glow * (0.25 + 0.75 * neb * neb) * (1.0 - 0.75 * dust) * 0.12;
  col += uMilkyWay * band * starLayer(d, 300.0, 0.18, 0.6 * px, 51.0, gCam) * 0.2;
  return col * uStarBright;
}

// ---------------------------------------------------------------- main
void main() {
  float a = uSpin;
  vec2 ndc = gl_FragCoord.xy / uResolution * 2.0 - 1.0;
  float aspect = uResolution.x / uResolution.y;

  // Local direction in the camera's ZAMO frame, components (r, theta, phi):
  // forward = -e_r, up = -e_theta (towards +spin axis), right = +e_phi.
  vec3 n = normalize(vec3(-1.0, -ndc.y * uTanHalfFov, ndc.x * aspect * uTanHalfFov));

  float r0 = uCam.x;
  float th0 = uCam.y;
  float s0 = sin(th0);
  float c0 = cos(th0);
  float sig = r0 * r0 + a * a * c0 * c0;
  float del = r0 * r0 - 2.0 * r0 + a * a;
  float A = (r0 * r0 + a * a) * (r0 * r0 + a * a) - a * a * del * s0 * s0;
  float lapse = sqrt(sig * del / A);
  float omegaFD = 2.0 * a * r0 / A;
  float varpi = sqrt(A / sig) * s0;

  // Photon with unit locally-measured energy, rescaled so E_inf = 1.
  float Eraw = lapse + omegaFD * varpi * n.z;
  float L = varpi * n.z / Eraw;
  float gCam = 1.0 / Eraw;
  vec3 pos = vec3(r0, th0, uCam.z);
  vec2 mom = vec2(sqrt(sig / del) * n.x, sqrt(sig) * n.y) / Eraw;

  vec3 col = vec3(0.0);
  float trans = 1.0;
  int fate = 0; // 0 undetermined, 1 captured, 2 escaped
  vec3 escDir = vec3(0.0);

  int steps = 0, rejAxis = 0, rejErr = 0;
  vec3 k1x; vec2 k1p;
  derivs(pos, mom, L, k1x, k1p);
  float h = 0.05 * r0;

  // Uniform loop bound: a large constant bound makes some drivers try to unroll.
  for (int i = 0; i < uMaxSteps; i++) {
    steps++;
    vec3 npos, k7x; vec2 nmom, k7p; float err;
    dopriStep(pos, mom, L, h, k1x, k1p, npos, nmom, k7x, k7p, err);
    err /= uTolerance;
    // Drivers may compile with fast-math (NaN comparisons folded away, max()
    // dropping NaN operands), so detect NaN/Inf from the exponent bits.
    float guard = npos.x + npos.y + npos.z + nmom.x + nmom.y + k7x.x + k7x.y + k7x.z + err;
    if (notFinite(guard) || notFinite(err)) err = 1e10;
    if (err > 1.0) {
      rejErr++;
      h *= max(0.2, 0.9 * pow(err, -0.2));
      continue;
    }
    if (abs(L) > 1e-4 && h > 1e-6 * pos.x && sin(pos.y) * sin(npos.y) < 0.0) {
      // Photons with L != 0 cannot reach the spin axis; a step that hops
      // across it skipped the centrifugal barrier and must be refined. For
      // tiny L, passing straight through the axis is accurate to O(L).
      rejAxis++;
      h *= 0.25;
      continue;
    }
    float hTaken = h;
    h = min(h * min(5.0, 0.9 * pow(max(err, 1e-10), -0.2)), npos.x);

    float ca = cos(pos.y);
    float cb = cos(npos.y);
    if (uDiskOn == 1 && ca * cb < 0.0) {
      // Locate the equatorial crossing on the cubic Hermite interpolant.
      float t = ca / (ca - cb);
      for (int j = 0; j < 3; j++) {
        float th = hermite(pos.y, k1x.y, npos.y, k7x.y, hTaken, t);
        float dth = hermiteSlope(pos.y, k1x.y, npos.y, k7x.y, hTaken, t);
        t = clamp(t + cos(th) / (sin(th) * dth + 1e-12), 0.0, 1.0);
      }
      float rc = hermite(pos.x, k1x.x, npos.x, k7x.x, hTaken, t);
      float pc = hermite(pos.z, k1x.z, npos.z, k7x.z, hTaken, t);
      vec4 e = diskEmission(rc, pc, L, gCam);
      col += trans * e.rgb * e.a;
      trans *= 1.0 - e.a;
      if (trans < 0.003) { fate = 1; break; }
    }

    pos = npos;
    mom = nmom;
    k1x = k7x;
    k1p = k7p;

    // Every photon moving inward inside the smallest (prograde) photon
    // orbit is captured: its periapsis would have to lie below r_ph.
    if (!(pos.x > uRH + 0.005) || (pos.x < uRPhoton && mom.x < 0.0)) { fate = 1; break; }
    if (pos.x > uEscapeR && mom.x > 0.0) {
      fate = 2;
      escDir = normalize(cartesianVelocity(pos, k1x));
      break;
    }
  }

  if (fate == 2) col += trans * skyColor(escDir, gCam);
  if (uDebugSteps == 1) col = vec3(float(steps) / 50.0, float(steps) / 150.0, fate == 0 ? 1.0 : 0.0);
  if (uDebugSteps == 2) col = vec3(float(steps), float(rejAxis), float(rejErr) + (fate == 0 ? 1000.0 : 0.0));
  if (uDebugSteps == 3) col = vec3(pos.x, pos.y, log2(h) + (fate == 0 ? 1000.0 : 0.0));
  outColor = vec4(col, 1.0);
}
