# Clouds in flight

This is the second cloud pass for Titan Engine, measured on 19 December 2026.
The [scene guide](scene-clouds.md) lists the 17 profiles, resources, altitude
ranges and the steps for installing or rebuilding the two generated masks.

## What to look for

| Where | Useful view | Expected result |
| --- | --- | --- |
| Earth | Descend from 150 km to 70 km above datum. Fly at 3 km, then at 800 m over water. | The map gives way to columns rising from a common base. The high wisps and low banks have different orientations. Gaps reveal sunlit or shaded water. |
| Yavin IV | Fly through a break between 3 and 10 km. | Taller, more isolated towers rise above low banks. Their large-scale position follows the terrain-derived coverage. |
| Venus | Look toward the limb from 77 km and from the 56–58 km gap. | The upper deck reaches the horizon. Diffuse light passes through it to a warmer, broken lower bank. |
| Titan | Approach a methane storm from 31 km and descend to 15 km. | A stretched cap overlaps the towers within the same storm. Clear mask regions stay clear. |
| Korriban | Look up from below 26 km. | Broken stratocumulus follows the original map. The cloud base clears the tallest terrain. |
| Jupiter, Saturn, Uranus and the extrasolar giants | Descend through the catalog radius and turn back toward the light. | A lower deck is visible through gaps in the belts. The changing appearance below datum follows the existing giant atmosphere. |
| Neptune | Look across a break at −32 km. | The pale upper streaks cast soft shadows onto a separate blue layer. |
| Sgr A\* I | Look toward the rings at 36 km, then leave the planet for the black hole. | Local clouds cover the lensed sky. Near the lens the cloud backend releases and the normal lens path remains active. |

All heights use the model datum. The weather is fixed to each rotating body.
Layer shapes, color variations and scattering are artistic approximations.
The renderer does not predict wind, pressure, precipitation or weather evolution.

### Reviewing the captures

The optional review folder for this pass is
`tmpscreenshots/Clouds-2026-12-19/`. It is local and excluded from Git.
With that folder available, open `index.html` in a browser. The 57 pairs
use matching camera poses. Press **1** for the first stage, **2** for
the split view or **3** for the second stage. The arrow keys move between
views or adjust the divider when it has focus.

The 2 min 33 s film follows 24 camera paths through 17 worlds. It was
rendered frame by frame and encoded at 30 fps. Use `gpu.html` and
`confirm.html` for the two measured series. The descent chart on either
page uses three separate pairs of real-time flights. The CSV files include
the original frame weights and all measured pairs. The gallery and the
film are independent of the installed engine.

### Reference cameras

These views use epoch JD 2451545, a vertical field of view of 50° and a
16:9 frame on High. Angles are in degrees. The camera sits at the datum
radius plus height **h**. In the surface frame its unit radial vector is
`n = (−cos(lat) cos(lon), sin(lat), cos(lat) sin(lon))`. Project the
direction toward the star onto the local horizontal and normalize it.
Rotate that heading by **−bearing** about `n` using the right-hand rule.
Pitch down by **dip**. Negative dip looks up. Use `n` as camera up.

