#version 300 es
// Per-pixel null-geodesic ray tracer in the Kerr metric (Boyer–Lindquist
// coordinates, G = c = M = 1). Photons are integrated backwards from a ZAMO
// camera in Mino time (d_tau = d_lambda / Sigma) using inverse radius u = 1/r,
// a unit-sphere direction s (eliminating the polar coordinate singularity), and
// the frame-dragging azimuth phi_a. Disk crossings add Novikov–Thorne blackbody
// emission shifted by the exact redshift g = E_obs / E_emit.
precision highp float;
precision highp int;

in vec2 vUv;
out vec4 outColor;

uniform vec2 uResolution;
uniform float uTime;          // coordinate time at infinity, units of M
uniform float uSpin;          // a/M, signed
uniform float uRH;            // outer horizon radius
uniform float uRPhoton;       // prograde equatorial photon orbit radius
uniform vec3 uCam;            // camera (r, theta, phi)
uniform float uTanHalfFov;
uniform int uMaxSteps;
uniform float uStepScale;

uniform int uDiskOn;
uniform float uDiskIn;
uniform float uDiskOut;
uniform float uDiskTemp;      // peak emitted temperature (K)
uniform float uFluxNorm;      // 1 / max(F)
uniform vec4 uNT;             // Novikov–Thorne roots: x0 = sqrt(r_isco), x1, x2, x3
uniform vec3 uNTCoeff;        // precomputed log coefficients for x1, x2, x3
uniform float uNTSpin;        // spin used in the flux formula (never exactly 0)
uniform float uDiskOpacity;
uniform float uDiskTurb;
uniform float uDiskLogYRef;   // log10 Y(T_peak) relative to the table reference
uniform int uRedshift;        // 1: full relativistic g, 0: emitter-frame colours

uniform sampler2D uBlackbody;
uniform sampler2D uNoise;
#ifdef AA_PASS
uniform sampler2D uPrev;
#endif
uniform vec2 uBBLogT;         // log10 T range of the table
uniform int uSkyMode;         // 0 stars, 1 coordinate grid, 2 black
uniform float uStarDensity;
uniform float uStarBright;
uniform float uMilkyWay;
uniform float uPixelAngle;
uniform int uDebugSteps;

const float PI = 3.14159265358979;
const float INV_2PI = 0.1591549430919;

// ---------------------------------------------------------------- utilities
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

// Linear-sRGB blackbody radiance seen at temperature T, normalised so that
// T = 10^(logYRef) table luminance maps to Y = 1.
vec3 blackbody(float T, float logYRef) {
  if (T <= 0.0) return vec3(0.0);
  float lt = log2(T) * 0.30102999566;
  float u = (lt - uBBLogT.x) / (uBBLogT.y - uBBLogT.x);
  if (u < 0.0) return vec3(0.0);
  vec4 s = textureLod(uBlackbody, vec2(clamp(u, 0.0, 1.0) * (1.0 - 1.0 / 1024.0) + 0.5 / 1024.0, 0.5), 0.0);
  float lum = exp2((s.a - logYRef) * 3.32192809489);
  if (u > 1.0) lum *= T / exp2(uBBLogT.y * 3.32192809489);
  return s.rgb * lum;
}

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

// ---------------------------------------------------------------- disk
float novikovThorneFlux(float r) {
  float x = sqrt(r);
  float a = uNTSpin;
  float x0 = uNT.x, x1 = uNT.y, x2 = uNT.z, x3 = uNT.w;
  if (x <= x0) return 0.0;
  float b = x - x0 - 1.5 * a * log(x / x0)
    - uNTCoeff.x * log((x - x1) / (x0 - x1))
    - uNTCoeff.y * log((x - x2) / (x0 - x2))
    - uNTCoeff.z * log((x - x3) / (x0 - x3));
  return max(b, 0.0) / (x * x * x * x * (x * x * x - 3.0 * x + 2.0 * a));
}

