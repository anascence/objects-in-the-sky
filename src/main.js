import GUI from 'lil-gui';
import * as K from './physics.js';
import { blackbodyTable, BB_LOG_T_MIN, BB_LOG_T_MAX, log10Luminance } from './blackbody.js';
import { createProgram, createTarget, createDataTexture1D, createNoiseTexture } from './gl.js';
import vertSrc from './shaders/fullscreen.vert?raw';
import traceSrc from './shaders/trace.frag?raw';
import downSrc from './shaders/downsample.frag?raw';
import upSrc from './shaders/upsample.frag?raw';
import compositeSrc from './shaders/composite.frag?raw';

const canvas = document.getElementById('view');
const hud = document.getElementById('hud');
const errorBox = document.getElementById('error');

function fail(msg) {
  errorBox.textContent = msg;
  errorBox.hidden = false;
  throw new Error(msg);
}

window.addEventListener('error', (e) => {
  errorBox.textContent = String(e.error?.stack || e.message);
  errorBox.hidden = false;
});

const gl = canvas.getContext('webgl2', { antialias: false, alpha: false, powerPreference: 'high-performance' });
if (!gl) fail('WebGL2 is not available in this browser.');
if (!gl.getExtension('EXT_color_buffer_float')) fail('This GPU/browser cannot render to floating-point targets (EXT_color_buffer_float).');

let tracer, tracerAA, down, up, composite;
try {
  tracer = createProgram(gl, vertSrc, traceSrc);
  tracerAA = createProgram(gl, vertSrc, traceSrc.replace('#version 300 es\n', '#version 300 es\n#define AA_PASS\n'));
  down = createProgram(gl, vertSrc, downSrc);
  up = createProgram(gl, vertSrc, upSrc);
  composite = createProgram(gl, vertSrc, compositeSrc);
} catch (e) {
  fail(e.message);
}

const BB_SIZE = 1024;
const bbTexture = createDataTexture1D(gl, blackbodyTable(BB_SIZE), BB_SIZE);
const noiseTexture = createNoiseTexture(gl, 256);
const vao = gl.createVertexArray();

// Initial renderScale capped to ~800k pixels so high-DPI / 4K screens start smooth.
function defaultRenderScale() {
  const dpr = window.devicePixelRatio || 1;
  const px = Math.max(1, window.innerWidth * dpr * window.innerHeight * dpr);
  return Math.min(1, Math.max(0.35, Math.round(Math.sqrt(800000 / px) * 20) / 20));
}

// ---------------------------------------------------------------- parameters
const params = {
  spin: 0.94,
  diskOn: true,
  diskOuter: 22,
  diskTemp: 9000,
  diskOpacity: 1,
  turbulence: 0.85,
  redshift: true,
  camR: 45,
  camInclination: 82,
  camAzimuth: 0,
  fov: 45,
  autoOrbit: 1.5,
  timeScale: 12,
  paused: false,
  sky: 'Stars',
  starDensity: 1,
  starBrightness: 1,
  milkyWay: 0.45,
  toneMap: 'Hue-preserving',
  exposure: 1.6,
  bloom: 0.1,
  renderScale: defaultRenderScale(),
  adaptive: true,
  stepScale: 0.45,
  maxSteps: 160,
};

const SKY_MODES = { Stars: 0, 'Coordinate grid': 1, Black: 2 };
const TONE_MAPS = { 'Hue-preserving': 0, 'ACES filmic': 1 };

let derived = {};
function updateDerived() {
  const a = K.clampSpin(params.spin);
  const nt = K.novikovThorneCoefficients(a);
  const peak = K.novikovThorneMax(nt, Math.max(params.diskOuter, 30));
  derived = {
    a,
    rH: K.horizonRadius(a),
    rIn: K.innerHorizonRadius(a),
    isco: K.iscoRadius(a),
    rphPro: K.photonOrbitRadius(Math.abs(a), true),
    rphRetro: K.photonOrbitRadius(Math.abs(a), false),
    omegaH: K.horizonAngularVelocity(a),
    eta: K.diskEfficiency(a),
    nt,
    fluxNorm: 1 / peak.flux,
    peakR: peak.radius,
    logYRef: log10Luminance(params.diskTemp),
  };
}
updateDerived();