| World | Actor | Latitude | Longitude | h (km) | Bearing | Dip |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Earth | 7 | -2.37305 | 174.81445 | 17 | -50 | 14 |
| Earth | 7 | -2.37305 | 174.81445 | 3.2 | -33 | 1 |
| Earth | 7 | -40.51758 | 128.58398 | 0.75 | 50 | -8 |
| Earth | 7 | -40.51758 | 128.58398 | 12000 | 90 | 89 |
| Yavin IV | 83 | 7.64648 | 154.77539 | 19 | -50 | 14 |
| Yavin IV | 83 | 60.20508 | 154.95117 | 2.5 | -65 | 2 |
| Venus | 6 | 32.93886 | 345.40083 | 77 | 55 | 14 |
| Venus | 6 | 25.51138 | 354.71313 | 55.8 | 35 | 6 |
| Titan | 29 | -47.19727 | 141.24023 | 31 | 85 | 10 |
| Titan | 29 | -45.61523 | 158.11523 | 15 | -65 | 2 |
| Jupiter | 10 | 49.56085 | 36.59055 | 7 | 17 | 1 |
| Jupiter | 10 | 44.89782 | 59.23767 | -24 | 45 | -3 |
| Saturn | 11 | 39.45681 | 179.67474 | 7 | 17 | 1 |
| Uranus | 12 | 33.23419 | 96.71508 | 7 | 17 | 1 |
| Neptune | 13 | -30.32227 | 77.25586 | -32 | 45 | -3 |
| Korriban | 88 | 1.14258 | 91.49414 | 24 | 45 | -3 |
| Yavin Prime | 82 | 35.66341 | 138.1631 | 47 | 78 | 10 |
| Darkness | 90 | -32.36141 | 233.60149 | 47 | 78 | 10 |
| TOI-519b | 57 | 50.74773 | 55.87132 | -32 | 2 | -9 |
| Ohann | 63 | 48.31274 | 104.53098 | -32 | 2 | -9 |
| Adriana | 64 | 49.88822 | 138.94058 | -32 | 2 | -9 |
| Thalorn | 130 | 44.28902 | 243.10574 | -32 | 2 | -9 |
| Halcyra | 120 | 43.99135 | 271.55104 | -32 | 2 | -9 |
| Sgr A\* I | 44 | 38.39196 | 230.09002 | 36 | 9 | 2 |

Pause the simulation and allow the weather and temporal history to settle
after each camera cut. For direct comparisons keep the water time fixed too.
These viewpoints show the forms and lighting. The timed routes below use
the separate fixed poses from `tests/clouds/scene/benchmark.gpu.ts`.

## Adding another world

1. Start with an `EnabledCloudConfig` and declare the encoding and frame of
   the source. Register the actor in `src/config/clouds.ts` or set the
   rendering object's `clouds` override. The client must have access to the
   resource IDs on the actor. For a multi-layer `surface-map` specify `farMap`.
2. Choose up to four forms. Heights, thickness, shape scale and erosion
   scale are in metres. Extinction is per metre. A cumulus layer whose
   thickness approaches half its shape scale grows more separated rising
   cores. Strong erosion opens gaps in a band even after the small noise
   fades out. Use `stretch` and `bearingRadians` to shape elongated banks.
   Bands follow latitude. The pattern wraps around longitude zero.
3. Share a pattern between layers when they represent parts of a single
   weather field. During preparation the engine splits each map sample by optical
   depth, with more convection near fronts. Combining the layer masks
   recovers the source coverage to quantization accuracy. Rendered alpha
   also depends on the ray, occupied volume and extinction.
4. Check the near and far appearances from the same pose. For a new
   giant define the allowed descent and atmosphere floor separately.
   Confirm that the atmosphere lookup tables contain every layer and the
   camera can enter the gaps. A missing resource must leave the far view
   usable.

## Rendering choices

- A far surface map retains its original coverage and color. The renderer
  traces a short line from the datum toward the sun to the top of the
  casting shell. A second filtered mask value darkens the leeward side and
  brings out sunward crests. This is a relief cue on the orbital map.
  Profiles using a baked diffuse image retain that image at distance.
- Both camera and shadow rays use the same planet-fixed forms and masks.
  A regional shape locates a bank. Smaller lobes rise and shear above their
  roots. The highest octave fades with the view footprint. A distant pixel
  integrates a height-dependent fraction of occupied space. Shell crossings
  keep the sample grid aligned across gaps. From outside a giant's cloud
  envelope the renderer can use longer steps farther along the ray. Low
  and Medium also filter finer features. Both adjustments taper away over
  the final 10 km before the first layer. High preserves the texture detail.
  Views inside the stack keep the finer grid.
- Front depth uses light intercepted at each step. A nearly transparent
  foreground wisp therefore contributes little to the apparent depth of a
  dense, distant bank. Close self-shadow follows the local layer thickness
  and ends where the remaining shadow-map interval starts. Sun and sky
  colors vary with altitude. The new lighting terms multiply available
  light and respect night and eclipse visibility.
