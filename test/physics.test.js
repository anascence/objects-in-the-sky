import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  horizonRadius, iscoRadius, photonOrbitRadius, criticalImpactParameter, diskEfficiency,
  novikovThorneCoefficients, novikovThorneFlux, novikovThorneMax, tracePhoton, hamiltonian,
  initialPhoton, traceDopri, traceSphereRK4,
} from '../src/physics.js';
import { blackbodyXYZ, xyzToLinearSRGB } from '../src/blackbody.js';

const close = (actual, expected, tol, msg) =>
  assert.ok(Math.abs(actual - expected) <= tol, `${msg}: ${actual} vs ${expected}`);

// Photon arriving from far away in the equatorial plane with impact parameter b.
function incomingPhoton(b, a, r0) {
  const delta = r0 * r0 - 2 * r0 + a * a;
  const P = r0 * r0 + a * a - a * b;
  const pr = -Math.sqrt(P * P - delta * (b - a) ** 2) / delta;
  return [r0, Math.PI / 2, 0, pr, 0];
}

function captured(b, a) {
  return tracePhoton(incomingPhoton(b, a, 500), b, a, { rEscape: 600, k: 0.02 }).fate === 'captured';
}

function bisectCritical(a, lo, hi) {
  // lo is captured, hi escapes (either sign of b).
  for (let i = 0; i < 30; i++) {
    const mid = (lo + hi) / 2;
    if (captured(mid, a)) lo = mid; else hi = mid;
  }
  return (lo + hi) / 2;
}

test('characteristic radii match closed forms', () => {
  close(horizonRadius(0), 2, 1e-12, 'Schwarzschild horizon');
  close(iscoRadius(0), 6, 1e-12, 'Schwarzschild ISCO');
  close(photonOrbitRadius(0), 3, 1e-12, 'Schwarzschild photon sphere');
  close(iscoRadius(0.5), 4.2330, 1e-3, 'ISCO a=0.5');
  close(iscoRadius(0.998), 1.2370, 1e-3, 'ISCO a=0.998');
  close(iscoRadius(-0.999999), 9, 1e-3, 'retrograde extremal ISCO');
  close(photonOrbitRadius(0.999999, true), 1, 5e-3, 'extremal prograde photon orbit');
  close(photonOrbitRadius(0.999999, false), 4, 1e-3, 'extremal retrograde photon orbit');
  close(criticalImpactParameter(0), 3 * Math.sqrt(3), 1e-9, 'b_c Schwarzschild');
});

test('radiative efficiency of thin disks', () => {
  close(diskEfficiency(0), 1 - Math.sqrt(8 / 9), 1e-9, 'a=0');
  close(diskEfficiency(0.998), 0.321, 2e-3, 'Thorne limit a=0.998');
});

test('Novikov-Thorne flux reduces to the Schwarzschild closed form', () => {
  const k = novikovThorneCoefficients(0);
  const s3 = Math.sqrt(3), s6 = Math.sqrt(6);
  const schw = (r) => {
    const x = Math.sqrt(r);
    return (x - s6 + (s3 / 2) * Math.log(((x + s3) * (s6 - s3)) / ((x - s3) * (s6 + s3)))) / ((r - 3) * r ** 2.5);
  };
  for (const r of [6.5, 8, 10, 15, 30, 80]) {
    close(novikovThorneFlux(r, k) / schw(r), 1, 1e-3, `ratio at r=${r}`);
  }
});

test('Novikov-Thorne flux vanishes at the ISCO and peaks just outside it', () => {
  for (const a of [-0.9, 0, 0.5, 0.9, 0.998]) {
    const k = novikovThorneCoefficients(a);
    const rIn = iscoRadius(a);
    assert.equal(novikovThorneFlux(rIn, k), 0);
    assert.ok(novikovThorneFlux(rIn * 1.01, k) > 0, `positive outside ISCO, a=${a}`);
    const { radius } = novikovThorneMax(k);
    assert.ok(radius > rIn && radius < 2.5 * rIn, `peak radius ${radius} for a=${a}`);
  }
});

test('shadow edge: Schwarzschild critical impact parameter 3*sqrt(3)', () => {
  close(bisectCritical(0, 5, 5.4), 3 * Math.sqrt(3), 2e-3, 'b_c');
});

test('shadow edge: Kerr a=0.9 prograde and retrograde', () => {
  const a = 0.9;
  close(bisectCritical(a, 2.5, 4.5), criticalImpactParameter(a, true), 3e-3, 'prograde b_c');
  close(bisectCritical(a, -6.0, -8.0), criticalImpactParameter(a, false), 3e-3, 'retrograde b_c');
});

test('weak-field light deflection matches 4M/b + 15pi M^2/(4 b^2)', () => {
  const b = 200;
  const r0 = 2e5;
  const res = tracePhoton(incomingPhoton(b, 0, r0), b, 0, { rEscape: r0, k: 0.01, maxSteps: 200000 });
  assert.equal(res.fate, 'escaped');
  // Asymptotic angle swept by a straight line from r0 back out to r0.
  const straight = Math.PI - 2 * Math.asin(b / r0);
  const deflection = res.y[2] - straight;
  close(deflection, 4 / b + (15 * Math.PI) / (4 * b * b), 2e-5, 'deflection');
});