// ---------------------------------------------------------------- targets
let hdrRaw = null;
let hdr = null;
let mips = [];
let canvasW = 0, canvasH = 0;

function resize() {
  const dpr = window.devicePixelRatio || 1;
  const w = Math.max(1, Math.round(canvas.clientWidth * dpr));
  const h = Math.max(1, Math.round(canvas.clientHeight * dpr));
  const rw = Math.max(64, Math.round(w * params.renderScale));
  const rh = Math.max(64, Math.round(h * params.renderScale));
  if (w !== canvasW || h !== canvasH) {
    canvas.width = canvasW = w;
    canvas.height = canvasH = h;
  }
  if (hdr && hdr.width === rw && hdr.height === rh) return;
  hdrRaw?.dispose();
  hdr?.dispose();
  mips.forEach((m) => m.dispose());
  hdrRaw = createTarget(gl, rw, rh);
  hdr = createTarget(gl, rw, rh);
  mips = [];
  let mw = rw, mh = rh;
  for (let i = 0; i < 4 && mw > 8 && mh > 8; i++) {
    mw = Math.max(1, mw >> 1);
    mh = Math.max(1, mh >> 1);
    mips.push(createTarget(gl, mw, mh));
  }
}

// ---------------------------------------------------------------- controls
const pointers = new Map();
let pinchDist = 0;

canvas.addEventListener('pointerdown', (e) => {
  canvas.setPointerCapture(e.pointerId);
  pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
});
canvas.addEventListener('pointerup', (e) => { pointers.delete(e.pointerId); pinchDist = 0; });
canvas.addEventListener('pointercancel', (e) => { pointers.delete(e.pointerId); pinchDist = 0; });
canvas.addEventListener('pointermove', (e) => {
  const p = pointers.get(e.pointerId);
  if (!p) return;
  const dx = e.clientX - p.x;
  const dy = e.clientY - p.y;
  p.x = e.clientX;
  p.y = e.clientY;
  if (pointers.size === 1) {
    params.camAzimuth = (params.camAzimuth - dx * 0.25 + 360) % 360;
    params.camInclination = Math.min(179, Math.max(1, params.camInclination - dy * 0.25));
  } else if (pointers.size === 2) {
    const [a, b] = [...pointers.values()];
    const d = Math.hypot(a.x - b.x, a.y - b.y);
    if (pinchDist) zoom(pinchDist / d);
    pinchDist = d;
  }
});
canvas.addEventListener('wheel', (e) => {
  e.preventDefault();
  zoom(Math.exp(e.deltaY * 0.001));
}, { passive: false });

function zoom(factor) {
  params.camR = Math.min(150, Math.max(minCameraRadius(), params.camR * factor));
}

function minCameraRadius() {
  return derived.rH + 0.6;
}

// ---------------------------------------------------------------- GUI
const gui = new GUI({ title: 'Kerr black hole' });

const base = {
  spin: 0.94, camInclination: 82, camR: 45, fov: 45, redshift: true, diskTemp: 9000,
  exposure: 1.6, sky: 'Stars', diskOn: true, diskOuter: 22,
};
const presets = {
  'Default (a = 0.94)': base,
  'Schwarzschild (a = 0)': { ...base, spin: 0 },
  'Near-extremal edge-on': { ...base, spin: 0.998, camInclination: 89.5, camR: 40, fov: 38 },
  'Face-on': { ...base, camInclination: 6, camR: 50 },
  'Retrograde disk': { ...base, spin: -0.9 },
  'Interstellar look (no Doppler)': { ...base, spin: 0.99, camInclination: 86, camR: 40, redshift: false, diskTemp: 4500, exposure: 1.4 },
  'Pure lensing (grid sky)': { ...base, camInclination: 85, camR: 25, fov: 60, sky: 'Coordinate grid', diskOn: false },
};
const presetState = { preset: 'Default (a = 0.94)' };
gui.add(presetState, 'preset', Object.keys(presets)).name('Preset').onChange((name) => {
  Object.assign(params, presets[name]);
  updateDerived();
  params.camR = Math.max(params.camR, minCameraRadius());
  gui.controllersRecursive().forEach((c) => c.updateDisplay());
});

