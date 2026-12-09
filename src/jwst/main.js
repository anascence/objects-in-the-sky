import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { createHaloOrbit } from './orbit.js';
import { createSky } from './sky.js';

const $ = (id) => document.getElementById(id);
const partOverview = 'The sunshield separates the warm spacecraft bus from the cold optics and instruments.';
const partInfo = {
  primary: 'Eighteen gold-coated beryllium segments form the 6.5 m primary mirror. Actuators align them so they act as one optical surface.',
  secondary: 'Three struts hold the convex secondary mirror in front of the primary. It sends the converging beam back through the center of the primary.',
  sunshield: 'Five separated Kapton membranes, about 21.2 × 14.2 m overall, block heat from the Sun, Earth, and Moon. The gaps let heat radiate out through the edges.',
  instruments: 'The Integrated Science Instrument Module houses NIRCam, NIRSpec, MIRI, and the Fine Guidance Sensor / NIRISS. MIRI needs an active cryocooler.',
  bus: 'The warm side carries the spacecraft bus, solar array, and communications hardware. The bus provides power, pointing, and propulsion.',
};

function init() {
  const viewport = $('webb-viewport');
  const stage = $('webb-stage');
  const renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1;
  renderer.domElement.setAttribute('aria-describedby', 'camera-help');
  viewport.prepend(renderer.domElement);

  const orbit = createHaloOrbit();
  const toScene = ([x, y, z]) => new THREE.Vector3(x - orbit.earthX, z, -y).multiplyScalar(orbit.auKm / 1e6);
  const earth = new THREE.Vector3();
  const l2 = toScene([orbit.l2X, 0, 0]);
  const orbitScene = new THREE.Scene();
  orbitScene.add(new THREE.HemisphereLight(0xbcdcff, 0x2a4663, 2.5));
  const sunKey = new THREE.DirectionalLight(0xffdfb8, 3.5);
  sunKey.position.set(-4, 1, 1);
  orbitScene.add(sunKey);

  const grid = new THREE.GridHelper(4, 16, 0x2b405b, 0x192b42);
  grid.position.set(l2.x / 2, -0.001, 0);
  grid.material.transparent = true;
  grid.material.opacity = 0.72;
  orbitScene.add(grid);

  const dashedLine = (a, b, color) => {
    const line = new THREE.Line(new THREE.BufferGeometry().setFromPoints([a, b]),
      new THREE.LineDashedMaterial({ color, dashSize: 0.045, gapSize: 0.025 }));
    line.computeLineDistances();
    orbitScene.add(line);
  };
  const sunwardLabel = new THREE.Vector3(-0.4, 0, 0);
  dashedLine(sunwardLabel, new THREE.Vector3(l2.x + 0.44, 0, 0), 0x58728a);
  const arrow = new THREE.ArrowHelper(new THREE.Vector3(-1, 0, 0), earth, 0.44, 0xf0af6c, 0.10, 0.06);
  orbitScene.add(arrow);

  const earthMarker = new THREE.Mesh(new THREE.SphereGeometry(0.071, 32, 24),
    new THREE.MeshStandardMaterial({ color: 0x4389d1, roughness: 0.75 }));
  const earthGrid = new THREE.Mesh(new THREE.SphereGeometry(0.072, 16, 12),
    new THREE.MeshBasicMaterial({ color: 0x9ec9ff, wireframe: true, transparent: true, opacity: 0.18 }));
  orbitScene.add(earthMarker, earthGrid);
  const l2Marker = new THREE.Mesh(new THREE.OctahedronGeometry(0.034),
    new THREE.MeshBasicMaterial({ color: 0x98caff, wireframe: true }));
  l2Marker.position.copy(l2);
  orbitScene.add(l2Marker);

  const path = new THREE.BufferGeometry().setFromPoints(orbit.points.map(toScene));
  orbitScene.add(new THREE.Line(path, new THREE.LineBasicMaterial({ color: 0xf0bd83 })));
  const probe = new THREE.Group();
  const probeCore = new THREE.Mesh(
    new THREE.SphereGeometry(0.029, 16, 12), new THREE.MeshBasicMaterial({ color: 0xffe6bc }),
  );
  const probeRing = new THREE.Mesh(new THREE.TorusGeometry(0.053, 0.0026, 8, 48),
    new THREE.MeshBasicMaterial({ color: 0xf0bd83, transparent: true, opacity: 0.8 }));
  probe.add(probeCore, probeRing);
  orbitScene.add(probe);

  const telescopeScene = new THREE.Scene();
  const sky = createSky(renderer.getPixelRatio());
  const orbitSky = sky.clone();
  telescopeScene.add(sky);
  orbitScene.add(orbitSky);

  const camera = new THREE.PerspectiveCamera(42, 1, 0.008, 200);
  const controls = new OrbitControls(camera, renderer.domElement);
  controls.enabled = false;
  controls.enablePan = false;
  controls.enableDamping = true;
  controls.dampingFactor = 0.12;
  controls.autoRotateSpeed = 0.7;
  const orbitTarget = new THREE.Vector3(l2.x * 0.58, 0, 0);
  const partButtons = [...document.querySelectorAll('[data-part]')];
  const viewButtons = [...document.querySelectorAll('[data-view]')];
  const labelPositions = { earth, l2, sun: sunwardLabel, webb: probe.position };
  const labels = [...document.querySelectorAll('[data-label]')];
  const projection = new THREE.Vector3();
  const distance = new Intl.NumberFormat('en', { maximumFractionDigits: 0 });
  const km = (mkm) => `${distance.format(Math.round(mkm * 1000) * 1000)} km`;
  $('distance-earth-l2').textContent = km(l2.x);
  $('orbit-period').textContent = `${orbit.periodDays.toFixed(1)} days`;

  const reduceMotion = matchMedia('(prefers-reduced-motion: reduce)');
  const compact = matchMedia('(max-width: 640px)');
  let mode = 'telescope';
  let observatory;
  let modelState = 'loading';
  let spinning = !reduceMotion.matches;
  let focusedPart = null;
  let phase = 0.08;
  let playing = !reduceMotion.matches;
  let dirty = true;
  let width = 0;
  let height = 0;
  let cameraPositioned = false;
  let previousTime;

  function resize() {
    const w = viewport.clientWidth, h = viewport.clientHeight;
    if (w === width && h === height) return;
    width = w;
    height = h;
    const oldScale = Math.min(1, camera.aspect);
    camera.aspect = Math.max(0.01, w / Math.max(1, h));
    camera.updateProjectionMatrix();
    renderer.setSize(w, h, false);
    if (cameraPositioned) {
      const ratio = oldScale / Math.min(1, camera.aspect);
      camera.position.sub(controls.target).multiplyScalar(ratio).add(controls.target);
      if (mode === 'orbit') controls.maxDistance *= ratio;
    }
    dirty = true;
    draw();
  }

  function positionCamera(target, direction, distance) {
    cameraPositioned = false;
    resize();
    // Discard any inertia from the previous view before applying a preset.
    const autoRotate = controls.autoRotate;
    controls.autoRotate = false;
    controls.enableDamping = false;
    controls.update();
    const d = distance / Math.min(1, camera.aspect);
    controls.minDistance = mode === 'orbit' ? Math.max(distance * 0.20, 0.08) : 0.5;
    controls.maxDistance = mode === 'orbit' ? d * 4 : Infinity;
    controls.target.copy(target);
    camera.position.copy(target).addScaledVector(new THREE.Vector3(...direction).normalize(), d);
    controls.update();
    controls.enableDamping = true;
    controls.autoRotate = autoRotate;
    cameraPositioned = true;
    dirty = true;
  }

  function resetCamera() {
    if (mode === 'orbit') {
      positionCamera(orbitTarget, [1.85, 0.85, 1.7], 1.12 / Math.tan(THREE.MathUtils.degToRad(camera.fov / 2)));
    } else if (modelState === 'ready') {
      focusedPart = null;
      partButtons.forEach((button) => button.setAttribute('aria-pressed', 'false'));
      $('part-description').textContent = partOverview;
      framePart(observatory.overview);
    }
    draw();
  }

  function framePart({ target, view, distance }) {
    positionCamera(new THREE.Vector3(...target), view, distance);
  }

  function syncSpin() {
    controls.autoRotate = mode === 'telescope' && modelState === 'ready' && spinning;
    $('spin').setAttribute('aria-pressed', String(controls.autoRotate));
  }

  function setSpin(value) {
    spinning = value;
    syncSpin();
  }

  function syncView() {
    const isOrbit = mode === 'orbit';
    const ready = isOrbit || modelState === 'ready';
    camera.near = isOrbit ? 0.008 : 0.1;
    camera.far = 200;
    camera.updateProjectionMatrix();
    $('webb-status').hidden = ready;
    $('webb-message').textContent = modelState === 'error'
      ? 'The 3D model couldn’t load. Try again, or switch to Halo orbit.'
      : 'Loading the 3D spacecraft…';
    $('model-retry').hidden = modelState !== 'error';
    $('frame-label').hidden = !ready;
    $('frame-label').textContent = isOrbit ? 'Sun–Earth rotating frame' : '3D model · NASA Goddard';
    $('viewer-details').textContent = isOrbit ? 'Orbit data' : 'Inspect parts';
    $('reset-camera').disabled = !ready;
    $('spin').hidden = isOrbit;
    $('spin').disabled = !ready;
    partButtons.forEach((button) => { button.disabled = modelState !== 'ready'; });
    controls.enabled = ready;
    renderer.domElement.tabIndex = ready ? 0 : -1;
    renderer.domElement.setAttribute('aria-label', isOrbit ? 'Rotatable 3D halo orbit' : 'Rotatable 3D spacecraft model');
    syncSpin();
  }

  async function loadModel() {
    modelState = 'loading';
    syncView();
    try {
      observatory = await import('./observatory.js');
      await observatory.loadObservatory(renderer, telescopeScene);
      modelState = 'ready';
    } catch (error) {
      console.error(error);
      modelState = 'error';
    }
    syncView();
    if (mode === 'telescope') resetCamera();
  }

  function changeView(next) {
    if (next === mode) return;
    mode = next;
    const isOrbit = mode === 'orbit';
    $('timeline').hidden = !isOrbit;
    $('orbit-panel').hidden = !isOrbit;
    $('orbit-labels').hidden = !isOrbit;
    $('parts-panel').hidden = isOrbit;
    viewButtons.forEach((button) => button.setAttribute('aria-pressed', String(button.dataset.view === mode)));
    syncView();
    resetCamera();
  }

  function setPlayback(value) {
    playing = value;
    $('playback').textContent = playing ? 'Pause' : 'Play';
  }

  function updateProbe() {
    probe.position.copy(toScene(orbit.sample(phase)));
    $('phase').value = phase;
    $('orbit-day').value = (phase * orbit.periodDays).toFixed(1);
    $('distance-earth-webb').textContent = km(probe.position.length());
    $('distance-l2-webb').textContent = km(probe.position.distanceTo(l2));
    dirty = true;
  }

  function placeLabels() {
    for (const label of labels) {
      const { label: name } = label.dataset;
      projection.copy(labelPositions[name]).project(camera);
      const x = (projection.x + 1) * width / 2 + (name === 'sun' ? -92 : 9);
      const y = (1 - projection.y) * height / 2 - 22;
      label.hidden = projection.z < -1 || projection.z > 1 || x < -55 || x > width || y < -22 || y > height;
      if (!label.hidden) {
        label.style.left = `${Math.max(3, Math.min(x, width - label.offsetWidth - 3))}px`;
        label.style.top = `${Math.max(3, Math.min(y, height - label.offsetHeight - 3))}px`;
      }
    }
  }

  function draw() {
    if (!dirty || !cameraPositioned || !width || !height || (mode === 'telescope' && modelState !== 'ready')) return;
    if (mode === 'orbit') probeRing.quaternion.copy(camera.quaternion);
    else {
      const zoom = camera.position.distanceTo(controls.target);
      // Allow close inspection without sacrificing depth precision at overview scale.
      camera.near = THREE.MathUtils.clamp((zoom - 19) * 0.07, 0.1, 25);
      camera.far = Math.max(200, zoom + 40);
      camera.updateProjectionMatrix();
    }
    (mode === 'orbit' ? orbitSky : sky).position.copy(camera.position);
    renderer.render(mode === 'orbit' ? orbitScene : telescopeScene, camera);
    if (mode === 'orbit') placeLabels();
    dirty = false;
  }

  viewButtons.forEach((button) => button.addEventListener('click', () => changeView(button.dataset.view)));
  const details = $('webb-details');
  const detailsButton = $('viewer-details');
  function showDetails(show) {
    details.hidden = !show;
    detailsButton.setAttribute('aria-expanded', String(show));
  }
  detailsButton.addEventListener('click', () => showDetails(details.hidden));
  stage.addEventListener('keydown', (event) => {
    if (event.key === 'Escape' && !document.fullscreenElement && !details.hidden) {
      showDetails(false);
      detailsButton.focus();
    }
  });
  const fullscreen = $('fullscreen');
  if (document.fullscreenEnabled && stage.requestFullscreen) {
    fullscreen.hidden = false;
    fullscreen.addEventListener('click', async () => {
      try {
        if (document.fullscreenElement === stage) await document.exitFullscreen();
        else await stage.requestFullscreen();
      } catch {
        fullscreen.hidden = true;
      }
    });
    document.addEventListener('fullscreenchange', () => {
      fullscreen.textContent = document.fullscreenElement === stage ? 'Exit fullscreen' : 'Fullscreen';
      resize();
    });
  }

  partButtons.forEach((button) => {
    button.addEventListener('click', () => {
      const part = button.dataset.part;
      if (focusedPart === part) resetCamera();
      else {
        setSpin(false);
        focusedPart = part;
        partButtons.forEach((b) => b.setAttribute('aria-pressed', String(b === button)));
        $('part-description').textContent = partInfo[part];
        framePart(observatory.inspections[part]);
        draw();
      }
      if (compact.matches) {
        showDetails(false);
        renderer.domElement.focus({ preventScroll: true });
      }
    });
  });
  $('model-retry').addEventListener('click', loadModel);
  $('spin').addEventListener('click', () => setSpin(!spinning));
  controls.addEventListener('start', () => {
    if (mode === 'telescope') setSpin(false);
  });
  controls.addEventListener('change', () => {
    dirty = true;
    draw();
  });
  reduceMotion.addEventListener('change', ({ matches }) => {
    if (matches) setSpin(false);
  });
  $('reset-camera').addEventListener('click', resetCamera);
  $('playback').addEventListener('click', () => setPlayback(!playing));
  $('phase').addEventListener('input', (event) => {
    setPlayback(false);
    phase = Number(event.target.value);
    updateProbe();
    draw();
  });
  // The full-width canvas shouldn't trap page scrolling before interaction.
  renderer.domElement.addEventListener('wheel', (event) => {
    if (document.activeElement !== renderer.domElement && document.fullscreenElement !== stage) {
      event.stopImmediatePropagation();
    }
  }, { capture: true, passive: true });
  renderer.domElement.addEventListener('keydown', (event) => {
    const { key } = event;
    if (!['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', '+', '=', '-'].includes(key)) return;
    event.preventDefault();
    if (mode === 'telescope') setSpin(false);
    const offset = camera.position.clone().sub(controls.target);
    const spherical = new THREE.Spherical().setFromVector3(offset);
    if (key === 'ArrowLeft' || key === 'ArrowRight') spherical.theta += key === 'ArrowLeft' ? -0.1 : 0.1;
    if (key === 'ArrowUp' || key === 'ArrowDown') spherical.phi += key === 'ArrowUp' ? -0.1 : 0.1;
    if (key === '-' || key === '+' || key === '=') spherical.radius *= key === '-' ? 1.13 : 1 / 1.13;
    camera.position.copy(offset.setFromSpherical(spherical.makeSafe()).add(controls.target));
    controls.update();
  });

  const observer = new ResizeObserver(resize);
  observer.observe(viewport);
  const playbackControls = [$('playback'), $('phase'), $('speed')];
  [...viewButtons, ...playbackControls].forEach((el) => { el.disabled = false; });
  setPlayback(playing);
  updateProbe();
  loadModel();
  renderer.setAnimationLoop((now) => {
    const dt = Math.min((now - (previousTime ?? now)) / 1000, 0.05);
    previousTime = now;
    if (mode === 'orbit' && playing && !$('phase').matches(':active')) {
      phase = (phase + dt * Number($('speed').value) / orbit.periodDays) % 1;
      updateProbe();
    }
    if (controls.enabled) controls.update(dt);
    draw();
  });
}

try {
  init();
} catch (error) {
  console.error(error);
  $('webb-viewport').querySelector('canvas')?.remove();
  $('webb-message').textContent = 'The 3D simulation could not start. Try a browser with WebGL 2 enabled.';
}
