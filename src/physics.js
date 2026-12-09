// Kerr black hole physics in geometrized units: G = c = M = 1.
// All radii are Boyer–Lindquist radii in units of M; `a` is the signed
// dimensionless spin a/M (a < 0 means the disk orbits against the hole's spin).

export const MAX_SPIN = 0.999;

export function clampSpin(a) {
  return Math.max(-MAX_SPIN, Math.min(MAX_SPIN, a));
}

export function horizonRadius(a) {
  return 1 + Math.sqrt(1 - a * a);
}

export function innerHorizonRadius(a) {
  return 1 - Math.sqrt(1 - a * a);
}

export function ergosphereRadius(a, theta) {
  const c = Math.cos(theta);
  return 1 + Math.sqrt(1 - a * a * c * c);
}

// Innermost stable circular orbit (Bardeen, Press & Teukolsky 1972) for an
// orbit co-rotating with +phi. Negative `a` yields the retrograde ISCO.
export function iscoRadius(a) {
  const s = Math.abs(a);
  const z1 = 1 + Math.cbrt(1 - s * s) * (Math.cbrt(1 + s) + Math.cbrt(1 - s));
  const z2 = Math.sqrt(3 * s * s + z1 * z1);
  const root = Math.sqrt(Math.max(0, (3 - z1) * (3 + z1 + 2 * z2)));
  return a >= 0 ? 3 + z2 - root : 3 + z2 + root;
}

// Equatorial circular photon orbits (prograde = co-rotating with the hole).
export function photonOrbitRadius(a, prograde = true) {
  return 2 * (1 + Math.cos((2 / 3) * Math.acos(prograde ? -a : a)));
}

// Critical impact parameter b = L/E of the equatorial photon orbit: rays with
// |b| below this value (on that side) are captured.
export function criticalImpactParameter(a, prograde = true) {
  const r = photonOrbitRadius(Math.abs(a), prograde);
  const s = Math.abs(a);
  const sd = Math.sqrt(r * r - 2 * r + s * s);
  const b = prograde
    ? (r * r + s * s + s * sd) / (s + sd)
    : (r * r + s * s - s * sd) / (s - sd);
  return a >= 0 ? b : -b;
}

export function horizonAngularVelocity(a) {
  return a / (2 * horizonRadius(a));
}

// Keplerian angular velocity dphi/dt of a prograde circular equatorial orbit.
export function keplerOmega(r, a) {
  return 1 / (Math.pow(r, 1.5) + a);
}

// Specific energy of a circular equatorial orbit; 1 - E(r_isco) is the
// radiative efficiency of a Novikov–Thorne disk.
export function circularOrbitEnergy(r, a) {
  const v = 1 / Math.sqrt(r);
  return (1 - 2 * v * v + a * v * v * v) / Math.sqrt(1 - 3 * v * v + 2 * a * v * v * v);
}

export function diskEfficiency(a) {
  return 1 - circularOrbitEnergy(iscoRadius(a), a);
}

// Locally non-rotating (ZAMO) frame quantities at (r, theta).
export function zamo(r, theta, a) {
  const s = Math.sin(theta);
  const c = Math.cos(theta);
  const sigma = r * r + a * a * c * c;
  const delta = r * r - 2 * r + a * a;
  const A = (r * r + a * a) ** 2 - a * a * delta * s * s;
  return {
    sigma,
    delta,
    A,
    lapse: Math.sqrt((sigma * delta) / A),
    omega: (2 * a * r) / A,
    varpi: Math.sqrt(A / sigma) * s,
  };
}