const fHole = gui.addFolder('Black hole');
fHole.add(params, 'spin', -K.MAX_SPIN, K.MAX_SPIN, 0.001).name('spin a/M').onChange(() => {
  updateDerived();
  params.camR = Math.max(params.camR, minCameraRadius());
});

const fDisk = gui.addFolder('Accretion disk');
fDisk.add(params, 'diskOn').name('enabled');
fDisk.add(params, 'diskOuter', 8, 60, 0.5).name('outer radius (M)').onChange(updateDerived);
fDisk.add(params, 'diskTemp', 1500, 40000, 100).name('peak temperature (K)').onChange(updateDerived);
fDisk.add(params, 'redshift').name('Doppler + gravitational shift');
fDisk.add(params, 'diskOpacity', 0, 1, 0.01).name('opacity');
fDisk.add(params, 'turbulence', 0, 1, 0.01).name('turbulence');

const fCam = gui.addFolder('Camera (ZAMO observer)');
fCam.add(params, 'camR', 2, 150, 0.1).name('radius r (M)').listen()
  .onChange(() => { params.camR = Math.max(params.camR, minCameraRadius()); });
fCam.add(params, 'camInclination', 1, 179, 0.1).name('inclination (deg)').listen();
fCam.add(params, 'camAzimuth', 0, 360, 0.1).name('azimuth (deg)').listen();
fCam.add(params, 'fov', 10, 110, 1).name('field of view');
fCam.add(params, 'autoOrbit', -10, 10, 0.1).name('auto orbit (deg/s)');

const fTime = gui.addFolder('Time');
fTime.add(params, 'timeScale', 0, 100, 0.5).name('M per second');
fTime.add(params, 'paused').name('paused');

const fSky = gui.addFolder('Sky');
fSky.add(params, 'sky', Object.keys(SKY_MODES)).name('background');
fSky.add(params, 'starDensity', 0, 2, 0.05).name('star density');
fSky.add(params, 'starBrightness', 0, 4, 0.01).name('star brightness');
fSky.add(params, 'milkyWay', 0, 3, 0.01).name('milky way');

const fRender = gui.addFolder('Rendering');
fRender.add(params, 'toneMap', Object.keys(TONE_MAPS)).name('tone mapping');
fRender.add(params, 'exposure', 0.05, 8, 0.01).name('exposure');
fRender.add(params, 'bloom', 0, 0.5, 0.005).name('bloom');
fRender.add(params, 'renderScale', 0.2, 1.5, 0.05).name('resolution scale').listen();
fRender.add(params, 'adaptive').name('adaptive resolution');
fRender.add(params, 'stepScale', 0.15, 0.7, 0.01).name('RK4 step scale');
fRender.add(params, 'maxSteps', 40, 400, 10).name('max steps / ray');
fRender.add({ screenshot: () => { wantScreenshot = true; } }, 'screenshot').name('save screenshot');

if (window.innerWidth < 700) gui.close();

// ---------------------------------------------------------------- HUD
const fmt = (v, d = 3) => (Number.isFinite(v) ? v.toFixed(d) : '-');

function updateHud(fps) {
  const d = derived;
  const th = (params.camInclination * Math.PI) / 180;
  const z = K.zamo(params.camR, th, d.a);
  hud.innerHTML = `
    <h1>Kerr black hole</h1>
    <table>
      <tr><td>spin a/M</td><td>${fmt(d.a)}</td></tr>
      <tr><td>event horizon r<sub>+</sub></td><td>${fmt(d.rH)} M</td></tr>
      <tr><td>inner horizon r<sub>&minus;</sub></td><td>${fmt(d.rIn)} M</td></tr>
      <tr><td>ergosphere (equator)</td><td>${fmt(K.ergosphereRadius(d.a, Math.PI / 2))} M</td></tr>
      <tr><td>photon orbit pro / retro</td><td>${fmt(d.rphPro, 2)} / ${fmt(d.rphRetro, 2)} M</td></tr>
      <tr><td>ISCO (disk inner edge)</td><td>${fmt(d.isco)} M</td></tr>
      <tr><td>peak disk flux at</td><td>${fmt(d.peakR, 2)} M</td></tr>
      <tr><td>horizon &Omega;<sub>H</sub></td><td>${fmt(d.omegaH, 4)} c&sup3;/GM</td></tr>
      <tr><td>disk efficiency &eta;</td><td>${fmt(d.eta * 100, 1)} %</td></tr>
      <tr class="sep"><td>camera r, i</td><td>${fmt(params.camR, 1)} M, ${fmt(params.camInclination, 1)}&deg;</td></tr>
      <tr><td>clock rate d&tau;/dt (lapse)</td><td>${fmt(z.lapse, 4)}</td></tr>
      <tr><td>frame dragging &omega;</td><td>${fmt(z.omega, 5)} c&sup3;/GM</td></tr>
      <tr><td>coordinate time t</td><td>${fmt(simTime, 0)} M</td></tr>
      <tr class="sep"><td>render</td><td>${hdr.width}&times;${hdr.height} @ ${fmt(fps, 0)} fps</td></tr>
    </table>
    <p class="hint">drag to orbit &middot; scroll / pinch to zoom</p>`;
}

