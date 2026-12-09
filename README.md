# Objects in the Sky

Two interactive space simulations. The mission index is at `/`, the Kerr
ray tracer at `/backhole`, and the James Webb Space Telescope at `/jwst`.

```bash
npm install
npm run dev      # http://localhost:5173
npm test         # Kerr, halo-orbit, and spacecraft geometry tests
npm run build    # static bundle in dist/
```

The build produces three standalone HTML entries in `dist/`. Vercel serves
their extensionless paths using `vercel.json`; on hosts without clean URLs,
configure extensionless `.html` resolution or open the HTML files by name.

## James Webb Space Telescope

The orbit view propagates an initial state in the Sun–Earth circular
restricted three-body problem with fourth-order Runge–Kutta. It solves for L2
and displays model distances in the rotating frame. The representative halo
loop lasts about 180 days; NASA quotes about 168 days for Webb's real orbit.
This is not mission telemetry: it does not include lunar perturbations,
Earth's orbital eccentricity, radiation pressure, or stationkeeping.

`/jwst` opens on the deployed spacecraft in a full-width viewer. Drag to
rotate, click the canvas and scroll to zoom, or pinch on touchscreens.
**Inspect parts** opens component views of the mirrors, five-layer sunshield,
instrument enclosure, and warm-side spacecraft bus. **Halo orbit** switches
to the trajectory simulation. The starfield is illustrative, not a sky catalog.

The locally hosted `public/media/webb-observatory.glb` is adapted from [NASA
Goddard's James Webb Space Telescope (A) model](https://science.nasa.gov/3d-resources/james-webb-space-telescope-a/).
The web version batches and simplifies the meshes, uses meshoptimizer
compression, and mirrors the aft flap assembly to correct a misplaced wing
in the source export. It also removes overlapping reverse faces from the
sunshield meshes; the viewer shades both faces and adds procedural surface
detail. It is for visual inspection, not flight CAD.

To regenerate the GLB, download NASA’s original **(A).glb** from the model page.
Run the following in a scratch directory with a copy of `scripts/prepare-webb.mjs`:

```bash
npm install @gltf-transform/core@4.5.1 @gltf-transform/extensions@4.5.1 \
  @gltf-transform/functions@4.5.1 draco3dgltf@1.5.9 meshoptimizer@1.3.0
node prepare-webb.mjs /path/to/source.glb /path/to/repo/public/media/webb-observatory.glb
```

References: [NASA Webb overview](https://science.nasa.gov/mission/webb/science-overview/science-explainers/telescope-overview/),
[NASA Webb observatory](https://science.nasa.gov/mission/webb/spacecraftoverview/),
and [NASA's L2 stationkeeping reference](https://ntrs.nasa.gov/citations/20190028877).

## Kerr black hole

The WebGL2 ray tracer integrates null geodesics of the Kerr metric on the GPU
to render lensing, the shadow, the photon ring, and frame dragging.
Drag to orbit, scroll or pinch to zoom. The panel on the right has presets and
all physical parameters; the HUD on the left shows the derived quantities.

### Kerr physics

Geometrized units, G = c = M = 1, Boyer–Lindquist coordinates.

**Geodesics.** Photons are traced backwards from the camera in Mino time
(dτ = dλ / Σ) using inverse radius u = 1/r, a unit-sphere direction vector s
(eliminating the Boyer–Lindquist polar coordinate singularity), and the
frame-dragging azimuth φ_a:

    u'' = A₁ u + A₂ u² + A₃ u³,     s'' = a² s_y e_y − (C₀ + 2a² s_y²) s,

    φ_a' = a u (2 − a L u) / (1 − 2u + a²u²),

with the constants A₁, A₂, A₃, C₀ determined once per pixel from the conserved
energy E = 1, axial angular momentum L and Carter's constant Q_C. Advancing
with RK4 takes ~11 steps per ray with zero trigonometry inside the loop. Rays
integrate all the way to r = ∞ (u = 0) in finite Mino time, or stop when they
cross the horizon or move inward inside the prograde photon orbit.

**Camera.** The observer is a zero-angular-momentum observer (ZAMO), so it is
valid anywhere outside the horizon, including inside the ergosphere. Pixel
directions are built in its local orthonormal frame, which gives the correct
aberration from frame dragging and the observer's own gravitational blueshift.

**Accretion disk.** A geometrically thin Novikov–Thorne disk emits from the
ISCO (Bardeen–Press–Teukolsky) outwards, with the Page–Thorne flux F(r).
By default, gas between the horizon and the ISCO absorbs light at the disk's
configured opacity but does not emit. This is a simplified plunging-flow model;
turn off **absorb inside ISCO** to compare with a disk truncated at the ISCO.
The local temperature is T ∝ F^¼. Outside the ISCO, gas follows Keplerian orbits
Ω = 1/(r^{3/2} + a). The default view uses emitter-frame colours and brightness
so the approaching side doesn't overpower the receding side. Enable
**Doppler + gravitational shift** to apply the exact frequency ratio at disk crossings:

    g = E_obs / E_emit = (1/E_cam) / (u^t (1 − Ω L)),

which combines Doppler beaming, transverse Doppler and gravitational redshift.
Since I_ν/ν³ is invariant, a blackbody at T is seen as a blackbody at gT. Colours
come from integrating the Planck spectrum against the CIE 1931 colour matching
functions and converting to linear sRGB. Brightness is the actual visible-band
luminance (not a T⁴ hack), which is why the receding side and the cool outer
disk are so much dimmer than the approaching inner edge.

**Sky.** Escaping rays sample blackbody stars on a black background, shifted by
the camera's g, or a coordinate grid that makes the lensing map visible.
Bloom is off by default to keep the disk and stars from adding a diffuse glow
to the surrounding sky.

**Not modelled.** The disk is static apart from its orbital motion: there is
no light-travel-time delay, no disk thickness or self-irradiation, and no
polarisation. The turbulence texture is cosmetic and is carried along with the
Keplerian flow.

### Kerr verification

`npm test` checks the JavaScript reference implementation in `src/physics.js`,
which mirrors the shader:

- horizon, ISCO and photon-orbit radii, and disk efficiency (5.7% for a = 0,
  32.1% for a = 0.998), against closed forms;
- the Page–Thorne flux reduces to the Schwarzschild closed form;
- the shadow edge: critical impact parameter 3√3 M for a = 0, and the prograde
  and retrograde values for a = 0.9, with both RK4 and the shader's DP45
  integrator;
- weak-field deflection 4M/b + 15πM²/(4b²);
- conservation of H = 0 with fourth-order convergence;
- the shader integrator stays sub-milliradian (about one pixel) against a 1e-10
  tolerance reference, including rays that skim the spin axis.

## Layout

    src/physics.js            Kerr quantities, Novikov–Thorne flux, reference integrators
    src/blackbody.js          Planck → CIE XYZ → sRGB lookup table
    src/shaders/trace.frag    GPU geodesic tracer, disk and sky
    src/shaders/*.frag        bloom and tone mapping
    src/main.js               WebGL setup, controls, HUD
    src/jwst/orbit.js         Sun–Earth CR3BP and halo-orbit integration
    src/jwst/observatory.js   deployed Webb model loading and inspection views
    src/jwst/main.js          orbit playback and spacecraft inspection
    test/physics.test.js      physics checks