- The scene stores the first shadow distance in units of 32 m in its
  half-float red channel. Cloud sampling, receiver sampling and reprojection
  convert it back to metres. The shadow history compares distances in the
  stored unit. Empty history entries also check extinction because jitter
  can produce a valid negative first distance. Both ends of the conversion
  are local to the main scene.
- The cloud renderer can prepare one inbound body before the LOD transition.
  A fast descent can still outrun preparation, particularly after a teleport,
  a texture miss or a cold shader compile. The orbital image remains available
  until the volume is ready.

## Verification

Run the development server on port 8086 with local textures available.
Run the following checks separately with hardware WebGL 2.

```sh
npm run cloud:manifest -- --check
npm run test:clouds:gpu
npm run test:clouds:earth:gpu
npm run test:clouds:scene:gpu -- --probe=all
```

The Jupiter lab reads the rendered overlay twice at 45 km. It checks the
contrast of the complete column, then the opacity of the two foreground
layers with the deep deck temporarily disabled. A single total alpha near one cannot
distinguish a flat white sheet from two well-separated layers over an
opaque floor. The main-scene probes exercise the actual receiver materials,
including terrain, water and eclipses.

### First approach

A camera descended toward Earth at 12 km/s from 450 km to 5 km. The map,
terrain and ocean were ready before departure. The volume was cold.
Each flight used a fresh headless Chrome session on an RTX 5070 Ti at
1920 × 1080 on High. The simulation stayed paused at JD 2451545.
The camera height followed elapsed wall time at latitude −40.51758° and
longitude 128.58398° with a bearing of 85° in the convention above. The
dip changed linearly from 43° to 12° during the descent.

The first version uses the original cloud pass at `be1ec0c1`. The second
includes advance preparation. We recorded one version at a time, swapping
the order between pairs. Heights are kilometres above datum. **Start** is
the first request to decode a mask. **Decode** is the elapsed time for
the completed request, including waits between tasks. **Requested** and
**Visible** mark the first positive target and actual volume weights.
**99%** is the height at which the weight reached 0.99. **Lag** totals
the time when the two weights differed by more than 0.02.

| Pair | Stage | Jobs | Start | Decode (s) | Requested | Visible | 99% | Lag (s) |
| ---: | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| 1 | First | 1 | 150 | 2.84 | 149.91 | 24.58 | 17.75 | 10.43 |
| 1 | Second | 1 | 393 | 2.07 | 149.93 | 149.32 | 74.68 | 0.00 |
| 2 | First | 1 | 150 | 2.86 | 149.94 | 26.35 | 19.64 | 10.29 |
| 2 | Second | 1 | 390 | 1.92 | 149.96 | 149.40 | 74.63 | 0.00 |
| 3 | First | 1 | 150 | 2.95 | 149.93 | 21.68 | 14.88 | 10.67 |
| 3 | Second | 1 | 388 | 1.97 | 149.99 | 149.39 | 74.64 | 0.00 |

The nominal transition spans 150 to 70 km above datum. The median first
visible height changed from 24.58 km to 149.39 km. The median time above
the lag threshold changed from 10.43 s to 0.00 s. No auxiliary depth pass
ran outside the cutoff on these routes. The arrival estimate depends on
camera motion. Shader caches and CPU load affect readiness. A very fast
approach can still expose the flat map at low altitude.

### Storage

The camera, color, shadow and history buffers keep the existing formats and
dimensions for each quality setting. With the shipped sources, Venus and Titan
each move from a one-channel 1024 × 512 derived mask to four packed channels
at the same size. This adds 1.5 MiB of retained CPU bytes and about 2 MiB of
GPU texels with mipmaps for the selected body, excluding driver overhead.
The original images are borrowed from the resource manager.

### GPU frame times

These measurements compare the first cloud stage at `be1ec0c1` with
the second pass on the same machine. The earlier
[December 17–18 measurements](planetary-cloud-cost.md) used different
builds and a different GPU.