// ---------------------------------------------------------------- frame loop
let simTime = 0;
let last = performance.now();
let fpsAccum = 0, fpsFrames = 0, fps = 60, lastHud = 0, lastAdapt = 0;
let wantScreenshot = false;

function drawFullscreen(target) {
  gl.bindFramebuffer(gl.FRAMEBUFFER, target ? target.fbo : null);
  gl.viewport(0, 0, target ? target.width : canvasW, target ? target.height : canvasH);
  gl.drawArrays(gl.TRIANGLES, 0, 3);
}

const startTime = performance.now();

function adaptResolution(now) {
  if (!params.adaptive || now - lastAdapt < 600 || now - startTime < 900) return;
  lastAdapt = now;
  let s = params.renderScale;
  if (fps < 42) s *= fps < 25 ? 0.8 : 0.9;
  else if (fps > 56 && s < 1) s *= 1.05;
  params.renderScale = Math.min(1, Math.max(0.25, Math.round(s * 100) / 100));
}

function renderFrame(now) {
  const dt = Math.min(0.1, (now - last) / 1000);
  last = now;
  fpsAccum += dt;
  fpsFrames++;
  if (fpsAccum > 0.5) {
    fps = fpsFrames / fpsAccum;
    fpsAccum = 0;
    fpsFrames = 0;
    adaptResolution(now);
  }
  if (!params.paused) {
    simTime += dt * params.timeScale;
    params.camAzimuth = (params.camAzimuth + params.autoOrbit * dt + 360) % 360;
  }

  resize();
  const d = derived;
  const theta = (Math.min(179.5, Math.max(0.5, params.camInclination)) * Math.PI) / 180;
  const fovRad = (params.fov * Math.PI) / 180;

  gl.bindVertexArray(vao);
  gl.disable(gl.BLEND);

  gl.activeTexture(gl.TEXTURE0);
  gl.bindTexture(gl.TEXTURE_2D, bbTexture);
  gl.activeTexture(gl.TEXTURE1);
  gl.bindTexture(gl.TEXTURE_2D, noiseTexture);
  const traceUniforms = {
    uResolution: [hdr.width, hdr.height],
    uTime: simTime,
    uSpin: d.a,
    uRH: d.rH,
    uRPhoton: K.photonOrbitRadius(Math.abs(d.a), true),
    uCam: [params.camR, theta, (params.camAzimuth * Math.PI) / 180],
    uTanHalfFov: Math.tan(fovRad / 2),
    uMaxSteps: params.maxSteps,
    uStepScale: params.stepScale,
    uDiskOn: params.diskOn ? 1 : 0,
    uDiskIn: d.isco,
    uDiskOut: params.diskOuter,
    uDiskTemp: params.diskTemp,
    uFluxNorm: d.fluxNorm,
    uNT: [d.nt.x0, d.nt.x1, d.nt.x2, d.nt.x3],
    uNTCoeff: [d.nt.c1, d.nt.c2, d.nt.c3],
    uNTSpin: d.nt.a,
    uDiskOpacity: params.diskOpacity,
    uDiskTurb: params.turbulence,
    uDiskLogYRef: d.logYRef,
    uRedshift: params.redshift ? 1 : 0,
    uBlackbody: 0,
    uNoise: 1,
    uBBLogT: [BB_LOG_T_MIN, BB_LOG_T_MAX],
    uSkyMode: SKY_MODES[params.sky],
    uStarDensity: params.starDensity,
    uStarBright: params.starBrightness,
    uMilkyWay: params.milkyWay,
    uPixelAngle: (2 * Math.tan(fovRad / 2)) / hdr.height,
    uDebugSteps: window.__bh?.debugSteps | 0,
  };
  tracer.use(traceUniforms);
  drawFullscreen(hdrRaw);

  // Pass 2: 4 extra rotated-grid subpixel rays only on shadow-edge / n>=2
  // photon-ring pixels flagged in hdrRaw.a (~0.1-1% of the screen).
  gl.activeTexture(gl.TEXTURE2);
  gl.bindTexture(gl.TEXTURE_2D, hdrRaw.tex);
  tracerAA.use({ ...traceUniforms, uPrev: 2 });
  drawFullscreen(hdr);

  // Bloom: progressive downsample, then tent upsample with additive blending.
  const doBloom = params.bloom > 0.001;
  if (doBloom) {
    gl.activeTexture(gl.TEXTURE0);
    let src = hdr;
    mips.forEach((m, i) => {
      gl.bindTexture(gl.TEXTURE_2D, src.tex);
      down.use({ uSrc: 0, uTexel: [1 / src.width, 1 / src.height], uKaris: i === 0 ? 1 : 0 });
      drawFullscreen(m);
      src = m;
    });
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.ONE, gl.ONE);
    for (let i = mips.length - 1; i > 0; i--) {
      gl.bindTexture(gl.TEXTURE_2D, mips[i].tex);
      up.use({ uSrc: 0, uTexel: [1 / mips[i].width, 1 / mips[i].height], uRadius: 1 });
      drawFullscreen(mips[i - 1]);
    }
    gl.disable(gl.BLEND);
  }

  gl.activeTexture(gl.TEXTURE0);
  gl.bindTexture(gl.TEXTURE_2D, hdr.tex);
  gl.activeTexture(gl.TEXTURE1);
  gl.bindTexture(gl.TEXTURE_2D, doBloom ? mips[0].tex : hdr.tex);
  composite.use({
    uHdr: 0,
    uBloom: 1,
    uBloomStrength: doBloom ? params.bloom : 0,
    uBloomLevels: mips.length,
    uExposure: params.exposure,
    uToneMap: TONE_MAPS[params.toneMap],
    uTime: now / 1000,
  });
  drawFullscreen(null);
  gl.activeTexture(gl.TEXTURE0);

  if (wantScreenshot) {
    wantScreenshot = false;
    const link = document.createElement('a');
    link.download = `kerr-a${d.a.toFixed(3)}-i${params.camInclination.toFixed(0)}.png`;
    link.href = canvas.toDataURL('image/png');
    link.click();
  }

  if (now - lastHud > 250) {
    lastHud = now;
    updateHud(fps);
  }
}