// Turbulent surface density advected with the local Keplerian angular
// velocity. Sampled from a tileable 2D fBm texture instead of per-pixel 3D noise.
float diskDensity(float r, float phi, float omega) {
  const float PERIOD = 60.0;
  float f1 = fract(uTime / PERIOD);
  float f2 = fract(uTime / PERIOD + 0.5);
  float w = abs(2.0 * f1 - 1.0);
  float pa = (phi - omega * f1 * PERIOD) * INV_2PI;
  float pb = (phi - omega * f2 * PERIOD) * INV_2PI;
  float lr = log(r);
  float na = textureLod(uNoise, vec2(pa, lr * 0.7), 0.0).r;
  float nb = textureLod(uNoise, vec2(pb, lr * 0.7 + 0.37), 0.0).g;
  float nf = textureLod(uNoise, vec2(pa * 2.0, lr * 1.4), 0.0).b;
  float n = mix(na, nb, w) * 0.72 + nf * 0.28;
  float rings = 0.5 + 0.5 * sin(lr * 18.0 + 5.0 * n);
  return clamp(0.32 + 1.15 * n * (0.62 + 0.38 * rings), 0.0, 1.6);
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
  float g = gCam / (ut * (1.0 - omega * L));

  float flux = novikovThorneFlux(r) * uFluxNorm;
  float dens = mix(1.0, diskDensity(r, phi, omega), uDiskTurb);
  float Temit = uDiskTemp * pow(flux * mix(1.0, dens, 0.5), 0.25);
  float Tobs = uRedshift == 1 ? g * Temit : Temit;

  vec3 col = blackbody(Tobs, uDiskLogYRef) * dens;
  float edge = smoothstep(uDiskOut, uDiskOut * 0.75, r) * smoothstep(uDiskIn, uDiskIn * 1.04, r);
  float alpha = clamp(uDiskOpacity * edge, 0.0, 1.0);
  return vec4(col * edge, alpha);
}

// ---------------------------------------------------------------- sky
vec3 starLayer(vec3 d, float scale, float density, float sizePx, float seed, float gCam) {
  if (density <= 0.0) return vec3(0.0);
  vec3 cell = floor(d * scale);
  float h = hash13(cell + seed);
  if (h > density) return vec3(0.0);
  vec3 j = hash33(cell + seed * 1.7) - 0.5;
  vec3 sp = normalize(cell + 0.5 + j * 0.45);
  float ang = length(d - sp);
  float sigma = sizePx * uPixelAngle;
  if (ang > sigma * 4.5) return vec3(0.0);
  float mag = pow(1.0 - h / density, 4.5);
  float T = mix(3200.0, 22000.0, pow(hash13(cell + seed + 7.3), 2.8));
  float core = exp(-0.5 * ang * ang / (sigma * sigma));
  return blackbody(T * gCam, 0.0) * mag * core * 3.2;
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
  // Two clean, sparse layers of pinpoint stars (no dense white-noise snow).
  col += starLayer(d, 32.0, 0.058 * uStarDensity, 1.0, 1.0, gCam);
  col += starLayer(d, 72.0, 0.060 * uStarDensity, 0.72, 13.0, gCam) * 0.35;

  // Milky Way: subtle dusty band around a tilted great circle, sampled from uNoise.
  if (uMilkyWay > 0.001) {
    vec3 n = normalize(vec3(0.25, 0.9, -0.35));
    float lat = dot(d, n);
    if (abs(lat) < 0.6) {
      float band = exp(-lat * lat * 18.0);
      vec2 uv = vec2(atan(d.z, d.x) * INV_2PI, lat * 0.8 + 0.5);
      float neb = textureLod(uNoise, uv * 2.0, 0.0).r;
      float dust = smoothstep(0.38, 0.72, textureLod(uNoise, uv * 4.0 + 0.31, 0.0).b);
      vec3 glow = mix(vec3(0.55, 0.45, 0.38), vec3(0.35, 0.42, 0.6), neb);
      col += uMilkyWay * band * glow * (0.2 + 0.8 * neb * neb) * (1.0 - 0.7 * dust) * 0.09;
    }
  }
  return col * uStarBright;
}

// ---------------------------------------------------------------- geodesics
struct RayConsts {
  float A1, A2, A3;
  float C0, a, a2, L;
};

struct State {
  float u, vu;   // inverse radius 1/r and du/dtau
  vec3 s, v;     // unit-sphere direction and ds/dtau
  float pha;     // frame-dragging azimuth
};

State derivs(State st, RayConsts p) {
  float u = st.u;
  float c = -(p.C0 + 2.0 * p.a2 * st.s.y * st.s.y);
  float D = max(1.0 - 2.0 * u + p.a2 * u * u, 1e-9);
  State d;
  d.u = st.vu;
  d.vu = u * (p.A1 + u * (p.A2 + u * p.A3));
  d.s = st.v;
  d.v = c * st.s;
  d.v.y += p.a2 * st.s.y;
  d.pha = p.a * u * (2.0 - p.a * p.L * u) / D;
  return d;
}

State addScaled(State a, State b, float f) {
  return State(a.u + b.u * f, a.vu + b.vu * f, a.s + b.s * f, a.v + b.v * f, a.pha + b.pha * f);
}

struct CamFrame {
  float a, a2, u0, s0, c0, sp0, cp0;
  float lapse, omegaFD, varpi, sqrtSigDel, sqrtSig, D0;
  float uH, uPh, aspect;
  vec3 dir0;
};