// Novikov–Thorne / Page–Thorne radiative flux of a thin disk, up to the
// constant 3*Mdot/(8*pi). Returns F(r), zero at and inside the ISCO.
// x1..x3 are the roots of x^3 - 3x + 2a = 0 with x = sqrt(r).
export function novikovThorneCoefficients(a) {
  // The analytic form has a removable 0/0 at a = 0.
  const s = Math.abs(a) < 1e-6 ? (a < 0 ? -1e-6 : 1e-6) : a;
  const t = Math.acos(s);
  const x1 = 2 * Math.cos((t - Math.PI) / 3);
  const x2 = 2 * Math.cos((t + Math.PI) / 3);
  const x3 = -2 * Math.cos(t / 3);
  return {
    a: s,
    x0: Math.sqrt(iscoRadius(a)),
    x1, x2, x3,
    c1: (3 * (x1 - s) ** 2) / (x1 * (x1 - x2) * (x1 - x3)),
    c2: (3 * (x2 - s) ** 2) / (x2 * (x2 - x1) * (x2 - x3)),
    c3: (3 * (x3 - s) ** 2) / (x3 * (x3 - x1) * (x3 - x2)),
  };
}

export function novikovThorneFlux(r, k) {
  const x = Math.sqrt(r);
  const { a, x0, x1, x2, x3 } = k;
  if (x <= x0) return 0;
  const bracket =
    x - x0 - 1.5 * a * Math.log(x / x0)
    - (3 * (x1 - a) ** 2) / (x1 * (x1 - x2) * (x1 - x3)) * Math.log((x - x1) / (x0 - x1))
    - (3 * (x2 - a) ** 2) / (x2 * (x2 - x1) * (x2 - x3)) * Math.log((x - x2) / (x0 - x2))
    - (3 * (x3 - a) ** 2) / (x3 * (x3 - x1) * (x3 - x2)) * Math.log((x - x3) / (x0 - x3));
  return bracket / (x * x * x * x * (x * x * x - 3 * x + 2 * a));
}

export function novikovThorneMax(k, rOut = 60) {
  let best = 0;
  let rBest = k.x0 * k.x0;
  const rIn = k.x0 * k.x0;
  for (let i = 1; i <= 4000; i++) {
    const r = rIn + ((rOut - rIn) * i) / 4000;
    const f = novikovThorneFlux(r, k);
    if (f > best) { best = f; rBest = r; }
  }
  return { flux: best, radius: rBest };
}

// ---------------------------------------------------------------------------
// Null geodesics, Hamiltonian form. Same equations as the GPU shader.
// H = N / (2 Sigma),  N = Delta p_r^2 + p_th^2 - P^2/Delta + (L - a sin^2th)^2/sin^2th
// with E = -p_t = 1 and P = r^2 + a^2 - a L. State y = [r, th, phi, p_r, p_th].

export function geodesicDerivs(y, L, a) {
  const [r, th, , pr, pth] = y;
  const s = Math.sin(th);
  const c = Math.cos(th);
  const u = Math.max(s * s, 1e-12);
  const sigma = r * r + a * a * c * c;
  const delta = r * r - 2 * r + a * a;
  const P = r * r + a * a - a * L;
  const N = delta * pr * pr + pth * pth - (P * P) / delta + (L - a * u) ** 2 / u;
  const dNdr = (2 * r - 2) * pr * pr - (4 * r * P * delta - P * P * (2 * r - 2)) / (delta * delta);
  const dNdth = 2 * s * c * (a * a - (L * L) / (u * u));
  const inv2s2 = 1 / (2 * sigma * sigma);
  return [
    (delta * pr) / sigma,
    pth / sigma,
    ((a * P) / delta + L / u - a) / sigma,
    -(dNdr * sigma - N * 2 * r) * inv2s2,
    -(dNdth * sigma + N * 2 * a * a * s * c) * inv2s2,
  ];
}

export function hamiltonian(y, L, a) {
  const [r, th, , pr, pth] = y;
  const s = Math.sin(th);
  const c = Math.cos(th);
  const u = Math.max(s * s, 1e-12);
  const sigma = r * r + a * a * c * c;
  const delta = r * r - 2 * r + a * a;
  const P = r * r + a * a - a * L;
  return (delta * pr * pr + pth * pth - (P * P) / delta + (L - a * u) ** 2 / u) / (2 * sigma);
}

