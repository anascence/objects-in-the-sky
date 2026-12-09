// Sun/Earth GM (km^3/s^2) from JPL DE440 and the IAU-defined AU:
// https://ssd.jpl.nasa.gov/astro_par.html
const SUN_GM = 132712440041.279419;
const EARTH_GM = 398600.435507;
const AU_KM = 149597870.7;
const MU = EARTH_GM / (SUN_GM + EARTH_GM);
const SUN_X = -MU;
const EARTH_X = 1 - MU;
const TIME_UNIT_DAYS = Math.sqrt(AU_KM ** 3 / (SUN_GM + EARTH_GM)) / 86400;
const STEPS = 4096;

// Model scale: NASA's reference case has ~771,000 km in y and ~418,000 km in z
// (https://ntrs.nasa.gov/citations/20190028877). This is not a Webb ephemeris:
// the primaries are circular point masses; no Moon, radiation pressure, or burns.
// The halo is unstable; only one period is propagated, then sampled cyclically.
//
// Locally computed by finite-difference Newton shooting with z0 fixed. From
// [x0, 0, z0, 0, vy0, 0], correct x0, vy0, and half-period from the guess
// (1.0112, -0.01, 1.547) until (y, vx, vz) at half-period vanish (<2e-14 in
// normalized units, 2048 RK4 steps). Time reversal with y reflected supplies
// the second half by symmetry. Bake only the seed, not the trajectory.
const INITIAL_STATE = [1.011137793777667, 0, 0.0028, 0, -0.009972049466464314, 0];
const PERIOD = 2 * 1.5473125423267746;

function solveL2() {
  // Beyond Earth the x-acceleration is strictly increasing with distance d.
  let lo = 0, hi = 0.02;
  for (let i = 0; i < 50; i++) {
    const d = (lo + hi) / 2;
    const ax = EARTH_X + d - (1 - MU) / (1 + d) ** 2 - MU / d ** 2;
    if (ax > 0) hi = d; else lo = d;
  }
  return EARTH_X + (lo + hi) / 2;
}

// Barycentric rotating coordinates: x points Sun -> Earth, z north of the
// ecliptic, y completes the right-handed frame. The rotation rate is 1.
function derivative([x, y, z, vx, vy, vz]) {
  const sx = x - SUN_X, ex = x - EARTH_X, yz2 = y * y + z * z;
  const sun = (1 - MU) / (sx * sx + yz2) ** 1.5;
  const earth = MU / (ex * ex + yz2) ** 1.5;
  return [vx, vy, vz, x + 2 * vy - sun * sx - earth * ex,
    y - 2 * vx - (sun + earth) * y, -(sun + earth) * z];
}

function rk4(state, dt) {
  const offset = (slope, h) => state.map((v, i) => v + h * slope[i]);
  const a = derivative(state);
  const b = derivative(offset(a, dt / 2));
  const c = derivative(offset(b, dt / 2));
  const d = derivative(offset(c, dt));
  return state.map((v, i) => v + (dt / 6) * (a[i] + 2 * b[i] + 2 * c[i] + d[i]));
}

export function createHaloOrbit() {
  const dt = PERIOD / STEPS;
  const points = [INITIAL_STATE.slice(0, 3)];
  let state = INITIAL_STATE;
  for (let i = 0; i < STEPS; i++) {
    state = rk4(state, dt);
    points.push(state.slice(0, 3)); // The endpoint is integrated, not snapped.
  }

  function sample(phase) {
    if (!Number.isFinite(phase)) throw new RangeError('Orbit phase must be finite');
    const index = ((phase - Math.floor(phase)) * STEPS) % STEPS;
    const i = Math.floor(index);
    const next = points[i + 1];
    return points[i].map((v, axis) => v + (index - i) * (next[axis] - v));
  }

  return { points, periodDays: PERIOD * TIME_UNIT_DAYS, l2X: solveL2(),
    earthX: EARTH_X, sunX: SUN_X, auKm: AU_KM, sample };
}