vec3 traceRay(vec2 fragCoord, CamFrame cam, out int fate, out int crossings, out int steps) {
  vec2 ndc = fragCoord / uResolution * 2.0 - 1.0;
  // Local direction in the camera's ZAMO frame, components (r, theta, phi):
  // forward = -e_r, up = -e_theta (towards +spin axis), right = +e_phi.
  vec3 n = normalize(vec3(-1.0, -ndc.y * uTanHalfFov, ndc.x * cam.aspect * uTanHalfFov));

  // Photon with unit locally-measured energy, rescaled so E_inf = 1.
  float Eraw = cam.lapse + cam.omegaFD * cam.varpi * n.z;
  float L = cam.varpi * n.z / Eraw;
  float gCam = 1.0 / Eraw;
  float pr0 = cam.sqrtSigDel * n.x / Eraw;
  float pth0 = cam.sqrtSig * n.y / Eraw;

  // Convert to singularity-free Mino-time (u, vu, s, v, pha) representation.
  float vu0 = -cam.D0 * pr0;
  float lOverS = L / max(cam.s0, 1e-12);
  vec3 vel0 = vec3(
    cam.c0 * cam.cp0 * pth0 - lOverS * cam.sp0,
    -cam.s0 * pth0,
    cam.c0 * cam.sp0 * pth0 + lOverS * cam.cp0
  );
  float C0 = dot(vel0, vel0) - cam.a2 * cam.dir0.y * cam.dir0.y; // = Q_C + L^2
  float K = C0 + cam.a2 - 2.0 * cam.a * L;                       // = Q_C + (L - a)^2
  float c2 = cam.a * (cam.a - L);

  RayConsts rc = RayConsts(2.0 * c2 - K, 3.0 * K, 2.0 * (c2 * c2 - cam.a2 * K), C0, cam.a, cam.a2, L);
  State st = State(cam.u0, vu0, cam.dir0, vel0, 0.0);
  float omegaS = sqrt(max(C0 + cam.a2, 0.1));

  vec3 col = vec3(0.0);
  float trans = 1.0;
  fate = 0; // 0 undetermined, 1 captured, 2 escaped, 3 opaque disk
  crossings = 0;
  steps = 0;
  vec3 escDir = vec3(0.0);

  for (int i = 0; i < uMaxSteps; i++) {
    steps++;
    State k1 = derivs(st, rc);
    float rateR = abs(st.vu) / (st.u + 0.05)
                + sqrt(max(abs(rc.A1) + st.u * (2.0 * rc.A2 + 3.0 * st.u * abs(rc.A3)), 0.1));
    float rateH = st.vu > 0.0 ? st.vu / max(cam.uH - st.u, 1e-4) : 0.0;
    float h = uStepScale / max(omegaS, max(rateR, rateH));

    State k2 = derivs(addScaled(st, k1, 0.5 * h), rc);
    State k3 = derivs(addScaled(st, k2, 0.5 * h), rc);
    State k4 = derivs(addScaled(st, k3, h), rc);

    float h6 = h / 6.0;
    State ns = State(
      st.u + h6 * (k1.u + 2.0 * k2.u + 2.0 * k3.u + k4.u),
      st.vu + h6 * (k1.vu + 2.0 * k2.vu + 2.0 * k3.vu + k4.vu),
      st.s + h6 * (k1.s + 2.0 * k2.s + 2.0 * k3.s + k4.s),
      st.v + h6 * (k1.v + 2.0 * k2.v + 2.0 * k3.v + k4.v),
      st.pha + h6 * (k1.pha + 2.0 * k2.pha + 2.0 * k3.pha + k4.pha)
    );

    // Equatorial plane is simply s.y == 0.
    if (uDiskOn == 1 && st.s.y * ns.s.y < 0.0) {
      crossings++;
      float t = st.s.y / (st.s.y - ns.s.y);
      for (int j = 0; j < 3; j++) {
        float sy = hermite(st.s.y, st.v.y, ns.s.y, ns.v.y, h, t);
        float dsy = hermiteSlope(st.s.y, st.v.y, ns.s.y, ns.v.y, h, t);
        t = clamp(t - sy / (dsy + 1e-12), 0.0, 1.0);
      }
      float uc = hermite(st.u, st.vu, ns.u, ns.vu, h, t);
      if (uc > 0.0) {
        float sxc = hermite(st.s.x, st.v.x, ns.s.x, ns.v.x, h, t);
        float szc = hermite(st.s.z, st.v.z, ns.s.z, ns.v.z, h, t);
        float phac = mix(st.pha, ns.pha, t);
        vec4 e = diskEmission(1.0 / uc, atan(szc, sxc) + phac, L, gCam);
        col += trans * e.rgb * e.a;
        trans *= 1.0 - e.a;
        if (trans < 0.003) { fate = 3; break; }
      }
    }

    // u <= 0 means the photon reached r = infinity: interpolate to u == 0 for
    // the exact asymptotic sky direction.
    if (ns.u <= 0.0) {
      fate = 2;
      float t = st.u / (st.u - ns.u);
      for (int j = 0; j < 3; j++) {
        float u = hermite(st.u, st.vu, ns.u, ns.vu, h, t);
        float du = hermiteSlope(st.u, st.vu, ns.u, ns.vu, h, t);
        t = clamp(t - u / (du + 1e-12), 0.0, 1.0);
      }
      vec3 sinf = vec3(
        hermite(st.s.x, st.v.x, ns.s.x, ns.v.x, h, t),
        hermite(st.s.y, st.v.y, ns.s.y, ns.v.y, h, t),
        hermite(st.s.z, st.v.z, ns.s.z, ns.v.z, h, t)
      );
      float phai = hermite(st.pha, k1.pha, ns.pha, 0.0, h, t);
      float cp = cos(phai), sp = sin(phai);
      escDir = normalize(vec3(sinf.x * cp - sinf.z * sp, sinf.y, sinf.x * sp + sinf.z * cp));
      break;
    }

    st = ns;
    if (st.u >= cam.uH || (st.u > cam.uPh && st.vu > 0.0)) { fate = 1; break; }
  }

  if (fate == 2) col += trans * skyColor(escDir, gCam);
  return col;
}