The runs used a GeForce RTX 5070 Ti, ANGLE D3D11, headless Chrome 159 on
Windows, WebGL 2 and DPR 1. The reference loaded the archived `src` and
`storage/database` trees from that commit. Both builds used the same
local images, production scene, epoch JD 2451545, camera poses and surface
geometry. Each build had a separate loopback Vite server. Only one browser
measured GPU work at a time. The order of the builds alternated between
pairs of runs. The terrain, atmosphere and water were enabled where applicable.

The [scene benchmark](scene-clouds.md#reusable-gpu-benchmark) placed GPU
queries around complete engine frames. To reproduce a single matrix, run
this command on both revisions. Repeat it with `--body=jupiter` and at
`--width=2560 --height=1440` for both planets.

```sh
npm run benchmark:clouds -- --body=earth --width=1920 --height=1080 --stage=frame --samples=512 --repeats=3
```

The first series had eight complete 64-frame jitter cycles per run. At
the start of the Jupiter 1080p tests, system-wide GPU utilization averaged
about 34% over the first ten seconds of one launch and 3% on the other.
Those readings include all work on the GPU. They cannot isolate the cause
of a slow frame. To check repeatability, we reran all 24 views with
`--samples=1024` (16 cycles), swapping the order of the two revisions
for every combination of body and resolution. Both series are included.

The p50 and p95 columns show the arithmetic mean of the three percentiles
before and after the change. Altitudes use the model datum. The two Δ
columns compare each individual run in order, before rounding. **Bold** entries exceed
the [project budget](../../tests/clouds/scene/cloudBudget.ts) of +5%
on Low and Medium or +15% on High. The texture budget allows 16 MiB
of growth. Peak and steady texel payloads were unchanged for these two
planets. The MiB column covers cloud resources, excluding driver overhead.

Mean α is the average opacity of the resolved overlay over
the whole frame. The scenes do different amounts of visible work. These
numbers include the cost of showing the lower deck on Jupiter and the
denser banks on Earth. They describe these views on this GPU only.


Across 221,184 frame queries, the following pairs met all three limits.

| Samples per run | Low | Medium | High | Total | Views with all three pairs within budget |
| ---: | ---: | ---: | ---: | ---: | ---: |
| 512 | 12 / 24 | 12 / 24 | 24 / 24 | 48 / 72 | 13 / 24 |
| 1,024 | 23 / 24 | 24 / 24 | 24 / 24 | 71 / 72 | 23 / 24 |

All 48 High pairs across both series stayed within budget. At 6 km over
Earth on High, the mean p50 fell by 41.5–46.3% across the two resolutions
and both series. At 40 km over Jupiter on High it rose by 3.2–9.3% at
1080p and fell by 14.1–16.6% at 1440p.

The first series had 24 over-budget pairs on Low and Medium. Twelve were
on Jupiter at 1080p. None of those twelve went over budget on the longer
run. The one miss in the longer series was the second Low run at 6 km
above Earth at 1440p. In that view, the mean p50 of the reference itself
changed from 8.62 to 6.95 ms between series. Treat the two series as
separate observations. Neither establishes a guaranteed frame time.

#### Earth at 512 samples per run

| Altitude (km) | Quality | Resolution | p50 (ms) | p95 (ms) | Δ p50 by run (%) | Δ p95 by run (%) | Mean α (%) | MiB |
| ---: | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| 12 | low | 1080p | 8.18 → 8.27 | 10.40 → 10.03 | +3.3 / +1.0 / -0.9 | +1.1 / -8.6 / -3.1 | 21.4 → 28.7 | 102.4 |
| 12 | low | 1440p | 7.26 → 8.11 | 7.90 → 10.42 | **+13.4** / **+10.7** / **+10.9** | **+29.8** / **+29.5** / **+36.6** | 21.4 → 28.8 | 170.7 |
| 6 | low | 1080p | 8.42 → 8.49 | 10.49 → 10.68 | -2.7 / +1.3 / +4.0 | -1.4 / -0.5 / **+8.0** | 24.3 → 28.8 | 102.4 |
| 6 | low | 1440p | 8.62 → 8.33 | 10.90 → 10.87 | **+18.7** / -13.8 / -8.8 | **+33.2** / -18.5 / -3.7 | 24.4 → 28.8 | 170.7 |
| 12 | medium | 1080p | 8.65 → 8.16 | 12.87 → 10.59 | -5.1 / -2.6 / -9.0 | -13.5 / -15.1 / -24.2 | 18.8 → 27.9 | 112.7 |
| 12 | medium | 1440p | 8.04 → 8.75 | 11.27 → 10.20 | **+10.3** / +4.2 / **+12.0** | -9.6 / -12.7 / -6.0 | 18.8 → 27.9 | 187.4 |
| 6 | medium | 1080p | 8.14 → 8.72 | 11.67 → 10.92 | +4.7 / **+7.8** / **+8.9** | -9.7 / +0.4 / -9.6 | 21.3 → 27.7 | 112.7 |
| 6 | medium | 1440p | 8.32 → 8.62 | 9.75 → 10.42 | +3.4 / +4.3 / +3.1 | -12.0 / **+25.8** / **+12.2** | 21.3 → 27.7 | 187.4 |
| 12 | high | 1080p | 11.82 → 10.15 | 15.52 → 13.34 | -7.8 / -12.1 / -21.3 | +1.0 / -22.6 / -17.5 | 15.8 → 28.0 | 148.4 |
| 12 | high | 1440p | 11.63 → 9.29 | 12.22 → 10.07 | -20.2 / -20.2 / -20.1 | -15.3 / -16.8 / -20.8 | 15.8 → 28.0 | 236.8 |
| 6 | high | 1080p | 17.33 → 9.30 | 20.26 → 13.03 | -45.8 / -47.9 / -45.2 | -27.2 / -38.4 / -41.3 | 20.8 → 27.8 | 148.4 |
| 6 | high | 1440p | 14.89 → 8.48 | 15.42 → 9.08 | -42.9 / -42.2 / -43.9 | -39.1 / -41.6 / -42.6 | 20.8 → 27.8 | 236.8 |

#### Jupiter at 512 samples per run

| Altitude (km) | Quality | Resolution | p50 (ms) | p95 (ms) | Δ p50 by run (%) | Δ p95 by run (%) | Mean α (%) | MiB |
| ---: | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| 40 | low | 1080p | 1.86 → 1.91 | 2.19 → 2.64 | +2.2 / +2.6 / +2.7 | **+14.3** / **+17.7** / **+29.4** | 53.0 → 62.8 | 92.5 |
| 40 | low | 1440p | 2.76 → 2.87 | 3.25 → 3.25 | +3.9 / +3.8 / +3.8 | +1.1 / -0.7 / -0.1 | 52.9 → 62.7 | 159.2 |
| 20 | low | 1080p | 1.80 → 1.86 | 2.12 → 3.23 | +3.5 / +3.0 / +4.3 | **+46.2** / **+46.5** / **+65.4** | 62.3 → 69.7 | 92.5 |
| 20 | low | 1440p | 2.67 → 2.80 | 3.06 → 3.14 | +4.8 / **+5.01** / +4.7 | +2.8 / +0.7 / +4.5 | 62.2 → 69.6 | 159.2 |
| 40 | medium | 1080p | 3.85 → 4.72 | 4.28 → 6.52 | **+28.0** / **+20.9** / **+19.1** | **+54.2** / **+47.3** / **+55.9** | 48.4 → 62.8 | 102.0 |
| 40 | medium | 1440p | 4.96 → 4.56 | 5.42 → 5.02 | -8.1 / -8.3 / -7.6 | -6.3 / -8.6 / -7.5 | 48.4 → 62.8 | 174.6 |
| 20 | medium | 1080p | 3.81 → 4.57 | 4.19 → 6.50 | **+18.8** / **+22.0** / **+19.1** | **+54.9** / **+56.3** / **+54.5** | 57.4 → 68.9 | 102.0 |
| 20 | medium | 1440p | 5.21 → 4.87 | 5.64 → 5.33 | -3.2 / -7.5 / -9.1 | -2.0 / -7.0 / -7.2 | 57.4 → 68.9 | 174.6 |
| 40 | high | 1080p | 7.03 → 7.25 | 7.37 → 8.08 | +2.2 / +3.8 / +3.7 | +11.2 / +9.1 / +8.5 | 44.3 → 62.8 | 132.5 |
| 40 | high | 1440p | 9.03 → 7.53 | 9.48 → 8.71 | -17.2 / -17.0 / -15.6 | +7.5 / -17.1 / -15.1 | 44.3 → 62.8 | 214.8 |
| 20 | high | 1080p | 7.34 → 7.30 | 7.71 → 7.81 | -1.4 / +0.2 / -0.4 | +0.3 / +2.2 / +1.3 | 56.9 → 68.8 | 132.5 |
| 20 | high | 1440p | 9.58 → 7.02 | 9.99 → 7.36 | -26.8 / -26.7 / -26.7 | -26.3 / -26.1 / -26.7 | 56.9 → 68.8 | 214.8 |

#### Earth at 1,024 samples per run

| Altitude (km) | Quality | Resolution | p50 (ms) | p95 (ms) | Δ p50 by run (%) | Δ p95 by run (%) | Mean α (%) | MiB |
| ---: | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| 12 | low | 1080p | 6.37 → 6.42 | 6.95 → 7.04 | +2.9 / 0.0 / -0.4 | +2.9 / +1.9 / -0.7 | 21.4 → 28.7 | 102.4 |
| 12 | low | 1440p | 7.26 → 7.29 | 7.85 → 7.95 | +0.6 / +0.3 / +0.3 | +2.6 / +0.3 / +0.8 | 21.4 → 28.8 | 170.7 |
| 6 | low | 1080p | 6.68 → 6.61 | 7.65 → 7.47 | -0.9 / -0.9 / -1.6 | -4.5 / -0.4 / -1.8 | 24.3 → 28.8 | 102.4 |
| 6 | low | 1440p | 6.95 → 7.34 | 8.70 → 8.55 | +3.3 / **+9.3** / +4.3 | +2.7 / -4.3 / -4.2 | 24.4 → 28.8 | 170.7 |
| 12 | medium | 1080p | 6.97 → 6.80 | 8.03 → 7.46 | -2.3 / -2.5 / -2.5 | -7.8 / -6.8 / -6.9 | 18.8 → 27.9 | 112.7 |
| 12 | medium | 1440p | 7.31 → 6.83 | 7.76 → 7.26 | -6.7 / -6.8 / -6.2 | -7.2 / -7.4 / -4.5 | 18.8 → 27.9 | 187.4 |
| 6 | medium | 1080p | 6.85 → 6.80 | 8.21 → 7.47 | -1.5 / -0.7 / +0.1 | -8.6 / -8.9 / -9.4 | 21.3 → 27.7 | 112.7 |
| 6 | medium | 1440p | 8.33 → 6.37 | 8.97 → 8.81 | -22.3 / -23.9 / -24.3 | -1.7 / -1.0 / -2.6 | 21.3 → 27.7 | 187.4 |
| 12 | high | 1080p | 8.56 → 6.81 | 9.15 → 7.20 | -20.2 / -20.5 / -20.6 | -21.0 / -21.4 / -21.6 | 15.8 → 28.0 | 148.4 |
| 12 | high | 1440p | 11.74 → 9.35 | 12.43 → 10.02 | -20.1 / -20.3 / -20.8 | -19.3 / -19.7 / -19.2 | 15.8 → 28.0 | 236.8 |
| 6 | high | 1080p | 11.33 → 6.35 | 11.83 → 8.56 | -44.9 / -43.8 / -43.3 | -27.9 / -27.4 / -27.6 | 20.8 → 27.8 | 148.4 |
| 6 | high | 1440p | 14.65 → 8.57 | 15.33 → 9.21 | -41.6 / -41.4 / -41.5 | -40.1 / -39.8 / -39.9 | 20.8 → 27.8 | 236.8 |

#### Jupiter at 1,024 samples per run

| Altitude (km) | Quality | Resolution | p50 (ms) | p95 (ms) | Δ p50 by run (%) | Δ p95 by run (%) | Mean α (%) | MiB |
| ---: | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| 40 | low | 1080p | 1.86 → 1.89 | 2.18 → 2.02 | +1.8 / +2.3 / +2.1 | -8.6 / -5.4 / -7.8 | 53.0 → 62.8 | 92.5 |
| 40 | low | 1440p | 2.75 → 2.85 | 2.90 → 3.00 | +3.9 / +3.8 / +3.9 | +3.5 / +3.1 / +3.4 | 52.9 → 62.7 | 159.2 |
| 20 | low | 1080p | 1.81 → 1.85 | 2.11 → 1.99 | +3.0 / +1.9 / +1.5 | -4.1 / -6.5 / -5.8 | 62.3 → 69.7 | 92.5 |
| 20 | low | 1440p | 2.66 → 2.79 | 2.83 → 2.94 | +4.5 / +4.5 / +4.6 | +3.7 / +3.7 / +4.1 | 62.2 → 69.6 | 159.2 |
| 40 | medium | 1080p | 3.67 → 3.48 | 4.16 → 3.53 | -5.2 / -5.1 / -5.3 | -15.1 / -13.4 / -17.0 | 48.4 → 62.8 | 102.0 |
| 40 | medium | 1440p | 4.73 → 4.52 | 5.05 → 4.84 | -4.5 / -4.3 / -4.5 | -4.2 / -4.0 / -4.5 | 48.4 → 62.8 | 174.6 |
| 20 | medium | 1080p | 3.63 → 3.43 | 4.06 → 3.47 | -5.6 / -5.6 / -5.5 | -16.0 / -14.0 / -13.2 | 57.4 → 68.9 | 102.0 |
| 20 | medium | 1440p | 5.02 → 4.75 | 5.38 → 5.08 | -5.3 / -5.4 / -5.3 | -5.2 / -6.1 / -5.2 | 57.4 → 68.9 | 174.6 |
| 40 | high | 1080p | 6.70 → 7.32 | 7.60 → 8.13 | +10.0 / +7.9 / +10.1 | +5.02 / +11.8 / +4.5 | 44.3 → 62.8 | 132.5 |
| 40 | high | 1440p | 8.76 → 7.53 | 9.33 → 7.98 | -14.5 / -13.5 / -14.2 | -14.9 / -14.2 / -14.2 | 44.3 → 62.8 | 214.8 |
| 20 | high | 1080p | 7.16 → 7.42 | 7.53 → 7.95 | +3.7 / +3.7 / +3.8 | +5.3 / +6.1 / +5.3 | 56.9 → 68.8 | 132.5 |
| 20 | high | 1440p | 9.37 → 7.06 | 9.96 → 7.45 | -24.4 / -24.5 / -24.9 | -25.1 / -25.0 / -25.5 | 56.9 → 68.8 | 214.8 |

### Alternating Low and Medium runs

To separate the cloud passes from variability in the full frame, we
made a third measurement at all 16 Low and Medium views. Two local builds
kept their contexts resident. The harness called `Engine.stop()` on the
other build and verified that its renderer frame counter never advanced
while the active build ran. Each side used the same
[`prepare`, `setCase` and `measure`](../../tests/clouds/scene/benchmark.gpu.ts)
as the longer runs. The first pose on each side had to settle for 120
frames. Every interval had 64 warmup frames and 128 measured frames.
We alternated the order of the revisions and the order of the passes in
four pairs per view. This gave 49,152 more GPU queries.

**Current** measures the current cloud draw and unpacking before temporal
resolve. **Shadows** covers the cascades and their resolve. The full frame
also includes the temporal cloud resolve, depth, terrain, water and other
work. The three intervals run separately. Their times cannot be added.
Each column shows the mean of four percentiles. The budget counts refer
only to the full-frame pairs.

Of 64 alternating pairs, 52 met the full-frame limits (22 of 32 on Low and
30 of 32 on Medium). The remaining cases warrant attention on Low, in
particular at 1440p near the lower layer.

At 6 km over Earth on Low at 1440p, three of the four pairs exceeded
the median limit. The current pass fell from 0.84 to 0.59 ms and the
shadow pass rose from 0.15 to 0.18 ms. The full-frame p50 rose 4.8% on
average while p95 fell 4.2%. The arithmetic mean of the 512 frame times
on each side changed from 6.79 to 6.81 ms. The change in the distribution
matters when evaluating a percentile threshold.

On Jupiter at 1440p on Low, the current pass in the lower view took
about 0.09 ms longer. The mean p50 of the full frame rose by 4.8%,
close to the 5% limit.

| Body | km | Quality | Height | Full p50 (ms) | Full p95 (ms) | Current p50 (ms) | Shadows p50 (ms) | Within budget |
| --- | ---: | --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Earth | 12 | low | 1080p | 6.44 → 6.34 | 7.14 → 6.89 | 0.70 → 0.67 | 0.15 → 0.18 | 4 / 4 |
| Earth | 12 | low | 1440p | 7.28 → 7.27 | 7.92 → 7.82 | 0.88 → 0.81 | 0.15 → 0.18 | 4 / 4 |
| Earth | 6 | low | 1080p | 6.70 → 6.53 | 7.26 → 7.12 | 0.80 → 0.51 | 0.15 → 0.18 | 4 / 4 |
| Earth | 6 | low | 1440p | 6.94 → 7.27 | 8.32 → 7.97 | 0.84 → 0.59 | 0.15 → 0.18 | 1 / 4 |
| Earth | 12 | medium | 1080p | 6.98 → 6.77 | 7.96 → 7.56 | 2.45 → 1.52 | 0.50 → 0.58 | 4 / 4 |
| Earth | 12 | medium | 1440p | 7.33 → 6.75 | 7.79 → 7.12 | 2.21 → 1.57 | 0.48 → 0.55 | 4 / 4 |
| Earth | 6 | medium | 1080p | 7.79 → 7.79 | 9.89 → 9.48 | 2.67 → 0.86 | 0.50 → 0.58 | 2 / 4 |
| Earth | 6 | medium | 1440p | 8.39 → 6.40 | 9.02 → 8.79 | 3.23 → 1.05 | 0.48 → 0.56 | 4 / 4 |
| Jupiter | 40 | low | 1080p | 1.85 → 1.89 | 1.98 → 2.05 | 0.62 → 0.63 | 0.18 → 0.17 | 2 / 4 |
| Jupiter | 40 | low | 1440p | 2.76 → 2.88 | 3.14 → 3.26 | 0.80 → 0.87 | 0.18 → 0.18 | 2 / 4 |
| Jupiter | 20 | low | 1080p | 1.80 → 1.85 | 1.95 → 2.04 | 0.60 → 0.61 | 0.17 → 0.17 | 3 / 4 |
| Jupiter | 20 | low | 1440p | 2.67 → 2.80 | 3.05 → 3.16 | 0.75 → 0.84 | 0.18 → 0.18 | 2 / 4 |
| Jupiter | 40 | medium | 1080p | 3.68 → 3.44 | 3.76 → 3.50 | 2.06 → 1.79 | 0.55 → 0.57 | 4 / 4 |
| Jupiter | 40 | medium | 1440p | 4.93 → 4.67 | 5.74 → 5.17 | 2.40 → 2.14 | 0.55 → 0.62 | 4 / 4 |
| Jupiter | 20 | medium | 1080p | 3.65 → 3.40 | 3.76 → 3.45 | 2.04 → 1.76 | 0.55 → 0.57 | 4 / 4 |
| Jupiter | 20 | medium | 1440p | 5.18 → 4.93 | 6.00 → 5.37 | 2.68 → 2.38 | 0.55 → 0.61 | 4 / 4 |