export function rk4Step(y, h, L, a) {
  const add = (v, d, f) => v.map((x, i) => x + d[i] * f);
  const k1 = geodesicDerivs(y, L, a);
  const k2 = geodesicDerivs(add(y, k1, h / 2), L, a);
  const k3 = geodesicDerivs(add(y, k2, h / 2), L, a);
  const k4 = geodesicDerivs(add(y, k3, h), L, a);
  return y.map((x, i) => x + (h / 6) * (k1[i] + 2 * k2[i] + 2 * k3[i] + k4[i]));
}

// Photon launched from a ZAMO at (r0, th0) with local direction
// n = (n_r, n_th, n_phi) (unit vector). Returns the initial state, L and the
// ratio g = E_camera / E_infinity used for red/blueshifts.
export function initialPhoton(r0, th0, n, a) {
  const z = zamo(r0, th0, a);
  const E = z.lapse + z.omega * z.varpi * n[2];
  return {
    y: [r0, th0, 0, (Math.sqrt(z.sigma / z.delta) * n[0]) / E, (Math.sqrt(z.sigma) * n[1]) / E],
    L: (z.varpi * n[2]) / E,
    gCamera: 1 / E,
  };
}

export function adaptiveStep(y, L, a, rH, k = 0.1) {
  const d = geodesicDerivs(y, L, a);
  const angRate = Math.abs(d[1]) + Math.abs(d[2] * Math.sin(y[1]));
  return k * Math.min(Math.max(y[0] - rH, 0.01), 0.5 / (angRate + 1e-9));
}

// Dormand–Prince 5(4) with the same step control, error norm, axis rule and
// early-capture test as the GPU shader (src/shaders/trace.frag).
const DP_A = [
  [],
  [1 / 5],
  [3 / 40, 9 / 40],
  [44 / 45, -56 / 15, 32 / 9],
  [19372 / 6561, -25360 / 2187, 64448 / 6561, -212 / 729],
  [9017 / 3168, -355 / 33, 46732 / 5247, 49 / 176, -5103 / 18656],
];
const DP_B = [35 / 384, 0, 500 / 1113, 125 / 192, -2187 / 6784, 11 / 84];
const DP_E = [71 / 57600, 0, -71 / 16695, 71 / 1920, -17253 / 339200, 22 / 525, -1 / 40];

export function dopriStep(y, k1, h, L, a) {
  const k = [k1];
  for (let s = 1; s < 6; s++) {
    k.push(geodesicDerivs(y.map((v, j) => v + h * DP_A[s].reduce((acc, c, m) => acc + c * k[m][j], 0)), L, a));
  }
  const yn = y.map((v, j) => v + h * DP_B.reduce((acc, c, m) => acc + c * k[m][j], 0));
  const k7 = geodesicDerivs(yn, L, a);
  k.push(k7);
  const e = y.map((_, j) => h * DP_E.reduce((acc, c, m) => acc + c * k[m][j], 0));
  const r = Math.max(y[0], 1e-3);
  const err = Math.max(
    Math.abs(e[0]) / r,
    Math.abs(e[1]),
    Math.abs(e[2]) * Math.max(Math.abs(Math.sin(y[1])), 0.1),
    Math.abs(e[3]) / (Math.abs(y[3]) + 1),
    Math.abs(e[4]) / (Math.abs(y[4]) + r),
  );
  return { yn, k7, err };
}

