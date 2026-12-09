import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHaloOrbit } from '../src/jwst/orbit.js';

const { points, periodDays, l2X, earthX, sunX, auKm, sample } = createHaloOrbit();
const last = points.length - 1;
const dt = (periodDays / 365.25636) * 2 * Math.PI / last; // sidereal year, in normalized time
const mu = -sunX;

function inRange(value, min, max, label) {
  assert.ok(value > min && value < max, `${label}: ${value} not in (${min}, ${max})`);
}

// Recover velocities from the public positions, without trusting the integrator's
// state or wrapping the endpoints. Use fourth-order finite differences.
function velocityAt(i) {
  return points[i].map((p, axis) => {
    const at = (offset) => points[i + offset][axis];
    if (i === 0 || i === last) {
      const d = i === 0 ? 1 : -1;
      return (48 * (at(d) - p) - 36 * (at(2 * d) - p)
        + 16 * (at(3 * d) - p) - 3 * (at(4 * d) - p)) / (12 * d * dt);
    }
    return (8 * (at(1) - at(-1)) - (at(2) - at(-2))) / (12 * dt);
  });
}

test('Sun–Earth L2 lies 1.5 million km beyond Earth and balances acceleration', () => {
  assert.equal(earthX - sunX, 1);
  assert.equal(auKm, 149597870.7);
  inRange(mu, 3.00e-6, 3.01e-6, 'Earth mass fraction');
  inRange((l2X - earthX) * auKm, 1.49e6, 1.51e6, 'Earth–L2 distance (km)');
  const ax = l2X - (1 - mu) / (l2X - sunX) ** 2 - mu / (l2X - earthX) ** 2;
  assert.ok(Math.abs(ax) < 1e-12, `L2 acceleration: ${ax}`);
});

test('the integrated 3D halo closes in position and velocity at Webb scale', () => {
  inRange(periodDays, 175, 190, 'period (days)');
  const radiusKm = points.map(([x, y, z]) => Math.hypot(x - earthX, y, z) * auKm);
  inRange(Math.min(...radiusKm), 1.1e6, 1.4e6, 'minimum geocentric distance (km)');
  inRange(Math.max(...radiusKm), 1.6e6, 1.8e6, 'maximum geocentric distance (km)');
  for (const [axis, center, min, max] of [[0, l2X, 1e5, 4e5], [1, 0, 7e5, 8.32e5], [2, 0, 2.5e5, 5.2e5]]) {
    const offsets = points.map((p) => (p[axis] - center) * auKm);
    inRange(-Math.min(...offsets), min, max, `negative axis ${axis} excursion (km)`);
    inRange(Math.max(...offsets), min, max, `positive axis ${axis} excursion (km)`);
  }

  const positionGap = Math.hypot(...points[last].map((v, i) => v - points[0][i]));
  const startVelocity = velocityAt(0);
  const velocityGap = Math.hypot(...velocityAt(last).map((v, i) => v - startVelocity[i]));
  assert.ok(positionGap < 1e-11, `position closure: ${positionGap * auKm} km`);
  assert.ok(velocityGap < 3e-10, `velocity closure: ${velocityGap} AU/TU`);
});

test('public trajectory conserves the Jacobi constant and follows CR3BP dynamics', () => {
  const jacobi = (i) => {
    const [x, y, z] = points[i];
    const rSun = Math.hypot(x - sunX, y, z);
    const rEarth = Math.hypot(x - earthX, y, z);
    const v2 = velocityAt(i).reduce((sum, v) => sum + v * v, 0);
    return x * x + y * y + 2 * ((1 - mu) / rSun + mu / rEarth) - v2;
  };
  const c0 = jacobi(0);
  let maxDrift = Math.abs(jacobi(last) - c0);
  for (let i = 2; i < last - 1; i++) {
    maxDrift = Math.max(maxDrift, Math.abs(jacobi(i) - c0));
  }
  assert.ok(maxDrift < 1e-11, `Jacobi drift: ${maxDrift}`);

  for (let i = 2; i < last - 1; i += 127) {
    const [x, y, z] = points[i];
    const [vx, vy] = velocityAt(i);
    const accelerations = points[i].map((p, axis) => {
      const gravity = (mass, primaryX) => {
        const r = Math.hypot(x - primaryX, y, z);
        return -mass * (p - (axis === 0 ? primaryX : 0)) / r ** 3;
      };
      return gravity(1 - mu, sunX) + gravity(mu, earthX) + [x + 2 * vy, y - 2 * vx, 0][axis];
    });
    const error = accelerations.map((expected, axis) => {
      const p = points[i][axis];
      return ((points[i - 1][axis] - p) + (points[i + 1][axis] - p)) / dt ** 2 - expected;
    });
    assert.ok(Math.hypot(...error) < 1e-6, `acceleration residual at point ${i}: ${error}`);
  }
});

test('sample interpolates within a step and wraps positive and negative cycles', () => {
  assert.deepEqual(sample(0), points[0]);
  assert.deepEqual(sample(1), points[0]);
  assert.deepEqual(sample(-1), points[0]);
  assert.deepEqual(sample(-Number.EPSILON / 8), points[0]);
  const p = sample(0.375);
  assert.deepEqual(sample(1.375), p);
  assert.deepEqual(sample(-0.625), p);
  const midpoint = sample(0.5 / last);
  for (let i = 0; i < 3; i++) {
    assert.ok(Math.abs(midpoint[i] - (points[0][i] + points[1][i]) / 2) < 1e-15);
  }
});
