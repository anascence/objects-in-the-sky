// Blackbody colours: Planck spectrum integrated against the CIE 1931 2-degree
// colour matching functions (multi-lobe Gaussian fit of Wyman, Sloan & Shirley
// 2013), then converted from XYZ to linear sRGB.

const H = 6.62607015e-34;
const C = 2.99792458e8;
const KB = 1.380649e-23;

function lobe(x, mu, s1, s2) {
  const t = (x - mu) / (x < mu ? s1 : s2);
  return Math.exp(-0.5 * t * t);
}

export function cieXYZ(nm) {
  return [
    1.056 * lobe(nm, 599.8, 37.9, 31.0) + 0.362 * lobe(nm, 442.0, 16.0, 26.7) - 0.065 * lobe(nm, 501.1, 20.4, 26.2),
    0.821 * lobe(nm, 568.8, 46.9, 40.5) + 0.286 * lobe(nm, 530.9, 16.3, 31.1),
    1.217 * lobe(nm, 437.0, 11.8, 36.0) + 0.681 * lobe(nm, 459.0, 26.0, 13.8),
  ];
}

// Spectral radiance B_lambda(T) in W / (sr m^2 nm).
export function planck(nm, T) {
  const l = nm * 1e-9;
  return (2 * H * C * C) / (l ** 5 * Math.expm1((H * C) / (l * KB * T))) * 1e-9;
}

export function blackbodyXYZ(T) {
  let X = 0, Y = 0, Z = 0;
  for (let nm = 360; nm <= 830; nm += 2) {
    const b = planck(nm, T) * 2;
    const [x, y, z] = cieXYZ(nm);
    X += b * x; Y += b * y; Z += b * z;
  }
  return [X, Y, Z];
}

export function xyzToLinearSRGB([X, Y, Z]) {
  return [
    3.2406 * X - 1.5372 * Y - 0.4986 * Z,
    -0.9689 * X + 1.8758 * Y + 0.0415 * Z,
    0.0557 * X - 0.204 * Y + 1.057 * Z,
  ];
}

export const BB_LOG_T_MIN = Math.log10(400);
export const BB_LOG_T_MAX = Math.log10(400000);
export const BB_LOG_Y_REF = Math.log10(blackbodyXYZ(6500)[1]);

export function log10Luminance(T) {
  return Math.log10(blackbodyXYZ(T)[1]) - BB_LOG_Y_REF;
}

// RGBA table over log10(T): rgb = linear sRGB chromaticity scaled to unit
// luminance, a = log10(Y / Y(6500 K)). Kept in log form for half floats.
export function blackbodyTable(size = 1024) {
  const data = new Float32Array(size * 4);
  for (let i = 0; i < size; i++) {
    const logT = BB_LOG_T_MIN + ((BB_LOG_T_MAX - BB_LOG_T_MIN) * i) / (size - 1);
    const xyz = blackbodyXYZ(10 ** logT);
    const rgb = xyzToLinearSRGB(xyz).map((v) => Math.max(0, v / xyz[1]));
    data.set([rgb[0], rgb[1], rgb[2], Math.log10(xyz[1]) - BB_LOG_Y_REF], i * 4);
  }
  return data;
}