// Cartesian (y-up, spin axis +y) direction of motion; the sky direction once r is large.
export function cartesianDirection(y, d, a) {
  const [r, th, ph] = y;
  const R = Math.sqrt(r * r + a * a);
  const dR = (r / R) * d[0];
  const st = Math.sin(th), ct = Math.cos(th), sp = Math.sin(ph), cp = Math.cos(ph);
  const v = [
    dR * st * cp + R * ct * cp * d[1] - R * st * sp * d[2],
    d[0] * ct - r * st * d[1],
    dR * st * sp + R * ct * sp * d[1] + R * st * cp * d[2],
  ];
  const len = Math.hypot(...v);
  return v.map((x) => x / len);
}

export function traceDopri(y0, L, a, { tol = 1e-4, rEscape = 45, maxSteps = 400 } = {}) {
  const rH = horizonRadius(a);
  const rPh = photonOrbitRadius(Math.abs(a), true);
  let y = y0.slice();
  let k1 = geodesicDerivs(y, L, a);
  let h = 0.05 * y[0];
  for (let i = 0; i < maxSteps; i++) {
    const { yn, k7, err: e } = dopriStep(y, k1, h, L, a);
    const err = Number.isFinite(e) && yn.every(Number.isFinite) ? e / tol : 1e10;
    if (err > 1) { h *= Math.max(0.2, 0.9 * err ** -0.2); continue; }
    if (Math.abs(L) > 1e-4 && h > 1e-6 * y[0] && Math.sin(y[1]) * Math.sin(yn[1]) < 0) { h *= 0.25; continue; }
    h = Math.min(h * Math.min(5, 0.9 * Math.max(err, 1e-10) ** -0.2), yn[0]);
    y = yn;
    k1 = k7;
    if (!(y[0] > rH + 0.005) || (y[0] < rPh && y[3] < 0)) return { fate: 'captured', y, steps: i + 1 };
    if (y[0] > rEscape && y[3] > 0) return { fate: 'escaped', y, steps: i + 1, dir: cartesianDirection(y, k1, a) };
  }
  return { fate: 'undetermined', y, steps: maxSteps };
}