// ---------------------------------------------------------------- main
void main() {
#ifdef AA_PASS
  vec4 prev = texelFetch(uPrev, ivec2(gl_FragCoord.xy), 0);
  if (prev.a < 0.5) {
    outColor = vec4(prev.rgb, 1.0);
    return;
  }
#endif

  float a = uSpin, a2 = a * a;
  float r0 = uCam.x, th0 = uCam.y, ph0 = uCam.z;
  float s0 = sin(th0), c0 = cos(th0), sp0 = sin(ph0), cp0 = cos(ph0);
  float sig = r0 * r0 + a2 * c0 * c0;
  float del = r0 * r0 - 2.0 * r0 + a2;
  float A = (r0 * r0 + a2) * (r0 * r0 + a2) - a2 * del * s0 * s0;
  float u0 = 1.0 / r0;

  CamFrame cam = CamFrame(
    a, a2, u0, s0, c0, sp0, cp0,
    sqrt(sig * del / A), 2.0 * a * r0 / A, sqrt(A / sig) * s0,
    sqrt(sig / del), sqrt(sig), 1.0 - 2.0 * u0 + a2 * u0 * u0,
    1.0 / (uRH + 0.005), 1.0 / uRPhoton, uResolution.x / uResolution.y,
    vec3(s0 * cp0, c0, s0 * sp0)
  );

#ifdef AA_PASS
  // 4x4 rotated-grid supersampling (16 total rays) on flagged shadow-edge /
  // n>=2 photon-ring pixels (~0.1-1% of the screen), eliminating sub-pixel
  // beading even on ultra-thin (~0.1-0.3 px) higher-order photon rings.
  vec3 col = vec3(0.0);
  int f, c, st;
  const float CA = 0.9701425, SA = 0.2425356; // atan(1/4) rotated grid
  for (int iy = 0; iy < 4; iy++) {
    for (int ix = 0; ix < 4; ix++) {
      vec2 g = vec2((float(ix) - 1.5) * 0.25, (float(iy) - 1.5) * 0.25);
      vec2 off = vec2(g.x * CA - g.y * SA, g.x * SA + g.y * CA);
      col += traceRay(gl_FragCoord.xy + off, cam, f, c, st);
    }
  }
  outColor = vec4(col * 0.0625, 1.0);
#else
  int fate, crossings, steps;
  vec3 col = traceRay(gl_FragCoord.xy, cam, fate, crossings, steps);
  float captured = fate == 1 ? 1.0 : 0.0;
  bool needAA = (uDebugSteps == 0) && (
    (fwidth(captured) > 0.0) || (crossings >= 2 && steps >= 28) || (crossings >= 3) || (steps >= 30)
  );
  if (uDebugSteps == 1) col = vec3(float(steps) / 30.0, float(steps) / 100.0, fate == 0 ? 1.0 : 0.0);
  if (uDebugSteps == 2) col = vec3(float(steps), needAA ? 1.0 : 0.0, fate == 0 ? 1000.0 : 0.0);
  outColor = vec4(col, needAA ? 1.0 : 0.0);
#endif
}