test('Hamiltonian constraint H = 0 is preserved for camera rays', () => {
  const a = 0.95;
  for (const n of [[-1, 0, 0], [-0.9, 0.3, 0.3], [-0.97, -0.1, -0.22]]) {
    const len = Math.hypot(...n);
    const { y, L } = initialPhoton(30, 1.3, n.map((v) => v / len), a);
    close(hamiltonian(y, L, a), 0, 1e-10, 'initial H');
    const coarse = tracePhoton(y, L, a, { k: 0.1 }).maxDrift;
    const fine = tracePhoton(y, L, a, { k: 0.025 }).maxDrift;
    assert.ok(coarse < 1e-3, `drift at shader step size ${coarse}`);
    // RK4: a 4x smaller step should cut the error by ~256x.
    assert.ok(fine < coarse / 64, `convergence ${coarse} -> ${fine}`);
  }
});

// The GPU uses adaptive Dormand–Prince at tol 1e-4; compare it against a
// very fine RK4 reference over a grid of camera pixels, including rays that
// skim the spin axis.
test('shader integrator (DP45, tol 1e-4) is sub-milliradian accurate', () => {
  const a = 0.94, r0 = 25, th0 = (85 * Math.PI) / 180, tanH = Math.tan((22.5 * Math.PI) / 180);
  const errors = [];
  let mismatches = 0;
  const xs = [-0.9, -0.5, -0.2, -0.004, -0.001, 0, 0.0005, 0.002, 0.2, 0.5, 0.9];
  for (const x of xs) {
    for (const yv of [-0.9, -0.45, 0, 0.3, 0.6, 0.95]) {
      const n = [-1, -yv * tanH, x * tanH];
      const len = Math.hypot(...n);
      const { y, L } = initialPhoton(r0, th0, n.map((v) => v / len), a);
      const fast = traceDopri(y, L, a);
      const ref = traceDopri(y, L, a, { tol: 1e-10, maxSteps: 200000 });
      if (fast.fate !== ref.fate) { mismatches++; continue; }
      if (fast.fate === 'escaped') {
        errors.push(Math.acos(Math.min(1, fast.dir.reduce((s, v, i) => s + v * ref.dir[i], 0))));
      }
    }
  }
  const mean = errors.reduce((s, e) => s + e, 0) / errors.length;
  assert.equal(mismatches, 0);
  assert.ok(mean < 1e-3, `mean error ${mean}`);
  assert.ok(Math.max(...errors) < 5e-3, `worst error ${Math.max(...errors)}`);
});

test('shader integrator reproduces the Kerr shadow edge', () => {
  const a = 0.9;
  const cap = (b) => traceDopri(incomingPhoton(b, a, 500), b, a, { rEscape: 600, maxSteps: 2000 }).fate === 'captured';
  const bisect = (lo, hi) => {
    for (let i = 0; i < 30; i++) { const m = (lo + hi) / 2; if (cap(m)) lo = m; else hi = m; }
    return (lo + hi) / 2;
  };
  close(bisect(2.5, 4.5), criticalImpactParameter(a, true), 5e-3, 'prograde b_c');
  close(bisect(-6, -8), criticalImpactParameter(a, false), 5e-3, 'retrograde b_c');
});

test('shader integrator (Mino-time sphere RK4) is sub-milliradian accurate, including poles', () => {
  const a = 0.94, r0 = 25, th0 = (85 * Math.PI) / 180, tanH = Math.tan((22.5 * Math.PI) / 180);
  const errors = [];
  let mismatches = 0;
  const xs = [-0.9, -0.5, -0.2, -0.004, -0.001, 0, 0.0005, 0.002, 0.2, 0.5, 0.9];
  for (const x of xs) {
    for (const yv of [-0.9, -0.45, 0, 0.3, 0.6, 0.95]) {
      const n = [-1, -yv * tanH, x * tanH];
      const len = Math.hypot(...n);
      const { y, L } = initialPhoton(r0, th0, n.map((v) => v / len), a);
      const fast = traceSphereRK4(y, L, a);
      const ref = traceDopri(y, L, a, { tol: 1e-10, rEscape: 5000, maxSteps: 200000 });
      if (fast.fate !== ref.fate) { mismatches++; continue; }
      if (fast.fate === 'escaped') {
        errors.push(Math.acos(Math.min(1, fast.dir.reduce((s, v, i) => s + v * ref.dir[i], 0))));
      }
    }
  }
  const mean = errors.reduce((s, e) => s + e, 0) / errors.length;
  assert.equal(mismatches, 0);
  assert.ok(mean < 1e-3, `mean error ${mean}`);
  assert.ok(Math.max(...errors) < 2e-3, `worst error ${Math.max(...errors)}`);
});

test('shader integrator (Mino-time sphere RK4) reproduces the Kerr shadow edge', () => {
  for (const a of [0, 0.9, 0.998]) {
    const cap = (b) => traceSphereRK4(incomingPhoton(b, a, 500), b, a, { maxSteps: 400 }).fate === 'captured';
    const bisect = (lo, hi) => {
      for (let i = 0; i < 30; i++) { const m = (lo + hi) / 2; if (cap(m)) lo = m; else hi = m; }
      return (lo + hi) / 2;
    };
    close(bisect(1.5, 6), criticalImpactParameter(a, true), 2e-3, `prograde b_c a=${a}`);
    close(bisect(-4, -8), criticalImpactParameter(a, false), 2e-3, `retrograde b_c a=${a}`);
  }
});

test('blackbody colours: 6500 K is near white, 2000 K is orange', () => {
  const norm = (T) => {
    const rgb = xyzToLinearSRGB(blackbodyXYZ(T));
    const m = Math.max(...rgb);
    return rgb.map((v) => v / m);
  };
  const w = norm(6500);
  assert.ok(Math.min(...w) > 0.85, `6500K ${w}`);
  const o = norm(2000);
  assert.ok(o[0] === 1 && o[1] < 0.7 && o[2] < 0.3, `2000K ${o}`);
});