// Singularity-free Kerr null geodesic integrator in Mino time (d_tau = d_lambda / Sigma)
// with inverse radius u = 1/r, unit-sphere direction s = (sin th cos ph_L, cos th, sin th sin ph_L),
// and frame-dragging azimuth ph_a (exact match to src/shaders/trace.frag).
export function traceSphereRK4(y0, L, a, { stepScale = 0.45, maxSteps = 200 } = {}) {
  const [r, th, ph, pr, pth] = y0;
  const rH = horizonRadius(a);
  const rPh = photonOrbitRadius(Math.abs(a), true);
  const uH = 1 / (rH + 0.005);
  const uPh = 1 / rPh;

  const u0 = 1 / r;
  const st0 = Math.sin(th), ct0 = Math.cos(th), sp0 = Math.sin(ph), cp0 = Math.cos(ph);
  const a2 = a * a;
  const vu0 = -(1 - 2 * u0 + a2 * u0 * u0) * pr;
  const sx0 = st0 * cp0, sy0 = ct0, sz0 = st0 * sp0;
  const lOverS = L / Math.max(st0, 1e-30);
  const vx0 = ct0 * cp0 * pth - lOverS * sp0;
  const vy0 = -st0 * pth;
  const vz0 = ct0 * sp0 * pth + lOverS * cp0;
  const C0 = vx0 * vx0 + vy0 * vy0 + vz0 * vz0 - a2 * sy0 * sy0;
  const K = C0 + a2 - 2 * a * L;
  const c2 = a * (a - L);
  const A1 = 2 * c2 - K;
  const A2 = 3 * K;
  const A3 = 2 * (c2 * c2 - a2 * K);
  const omegaS = Math.sqrt(Math.max(C0 + a2, 0.1));

  const deriv = (s) => {
    const [u, vu, sx, sy, sz, vx, vy, vz] = s;
    const u2 = u * u;
    const c = -(C0 + 2 * a2 * sy * sy);
    const D = Math.max(1 - 2 * u + a2 * u2, 1e-9);
    return [vu, u * (A1 + u * (A2 + u * A3)), vx, vy, vz, c * sx, c * sy + a2 * sy, c * sz, (a * u * (2 - a * L * u)) / D];
  };

  let s = [u0, vu0, sx0, sy0, sz0, vx0, vy0, vz0, 0];
  for (let i = 0; i < maxSteps; i++) {
    const k1 = deriv(s);
    const rateR = Math.abs(s[1]) / (s[0] + 0.05) + Math.sqrt(Math.max(Math.abs(A1) + s[0] * (2 * A2 + 3 * s[0] * Math.abs(A3)), 0.1));
    const rateH = s[1] > 0 ? s[1] / Math.max(uH - s[0], 1e-4) : 0;
    const h = stepScale / Math.max(omegaS, rateR, rateH);
    const k2 = deriv(s.map((v, j) => v + 0.5 * h * k1[j]));
    const k3 = deriv(s.map((v, j) => v + 0.5 * h * k2[j]));
    const k4 = deriv(s.map((v, j) => v + h * k3[j]));
    const ns = s.map((v, j) => v + (h / 6) * (k1[j] + 2 * k2[j] + 2 * k3[j] + k4[j]));
    if (ns[0] <= 0) {
      const kn = deriv(ns);
      let t = s[0] / (s[0] - ns[0]);
      for (let j = 0; j < 3; j++) {
        const t2 = t * t, t3 = t2 * t;
        const u = (2 * t3 - 3 * t2 + 1) * s[0] + (t3 - 2 * t2 + t) * h * k1[0] + (-2 * t3 + 3 * t2) * ns[0] + (t3 - t2) * h * kn[0];
        const du = (6 * t2 - 6 * t) * s[0] + (3 * t2 - 4 * t + 1) * h * k1[0] + (-6 * t2 + 6 * t) * ns[0] + (3 * t2 - 2 * t) * h * kn[0];
        t = Math.max(0, Math.min(1, t - u / (du + 1e-12)));
      }
      const t2 = t * t, t3 = t2 * t;
      const h00 = 2 * t3 - 3 * t2 + 1, h10 = (t3 - 2 * t2 + t) * h, h01 = -2 * t3 + 3 * t2, h11 = (t3 - t2) * h;
      const hv = (idx) => h00 * s[idx] + h10 * k1[idx] + h01 * ns[idx] + h11 * kn[idx];
      const sx = hv(2), sy = hv(3), sz = hv(4), pha = hv(8);
      const cp = Math.cos(pha), sp = Math.sin(pha);
      const d = [sx * cp - sz * sp, sy, sx * sp + sz * cp];
      const len = Math.hypot(...d);
      return { fate: 'escaped', steps: i + 1, dir: d.map((v) => v / len) };
    }
    s = ns;
    if (s[0] >= uH || (s[0] > uPh && s[1] > 0)) return { fate: 'captured', steps: i + 1 };
  }
  return { fate: 'undetermined', steps: maxSteps };
}

// Integrates until the photon falls through the horizon or escapes.
export function tracePhoton(y0, L, a, { rEscape = 200, maxSteps = 20000, k = 0.05 } = {}) {
  const rH = horizonRadius(a);
  let y = y0.slice();
  let maxDrift = 0;
  for (let i = 0; i < maxSteps; i++) {
    y = rk4Step(y, adaptiveStep(y, L, a, rH, k), L, a);
    // Boyer–Lindquist terms diverge as Delta -> 0, so only track drift away from the horizon.
    if (y[0] > 1.5 * rH) maxDrift = Math.max(maxDrift, Math.abs(hamiltonian(y, L, a)));
    if (!(y[0] > rH + 1e-3)) return { fate: 'captured', y, steps: i, maxDrift };
    if (y[0] > rEscape && y[3] > 0) return { fate: 'escaped', y, steps: i, maxDrift };
  }
  return { fate: 'undetermined', y, steps: maxSteps, maxDrift };
}