function frame(now) {
  if (window.__bh?.halt) {
    last = now;
    requestAnimationFrame(frame);
    return;
  }
  renderFrame(now);
  requestAnimationFrame(frame);
}

requestAnimationFrame(frame);

if (import.meta.env.DEV) {
  window.__bh = {
    params, updateDerived, gui, presets,
    bench(n = 20) {
      renderFrame(performance.now());
      gl.finish();
      const t0 = performance.now();
      for (let i = 0; i < n; i++) renderFrame(performance.now());
      gl.finish();
      const ms = (performance.now() - t0) / n;
      updateHud(1000 / ms);
      return { width: hdr.width, height: hdr.height, ms: +ms.toFixed(2), fps: +(1000 / ms).toFixed(1) };
    },
    snapshot() {
      renderFrame(performance.now());
      gl.finish();
      return canvas.toDataURL('image/png');
    },
    // Reads raw float pixels of the HDR trace target (bottom-left origin).
    readHdr(x, y, w = 1, h = 1) {
      const out = new Float32Array(w * h * 4);
      gl.bindFramebuffer(gl.FRAMEBUFFER, hdr.fbo);
      gl.readPixels(x, y, w, h, gl.RGBA, gl.FLOAT, out);
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      return { width: hdr.width, height: hdr.height, data: Array.from(out) };
    },
  };
}
