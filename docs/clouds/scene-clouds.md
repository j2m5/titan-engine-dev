# Clouds in the main scene

The main renderer selects one volumetric body at a time. The 17 profiles
cover Earth, Venus, Jupiter, Saturn, Uranus, Neptune, Titan, Yavin IV, Korriban
and eight extrasolar giants including Sgr A* I. See [Clouds in flight](cloud-flight.md)
for how the orbital image, layer shapes and lighting fit together, the test
routes and the latest GPU measurements. The two standalone labs remain
available at `/earth-cloud-lab.html` and `/cloud-lab.html`.

## Configuration and source images

`IPlanetRenderingObject.clouds` / `CloudConfig` is the public override. Explicit
configuration takes precedence over the actor preset; explicit `{ enabled: false }`
disables clouds. Absence resolves the configured actor preset, without searching diffuse
textures for undeclared clouds. Validation reports unsupported or invalid
configuration and uses a far fallback.

The presets are actor 6 / resource 22 (Venus), actor 7 / resource 26 (Earth),
actor 10 / resource 32 (Jupiter), actor 11 / resource 33 (Saturn), actor 12 /
resource 35 (Uranus), actor 13 / resource 37 (Neptune), actor 29 / resource 248
(Titan), actor 83 / resource 256 (Yavin IV) and actor 88 / resource 113 (Korriban), plus the extrasolar giant entries
listed below. Original
resource records and actor links remain intact. JPEG versus PNG does not choose
the encoding. Earth, Neptune and Korriban declare `rgb-cloud-map`: encoded RGB
is decoded to linear luminance for coverage and preserves the original authored
far color. Scalar masks declare the channel, range, exponent, inversion and
sample space. A scalar far map may borrow a separately declared color source.
Venus, Jupiter, Saturn and Uranus explicitly declare appearance sources from their
original diffuse images. Venus uses the mean linear albedo of image 22 on its
near terrain so that the cloud tops appear only once. The near endpoint hides
the giant's reference mesh. These images provide art direction for the cloud tops.
The extrasolar giants use the same explicit appearance contract. No new
assets, resource IDs or database edits are required for these diffuse-based
profiles. Titan adds a generated scalar resource, described below. The unused local Venus cloud
image is not a dependency of the profile.

All images come from production ResourceObserver / ResourceStorage. Clouds borrow
the original Texture, Source and ImageBitmap without loading duplicates, flipping
the bitmap or disposing shared owners. RGB decoding happens before reduction;
Earth's derived coverage is capped at 2048 × 1024. The far endpoint retains the
original source. Cooperative preparation decodes native pixels before averaging
their coverage, yielding between bounded CPU slices. For browser images it reads
tiles of up to 1024 × 16 pixels. The scratch canvas and one live tile together
use at most 128 KiB of RGBA storage. DataTexture input is read directly from its
owner's bytes. Source preparation wall time and first shader activation are
separate costs.
If a render frame stalls, a timer resumes the next CPU slice after 32 ms.

Single layers use an R8 weather mask. Multiple layers share one RGBA8 mask.
Layers sharing the same map
and decode split its optical depth among regional weights. Their combined opacity
then tracks the original map. The seed and body rotation determine the local
coordinates. Pausing, changing quality and returning to a body preserve the
weather pattern. The runtime keeps a revision and layer IDs with each prepared
mask. No weather simulation or second weather texture runs in the background.

Choose `cumulus`, `stratocumulus`, `cirrus`, `deck` or `band` per layer.
The camera and shadow shaders use the same height and erosion functions.
Overlapping layers can have individual constant tints or share a color texture.
An explicit multi-layer override with `farAppearance: 'surface-map'` needs a
`farMap` in the same frame. The orbit image stays at its original resolution.

## Quality, selection and composition

Settings exposes Show clouds and low / medium / high quality. A quality change
reuses the prepared weather, color and procedural textures. The current preset
continues rendering during shader warmup. Once the new volume and receiver
programs are ready, they take over with fresh temporal history. The
initial setting is medium. Only one volume and its shadows are drawn.

The cutoff controls drawing. On a sustained inbound trajectory the runtime
can decode the mask and warm programs in advance. It considers the closest
visible shell within three cutoff distances when no nearer volume needs the
slot. Three consecutive inbound intervals with an estimated arrival within
20 seconds start preparation. New predictions use intervals up to 250 ms.
An active approach can survive a frame of up to one second if the camera
keeps moving toward the same shell. The exit window widens to 40 seconds.
Brief slowdowns and repeated camera positions can last up to 100 ms without
restarting mask preparation. A reversal cancels the prediction immediately.
A zero-weight plan submits no scene depth, volume or shadow pass and starts
no opacity ramp. A jump directly to the surface can still require a cold start.

LOD uses distance to the closest cloud layer. Earth has cumulus at 1–4 km,
stratocumulus at 1.5–3 km and cirrus at 8–12 km. Full volume and cutoff
distances are 58 and 138 km, giving datum altitudes of 70 and 150 km above the layers.
Jupiter has belts at 10–30 km, convection at −20 to +18 km and a deep
deck at −90 to −40 km. Full / cutoff distances are 100 / 1000 km
(datum altitudes 130 / 1030 km). Selection considers containment, frustum
intersection, distance and hysteresis. When the camera briefly looks away, the
runtime keeps the selected body's prepared map and warmed renderer for up to
one second. The first visible frame draws using the current camera, depth and
shadows. Crossing the distance cutoff releases the volume renderer immediately
and gives the prepared map the same one-second grace period.

Other profiles use the same renderer. The table gives heights for their upper systems.

| Planet | Layer above model datum | Full / cutoff shell distance | Appearance |
| --- | --- | --- | --- |
| Venus | 50–56 and 58–70 km | 60 / 220 km | Broken lower bank and dense warm roof using resource 22 |
| Saturn | 12–30 km | 150 / 1000 km | Large subdued structures following the authored bands; giant quality |
| Uranus | 8–20 km | 80 / 600 km | Soft blue-green deck with weak erosion; giant quality |
| Neptune | 20–38 km | 100 / 800 km | Separate white cloud streaks from resource 37; giant quality |
| Titan | 12–30 and 23.5–30 km | 40 / 120 km | Sparse methane towers and a wind-stretched cap sharing resource 248 |
| Yavin IV | 0.9–4.3, 2.7–13.3, 13.9–15.7 km | 63 / 152 km | Low banks at rising terrain, towers and high ice streaks |

Neptune uses its original RGB far map only for the upper streaks. A separate
blue deck covers gaps below them. Venus, Saturn and Uranus return to their diffuse
appearance outside the cutoff. Their appearance-to-coverage mapping retains a
positive floor even in darker bands. Shape, erosion, tint, extinction and LOD are
artistic tuning for this scene. Giant layer altitudes are relative to the model
datum, not inferred pressure levels. Venus's broad 50–70 km envelope is consistent
with the [ESA Venus Express cloud overview](https://www.esa.int/Science_Exploration/Space_Science/Venus_Express/Acid_clouds_and_lightning);
the muted Uranus deck and separate Neptune clouds follow the qualitative
[NASA Uranus](https://science.nasa.gov/uranus/facts/) and
[Neptune](https://science.nasa.gov/neptune/neptune-facts/) descriptions. The renderer
does not simulate cloud chemistry or atmospheric winds.

### Flying through a giant

The catalog radius R is the reference altitude. The 12 entries of
`src/config/giantDescent.ts` have independent physical limits. Each currently
uses the same depths. The optically thick region starts 100 km below R,
the view reaches black at 350 km and collision stops inward travel at 500 km.
Velocity settings are untouched. Following a moving body, a tangent motion and
an immediate ascent use the same camera controls as the rest of the scene.

The atmosphere floor sits 1 km below the stop. Density profiles keep their
original altitude origin. The near view has an analytic absorbing region even
when the cloud option is off, resources are loading or lensing disables the
volume. Both the background and illuminated cloud fronts account for the
gas along the actual ray. This prevents a second horizon from distant
clouds seen through the interior. Full darkness skips cloud, shadow and
scene depth work. The lab tests
the upper layers. Use the main scene to cross R or check the deep stop.

### Extrasolar giants and Korriban

All giant profiles explicitly use their existing diffuse appearance as a colored
cloud deck, with a positive coverage floor in dark bands and the unchanged base
texture outside the cutoff. Reusing resource 92, 95 or 96 does not share mutable
profile settings or change the source texture's sampler. Each body has its own
seed, layer heights, detail scales and LOD. The table lists upper layers.

| Body | Actor / resource | Layer above model datum | Full / cutoff shell distance |
| --- | --- | --- | --- |
| Sgr A* I | 44 / 92 | 14–32 km | 120 / 800 km |
| TOI-519b | 57 / 92 | 10–24 km | 80 / 500 km |
| Ohann | 63 / 95 | 12–34 km | 150 / 1000 km |
| Adriana | 64 / 96 | 10–24 km | 100 / 700 km |
| Yavin Prime | 82 / 109 | 18–48 km | 180 / 1200 km |
| Darkness | 90 / 114 | 8–20 km | 80 / 600 km |
| Halcyra | 120 / 95 | 12–32 km | 130 / 900 km |
| Thalorn | 130 / 96 | 10–26 km | 100 / 750 km |
| Korriban | 88 / 113 | 26–31 km | 55 / 150 km |

Korriban uses terrestrial quality and the existing RGB cloud map, preserving its
clear regions and authored far appearance. Its layer is relative to the model
datum; the renderer accounts for the lower atmosphere bottom used by terrain.
The 26 km base clears the current height map's 23.645 km maximum and its
procedural-detail bound of 23.834 km by 2.166 km. The layer is a 5 km
stratocumulus bank with a stretch of 2.8 and a bearing of −0.37 radians.

Korriban's neutral Rayleigh coefficients are `0.0067 / km` in all three channels.
With the original 15.9 km scale height, the luminance-weighted vertical Rayleigh
optical depth from model datum to atmosphere top is 0.10653, matching the shipped
Earth profile's 0.10650 within 0.03%. The former coefficients `0.0008 / km` gave
0.01272. This is an optical calibration of the molecular-scattering component,
not equal pressure, mass density or total extinction: Korriban retains its own
Mie haze, absorption spectrum, phase function, radii, ground albedo, lighting,
exposure and terrain-floor compensation. Increasing the neutral triplet together
preserves its spectral ratios instead of introducing Earth's blue spectrum.

The eight giants use the existing giant quality budgets. All of these parameters
are artistic choices for the catalog, with no new textures or startup generation.

For Sgr A* I both endpoints draw the lensed sky before the local atmosphere.
The volume can therefore cover that sky when the entire cloud shell lies
in front of every visible strong-field region. The distance from the eye
to the farthest point on the shell must be smaller than the distance to
the nearest edge of each lens. Overlap, a missing giant view or proximity
to the black hole retains the `lens` fallback without a cloud backend.

### Generating Yavin IV

The two generated masks can also be supplied together in
`planetary-cloud-maps.zip`. Copy the PNGs to the paths under `storage/`
listed here and below before starting Vite or building. Texture storage is
ignored by Git. Check the installed files with `npm run cloud:manifest -- --check`.

To generate the Yavin IV mask, place the catalog height map 152 at
`storage/images/textures/planets/StarWars/yavin/iv/yavin4_height.raw`.
Run `npm run build:yavin-clouds` before starting Vite or making a production
build. The generator validates the TEHM header, clips relief at the water
level (−667.2 m) and biases spherical noise toward rising terrain. Seed
`0x59415634` gives the north-first, linear, single-channel 2048 × 1024
`yavin4_coverage.png` next to the source. Two builds from the project map
gave SHA-256 `6570119299808228b8fdea3cabb3dca7109d38a574f01349224a4daa89724904`.

Vite includes the PNG when present. Otherwise the normal storage driver
loads resource 256. Distribute that file alongside the other textures when
deploying without the generated local file. The generator is offline and
performs no upload. Missing coverage leaves the terrain and collision intact.
Actor 82 (Yavin Prime) keeps its own giant profile.

Run `npm run build:surface-previews` after replacing the coverage file. Yavin IV
uses the optional `form: 'cumulus'` on its distant surface map. While the
full map loads, discs up to 128 pixels across use a shared 64 × 32 linear
coverage preview on the sphere, terrain and water. Larger views and volume
preparation require the full source. The
receiver shapes breaks in the distant mask in planet coordinates and applies
the same coverage function to the sunward shadow sample. The detail fades
with the projected pixel footprint. The three volume layers retain their
original scalar decode and LOD distances.

### Titan's generated methane coverage

For a local archive, build this file before starting Vite or packaging
the client. A local copy takes precedence for resource 248, as it does
for Yavin IV. A clean Pages build requests the normal storage URLs.
On 28 December 2026 both public maps were verified byte for byte
against the generated PNGs. Run `npm run cloud:verify` to check their
published versions. The Titan PNG has SHA-256
`4cc7b1043be3a17635b711d00293dfcb4254ff8059c6f07a9e3c51a7072f9330`.

`npm run build:titan-clouds` reproduces
`storage/images/textures/planets/titan/titan_methane_coverage.png`. The fixed recipe
and seed (`0x54697461`) are in `scripts/lib/titanCloudCoverage.ts`; the CLI only
encodes its linear bytes. The 2048 × 1024 PNG is grayscale, lossless, north-first,
with half-texel-centred samples and no embedded color profile. Resource 248 uses
`NoColorSpace`, red-channel scalar decoding and horizontal repeat. Near and far
endpoints share the mask. The lower layer is neutral and the upper bank has
a slightly warm tint. The atmosphere supplies the orange aerosol haze.
Surface resource 67 is unchanged.

The map is an authored synthetic weather state, not a Cassini mosaic, a cloud
measurement, or a reconstruction of a particular date. Southern mid-latitude
systems follow the morphology in [Cassini's December 2009 sequence](https://science.nasa.gov/photojournal/titans-moving-mid-latitude-clouds/);
the smaller northern systems are inspired by [Cassini's northern cloud observations](https://www.jpl.nasa.gov/images/pia12811-titans-northern-polar-clouds/).
A small tropical system reflects the presence of [discrete tropical clouds](https://www.usgs.gov/publications/characterization-clouds-titans-tropical-atmosphere).
These references inform qualitative distribution only: longitudes, footprints,
strengths, the two layers within 12–30 km and all render parameters are artistic.
No external image pixels or segmentation models are copied into the generated asset.

The field is sampled on a unit sphere using deformed local cloud systems and
seeded 3D noise, so longitude wraps continuously and the poles have a unique
value. Coverage above 0.1 occupies about 2.35% of spherical area; the rest remains
mostly clear. The image is 81,337 bytes with SHA-256
`4cc7b1043be3a17635b711d00293dfcb4254ff8059c6f07a9e3c51a7072f9330`
under the pinned Sharp version. There is no generation during application startup
or rendering. As with the other storage textures, the PNG is ignored by Git:
run the build command after checkout before serving local assets. The resource
record also includes it automatically in `cloud:manifest` for the existing asset
deployment workflow.

The main scene retains `SpaceScale = 10^-3.3` units per kilometre. Body-local
metres are `(worldPosition - bodyCenter) * (1000 / SpaceScale)`. Cloud layer
altitude accounts separately for model datum and atmosphere bottom; body rotation
comes from the current surface transform. Engine updates simulation, controls,
follow and collision before rendering. A screenshot renders one presentation at
zero simulation delta. For an active volume it samples all 16 positions of the
4×4 cloud pattern at the selected quality before encoding the PNG. Each position
keeps its own color and opacity. Only the cloud march and resolve repeat, using
the same scene depth, shadow map and existing render targets. An ordinary paused
frame still samples one position per tile.

Composition mixes two linear HDR endpoints: `(1 - w) * C_far + w * C_near`.
At zero weight only the far endpoint executes; at full weight only the near
endpoint executes. A fractional frame renders each endpoint once, updates clouds
and shadows once, then executes the final HDR chain once. Main atmosphere slots,
LUTs and lighting remain authoritative; near aerial perspective occurs once.
The application keeps ownership of exposure, bloom and AgX. Named cloud
forms use optical depth, exposure to the sun and height within the layer
to shade their edges. The day and sky colors use the sample altitude.

Depth copies the current opaque geometry depth into a single-channel R32F
texture. When a visible mesh on the camera's layers uses a visible water
material, a second R32F copy supplies the water depth for the merge. Other frames
use the opaque copy directly and skip the water draw, water copy and merge.
For a frame with water, the two copy textures together use 24 fewer bytes per
pixel than the original RGBA32F pair, saving 47.46 MiB at 1920 × 1080 and
189.84 MiB at 3840 × 2160.
Both paths retain the source camera's logarithmic far-plane encoding. Terrain,
foreground geometry and water stop the volume at the visible surface. Separate
far and near receiver materials preserve the sampler limit while borrowing the
exact current Uniform objects. Cloud shadows modulate direct light without
darkening ambient or night emission. Dust, nebula and lens passes remain in the
existing endpoint order. The giant visibility test above determines whether
a visible lens can share the frame with a volume.

## Readiness, failures and ownership

A positive effective weight requires a completed current source, atmosphere slot,
LUT generation, depth, cloud and shadow result. Source replacement or eviction
invalidates old bindings before the next draw, including replacement under the
same resource ID. Stale asynchronous completions dispose only their derivatives.
Invalidation follows the source paths actually read, including missing sources
that arrive later. Unrelated actor textures do not cancel pending preparation.
Scenario changes, quality changes, camera discontinuities, resizing and context
events invalidate history and borrowed output handles.

Unknown, nonselected or depth shader compilation failures disable volume until
genuine WebGL context loss followed by restoration. Changing source, quality or
scenario cannot clear that latch. Positively attributed owned near failures can
retry at a deliberate boundary through owned material epochs; every participating
owned variant is retired once. This mechanism neither repairs an invalid original
far material nor detects failed programs cached before observation. The runtime
never forces context loss automatically.

Clouds release their own depth, volume, shadow and endpoint resources. Shared
renderer, atmosphere LUT and source owners remain with the application. Context
loss retires owned GPU handles before restoration; ResourceStorage retains CPU
image identity and streaming residency while retiring lost GPU handles. The
application binding assumes one shared renderer; simultaneous renderer ownership
is outside that contract. Scenario exits do not dispose that shared renderer.

## Verification and measured limits

See [Clouds in flight](cloud-flight.md) for the current renderer and
[the December 17–18 measurements](planetary-cloud-cost.md) for the first stage.
The dated investigations below describe the implementations tested at those dates.

The local comparison page at `tmpscreenshots/planetary-clouds-compare.html`
uses the captured Earth and Jupiter lab frames. Each lab has five standard
viewpoints. The Earth selector also has six static views of the same weather
field. Choose Г to see the low and high layers together. The second section
uses the application renderer for Venus, Titan, Yavin IV and the Jupiter
descent from 40 km above the reference radius to 500 km below it.

For paired hardware runs, save two complete reports from
`npm run benchmark:clouds -- --body=earth --width=1920 --height=1080`.
Repeat with `--body=jupiter` and 2560 × 1440. Set `CLOUD_BEFORE` and
`CLOUD_AFTER` to the two report paths and run
`npm exec --no -- vitest run tests/clouds/scene/cloudBudget.spec.ts`.
The comparison checks the renderer, Chrome version, source IDs, camera,
buffers and sample counts before comparing each repetition separately.
An invalid GPU timer causes one retry of the full interval. The test
reports overages above 5% on Low and Medium or 15% on High for p50 and
p95 independently. The warmed memory allowance is 16 MiB per active body.
Bytes describe unique weather and render target payloads and exclude
driver allocations. A successful comparison means the reports were
compatible. Check the `over` column for performance regressions.

The benchmark records elapsed time to a prepared mask and to stable
readiness separately from GPU measurements. They include any wait
for source data. The first pose includes initial preparation. Later poses
can reuse the resident texture. At the settled pose the benchmark reads
the resolved RGBA16F buffer once, outside GPU timing. Each case records
the fraction of pixels with cloud alpha of at least 0.1 in
`coverage.visibleFraction` and the mean alpha in `coverage.meanOpacity`.
These measures are independent of background colour and terrain brightness.
The default stage selection includes the current
volume, resolve, shadows, depth and full frame. Independent passes
use different measurement intervals and cannot be summed.
The flight report also records absolute full-frame times on Yavin IV
and below the Jupiter datum when timer queries are available.

`npm run test:clouds:scene:gpu -- --probe=all` runs the registered numerical and
actual-app flight checks. A missing report, missing case, rejected import, stale
completion, absent RAF progression, unexpected WebGL error or nonzero browser exit
fails the runner. Intentional shader failures retain their raw diagnostics and
are classified only within recorded injection timestamp windows.

The flight probe requires `SCENE_CLOUD_PROBE_URL` pointing at a local test server
that serves the normal application and original assets. It runs without historical
files: its terrain reference uses the current Earth at JD 2451545, viewed from
70 km on the sunward side. Optional `SCENE_CLOUD_BASELINE_DIR` selects a saved
`terrain-evidence.json` pose instead and requires matching GPU identity,
viewport, DPR and renderer pixel ratio. `loaded-evidence.json` is not needed.
Neither mode silently treats another device's timings as a comparable baseline.
The runner navigates from the test page to `/`, clicks
the production Solar button, then imports test access. It never constructs a
replacement application scene. Functional frame PNGs and metadata are saved in
ignored `tmpscreenshots/scene-clouds/`; warm performance samples exclude screenshot
capture. No test-only access or debug UI is required in the shipped application.
Returning from the forced far reference waits up to 30 seconds for normal GPU
warmup and full near weight. Producer and endpoint budgets are measured on the
subsequent captured frame, preserving the exact one-update assertions.
For an explicitly scoped remaining-case check, `SCENE_CLOUD_FLIGHT_START=peak`
starts after the completed Earth path. Its report declares `scope: "peak"` and
requires only its executed cases; it does not report a complete flight. Omitting
the variable runs the full path. Other values fail validation.

Performance reports retain GPU/browser identity, viewport/DPR, epoch, quality,
camera, source revisions, current LUT generation, geometry readiness, 120 warmup
frames and 300 measured intervals. RAF intervals measure scheduling and CPU/GPU
backpressure; they are not GPU milliseconds. `renderer.info` memory counts objects,
not bytes. Historical baseline render counters used `autoReset=true` and describe
only the last composer pass; current whole Engine frame counts cannot be compared
to those as whole-frame draw deltas. The six saved Earth baseline poses failed
terrain loading; only the separate loaded shoreline capture is a terrain baseline.

Original Io is tested at its authored physical position as a foreground occluder
of Jupiter's far endpoint. That orbit lies outside the fixed near-volume region,
so it cannot prove foreground moon occlusion of an active main-scene volume.
Actual terrain peaks and water provide main-scene depth checks; the numerical
foreground-volume probe covers the general occlusion contract.

### Reusable GPU benchmark

`npm run benchmark:clouds` starts its own loopback Vite server and headless
Chromium, boots the normal Solar UI and measures the production scene. Original
assets must be available through the project's configured storage driver.
`CHROME_BIN` may select an installed Chromium executable. No existing dev server
is needed. The owned server and browser close after success or failure.

The default matrix is Low / Medium / High at 1920 × 1080, DPR 1, with two stationary
daytime Earth views: above the layer at 12 km / 8° down, and inside at 6 km / 0°.
The weather UV is fixed at `(0.488525390625, 0.68408203125)`; changing the source
does not silently select another cloud edge. JD is 2451545, simulation speed is
zero, render delta is 1/60 s and render elapsed time is held at 64 s. Markers and
orbit lines are hidden. This is a stationary workload, not a motion test.

Each case waits for 120 consecutive stable frames with full cloud weight,
resident terrain/water and no in-flight source loads. Each timed interval has
another 64 warmup frames followed by exactly 512 consecutive samples, covering
all 64 cloud noise phases equally. There are two repetitions per stage by
default. Allow several minutes for the complete matrix; a scoped smoke run is:

```sh
npm run benchmark:clouds -- --quality=medium --view=above --samples=64 --repeats=1
npm run benchmark:clouds -- --quality=high --width=2560 --height=1440
npm run benchmark:clouds -- --help
```

Supported filters are `--body=earth|jupiter`, `--quality=all|low|medium|high`, `--view=all|above|inside`
and `--stage=all|cloud-current|cloud-resolve|shadows|depth|frame`. `--samples`
must be a multiple of 64 in 64–4096; `--repeats` is 1–10. Width and height are
positive integers up to 7680. Duplicate, unknown or malformed options fail
before starting a browser. Actual drawing-buffer size must match the requested
DPR-1 viewport.

Intervals use `EXT_disjoint_timer_query_webgl2` and report GPU milliseconds:

- `cloud-current`: packed raymarch **and unpack**, both inside currentPass.render.
- `cloud-resolve`: temporal resolve pass.
- `shadows`: all shadow cascades and their resolve inside ShadowPass.update.
- `depth`: scene cloud depth pass.
- `frame`: the complete Engine.renderFrame GPU interval.

These intervals are measured separately and **must not be added together**.
GPU query overhead is included; boot, compilation, screenshots, artifact writes
and query-result polling are outside the measured draws. A missing timer,
masked renderer identity, known software renderer, disjoint event, lost context,
unavailable query result, changing scene/source, incomplete sample count or
unexpected runtime/WebGL error fails the run. Hooks and pending queries are
released on failure; a stopped RAF has a deadline.

Each invocation creates a unique ignored `benchmark-results/scene-clouds/` folder.
`report.json` is written only after the entire requested matrix succeeds;
`progress.json` retains completed intervals, while a failed run writes
`failure.json` with `status: "failed"`. PNGs record each case before timing.
The report includes raw frame/time samples, count/mean/p50/p95, all per-phase
means, individual repetitions, GPU/browser/viewport, camera and projection,
current/resolved target sizes, geometry and resource counts, cloud configuration,
prepared-weather SHA-256, Git commit and relevant dirty paths. Quantiles use the
sorted sample at `floor(count × percentile)`, without interpolation.

Compare matching hardware, browser, resolution, pose, assets and settings; save
the diff separately for a dirty working tree. Geometry counts are not GPU bytes.
There is no automatic speedup verdict or universal hardware budget. This command
does not replace the numerical/flight checks or full-resolution motion parity,
and does not measure cold startup, other lighting, other bodies beyond Earth and
Jupiter or transition LOD.

First default-matrix run (2026-10-25): RTX 5070 Ti, native ANGLE/D3D11,
Chromium 155, 1920 × 1080 at DPR 1. All 60 intervals completed with 512 samples
each (30,720 total), eight samples per noise phase per interval, no disjoint
events and no unexpected runtime/WebGL errors. The run took about 5 min 37 s,
including boot/readiness and artifacts. Both repetitions are shown below;
these are standalone current-build measurements, not before/after speedups.

| Quality / view | Current + unpack mean, ms (1 / 2) | Whole frame mean, ms (1 / 2) |
| --- | ---: | ---: |
| Low / above | 0.8534 / 0.8484 | 6.8765 / 6.9728 |
| Low / inside | 0.2907 / 0.2905 | 6.8155 / 6.8534 |
| Medium / above | 2.3880 / 2.3931 | 6.8720 / 6.8668 |
| Medium / inside | 1.2711 / 1.3349 | 6.8926 / 6.9060 |
| High / above | 7.4900 / 7.5827 | 12.9932 / 13.1769 |
| High / inside | 2.6165 / 2.6181 | 7.6492 / 7.7181 |

Full evidence is in ignored
`benchmark-results/scene-clouds/2026-10-25T07-35-13-955Z-6EWjM3/`.
An independent report check verified matrix completeness, unique intervals,
consecutive frame IDs, all phase counts and statistics recomputed from raw data.
The earlier scoped smoke also completed all five stages. Its initial failed
attempt is retained separately with `failure.json` and no success report:
a benchmark-only guard incorrectly checked the transient cloud weight inside
a draw; weight is now checked in completed-frame snapshots. Owned browser and
server processes were confirmed closed after the full run.

### Recorded main-scene measurements (2026-10-19, before terrestrial light calibration)

At 1280x800, DPR 1, medium quality, JD 2451545 and the saved AMD Radeon Graphics
ANGLE/D3D11 environment, each state used 120 warmup frames and 300 intervals.
RAF p50/p95 in milliseconds were:

- Earth: 150 km far 33.4/50.2; 110 km fractional 116.9/133.5; 70 km near 83.5/100.1.
- Jupiter: 1100 km far 16.8/33.4; 500 km fractional 67.0/83.4; 100 km near 50.1/66.7.

These different camera/geometry states are not paired baseline comparisons.

The exact loaded shoreline comparison retained 135 terrain and 66 water meshes
with ready original resources: RAF 100.0/100.5 ms against baseline 33.5/50.2 ms.
Current whole Engine GPU queries were nondisjoint: 300 samples, p50/p95
93.78/95.41 ms. The baseline has no GPU queries. Memory was 239 geometries,
121 textures and 57 programs against 236/99/43. Three readiness-matched Solar
exits returned exactly to 1 geometry, 2 textures and 0 programs, with cloud,
depth and prepared owners released.

First cold Earth entry completed in 138.52 s, including resource arrival and first
activation. Preparation retained one source generation across unrelated texture
arrivals. The first backend Engine frame took 7.45 s, and pending samples included
a 4.91 s RAF interval and 4.51 s Engine frame. These are inclusive frame observations,
not isolated shader compilation or preparation-kernel costs. The long-frame cause
was not isolated; native and cooperative preparation slices were not measured
independently. No frame-rate acceptance threshold is implied.

A historical fixed-camera dense-cloud comparison showed cooler, darker near clouds than the
original far map. A bounded local aerial bypass found that the blue ordering was
already present in the integrated volume before main aerial composition, at an
oblique sun cosine around 0.677. Main aerial was not its originating stage. This
does not establish a defect in the physical scattering equations.
The diagnostic's strict far-control equality check failed on variations up to
0.5 input half-float ULP; its raw evidence and this limitation are retained.

Main terrestrial clouds now use the current far owner's scene light convention at
the source-light stage, before density scattering and integration. The shared far
equation supplies direct light and ambient light, including current Lambert/day
gates, star color, optional sun/sky tint and the owner's exact atmosphere geometry.
Direct light retains the configured multiple-scattering attenuation relative to
its unshadowed phase reference. Ambient retains the sky height gradient and is
the sole indirect term in this branch. Eclipse visibility multiplies both light
contributions. Alpha, authored albedo, density, extinction, shadow output, main
aerial perspective and final exposure remain unchanged. Existing LUT samplers are
borrowed; no additional sampler or independent scene-light setting is introduced.
Jupiter and standalone lab lighting retain their physical response.

The corrected same-camera production pair has a neutral near field with retained
volume texture. The reviewer accepted that daytime correction: the encoded
interior means changed from approximately (153,157,167) to (176,175,176), while the
flat far reference remains approximately (190,184,179). These image values describe
appearance, not radiance. The restored linear cloud overlay matches exactly, and
the actual production owner snapshot and live setting propagation are recorded.
Volume opacity and self-shadow still produce differences from the flat map.

After calibration, the same saved 70 km pose used another isolated 120/300 run:
RAF p50/p95 83.5/100.2 ms; whole Engine GPU queries 87.884/90.755 ms, 300 samples,
none disjoint. Memory was 167 geometries, 121 textures and 58 programs. These
different object counts and run chronology preclude a matched baseline claim.
The same owned helper/browser binary/host was used; fresh GPU renderer identity
was not independently queried. The raw capture's inherited no-performance limit
is stale; its derived summary explicitly records this measured phase. The
110 km transition had requested/effective weight 0.5000000001503853. Day,
terminator and night frames retained the calibrated branch and exact producer
budgets, with no unexpected WebGL errors.

### Temporal opacity and material overhead (RTX 5070 Ti, 2026-10-19)

The pinned temporal resolve clipped all four history channels using an RGB-derived
factor. A light-only change could therefore alter resolved opacity even when the
current march's opacity was identical. The scene adapter now preserves the RGB
clipping formula and clamps history alpha independently to its neighbourhood's
alpha bounds. The GPU regression exercises the actual clipping kernel and checks
both current and resolved alpha at noon, the terminator and night. This does not
change density, extinction, ray steps or the authored cloud profile.

Unchanged receiver program signatures now reuse their serialized GLSL. Shader
strings, live defines, hooks, custom keys and uniform names still invalidate the
cache; uniform values do not. The cache uses weak material ownership. Depth
collection skips invisible subtrees, and shared water depth materials synchronize
once per distinct owner per frame instead of once per patch.

A local production Solar comparison used HeadlessChrome 155, ANGLE D3D11 on an
NVIDIA GeForce RTX 5070 Ti, 1280x800, DPR 1, medium quality and paused JD 2451545.
Each view waited for resource readiness and 120 settled frames, followed by 30
warmup frames per measured stage. Each stage collected 180 RAF intervals and 181
nondisjoint `EXT_disjoint_timer_query_webgl2` samples around normal Engine rendering.
Screenshots were outside the measured windows. GPU elapsed times include command
submission gaps and are not isolated shader instruction timings.

The Earth surface normal was `(0.0877653995, 0.8327639800, 0.5466272847)` in world
space; views looked along local north, pitched down by 8, 0 and 14 degrees at
12, 6 and 110 km altitude respectively. Whole-frame timings in milliseconds:

| View | GPU p50 before / after | GPU p95 before / after | CPU p50 before / after |
| --- | --- | --- | --- |
| Above, 12 km | 11.72 / 7.73 | 14.79 / 8.34 | 11.8 / 7.6 |
| Inside, 6 km | 9.72 / 7.27 | 10.97 / 8.01 | 10.6 / 7.6 |
| Transition, 110 km | 11.06 / 8.63 | 11.95 / 10.79 | 10.9 / 8.4 |

Camera poses, quality, source generation and visible terrain/water counts matched:
114/60, 117/60 and 102/57. The transition weight was 0.5. Resident geometry counts
differed by 17 between runs, while texture counts matched (121, 121, 120); this is
a local comparison, not a cross-device or memory-reduction claim. The above-layer
depth stage changed from GPU p50 2.83 to 0.65 ms and CPU p50 1.3 to 0.9 ms. Stage
measurements came from separate intervals and should not be summed.

Local raw captures are in ignored `tmpscreenshots/cloud-tuning/baseline/` and
`tmpscreenshots/cloud-tuning/material-cache/` (`measurements.json`, `scene.json`,
environment and view PNGs). The local reproduction helper is
`.superpowers/cloud-tuning/inspect-scene.mjs`; these artifacts are not part of git.
This comparison does not replace the baseline-dependent full flight probe.
Cold entry stalls and further artistic cloud-shape tuning remain open. The next
iteration below addresses part of the temporal noise.

Iteration verification: typecheck and production build passed; 550 unit-test files
passed (5343 tests, 4 configured skips). GPU probes passed: depth 178 checks,
lighting 639, pipeline 1391 and lifecycle 147, with deliberate shader failures
classified by their injection windows. Lint passed with `.superpowers/**` excluded;
the unrestricted command reports 10 errors in pre-existing local scratch probes.

### Vertical shape and sparse temporal stability (2026-10-19)

Earth's vertical weather envelope now uses bias 0.65 instead of 0.35. Its maximum
moves from about 14% to 34% of the existing 4–8 km shell, giving the cloud masses
more height. The authored coverage map, 12 km shape scale, 1.2 km erosion scale,
extinction and raymarch budgets are retained. The optional
`layers[].detail.verticalProfileBias` accepts a finite number in `(0, 1]`; omission
keeps the legacy 0.35 profile. Both the cloud and shadow passes use the same layer
value. Existing authored profiles and Jupiter retain their shape unless configured.

The pinned 4×4 sparse resolve used to replace each fresh pixel with an unfiltered
raymarch sample. Fresh pixels now mix 50% current with clipped history at rest.
Current weight rises to 100% between 0.5 and 2 resolve pixels of motion per frame.
Opacity changes of 0.05–0.15 also raise current weight independently of RGB; fresh
empty rays immediately clear stale clouds even in mixed neighborhoods. Out-of-view
history still rejects, and all first-cycle samples bypass accumulation. Upstream
starts at frame 1, so this bootstrap includes frame 16. Held pixels keep the
existing variance-clipped reprojection. Independent opacity clipping is preserved.

A controlled main-scene comparison used the same environment and Earth normal
as the timing experiment above. After 256 stationary frames, 64 frames were read
back from the linear resolved cloud overlay at 256×160. The stationary camera was
at 12 km, pitched down 8 degrees. The moving camera was at 7 km, pitched up
2 degrees, rotating 1.5 degrees across the sequence. Comparing the new shape with
and without the temporal change isolates accumulation from the shape change:

| View, new shape | Mean absolute red-channel frame change, before / after | Mean absolute alpha frame change, before / after |
| --- | --- | --- |
| Stationary | 0.00010355 / 0.00005940 (−43%) | 0.00013430 / 0.00008782 (−35%) |
| Slow rotation | 0.00051226 / 0.00037314 (−27%) | 0.00090557 / 0.00066764 (−26%) |

With the original shape, stationary reductions were 41% and 36% respectively.
These are full-view frame-difference measurements, not a perceptual noise score;
moving frames include true scene change and the reduced readback omits fine
spatial noise. For the new shape, mean opacity changed from 0.367390 to 0.367309
at rest and 0.541993 to 0.540833 during rotation. The taller profile intentionally
increases coverage relative to the old shape, so cross-profile frame differences
are not used as a noise improvement claim. A separate IGN texture trial did not
improve these measurements; the owned deterministic noise texture is retained.

Local final comparison frames and raw values are in
`tmpscreenshots/cloud-tuning/motion-final/` (`motion.json`, `scene.json`, variant
PNGs). Images show taller, denser cloud masses, but the near view remains soft;
this is an incremental profile adjustment, not completed cumulus art direction.
The inherited 16-frame sparse reconstruction can still soften moving edges.

The GPU regression renders the installed resolve itself with controlled current,
history and velocity textures. It covers small-noise accumulation, held pixels,
fast motion, out-of-view history, a newly clear ray surrounded by clouds, a large
partial-opacity change, the sixteenth bootstrap sample and constant/empty fields.
The mixed-edge regression first reproduced stale alpha 0.45 instead of 0;
the bootstrap regression reproduced color 0.6 instead of 0.8. Both pass after the
review fixes. The lighting probe passes 687 checks across 33 cases, retaining
day/terminator/night opacity invariance and releasing owned GPU resources.
The complete unit suite passes 5353 tests in 550 files, with 4 configured skips;
typecheck, production build and lint excluding local `.superpowers/**` pass.
The pipeline probe passes 819 checks across 17 cases, and lifecycle passes 147
across 14, including quality changes, resize/capture and WebGL context restoration.

Final isolated timings after the review fixes used the same 120-frame settling,
30-frame stage warmup and 181 nondisjoint GPU samples as the prior iteration.
The helper now also waits for terrain and water to be present: an earlier final
run had zero terrain patches above the clouds and was rejected as incomparable.
All three retained views match the previous iteration's terrain/water counts
(114/60, 117/60, 102/57) and textures (121, 121, 120). Resident geometry counts
are 8 lower (221, 224, 233 versus 229, 232, 241), and runtime generation counters
differ between boots; this remains a local comparison. Results in milliseconds:

| View | GPU p50 previous / current | GPU p95 previous / current | CPU p50 previous / current |
| --- | --- | --- | --- |
| Above, 12 km | 7.73 / 7.48 | 8.34 / 8.36 | 7.6 / 7.3 |
| Inside, 6 km | 7.27 / 6.88 | 8.01 / 7.43 | 7.6 / 7.2 |
| Transition, 110 km | 8.63 / 8.05 | 10.79 / 9.07 | 8.4 / 7.9 |

This supports retaining the frame budget for these views, not attributing all
timing differences to the resolve: the shape changes ray occupancy and runs vary.
Final raw timings and production frames are in
`tmpscreenshots/cloud-tuning/shape-temporal-ready/`. The rejected run remains in
`shape-temporal-final/` for traceability. The full baseline-dependent flight probe
was not repeated for this iteration.

Automated screenshots and numerical checks are technical evidence. User visual
acceptance: on 2026-10-19 the user inspected the result live, reported a significant
improvement and approved committing these iterations. At that point, wind, multiple cloud layers, volume profiles
for Saturn, Venus, Uranus or Neptune, and a dedicated cloud editor were deferred.
The four additional Solar volume profiles were subsequently added on 2026-10-25.

### Local sun self-shadow and stable sampling (2026-10-19)

The scene-reference sun march now resolves a fixed 1.2 km neighbourhood, matching
Earth's erosion scale, with the existing low/medium/high budgets of 1/2/4 samples.
Geometric intervals concentrate samples near the current point; midpoint sampling
avoids adding temporal variance from a second jittered ray. The existing distance
LOD still reduces the sample count. The march clips to the cloud-top sphere using
`maxHeight`, including layers that do not cast a shadow map.

The local integral hands its full interval length to the Beer shadow map (BSM),
which supplies the remaining path. Previously it returned the last jittered
sample position, causing overlapping coverage. A homogeneous 120 m GPU regression
initially produced optical depth 0.22 instead of 0.12. Zero local samples now
return zero distance and optical depth, leaving the BSM tail intact; the old 0.5
optical-depth fallback is removed. The sample count also stays within budget at
zero jitter. This fixes the interval contract; BSM remains an approximation of
the actual heterogeneous cloud field.

This patch applies to terrestrial scene-reference lighting. Density, authored
coverage, erosion, primary ray budgets, temporal resolve and shadow-map output
are retained. The physical lab and giant lighting paths retain their existing
march. No texture, uniform or render target is added. Source patches validate
their anchors before publication and restore on disposal.

Using the previous 256-frame warmup and 64-frame temporal protocol, stationary
mean absolute red-channel frame change was 0.00005941 before and 0.00005944 after.
During the same 1.5-degree rotation it was 0.00037314 / 0.00035449; moving frames
include true scene change. Mean opacity differed by less than 0.000001 at rest
and matched during rotation. In opaque pixels (alpha > 0.8), the p10–p90 span of
red radiance divided by opacity increased from 0.02565 to 0.03882 above the layer,
and from 0.04873 to 0.07234 at its edge. These are spatial shading measurements,
not perceptual quality scores. Near views remain soft; finer cloud-shape work is
still open. The user inspected this lighting iteration live and approved committing it.

The final paired timing run reused the same browser, GPU, viewport, epoch and
three camera poses documented above. Each variant settled for 120 frames with
terrain/water present, then collected 181 nondisjoint GPU samples after 30 warmup
frames. Old/new order was reversed inside the layer. Resource counts matched
within each pair: terrain/water 114/60, 117/60, 102/57; resident geometries
229/232/241 and textures 121/121/120. Results in milliseconds:

| View | GPU p50 before / after | GPU p95 before / after | CPU p50 before / after |
| --- | --- | --- | --- |
| Above, 12 km | 7.72 / 7.64 | 8.92 / 8.43 | 7.4 / 7.5 |
| Inside, 6 km | 7.22 / 7.23 | 7.93 / 7.97 | 7.4 / 7.5 |
| Transition, 110 km | 8.08 / 8.24 | 8.99 / 9.45 | 7.9 / 8.1 |

The above-layer cloud pass itself measured GPU p50 3.88 / 3.85 ms. This supports
retaining the local frame budget, not a claimed speedup. Raw paired timings and
production screenshots are in `tmpscreenshots/cloud-tuning/sun-shadow-perf/`.
Temporal baselines are the `legacy` entries of `sun-shadow-temporal-final/`;
the final sampling variant is `mid1200` in `sun-shadow-midpoints/`.

The lighting GPU probe passes 1094 checks across 34 cases. Its new regression
executes the installed sun-march function against analytic media: uniform paths,
empty rays, a sub-kilometre blocker, quality/mip/jitter bounds and a linear density
ramp. It also uses the real Earth-radius intersection at 120 m and 0.5 m below
the cloud top with a zero shadow-top fixture. Full production march checks retain
day/terminator/night alpha, depth and shadow invariance, eclipse behaviour and
owned-resource release. The analytic tail fixture verifies interval bookkeeping,
not BSM reconstruction accuracy in heterogeneous clouds.

The focused cloud suite passes 380 tests in 39 files; typecheck, production build
and lint excluding local `.superpowers/**` pass. The composition GPU probe passes
790 checks across 17 cases, and lifecycle passes 147 across 14, including quality
changes, capture resize and WebGL context restoration. Deliberate shader failures
are classified by their injection windows. The full baseline-dependent flight
probe was not repeated for this bounded lighting change.

Pinned integration versions: `@takram/three-clouds` 0.7.6,
`@takram/three-atmosphere` 0.19.1, `@takram/three-geospatial` 0.9.1.

### Cold activation and gradual appearance (2026-10-19)

The main scene now keeps the far endpoint through source preparation, shader
compilation and one hidden complete near frame. Shader readiness is polled from
the render loop with `KHR_parallel_shader_compile`; no timer or promise retains
disposed cloud materials. The pinned Three r182 adapter checks both program and
shader completion before first-use reflection. Failed links retain Three's normal
checked-draw diagnostics and the existing owned-program recovery boundary.
Without the extension, the renderer follows its synchronous compilation path.
See the [KHR extension specification](https://registry.khronos.org/webgl/extensions/KHR_parallel_shader_compile/).

Preparation includes procedural noise, cloud/shadow current and resolve passes,
depth composition, water depth, near surface materials and the final cloud blend.
Near receivers use the actual quality preset's cascade count before compilation.
Publishing shadows no longer changes the far owner's cascade define; medium/high
activation previously caused redundant near and subsequent far/depth compilation.

A WebGL2 fence follows the hidden near frame. Polling uses a zero timeout; while
the GPU is busy the far endpoint remains selected. Once signaled, the compositor
renders the current camera/frame again before exposing its output. Cancellation,
source/body generation changes and disposal delete the pending fence and clear
compilation references. This does not advance the simulation clock or render a
stale prepared camera view.

Successful activation multiplies the existing distance LOD weight by a 0.6-second
smoothstep. Only completed active presentations advance it, once per frame serial;
individual deltas are capped at 50 ms so a loading pause cannot skip the fade.
Zero-delta screenshots do not advance it, and history resets for capture/resize
do not restart it. Turning clouds off/on or replacing their prepared source does.
Cloud density, lighting, temporal resolve and steady quality budgets are retained.

The cold-start comparison used fresh headless Chrome sessions, NVIDIA RTX 5070 Ti
through ANGLE/D3D11, 1280 x 800, DPR 1, medium quality, epoch JD 2451545 and a
70 km sunward Earth view. Instrumentation records CPU submission time and RAF
intervals independently; first-use GPU timer queries can include queued driver
work and are not treated as isolated shader execution costs.

| Measurement | Before | After |
| --- | --- | --- |
| CPU frame that first selects a nonzero volume weight | 5904.2 ms | 13.0 ms |
| First nonzero weight | 1.0 | 0.0197 |
| Subsequent appearance transition | Immediate | 555.4 ms / 58 frames |
| Maximum RAF interval within the visible transition | No fade | 13.6 ms |
| Maximum source-preparation work slice | 4.1 ms | 4.6 ms |

The new first visible frame still follows a 1580 ms interval while the hidden
first GPU workload retires. Other cold terrain/water compilation produced a
2493.7 ms CPU frame, with a maximum 2498.7 ms RAF interval across the whole boot.
Thus the change moves preparation ahead of the visible transition and removes
redundant compilation; it does not eliminate all cold stalls. Source preparation
wall time was 6.78 / 7.15 seconds in these full-scene boots, including scheduling
and competing scene work. These measurements do not establish steady FPS gains
or performance on weaker cards. Discrete GPUs are the target; the previous AMD
integrated GPU is not a required hardware floor. Low/medium preset cost reduction
and measurements on other discrete GPUs remain separate work.

Raw startup frames, program events, screenshot and comparison values are retained
locally in `tmpscreenshots/cloud-tuning/startup-final/`; the earlier cold reference
is in `startup-baseline/`. The pipeline GPU probe passes 880 checks across 18
cases, readiness 75 across 9, lifecycle 147 across 14, and simulation scheduling
70 across 5. They cover smooth activation, shader recovery, quality changes,
capture/resize, context restoration, ownership release and simulation invariance.
Expected invalid-shader draws are retired and their diagnostics delivered before
closing each explicit failure window; ordinary rendering errors remain failures.

The complete unit suite passes 5366 tests in 552 files, with 4 configured skips;
TypeScript, production build and lint excluding local `.superpowers/**` pass.
Deterministic composition tests additionally cover a pending fence, fresh output
after signaling, cancellation/generation replacement, and wait failure restoration.
The full baseline-dependent flight probe was not repeated for this iteration.

Steady rendering was checked separately after the full suite/build finished.
The same three medium-quality views settled for 120 frames with terrain/water
present, followed by 30 warmup frames and 181 nondisjoint GPU samples per stage.
GPU p50/p95 was 8.14/9.40 ms above, 7.43/8.20 ms inside and 8.57/9.57 ms in the
distance transition; cloud-pass p50 above was 3.96 ms. Counts matched the earlier
sun-shadow views: terrain/water 114/60, 117/60, 102/57; geometries 229/232/241 and
textures 121/121/120. Compared with the earlier run, these medians are slightly
higher; separate boots are not sufficient to attribute the difference.

A diagnostic pair then bypassed only the already-completed preparation checks
in the same live scene, retaining all normal draws and cloud quality. The order
was reversed for the inside view. Production/bypass CPU p50 was 8.1/7.9,
8.1/7.9 and 8.7/8.8 ms; GPU p50 was 8.31/8.05, 7.44/7.47 and 8.89/8.91 ms.
Resources matched within each pair (227/230/239 geometries, 121/121/120 textures).
This does not establish zero overhead, but no consistent GPU increase from the
preparation checks appeared across the views. There is no steady speedup claim.
The production frames and raw samples are in `startup-steady-final/` and the
paired control in `startup-steady-paired/`, under `tmpscreenshots/cloud-tuning/`.

The user inspected the cold-activation iteration live and reported an improvement
before authorizing the following steady-cost work.

### Terrestrial low/medium buffer budgets (2026-10-19)

Terrestrial low and medium now use resolution scales 0.5 and 0.7 instead of
0.65 and 0.8. At a 1920 x 1080 render size, their resolved cloud/history buffers
are 960 x 540 and 1344 x 756. This removes 40.8% and 23.4% of the respective
buffer pixel area; these percentages do not describe total VRAM or frame cost.
The existing sparse temporal reconstruction and HDR composition remain in use.
High, giant presets, primary march steps, sun samples, authored coverage, density
and lighting parameters are unchanged. The shared preset also serves the Earth lab.

Initial 1280 x 800 trials compared resolution, larger primary steps and both
together. Larger steps raised above-layer mean opacity by about 4% on low and
6% on medium, so the retained change only reduces buffer resolution. Fine details
become softer, particularly on low; this is a quality/cost tradeoff.

The final paired run used one headless Chrome 155 session, RTX 5070 Ti through
ANGLE/D3D11, 1920 x 1080 at DPR 1, epoch JD 2451545 and fixed Earth views.
Each variant settled for 120 frames with terrain/water present, then collected
181 nondisjoint GPU samples after 30 stage warmup frames. The legacy variant
overrode only resolution after applying the real production preset; order was
reversed inside the layer. Median GPU times in milliseconds:

| Quality / view | Cloud pass before / after | Whole frame before / after |
| --- | --- | --- |
| Low, above 12 km | 1.367 / 0.852 | 8.427 / 7.994 |
| Low, inside 6 km | 0.720 / 0.562 | 7.663 / 7.519 |
| Low, transition 110 km | 0.978 / 0.649 | 8.721 / 8.877 |
| Medium, above 12 km | 6.345 / 5.060 | 11.265 / 9.970 |
| Medium, inside 6 km | 2.816 / 2.448 | 8.179 / 8.060 |
| Medium, transition 110 km | 4.284 / 3.135 | 11.032 / 9.942 |

Cloud-pass savings were 22-38% on low and 13-27% on medium in these views.
Whole-frame results vary, including a small increase in the low transition view;
this is not an equivalent FPS improvement. Terrain/water counts matched within
pairs: 132/60 for low above/inside, 138/60 for medium above/inside, 120/60 for
both transitions. Resource counts also matched except the first pair, where the
measurement helper allocated its readback target and plane after the legacy timing
(253/121 to 254/122 geometries/textures); the helper does not draw during timings.
No unit tests, builds or other owned GPU probes ran alongside these measurements.

After 128 fixed warmup frames, raw cloud-output mean opacity differed by at most
0.00094 on low and 0.000071 on medium across the three views. Pixelwise alpha MAE
was 0.00189-0.00586 on low and 0.00070-0.00435 on medium, measured at 512 x 288.
The 64-frame stationary sequences at 256 x 144 had mean absolute red-channel
frame change 0.00008254 / 0.00008826 on low and 0.00005350 / 0.00005479 on medium.
Corresponding alpha changes were 0.00007008 / 0.00008388 and
0.00007427 / 0.00007497. These small increases are retained tradeoffs, not noise
improvements. The same sequences also cover 1.5- and 6-degree rotations; their
frame differences include real motion and smoothing, so they are not perceptual
quality scores. Static production/legacy screenshots retain similar broad form.
Live visual acceptance of these presets and measurements on weaker discrete
cards remain open; this GPU alone cannot establish a new hardware minimum.

Raw samples, environment, resource counts and paired production screenshots are
in `tmpscreenshots/cloud-tuning/quality-final-1080/`; initial candidate comparisons
are in `quality-candidates/`. The adapter regression checks actual output-buffer
dimensions through medium/low/high/medium changes at 1080p, alongside existing
geography, density and march-budget checks. It failed with the old dimensions
before the preset change and passes with the new sizes.

The lighting GPU probe passes 1094 checks across 34 cases, composition passes
881 across 18, and lifecycle passes 147 across 14. These cover real cloud lighting,
activation/composition, quality changes, 4K capture resize, context restoration and
owned-resource release. The full baseline-dependent flight probe was not repeated.

The full unit suite passes 5366 tests in 552 files, with 4 configured skips.
TypeScript, production build, lint excluding local `.superpowers/**`, and formatting
of the changed preset/adapter test pass. Independent review found no code issues;
live perceptual acceptance and weaker-card measurements remain as described above.

### Close cloud form and reprojection precision (2026-10-20)

Cloud-hit velocity now reconstructs the hit in view space from the normalized
view ray and Euclidean front distance. The existing `viewReprojectionMatrix`
combines current/previous camera translations on the CPU in double precision.
Previously, projecting a float32 body-relative hit at planetary radius introduced
false motion even with a stationary camera. The current Bayer jitter convention
is retained; no new uniforms, texture fetches or passes are needed.

The GPU regression executes the installed velocity block against a CPU-projected
physical world point. It covers zero/Earth/Jupiter radii, stationary cameras,
translation, rotation, three Bayer phases and 10 m / 200 m / 2000 km hit distances,
including rotated ECEF coordinates and altitude correction. Its tolerance is
0.002 pixels at 1920 x 1080. Before the fix, the stationary Earth/10 m case failed
with 27.33 pixels of error. Anchor validation still occurs before shader publication.

Earth's extinction is now 0.003/m instead of 0.0015/m, with erosion strength 0.65
instead of 0.35. This strengthens cloud cores and internal shading while opening
small breaks around their edges. The 12 km shape period, 1.2 km erosion period,
authored weather, shell and quality budgets remain the same. The shared Earth lab
uses the same profile. Low still disables detail erosion, so only its extinction
changes; medium/high use both parameters. Terrain/water cloud shadows also become
denser. The distant surface-map endpoint remains independently authored.

Controlled candidates compared larger main shapes, stronger erosion, increased
extinction and cubic history reconstruction. Larger shapes stayed too soft, while
cubic reconstruction amplified stationary variation. Extinction 0.006/m gave
stronger form but raised above-layer stationary red-channel variation from about
0.000055 to 0.000206 at 1080p, so the retained profile uses the more moderate value.
The correction to velocity alone reduced edge-view stationary red/alpha variation
from 0.000282/0.000542 to 0.000130/0.000239 with the original density. These are
raw-buffer frame differences, not perceptual quality scores; the denser final
profile changes both contrast and opacity and must be evaluated separately.

The final paired medium run used Chrome 155, RTX 5070 Ti / ANGLE D3D11,
1920 x 1080, DPR 1 and fixed epoch JD 2451545. Each pose settled for 120 frames,
then warmed its variant for 128 draws. Timings use another 30 warmup frames and
181 nondisjoint GPU samples per stage; inside-layer order is reversed. The legacy
variant restores both the old profile and old velocity block on the live instance.
No unit tests, builds or other owned GPU probes ran alongside the measurements.

| Medium / view | Cloud pass before / after | Whole frame before / after |
| --- | --- | --- |
| Above 12 km | 4.767 / 4.620 ms | 10.128 / 9.623 ms |
| Inside 6 km | 2.425 / 1.639 ms | 8.011 / 8.305 ms |
| Transition 110 km | 2.838 / 2.735 ms | 9.742 / 9.596 ms |

Cloud-pass medians are lower in all three views; whole-frame results include a
0.294 ms increase inside the layer, so this is not a uniform FPS improvement.
Resources match within each pair: 248 geometries / 122 textures above and inside,
253 / 121 in transition; terrain/water counts are 132/60 and 120/60 respectively.

After fixed warmup, stationary 64-frame sequences read the raw cloud buffer at
640 x 360. Final red/alpha mean absolute frame changes are 0.000100/0.000094 above
and 0.000213/0.000408 at the edge, versus 0.000055/0.000075 and 0.000282/0.000542
before. The final profile therefore retains more above-layer shading variation
for stronger form while reducing edge variation by about 25%. Maximum false
stationary edge velocity drops from 3.60 resolved pixels to 0.000257. Slow/fast
rotations of 1.5/6 degrees over 64 frames are also recorded; their frame differences
include real motion and changed contrast, so they are not ghosting scores.

Final medium images and samples are in
`tmpscreenshots/cloud-tuning/appearance-balanced-1080/`. Candidate comparisons
are in `appearance-shape/`, `appearance-core/` and `appearance-final-1080/` (the
last contains the rejected 0.006/m profile). The user inspected the final iteration
live and approved it for commit and push.

Low was checked separately with the same protocol, including its disabled detail
erosion. Cloud-pass medians before/after are 0.902/0.882 ms above, 0.566/0.304 ms
inside and 0.653/0.660 ms in transition; whole-frame medians are 8.242/8.149,
7.539/7.380 and 8.724/8.950 ms. Counts match within pairs (251 geometries /
122 textures above/inside, 256/121 in transition). Low remains visibly softer,
with slightly higher transition cost in this run. Screenshots and raw timings
are in `tmpscreenshots/cloud-tuning/appearance-balanced-low-1080/`.

The final lighting GPU probe passes 1310 checks across 35 cases, composition
passes 882 across 18, and lifecycle passes 147 across 14. These cover camera
precision, lighting, near/far activation, quality switches, 4K capture and context
restoration. Expected shader-failure diagnostics stay inside their explicit
injection windows. The shared Earth lab lighting probe passes all 12 checks.
The full baseline-dependent flight probe was not repeated for this iteration.
Independent read-only review found no defects in the reprojection or profile
integration. Measurements on other GPUs remain open.

The full unit suite passes 5366 tests in 552 files, with 4 configured skips.
TypeScript, production build, lint excluding local `.superpowers/**`, and formatting
of all changed TypeScript files pass. The adapter regression also preserves the
authored extinction and erosion strength through low/medium/high round trips.

### Standalone flight and aligned source reduction (2026-10-20)

The standard full flight now works without files captured on the previous device.
Its current-epoch reference and bounded near-endpoint restoration are described
in the verification section above. Supplying a saved terrain reference remains
optional, with explicit environment matching. Early runner failures also retain
their original diagnostics when flight evidence has not yet been created.

Source reduction now uses a simpler path when both source/destination ratios
are positive integers, including the normal Earth 8192 x 4096 to 2048 x 1024 case.
Every contributing source pixel then has unit area. The new path retains the
same decoded sample order, channel sums and final byte rounding, without
calculating fractional overlaps for each sample. Nonintegral dimensions keep the
existing area-weighted path. The 256-sample checkpoints, 4 ms scheduling budget,
source-replacement checks and cancellation behavior are retained.

A local CPU comparison used the real RGB byte decoder and deterministic
4096 x 2048 input reduced by four on each axis. After warming both implementations,
five pairs alternated their order. Median reduction time was 253.57 ms before
and 156.66 ms after (38.2% less); output bytes matched in every pair. Before the
change, the same comparison failed its local 20% improvement gate with a ratio
of 0.993. This timing gate is a local experiment, not a portable CI threshold.
Regression tests independently check block sums, sample order, channel padding,
partial steps, identity/asymmetric blocks and the fractional fallback, plus
abort/image replacement in both reduction paths.

Fresh production Solar runs used Chrome 155, RTX 5070 Ti / ANGLE D3D11,
1280 x 800, DPR 1, medium quality, JD 2451545 and the sunward 70 km Earth pose.
Summed preparation CPU slices fell from 1214.8 to 849.6 ms, with maximum slices
4.2 / 4.1 ms. Preparation wall time was 6807.4 / 6748.3 ms: unrelated cold
terrain/water work landed in different preparation phases, so these runs do not
establish an equivalent reduction in total entry latency. The first visible
volume frame still followed a 1660 ms interval in the final run.

An invasive diagnostic with synchronous readback after each first draw separated
approximately 346 ms at shadow current, 92 ms at shadow resolve and 1189 ms at
cloud current. These include first-use driver work; ordinary asynchronous timer
queries attributed that work to different stages depending on submission order.
No new WebGL program links appeared at first draw. Trials changing cascade
scheduling, closest-neighbor selection, noise LOD or unused irradiance code
retained substantial startup pauses and were not shipped. GPU cold-start stalls
remain open; this iteration claims a CPU preparation improvement only. Appearance,
cloud quality budgets and shaders are unchanged. Other hardware was not tested.

Local measurements are in `tmpscreenshots/cloud-audit-2026-10-20/reduction-*.json`
and `tmpscreenshots/cloud-tuning/startup-current-before/`,
`startup-stage-readback/`, `startup-aligned-final/`. Independent read-only review
found no required corrections in the flight changes or aligned reduction.

The final standard `--probe=all` run passed all nine groups: 2904 checks across
146 cases, including 219 checks / 19 cases in the complete standalone flight.
All groups reported resource release. Three readiness-matched Solar exits
returned to 1 geometry, 2 textures and 0 programs, with no cloud, prepared or depth
owner retained. Shader-failure injection diagnostics stayed within their expected
windows; the runner accepted no unexpected runtime/WebGL errors.

The full unit suite passes 5378 tests in 554 files, with 4 configured skips.
TypeScript, production build, lint excluding local `.superpowers/**`, formatting
of the changed code and `git diff --check` pass.

### Cold current-pass output specialization (2026-10-20)

After merging the current water work, the remaining cloud startup pause was
isolated to the first multiple-render-target (MRT) draw. On the tested D3D11
backend, ANGLE initially compiles the first color output, then generates another
pixel executable when the framebuffer output layout differs. This occurs after
parallel shader linking reports completion. See the
[ANGLE output-layout implementation](https://chromium.googlesource.com/angle/angle/+/refs/heads/main/src/libANGLE/renderer/d3d/ProgramExecutableD3D.cpp).
A disposable diagnostic disabled auxiliary MRT writes without changing shader
code; the first-volume interval dropped to 6.4 ms. That diagnostic loses required
data and is not part of the implementation.

`prepareCloudCurrentOutput` instead exports the expensive cloud march to a single
RGBA32UI texture, packing the existing seven half-float channels with
`packHalf2x16`. A small fullscreen pass unpacks them into the original color and
depth/velocity attachments. The cloud march, temporal resolve, public textures,
quality settings and activation fade retain their existing behavior. The wrapper
also covers early returns, including clear rays and diagnostic views.

The new target follows the current march resolution, including resize and capture;
it costs 16 bytes per current-pass pixel. At 1280 x 800 and medium Earth quality,
that is 224 x 140 x 16 = 501,760 bytes, about 0.48 MiB. The unpack shader joins
parallel warmup and receives the backend's retry cache suffix. History resets
keep the target and material. Source replacement, failure recovery and disposal
release them and restore the original compile/cache/render hooks.

Cold comparisons used fresh Chrome 155 profiles, RTX 5070 Ti / ANGLE D3D11,
1280 x 800, DPR 1, medium quality, JD 2451545 and the same sunward 70 km Earth
view. The control repeats the previous output path on the same updated scene.
No build, unit suite or other probe ran during these measurements.

| Measurement                                                         | Previous MRT path (two runs) | Packed current output (two runs) |
| ------------------------------------------------------------------- | ---------------------------- | -------------------------------- |
| Maximum RAF interval from first hidden cloud workload to activation | 1576.4 / 1589.5 ms           | 443.0 / 465.0 ms                 |
| CPU time of first visible volume frame                              | 12.9 / 14.1 ms               | 13.7 / 14.4 ms                   |

The median cloud startup interval fell by about 71%. The remaining roughly
0.45-second first shadow current/resolve specialization is still open. Unrelated
cold terrain/water compilation also remains; this is not a claim that all scene
startup stalls are gone. First-use GPU queries can attribute queued specialization
to adjacent passes, so the RAF intervals, not individual query labels, establish
the measured improvement. No other GPU was tested.

GPU regression fixtures compare all original half-float output bits against the
packed path, including HDR, overflow depth, signed motion, early returns and odd
viewport dimensions. They also check release after repeated setup. The existing
lighting probe now includes this case. Unit coverage checks target reuse on resize,
hook restoration, retry cache identity, atomic rejection of changed shader
contracts, duplicate ownership and disposal of only owned resources.

The readiness fault-injection fixture waits for a synchronous readback and drains
deliberate invalid-program errors before closing each diagnostic window. `finish()`
alone allowed delayed ANGLE output-type diagnostics to arrive during recovery.
The runner's error filter remains unchanged; ordinary recovery still checks its
pixels and requires a clean GL error state.

Cold records and screenshots are retained locally under
`tmpscreenshots/cloud-tuning/startup-post-water-baseline/`,
`startup-unpacked-reference/`, `startup-packed-final-b/` and
`startup-packed-final-c/`.

The final adapter was also compared with the original output path in the same
running Solar scene, using the lit Earth cloud edge and fixed simulation time.
Each view/variant settled for 120 ready frames, followed by 30 additional warmup
frames per timer scope and 181 valid, non-disjoint GPU samples. The inside view
measured packed first; the other pairs measured the original path first.

| Quality / view      | Whole-frame GPU p50, original / packed (ms) | Cloud-pass GPU p50, original / packed (ms) |
| ------------------- | ------------------------------------------- | ------------------------------------------ |
| Medium / above      | 9.027 / 8.928                               | 3.536 / 3.399                              |
| Medium / inside     | 6.788 / 6.715                               | 1.342 / 1.352                              |
| Medium / transition | 9.367 / 9.338                               | 2.379 / 2.432                              |
| Low / above         | 5.540 / 5.585                               | 0.604 / 0.580                              |
| High / above        | 14.315 / 14.663                             | 10.827 / 10.837                            |

Cloud-pass medians changed by -0.137 to +0.053 ms. The largest whole-frame median
increase was 0.348 ms on high; its p95 was 15.195 / 15.158 ms, while isolated
cloud p95 was 10.896 / 10.895 ms. These local pairs do not show a material added
cloud-pass cost and do not establish performance on other GPUs. Each pair kept
the geometry count and added exactly one texture. Visual inspection of the
medium-above screenshots found no visible appearance change. Final records are
in `tmpscreenshots/cloud-tuning/packed-final-perf/paired.json` with adjacent
screenshots. Earlier disposable prototype measurements are kept separately in
`packed-prototype-perf/`; the prototype code was discarded.

The final standard `--probe=all` run passed all nine groups: 2940 checks across
147 cases, including the complete standalone flight (219 checks / 19 cases).
Every group reported resource release. All recorded shader-failure diagnostics
were accepted only inside deliberate fault-injection windows; the runner found
no unexpected runtime/WebGL errors.

The full unit suite passed 5685 tests in 586 files, with 4 configured skips.
TypeScript, lint and the production build passed. The readiness-only fixture
adjustment was then checked again with TypeScript, targeted lint, its standalone
GPU probe and the full GPU run above. Independent review found no required
corrections in either the adapter or the diagnostic barrier.

### Cold shadow cascade output specialization (2026-10-21)

With the packed cloud-current output in place, a first-draw readback diagnostic
isolated the remaining pause to shadow current (369.9 ms) and shadow resolve
(92.1 ms) on medium. `prepareCloudShadowOutput` executes each cascade separately
on low/medium, so both kernels have one framebuffer output. The current kernel exports its
seven half-float channels to a reusable RGBA32UI scratch texture; a small pass
writes the color and velocity back into their original array layers. Resolve
then writes each original history layer directly. Cascade coordinates, map size,
noise frame, raymarch parameters and temporal accumulation remain unchanged.
At this stage High used only the split resolve: its original current material, compile hook,
cache key and render callback were retained. The backend chose this explicitly
by quality; cascade count is not a quality discriminator (medium also has three).
This High fallback is superseded by
[High shadow numerical stability](#high-shadow-numerical-stability-2026-10-24).

The native high-quality production comparison did not consistently reproduce the
original half-float values after splitting the raymarch. A constant-index branch
experiment also increased medium shadow GPU time from about 0.85 to 2.44 ms and
was rejected. Neither experimental high-current variant was enabled. Splitting
High's current pass was deferred at this stage, retaining its first-draw MRT cost. The
observations do not establish a particular driver or floating-point root cause.

The unpack shader joins parallel warmup. Source strings stay intact and the
compile hooks retain prior patches and diagnostic injections. Cache keys separate
the new variants and retain retry epochs. Cleanup restores borrowed render and
compile hooks and releases only the owned scratch target and unpack material.
The scratch target costs 16 bytes per shadow-map pixel regardless of cascade
count: 1 MiB on low/medium (256 x 256). At this stage High did not render into this
scratch target or allocate a full-size packed shadow texture.

Switching a previously used MRT array target to individual layers also requires
detaching its auxiliary attachments. Otherwise a layer can remain attached twice
and WebGL rejects the framebuffer. The numerical GPU fixture deliberately reuses
the original targets to exercise this transition. It compares all seven defined
current channels and all four resolved channels against the original path, for
1–4 cascades, 7 x 5 and 13 x 9 targets, and two deterministic frames, for both full
splitting and resolve-only mode. The original
velocity output is a vec3; its unused fourth component has no parity contract.
The new unpack explicitly fills that padding with zero.

The first paired prototype run exposed the stale-attachment issue and is excluded
from performance evidence. The corrected prototype passed; its code was then
discarded before implementing the adapter from failing contract tests. Final
coverage checks layer order, scratch reuse on resize, compile/cache preservation,
atomic shader-contract rejection, duplicate ownership and resource disposal.
A separate regression verifies that resolve-only mode leaves the current pass
and its shader hooks untouched and accepts a current shader it does not own.

Attachment cleanup is capped by the context's `MAX_COLOR_ATTACHMENTS`, cached
once per context within the binding. Array layer count is independent of that
limit; a context with four color attachments can still receive six/eight shadow
layers through this path. A regression simulates that limit and verifies every
layer is drawn without addressing unavailable attachment slots. This is a contract
test, not a measurement on another GPU. See the
[WebGL 2 framebuffer rules](https://registry.khronos.org/webgl/specs/2.0/#3.7.4).

Final production-scene comparison used native ANGLE/D3D11 on RTX 5070 Ti,
Chrome 155, 1280 x 800 at DPR 1, a fixed Solar epoch and the same cloud edge.
All defined current and resolved channels matched the original half-float data
on low, medium (above and inside the layer) and high (resolve-only). A separate
low/medium run checked frames 0, 1, 63, 64, 121, 242 and 366, including repeated
draws of each path: all 14 comparisons were exact.

Paired steady-state GPU medians, 181 samples per measurement:

| Quality / view  | Shadow before → after | Full frame before → after |
| --------------- | --------------------- | ------------------------- |
| Low / above     | 0.190 → 0.201 ms      | 5.768 → 5.779 ms          |
| Medium / above  | 0.750 → 0.787 ms      | 8.786 → 8.733 ms          |
| Medium / inside | 0.750 → 0.785 ms      | 6.654 → 6.682 ms          |
| High / above    | 1.539 → 1.519 ms      | 14.666 → 14.262 ms        |

Low/medium pay about 0.01–0.04 ms for the extra draws. These paired observations
are not a cross-device performance guarantee or evidence of a general FPS gain;
the intended benefit is first activation. Artifacts are in
`tmpscreenshots/cloud-tuning/shadow-final-quality-perf/` and
`tmpscreenshots/cloud-tuning/shadow-final-low-medium-parity/` (local, ignored).

Fresh-profile medium startup control (same packed cloud-current implementation,
original shadow passes) had a 443.0 ms maximum frame gap during cloud activation.
Two final-adapter runs measured 25.8 and 23.2 ms; first hidden GPU work to first
visible cloud contribution was 467.6 ms in the control and 23.6 / 20.4 ms after.
This interval starts with cloud GPU work and ends at its first visible
contribution. It excludes source preparation and earlier terrain/shader work;
it is not total Solar boot time. These runs do not measure High's remaining
current-pass pause. Raw startup artifacts:
`tmpscreenshots/cloud-tuning/startup-shadow-quality-final-{reference,a,b}/`.

Final verification: TypeScript and 5,691 unit tests passed (four skipped),
production build and lint passed. The complete scene GPU suite passed 3,145
checks across 148 cases, with every probe reporting resource release. Its 17
WebGL warnings were confined to the existing intentional shader-failure windows;
there were no unexpected WebGL errors. The final shadow implementation also
passed independent code review. Testing on other hardware remains deferred.

### Spatiotemporal cloud jitter (2026-12-15)

The shared cloud texture uses a local 64 × 64 × 64 R8 mask. Three periodic
high-pass and histogram equalization passes redistribute the previous seeded
white noise. The filter weights spatial neighbors, adjacent shadow frames and
the 16-frame revisits of a sparse cloud pixel equally. Nearest sampling and
the existing ray budgets apply to both passes. The scene prepares the mask
once in cancellable slices. Each GPU owner receives a private copy of the
cached 256 KiB. Standalone labs can also prepare it synchronously.

On AMD / ANGLE D3D11 the comparison used the production Earth backend with
a 256 × 144 viewport, 64 × 64 shadow cascades, fixed lighting and 128 warmup
frames followed by a full 64-frame noise period. Above / inside used a uniform
weather source and procedural detail. The Earth view used the packaged lab
cloud map. Both variants used the same quality, pose and march limits.
Grain estimates the sensitivity of linear overlay luminance to jitter as the
RMS difference between the original and a (35, 29) cyclic shift of each mask,
divided by √2. Slow variation is the RMS of four 16-frame per-pixel means
around their 64-frame mean. Negative values indicate a reduction from white.

| Stationary view | Grain | Slow variation |
| --- | ---: | ---: |
| Low above | +5.4% | −5.8% |
| Low inside | −12.1% | −9.8% |
| High above | −8.1% | −12.8% |
| High inside | −17.0% | −10.3% |
| Earth Low | +5.1% | −9.9% |
| Earth Medium | −8.6% | −8.5% |
| Earth High | −6.1% | −10.0% |

Mean opacity moved by less than 0.0002. The mean absolute frame difference
in luminance ranged from −3.6% to +2.5% relative to white. Repeating Low with
its full 256 × 256 cascades gave +5.1% grain above, −13.2% inside and +4.6%
over the Earth map. During a six-degree camera turn, the four measured grain
changes were +4.7% (Low above), −2.5% (Low inside), −3.4% (Earth Medium)
and −14.4% (High inside). These are raw-buffer measurements on one device.

### Resetting temporal history (2026-12-15)

Camera jumps and viewport changes now keep the warmed effect and its materials.
The pinned pass size setters invalidate camera and planet reprojection and keep
same-size allocations. A real resize can still reallocate storage. The next
cloud and shadow passes both start at frame 1, even after consecutive resets.
The shadow matrices start at identity. Empty history samplers supply transparent
black for the first live resolve, then the normal buffer swap binds fresh data.
The first phase of a still seeds every tile from the current sample to avoid
integer fetches outside the empty sampler. All 16 phases still run.

A new atmosphere generation rebuilds the effect to rebind the LUTs. Shader
failures retain the full recovery path. The native lighting probe compares
every half-float in the overlay and all shadow layers against a fresh effect
on frames 1, 2 and 17 after a camera and planet rotation change.

The Low Earth benchmark on AMD / ANGLE D3D11 used 256 × 256 shadow cascades
and 32 measured resets per case after four warmup resets. The camera switched
between two opposing views at 256 × 144. The resize case also alternated the
viewport between 256 × 144 and 320 × 180. Times below are medians in ms.
The first-frame column includes the reset and a synchronous one-pixel readback.

| Case | Reset before | Reset after | First frame before | First frame after |
| --- | ---: | ---: | ---: | ---: |
| Turn | 5.3 | <0.1 | 55.7 | 2.7 |
| Turn and resize | 4.6 | 0.1 | 56.1 | 4.2 |

Effect recreation fell from 64 of 64 resets to zero. A second run on the final
code forced recreation by incrementing the atmosphere generation, then repeated
the benchmark with a stable generation. First-frame medians were 49.5 and 5.7 ms
for turns, 49.4 and 6.3 ms for turns with resize. These timings describe the
isolated cloud backend on one device. The timer resolution was 0.1 ms.

### Terrain cloud shadows (2026-12-15)

Boulders now read the terrain receiver's shadow cascade count directly.
Previously each boulder material request copied the terrain near material
again to obtain a single shader define. Both receivers still use the same
prepared count during warmup and the same live count when shadows arrive.
The native pipeline checks two near-material copies per active receiver,
one during preparation and one before drawing, including after the switch
from the Earth sphere to terrain, boulders and water.

### Planet rotation in temporal history (2026-11-20)

Cloud-hit and shadow-hit motion now follows the planet-fixed feature through
`R_previous * inverse(R_current)`. Previously density and appearance rotated
with the planet while temporal history used only camera/light motion. A native
GPU fixture at a stationary camera measured missing cloud motion of about
0.50 pixels/frame at 1× simulation speed and 496 pixels at 1000×; its accelerated
shadow control missed about 3.78 pixels. These are synthetic correspondence
checks, not full-scene image-quality or FPS measurements.

The scene binding composes the previous projection, rotation delta and current
view transform on the CPU in double precision. Cloud hits keep the existing
camera-relative shader calculation, including near-surface precision. Clear
rays retain the camera-only matrix. Shadow cascades use separate composed
projection matrices; no additional draws, raymarch samples or targets are added.
The private scene effect retains its identity world/ECEF transform and disabled
altitude correction.

Cloud and shadow orientations commit on their respective successful history
updates, independently. Repeated camera copies during shader warmup do not
advance the snapshot. Resize and temporal-shadow reactivation bootstrap the
affected history, and effect disposal restores the borrowed methods/uniforms.
GPU coverage includes stationary/accelerated/reverse spin, tilted rotation,
combined camera motion, Earth/giant radii, near-surface precision, and temporal
upscaling on/off. Ordinary planet rotation does not recreate the effect or reset
its accumulated history.

### Distant depth precision (2026-11-20)

Scene clouds now keep the current depth/velocity attachment in RGBA32F. The
packed raymarch already retains depth as float32; exporting it to RGBA16F lost
ordering beyond 65,504 metres. Native AMD/ANGLE reproduced 100 km and 200 km
hits both becoming 65,504 m, causing temporal resolve to select the farther
neighbor's motion. Color and history remain half-float, and motion retains the
existing half-float packing. Depth stays in metres, without encoding or scaling.

The backend configures its final owned texture after quality/light-shaft setters
have recreated targets. Nearest filtering avoids requiring float-linear support.
The closest-depth selector starts with the first of its nine real samples,
preserving tie order and handling giant-planet distances and the 1e30 clear-sky
depth without the old 1e7 m search ceiling. Coordinates are explicitly clamped
to texture bounds: out-of-range integer fetches can otherwise supply zero depth and
motion at viewport edges. Draw and sample counts are unchanged.

This adds eight bytes per current-pass pixel: about 0.99 MiB at 1920×1080 High
and 3.96 MiB at 3840×2160 High with 4× temporal upscaling on each axis. Lower
resolution presets use less memory. The GPU regression exercises the actual
backend attachment and installed selector at all three qualities, after resize
and history reset, including near/far ordering, close distant depths,
equal-depth ties, clear sky, and distances up to the giant profile's 5e8 m limit.
It also covers all corners and edges, including a 1×1 current buffer.
Whole-scene visual/FPS comparison requires the production assets; this fixture
verifies stored depths and selected motion rather than an image-quality score.

### Paired shadow unpack (2026-10-24)

The small shadow unpack pass now writes color and velocity together through two
framebuffer attachments. The expensive packed current shader still has a single
output; resolve still writes one history layer at a time. This removes one draw
and one packed-texture read per cascade without changing the raymarch, resolution,
half-float values or scratch memory. Low uses two cascades in the pinned preset.

Before paired unpack, the existing cleanup detaches stale auxiliary attachments
from a previously used MRT target. Each unpack then attaches the selected color
and velocity layers to slots 0/1. Resolve performs the single-attachment cleanup
again. Eight array layers therefore still require only two color attachments for
unpack; the four-attachment context contract remains covered.

The real GPU fixture first failed the new three-draw budget against the previous
four-draw implementation. With paired unpack it passes, including exact comparison
of all defined channels against original MRT, 1–4 cascades, two frames, resize,
reused targets and resource release. The fixture no longer forces a uniform
refresh before the current pass, so changing frame values exercises Three's normal
render-target refresh behavior. Independent code review found no issues.

Production A/B measurement used the previous and new adapters in the same Solar
scene: RTX 5070 Ti, native ANGLE/D3D11, Chrome 155, 1280 x 800, DPR 1, fixed epoch
2451545, above the same lit cloud edge. Each variant has 360 instrumented frames
for submission counts and 181 GPU samples per timing. Current/resolved production
arrays and repeated draws matched exactly on all three qualities; High retained
its original current pass.

| Quality | Shadow draws/frame before → after | Uniform calls/frame before → after | Shadow GPU median before → after | Frame GPU median before → after |
| --- | --- | --- | --- | --- |
| Low | 8 → 6 | 13 → 9 | 0.206 → 0.196 ms | 6.486 → 6.418 ms |
| Medium | 12 → 9 | 19 → 13 | 0.866 → 0.868 ms | 10.355 → 10.319 ms |
| High | 4 → 4 | 6 → 6 | 1.690 → 1.691 ms | 15.132 → 15.133 ms |

This is a reduction in submissions and unpack bandwidth, not a demonstrated
general FPS increase. Medium GPU time is effectively unchanged in this run.
Instrumented mean shadow CPU time was 0.138 → 0.124 ms on Low and 0.172 → 0.151 ms
on Medium, but the unchanged High control also varied (0.066 → 0.056 ms); these
small CPU differences do not establish a portable percentage gain. Artifacts:
`tmpscreenshots/cloud-tuning/shadow-paired-production-clean/` (local, ignored).

Two fresh-profile Medium starts measured a maximum cloud-activation frame gap of
31.9 ms before and 29.9 ms after. First hidden GPU work to visible contribution
was 17.9 → 28.1 ms, so this change does not claim faster activation. The large
heavy-kernel MRT pause did not recur in this check; the tiny unpack now has its own
MRT first-draw specialization. These intervals exclude source preparation and
earlier Solar/terrain loading. Raw captures:
`tmpscreenshots/cloud-tuning/startup-shadow-paired-{before,after}/`.

The High current-splitting investigation was separate at this stage. A synchronous capture
with unchanged inputs reproduced differences even between some repeated original
draws. Retained-kernel low-byte float traces matched for the inspected
matrix/clip/point/sun-position/direction components, with differences appearing at
the sphere intersection and ray origin. This narrows further investigation; it
does not prove full-coordinate equality or establish a particular driver cause.
Overwriting shadow alpha during tracing removes the optical-depth-tail calculation
and hides the discrepancy; the later trace preserved all color channels instead.

A 128-frame original/split comparison used independently accumulated histories.
For the nearest cascade, a sweep of the actual cloud transmittance formula at
fixed receiver depths of 2/4/8/16 km reached a 0.052 absolute difference at 2 km.
This is a shadow-data diagnostic, not a screen-space image metric or a surface
receiver measurement. It does not justify relaxing the equivalence requirement,
so High's split current remained disabled until the numerical fix below. Raw diagnostics are in
`tmpscreenshots/cloud-tuning/high-shadow-2026-10-24-{full-trace,input-trace,direction-trace,independent-history}/`.

The suspected duplicate uniform upload was also rejected: Three's material
refresh already clears `uniformsNeedUpdate`, and instrumenting actual GL calls
found no duplicate uploads before a draw. No performance claim or shader change
is based on that hypothesis.

Verification: `vitest run tests` passed 5,691 tests (four skipped, 587 files),
production build including TypeScript passed, and project lint passed with
`eslint . --ignore-pattern 'storage/local/**'`. Lighting, pipeline and lifecycle
GPU probes passed 2,522 checks across 69 cases, all reporting resource release.
Their seven WebGL warnings were inside intentional shader-failure windows;
there were no unexpected WebGL errors. Other-hardware tests remain deferred.

Unscoped commands also collect unrelated local files: `vitest run` picked up
five failing ring-audit experiments under `.superpowers/full-audit-2026-10-21/`,
and `npm run lint` found 28 `no-explicit-any` errors in ignored DEM tooling under
`storage/local/textures/dem-rebuild-2026-10-21/tooling/`. Those files were preserved;
the scoped project checks above are the passing verification for this change.

### High shadow numerical stability (2026-10-24)

High now uses the packed current pass and paired unpack as well as split resolve.
`sceneCloudShadowNumerics` first adapts its shared cascade kernel to return neutral
shadow color and velocity when either ray interval endpoint is NaN. The live
`isnan` check also requests IEEE-strict compilation on the tested ANGLE/D3D11
path: ANGLE's [HLSL translator](https://github.com/google/angle/blob/main/src/compiler/translator/hlsl/OutputHLSL.cpp)
sets the strict marker, which reaches the
[D3D11 compile flags](https://github.com/google/angle/blob/main/src/libANGLE/renderer/d3d/d3d11/Renderer11.cpp).
The check remains inside the cascade before either output layout is applied.
At this stage Low and Medium did not receive this numerical adaptation; the
follow-up below extends it to every scene quality.

An A/B/A experiment kept the material, targets, textures and all queried GPU
uniform values fixed, changing only the cache key to force a separate GL program.
Identical GLSL produced different High shadow values in program B; returning to
program A restored A's values exactly. This establishes program-associated
numerical behavior, without identifying a specific driver defect or internal
specialization mechanism. With the NaN check, captured translated HLSL included
the strict marker and separately linked MRT/packed kernels agreed. An otherwise
equivalent `isinf` control did not request strict compilation and retained the
original discrepancy. Earlier low-byte traces were not proof that the full input
coordinates matched; the later GPU uniform inspection included every array element.

Final production checks used the integrated backend, without intercepting shader
source. All seven defined current channels and all four resolved channels matched
bit for bit between the guarded original MRT and guarded packed path: frames 0
and 121, eight draws of each path per frame, and two independent 128-frame history
sequences per path. The repeated draws/sequences also matched themselves. Original
velocity alpha remains undefined and is excluded. These checks establish parity
between the two guarded paths; they do not claim identical values to the previous
unguarded High shader. Comparative screenshots showed no obvious visual regression.

The quality preset retains three 512 x 512 cascades, raymarch steps, optical-depth
tail and temporal filtering. High now uses nine shadow draws per frame (three
current, three paired unpack, three resolve), versus four previously, and adds
one reusable 4 MiB RGBA32UI scratch texture. The two-attachment unpack retains the
existing four-attachment compatibility contract.

Paired prototype measurements used RTX 5070 Ti, Chrome 155, native ANGLE/D3D11,
1280 x 800 at DPR 1, fixed Solar epoch and the same lit cloud edge. Each steady
measurement collected 181 GPU samples:

| High variant | Shadow GPU median | Full-frame GPU median |
| --- | --- | --- |
| Previous MRT current / split resolve | 1.692 ms | 15.355 ms |
| Guarded MRT current / split resolve | 1.771 ms | 15.664 ms |
| Guarded packed current / paired unpack / split resolve | 1.878 ms | 15.529 ms |

This pays about 0.19 ms in steady shadow GPU time on the tested device. The benefit
is first activation and repeatable numerical behavior, not a steady FPS increase.
Fresh-profile startup measurements distinguish the prototype from the integrated
code:

| High variant | First shadow GPU work | Gap before first visible cloud frame | First hidden cloud GPU submission to visible contribution |
| --- | --- | --- | --- |
| Previous implementation | 350.8 ms | 336.8 ms | 359.6 ms |
| Guarded packed prototype | 13.4 ms | 8.5 ms | 24.1 ms |
| Integrated backend | 48.9 ms | 41.5 ms | 56.9 ms |

These are individual runs with visible first-draw variability, not guarantees.
The activation interval excludes source preparation and earlier terrain/shader
work; total Solar loading time did not improve. Other-hardware testing remains
deferred.

The permanent `high-shadow-ray-intervals` GPU case consumes the actual High backend
source, isolates ray setup and checks hand-derived radial intervals at planetary
scale in both MRT and packed paths. Its NaN case failed before the adaptation and
now verifies neutral color and defined velocity channels. This small regression
does not substitute for the full production march/history comparison above.
Lighting, pipeline and lifecycle probes passed 2,427 checks across 70 cases, each
reporting resource release, with no unexpected runtime/WebGL errors.
The project unit suite passed 5,691 tests in 587 files (four configured skips).
The production build, including TypeScript, and scoped project lint passed; the
same exclusions for unrelated local experiments/tooling described above apply.

Local ignored evidence: `tmpscreenshots/cloud-tuning/high-shadow-fresh-program/`
for A/B/A, `high-shadow-strict-perf/` for prototype timings and screenshots,
`high-shadow-integrated-parity/` for final current/history readbacks, and
`high-shadow-{cold-baseline,cold-strict-split,integrated-startup}/` for fresh-profile
activation. Runner logs are under `.superpowers/cloud-tuning/high-shadow-*`.

### Explicit density sampling in the scene current pass (2026-10-24)

Stage profiling at 1080p and 1440p identified the main density march as the
remaining steady High bottleneck. Above the layer it cost 20.18/32.00 ms,
versus 0.034/0.058 ms for temporal resolve. Disposable ablations localized most
of the sensitivity to secondary sun density sampling. Caching phase terms did
not improve timings, and skipping clear sun samples slowed them down; neither
change is shipped.

`sceneCloudDensitySampling` changes just the shape and detail reads in the scene
current shader to `textureLod(..., 0.0)`. Both owned procedural volumes (128³
and 32³) have identical linear min/mag filtering and no mipmaps. Explicit LOD
therefore retains their texels and filtering while avoiding implicit derivatives
inside the nested marches. See the texture lookup functions in the
[GLSL ES specification](https://registry.khronos.org/OpenGL/specs/es/3.2/GLSL_ES_Specification_3.20.html).
The adapter validates each unique source anchor and runs before packed output
and warmup on every effect creation. Quality presets, shape data, density,
lighting, ray/sample budgets, render sizes, temporal filtering, draw counts and
GPU texture allocation are unchanged. Shared labs and shadow sampling are
unaffected.

The current pass also returns neutral outputs when a ray interval endpoint is
NaN, before entering density sampling or writing temporal depth/velocity data.
As with the High shadow guard above, the live `isnan` check requests strict
compilation on the tested ANGLE/D3D11 path. Unguarded implicit/explicit programs
had sometimes disagreed, including repeated original draws; inspecting all
active GL uniform values and adding warmup did not explain or remove the
differences. Guarded implicit/explicit prototypes agreed across all three
qualities and independent histories. This supports the bounded guard and
sampling change; it does not identify a driver defect or promise bit identity
with the previous unguarded arithmetic.

Final paired measurements used the integrated backend on RTX 5070 Ti,
Chrome 155, native ANGLE/D3D11, DPR 1 and fixed Solar epoch 2451545. Each cell
below is a GPU median from 181 nondisjoint samples. Above/inside/transition use
altitudes 12/6/110 km and pitches 8/0/14 degrees at the same lit cloud edge.
Each pair had identical camera, visible terrain/water counts, renderer texture
and geometry counts, and source generation. Variant order was reversed inside
the layer. The control reverses both this adapter's LOD reads and NaN guard;
the candidate is the actual production shader.

| Viewport / quality / view | Current GPU, previous → production | Full-frame GPU, previous → production |
| --- | --- | --- |
| 1080p / Medium / above | 5.093 → 3.341 ms | 11.459 → 11.368 ms |
| 1080p / Medium / inside | 1.222 → 1.073 ms | 8.619 → 8.527 ms |
| 1080p / Medium / transition | 3.145 → 1.915 ms | 12.999 → 12.539 ms |
| 1080p / High / above | 22.447 → 10.289 ms | 28.460 → 16.502 ms |
| 1080p / High / inside | 4.920 → 4.658 ms | 11.460 → 11.512 ms |
| 1080p / High / transition | 16.813 → 7.778 ms | 25.588 → 15.707 ms |
| 1080p / Low / above | 0.660 → 0.694 ms | 7.959 → 8.158 ms |
| 1440p / Medium / above | 6.882 → 4.199 ms | 14.211 → 11.561 ms |
| 1440p / Medium / inside | 1.698 → 1.650 ms | 11.400 → 11.593 ms |
| 1440p / Medium / transition | 4.497 → 2.744 ms | 14.920 → 13.156 ms |
| 1440p / High / above | 32.894 → 13.606 ms | 41.158 → 22.544 ms |
| 1440p / High / inside | 4.162 → 4.132 ms | 12.268 → 12.250 ms |
| 1440p / High / transition | 24.561 → 11.089 ms | 36.050 → 23.133 ms |
| 1440p / Low / above | 1.043 → 1.043 ms | 11.161 → 10.677 ms |

High above saves 54%/59% in the current pass and 42%/45% across the full GPU
frame at 1080p/1440p. Current and full-frame measurements use separate intervals;
their medians should not be subtracted to attribute other stages. Dense inside
views and the already cheap Low pass show little or no benefit. Low's 1080p
current median rose by 0.034 ms; no Low acceleration is claimed. A guarded
implicit control for High above measured 22.831/33.777 ms, versus
22.447/32.894 ms unguarded, making the small guard cost visible separately from
the LOD benefit. These local timings do not establish performance on other
hardware, and the hardware-dependent threshold is not a CI test.

The permanent `current-ray-intervals` GPU case executes the actual installed
interval gate with hand-derived finite and NaN fixtures, checking direct and
packed outputs. Its NaN fixture failed before the guard and passed afterward.
It covers the gate, not the full density march. A texture characterization test
checks the actual owned volumes' linear/no-mipmap contract. Final paired
screenshots above and inside the layer showed no obvious appearance regression;
no appearance preset was changed for this optimization.

Integrated numerical comparisons retained the NaN guard in both the implicit
control and explicit production path. At 1080p, all seven defined current
channels matched bit for bit for Low/Medium/High above, inside and in transition,
at frames 0/1/63/64/121; original repeats also matched. Independent 128-frame
histories above the layer matched on every quality. The harness updated camera
jitter each frame, used equal initial history and separate accumulation targets,
and found no nonfinite values. Undefined velocity alpha is excluded. This is
parity between guarded paths, not a bitwise comparison to the former shader.

Motion checks used the full engine pipeline, independent fresh effects warmed
for 128 actual cloud frames, and 64-frame sequences above/inside at total camera
rotations of 0, 1.5 and 6 degrees. Resolved RGBA was sampled at 320 x 180;
these are sampled overlay comparisons, not full-resolution motion readbacks.
High matched exactly in all six cases. Medium alpha also matched exactly;
its largest RGB difference was 0.0007324, with maximum per-channel mean absolute
error 0.00002877. Repeated same-shader Medium controls also differed: implicit
above reached 0.0004883 and production inside reached 0.0006104. Thus the full
Medium pipeline was not bit-repeatable in this diagnostic even without changing
sampling. This records the variability before the shadow follow-up below rather
than claiming exact Medium motion parity or assigning it to a specific driver
mechanism.

Lighting, pipeline and lifecycle GPU probes passed 2,541 checks across 71 cases,
all reporting resource release. Seven WebGL warnings occurred only in expected
shader-failure windows; there were no unexpected runtime/WebGL errors.
`vitest run tests` passed 5,692 tests in 587 files (four configured skips).
The production build including TypeScript and project lint with
`eslint . --ignore-pattern 'storage/local/**'` passed. The previously documented
exclusions for unrelated local experiments and DEM tooling still apply.
Independent code and evidence reviews found no actionable defects.
Local ignored evidence is under `tmpscreenshots/cloud-tuning/`: initial
`main-profile-{1080,1440}`, final paired timings and screenshots in
`main-sampling-final-{1080,1440}`, integrated current/history readbacks in
`main-sampling-integrated-parity-1080`, and motion results in
`main-sampling-final-motion` and `main-sampling-medium-motion-repeat`.
Runner logs and the before/after performance acceptance are under
`.superpowers/cloud-tuning/main-sampling-*`. Other-hardware testing remains
deferred.

### Low and Medium shadow stability follow-up (2026-10-24)

Per-frame captures localized the remaining Medium variation to current shadow
draws. Some frames differed across independently recreated effects; resolved
shadow history retained those differences and propagated them into cloud RGB.
Cloud opacity and depth/velocity remained equal. Sparse captures initially saw
only the retained history difference, so the investigation was expanded to all
64 frames before identifying the current pass as the earlier source.

Applying the existing High interval guard to Medium was the only prototype
change. Repeated shadow current/resolve, cloud current and sampled overlay
outputs then matched in both tested views. `SceneCloudBackend` now installs
`adaptSceneCloudShadowNumerics` for every scene quality before packing and
warmup, including effect recreation. Invalid intervals return neutral outputs;
the same live NaN check also selects the strict compiler path described above.
This does not claim bit identity with the former unguarded kernel or identify a
specific driver defect. Quality presets and appearance settings are unchanged.

The permanent ray-interval GPU regression now consumes actual Low, Medium and
High backend sources. Before the change, Low's NaN fixture emitted
`[0, NaN, NaN, 1]` instead of neutral shadow data; after the change all three
qualities passed finite/NaN cases in both direct and packed output paths.

Integrated repeated-sequence checks now cover Low and Medium, above the layer
with a 1.5-degree rotation and inside with a stationary camera. Each view used
four independently recreated effects, 128 actual warm frames and 64 captured
frames. All defined full-resolution shadow current/resolve and cloud current
channels matched bit for bit; the 320 x 180 sampled resolved cloud overlay also
matched, with no nonfinite values. The production sources were used directly,
without injecting a diagnostic guard. This establishes repeatability for these
sequences, not a guarantee for every camera path or driver.

The six earlier Medium motion scenarios were then repeated above/inside at
0/1.5/6-degree rotations. With guarded shadow inputs, the implicit density
control and explicit production current pass matched exactly in all sampled
RGBA frames. This closes the observed Medium discrepancy from the previous
sampling investigation without changing its density or lighting budgets.

Paired cost measurements used RTX 5070 Ti, Chrome 155, native ANGLE/D3D11,
1920 x 1080 at DPR 1, fixed Solar epoch and the same above-layer camera.
Each stage collected 181 nondisjoint GPU samples. The variant order included a
repeated control; camera, visible terrain/water, geometry/texture counts and
source generation matched within each quality.

| Variant, in measurement order | Shadow GPU median | Full-frame GPU median |
| --- | --- | --- |
| Medium, previous unguarded | 0.795 ms | 11.016 ms |
| Medium, guarded production | 0.768 ms | 11.257 ms |
| Medium, unguarded repeat | 0.795 ms | 11.091 ms |
| Low, guarded production | 0.180 ms | 7.982 ms |
| Low, previous unguarded | 0.175 ms | 7.814 ms |
| Low, guarded repeat | 0.180 ms | 7.823 ms |

The guard adds about 0.005 ms to Low's shadow pass in this run. Medium shadow
cost did not increase, while its full-frame median was 0.17–0.24 ms higher in
the guarded sample. Stage/frame medians use separate intervals and do not
isolate a total frame cost by subtraction. This change provides repeatability;
no whole-frame acceleration is claimed. Comparative Low/Medium screenshots
showed no obvious appearance regression.

Lighting, pipeline and lifecycle passed 2,508 GPU checks across 73 cases, with
resource release and no unexpected runtime/WebGL errors. Seven warnings were
inside intentional failure windows. Local ignored reports under
`tmpscreenshots/cloud-tuning/` are `medium-numerics-all-frames` for localization,
`medium-numerics-guarded` for the single-change prototype,
`medium-numerics-integrated` for final stage comparisons,
`medium-numerics-final-motion` for the six Medium scenarios and
`medium-numerics-final-perf` for timing/screenshot pairs. Logs are under
`.superpowers/cloud-tuning/medium-numerics-*`.

Final project verification passed: 5,692 unit tests in 587 files (four configured
skips), production build including TypeScript, and project lint with the same
documented local-tooling exclusion. Independent review found no actionable
code or evidence issues. The task-owned probe server was stopped after testing.

### Optimization follow-up after explicit density sampling (2026-10-24)

The next disposable probe applied the same explicit base-level shape/detail
reads to shadow current, keeping the numerical guard and all quality budgets.
On RTX 5070 Ti, Chrome 155, native ANGLE/D3D11 at 1920 x 1080, DPR 1, above the
same lit cloud edge (12 km, 8-degree pitch), each interval collected 181
nondisjoint GPU samples after settling. Measurement order was original,
explicit LOD, original repeat for each quality:

| Quality | Original shadow median | Explicit LOD | Original repeat |
| --- | --- | --- | --- |
| High | 1.731 ms | 1.730 ms | 1.757 ms |
| Medium | 0.697 ms | 0.697 ms | 0.697 ms |
| Low | 0.170 ms | 0.170 ms | 0.170 ms |

There was no meaningful speedup, including in the separately measured full
frame. The shadow change was rejected before integration or expanded parity
testing. The earlier main-pass improvement does not generalize to shadow
sampling on this device.

The same scene then refreshed High's main-pass sensitivity after commit
`647710d8`. Each interval collected 121 nondisjoint GPU samples. These runs
included image-changing diagnostic controls, which are not implementation
candidates:

| Variant, in measurement order | Current GPU median | Full-frame GPU median |
| --- | --- | --- |
| Production | 9.486 ms | 15.453 ms |
| Disable local sun optical depth (diagnostic only) | 5.138 ms | 11.051 ms |
| Replace multiple scattering with one exponential (diagnostic only) | 8.978 ms | 14.745 ms |
| Disable shadow-map optical-depth tail (diagnostic only) | 8.600 ms | 14.478 ms |
| Cache phase terms outside the march | 9.306 ms | 14.923 ms |
| Skip zero-weather secondary sun samples | 9.500 ms | 15.695 ms |
| Production repeat | 9.269 ms | 15.795 ms |

Caching phase terms did not beat the repeated production current pass, and
skipping clear sun samples did not improve it either. Neither rewrite is
integrated. The local sun march remains the largest measured sensitivity;
these compiler-altering controls are not additive cost estimates and do not
justify removing lighting or reducing its sample budget. Stage and full-frame
medians come from separate intervals, so they should not be subtracted from
one another.

One further candidate skipped the exponential part of the density profile when
its coefficients are zero. Captured scene uniforms had zero `expTerms` and
`exponents`, with linear/constant terms 0.75/0.25 in all four channels. An initial
High run measured 10.096/10.110 ms for production before/after, 9.562 ms for an
unconditional linear-only prototype, and 9.779 ms for a uniform branch checking
zero exponential coefficients. Unconditional specialization needs an explicit
configuration contract before it can be considered for integration.

The generic follow-up retained the original formula as fallback and required
both coefficients and exponents to be zero. A/B/A intervals collected 181
nondisjoint samples each:

| Quality / view | Original current median | Conditional linear path | Original repeat |
| --- | --- | --- | --- |
| High / above | 9.228 ms | 9.100 ms | 9.325 ms |
| High / inside | 2.921 ms | 4.422 ms | 4.338 ms |
| Medium / above | 3.297 ms | 3.275 ms | 3.287 ms |
| Low / above | 0.692 ms | 0.691 ms | 0.692 ms |

The conditional path matched every defined current output channel bit-for-bit
at frames 0/1/63/64/121 for Low/Medium/High above, inside and at the transition,
and the final resolved outputs after 128 frames above the layer for all three
qualities. Intermediate resolved frames were not compared. Same-shader repeat
controls also matched, with no nonfinite values. Its benefit was small and
concentrated in High above the layer; the High inside timing was not repeatable,
despite equal resource counts. This branch is also left out of production.
This motivated the specialization investigated below, with its configuration
contract and fresh parity/performance checks established before integration.
No additional shader change was shipped by this exploratory follow-up.

Local ignored evidence: `tmpscreenshots/cloud-tuning/shadow-density-prototype/`,
`main-cost-after-density/`, `main-linear-profile/` and `main-profile-followup/`,
with runner logs under `.superpowers/cloud-tuning/`. Other-hardware validation
remains deferred.

### Compile-time specialization of linear density profiles (2026-10-24)

The scene appearance binding already supports exactly one authored layer. A
disposable rewrite of weather/media density into scalar arithmetic did not beat
the smaller linear-profile specialization, so the broader rewrite was rejected.
The integrated `sceneCloudDensityProfile` checks all four packed layer profiles
once during effect creation. Only when every `expTerm` and `exponent` is zero
does it omit the exponential summand from `getLayerDensity`. Linear and constant
coefficients remain uniforms; any nonlinear profile keeps the full upstream
formula. The owned profiles are fixed for the effect's lifetime, and effect
recreation repeats this choice before packed output preparation and warmup.
There is no per-sample branch or hardcoded density ramp in the shader.

The change affects scene current shaders, including the physical giant path.
Shadow and lab shaders, authored profiles, sample budgets, quality scales,
texture allocations, draw counts and history filtering are unchanged.

The permanent `linear-density-profile` GPU case executes the installed function
against literal expected values and counts its exponential evaluations. It
failed on the original formula's unnecessary evaluation, then passed with the
specialization. Additional cases execute the emitted fallback with a nonzero
term alone, exponent alone and a nonlinear last channel, protecting the check
across all four profiles.

Integrated comparisons used RTX 5070 Ti, Chrome 155, native ANGLE/D3D11 at
1920 x 1080, DPR 1, fixed Solar epoch and the same lit cloud edge. Each High
interval collected exactly 512 nondisjoint GPU samples; Medium/Low collected
256. All 64 noise phases occurred equally often. The table reports mean
current-pass time, with the original measured before and after production:

| Quality / view | Original before / after | Specialized production |
| --- | --- | --- |
| High / above | 9.460 / 9.422 ms | 8.895 ms |
| High / inside | 3.820 / 3.539 ms | 3.498 ms |
| Medium / above | 3.336 / 3.330 ms | 3.233 ms |
| Low / above | 0.695 / 0.694 ms | 0.678 ms |

Above the layer, this saves about 6% of High current time, 3% of Medium and 2%
of Low on the tested device. The separately measured High full-frame mean
fell from 15.540/15.561 ms to 15.115 ms (about 3%). Medium full-frame controls
varied noticeably, so its stage saving is not a claim of equal whole-frame
acceleration. Texture/geometry counts, terrain/water population and source
generation matched within each quality. Comparative High screenshots showed
no obvious visual regression.

High inside-layer timing remained variable, including original-to-original
repeats: an earlier balanced run measured original 3.825/3.690 ms and prototype
3.811 ms. Shorter 181-sample medians had misleadingly suggested a large
regression. Equal noise-phase counts and mean timings removed that conclusion;
they do not establish noise phase as the sole cause of variability or justify
a specific inside-layer speedup claim.

The integrated shader matched all seven defined current channels bit-for-bit
at frames 0/1/63/64/121 for Low/Medium/High above, inside and at the transition.
Same-source repeat controls matched too. The final resolved output after 128
frames above the layer matched for each quality; intermediate resolved frames
were not compared in this static check. No nonfinite values were found.

Motion comparisons recreated independent original/production effects, warmed
128 frames, then captured 64 frames of a six-degree camera turn above and inside
the layer at Medium and High. Every RGBA value sampled into the 320 x 180
overlay target matched in all four scenarios, with no nonfinite values.

One fresh-browser High activation per variant at 1280 x 800 measured first
main-cloud GPU work at 1.931/1.662 ms (original/production). The interval from
first hidden cloud GPU submission to visible contribution was 26.5/24.7 ms,
and the gap before the first visible frame was 11.4/9.8 ms. These individual
trials do not establish a startup speedup. The total instrumented interval
was longer in production (original 6.934 seconds, production 10.374 seconds to visible contribution),
with most additional delay before backend creation, including source
preparation at 3.330 versus 6.112 seconds.

Lighting, pipeline and lifecycle passed 2,507 GPU checks across 74 cases, all
reporting resource release. Seven WebGL warnings occurred inside intentional
failure windows; no unexpected runtime/WebGL errors were reported. Independent
code review found no actionable issues.

Final project verification passed: 5,692 unit tests in 587 files (four configured
skips), production build including TypeScript, and project lint using the same
documented local-tooling exclusion. The task-owned probe server was stopped.

Local ignored evidence under `tmpscreenshots/cloud-tuning/`:
`single-layer-prototype/`, `linear-profile-prototype/`, `linear-profile-cycles/`,
`linear-profile-integrated/`, `linear-profile-motion/` and
`linear-profile-cold-{baseline,integrated}/`. Runner and validation logs use
the `linear-profile-*` prefix under `.superpowers/cloud-tuning/`.
Other-hardware validation remains deferred.

## Night-side solar sampling (2026-10-24)

The terrestrial reference light mixes a smooth sunrise ramp with
`max(muS, 0)`. Both direct terms are exactly zero at `muS <= -0.08`;
ambient radiance can still be nonzero. The source now uses the existing
zero-budget exit for its local sun march and skips the complementary BSM
lookup in that region. Primary density, ambient, opacity, resolve and shadow-map
generation retain their existing paths. This optimization does not infer
darkness from eclipse visibility and does not change physical giant/lab lighting.

The ramp start is shared with the lighting formula. Eligibility uses
`muS > min(sceneCloudSunRampStart, 0)`, so both direct-light terms must be
zero before work is omitted. Lit and twilight samples retain the configured
1/2/4 local samples and the original BSM partition. The local integrator itself
is unchanged.

The permanent `scene-reference-sun-shadow-culling` GPU case executes the
installed solar call block and march against an analytic medium. It checks
actual density/BSM sample counts, optical depth and tail offset at both sides
of the twilight boundary, all three budgets, and with/without a BSM layer.
It also executes the shared light split to check exact zero direct light and
preserved ambient. Before implementation, a night fixture produced optical
depth 2 with one local and one BSM sample; it failed the expected zero-work
contract. The integrated lighting probe then passed 1,958 checks in 43 cases.

The earlier attempt to batch independent weather reads in the solar ray was
rejected. On High above the layer, groups of two/four increased mean current
time to 9.497/9.818 ms versus original repeats of 8.905/8.878 ms. No batching
was incorporated into the production shader.

The integrated shader matched all seven defined current channels bit-for-bit
at frames 0/1/63/64/121 for Low/Medium/High, day/twilight/night, and views above,
inside and at the transition (27 combinations). Same-source repeats matched.
The final resolved output after 128 frames above the layer matched in all nine
quality/lighting combinations; this static check does not compare intermediate
resolved frames. No nonfinite values were found.

Motion checks recreated independent original/production effects, warmed 128
frames, and captured 64 frames of a six-degree camera turn into a 320 x 180
floating-point overlay target. All sampled RGBA values matched for Medium/High
above and inside on the day/night sides, plus both qualities above at twilight
(ten sequences). Cloud coverage remained nonzero in every case.

Final timing used RTX 5070 Ti, Chrome 155, native ANGLE/D3D11, 1920 x 1080,
DPR 1 and a fixed Solar epoch. Each interval collected exactly 512 nondisjoint
GPU samples on High, or 256 on Medium/Low, with all 64 noise phases equally
represented. Original controls bracketed each production measurement. These
are mean times in milliseconds; current and full-frame intervals were measured
separately and are not additive:

| Quality / light / view | Original current before / after | Production current | Original frame before / after | Production frame |
| --- | --- | --- | --- | --- |
| Low / day / above | 0.667 / 0.667 | 0.664 | 7.487 / 7.365 | 7.343 |
| Low / night / above | 0.664 / 0.667 | 0.440 | 7.210 / 7.286 | 7.124 |
| Medium / day / above | 3.244 / 3.240 | 3.237 | 10.264 / 10.263 | 10.433 |
| Medium / night / above | 3.120 / 3.123 | 1.919 | 10.265 / 10.049 | 8.828 |
| High / day / above | 8.900 / 8.948 | 9.211 | 15.227 / 15.192 | 15.245 |
| High / day / inside | 4.159 / 4.109 | 4.201 | 10.852 / 10.736 | 10.578 |
| High / night / above | 8.364 / 8.336 | 5.723 | 12.430 / 12.465 | 10.861 |
| High / night / inside | 4.820 / 4.828 | 1.805 | 10.776 / 10.910 | 8.279 |
| High / twilight / above | 8.295 / 8.303 | 6.058 | 12.809 / 12.823 | 10.545 |

Night current time above the layer fell about 34%/39%/32% at Low/Medium/High.
The separately measured High night frame fell about 13% above and 24% inside;
inside current time fell about 63%. The twilight view is centered at
`muS = -0.08349`, close to the cutoff, so its gain includes visible cloud
points with exactly zero direct light. Samples with a nonzero twilight ramp
retain their original shadow work.

There is a daytime tradeoff: High current time above increased about 3.2%,
with full-frame mean within 0.4% of both controls. Low/Medium daytime current
time stayed close to the original, but Medium full-frame mean increased about
1.7% in this run. This is a conditional night-side optimization, not a general
daytime acceleration. Earlier prototype full-frame gains were larger; the
table reports the final integrated measurements. Camera, viewport, cloud source
generation, terrain/water population and GPU texture/geometry counts matched
within every original/production/original group. High daytime screenshots showed
no obvious visual regression; exact cloud comparisons are described above.

The full-frame gain is a mean-time claim: High above at night had p95
13.385 ms in production versus 12.898/12.980 ms in the original controls.
This run does not establish an improvement in every frame-time percentile.

Final lighting, pipeline, receiver and lifecycle probes passed 2,993 GPU checks
across 94 cases, all reporting resource release. Seven WebGL warnings belonged
to intentional failure windows; no unexpected runtime/WebGL errors were reported.
Project verification passed 5,692 tests in 587 files (four configured skips),
production build including TypeScript, and lint with the documented local-tooling
exclusion. Independent code and evidence review found no actionable issues.
The task-owned probe server was stopped. Other-hardware validation remains deferred.

Local ignored evidence: `tmpscreenshots/cloud-tuning/sun-density-batches/`,
`sun-night-prototype/`, `sun-night-budget/`, `sun-night-parity/`,
`sun-culling-integrated/` and `sun-culling-timing/`. Runners and validation logs
are under `.superpowers/cloud-tuning/`, using the same prefixes.

### Frame-tail investigation after master integration (2026-10-24)

After integrating the audit fixes from master, a fresh High/1080p comparison
repeated the same day/night cloud-edge poses on RTX 5070 Ti and Chrome 155,
native ANGLE/D3D11. Each original/production/original group used 512 current-pass
samples and 1,024 whole-frame samples with balanced 64-phase coverage. Camera,
viewport, source generation, terrain/water and GPU resource counts matched
within each group. Other hardware remains untested.

The diagnostic records elapsed CPU-side `Engine.renderFrame` call time,
including command submission and any waits, and intervals between successive
frame-call starts. The latter are browser scheduling measurements, not display
presentation timestamps. CPU stage intervals can overlap and are not additive.

| View / variant | Current GPU mean | Whole-frame GPU p95 | CPU call p95 | Frame-start interval p95 |
| --- | --- | --- | --- | --- |
| Day / original | 8.045 ms | 14.457 ms | 13.7 ms | 14.9 ms |
| Day / production | 8.085 ms | 14.464 ms | 12.2 ms | 14.9 ms |
| Day / original repeat | 7.998 ms | 14.375 ms | 11.8 ms | 14.6 ms |
| Night / original | 7.450 ms | 11.996 ms | 12.7 ms | 13.2 ms |
| Night / production | 5.263 ms | 12.713 ms | 12.6 ms | 12.9 ms |
| Night / original repeat | 7.426 ms | 11.950 ms | 12.5 ms | 12.9 ms |

The earlier approximately 3% daytime current-pass cost did not recur at that
size in this run: production was 0.5–1.1% above the two controls. Night current
time remained about 29% lower. Its whole-frame GPU p95 increased, but the
frame-start p95 matched the repeated original control. In the night production
interval, CPU-call/GPU-interval correlation was 0.888, versus 0.138/0.064 for
the controls. This points to investigating CPU submission and scheduling before
attributing the full-frame tail to slower cloud GPU work; it does not prove
the absence of presentation stalls.

A separate same-shader experiment moved the GPU query from the whole frame to
`Postprocessing.render`, then restored the original boundary. With 1,024 samples
per interval, GPU p95 was 13.080/12.539/13.955 ms, while CPU-call p95 also varied
(13.0/12.5/14.7 ms). Changing the query boundary did not isolate the cause.
Mean elapsed scene-update calls were 3.26–3.47 ms and postprocessing calls
6.32–6.62 ms; nested stages are included in these values. Further CPU profiling
is needed before selecting a specific implementation change.

No additional cloud shader rewrite resulted from this investigation. Local
ignored evidence is in `tmpscreenshots/cloud-tuning/frame-tail-merged/` and
`frame-tail-scope/`; runner logs use those prefixes under
`.superpowers/cloud-tuning/`.

### Avoiding healthy-frame retry signatures (2026-10-24)

Finer CPU intervals and a separate Chrome sampling profile identified an
unconditional retry-boundary calculation in `SceneCloudRuntime.beginFrame`.
The boundary serializes receiver program signatures, including shader sources,
even when `CloudCompilationFailures.retry` immediately returns because no
failure exists. In the High/night diagnostic, `beginFrame` averaged 1.717 ms;
the separate 1,024-frame CPU profile attributed about 1,735 ms inclusively to
`retryBoundary` out of 9,345 ms recorded. These are separate measurements,
and the sampling profiler itself adds overhead.

The runtime now checks for a latched compilation failure before constructing
the retry boundary and live receiver list. Failure recovery still examines the
current layout and context generation. Normal preparation continues to check
material changes independently. A regression test first observed four program
key reads across four healthy frames, then zero with the guard; existing
owned-program and context recovery tests also pass.

The matched comparison uses the exact original `beginFrame` from `472c12a6`
and the guarded implementation on the same runtime, in original/production/
original order. All other code, including night solar-shadow culling, is the
same. RTX 5070 Ti, Chrome 155 native ANGLE/D3D11, 1920×1080/DPR 1; each interval
has 1,024 non-disjoint GPU samples with balanced 64-phase coverage. Camera,
resources, terrain/water counts and source generation match within each group.
Values below follow that original/production/original order, in milliseconds.

| Quality / view | CPU call mean | Whole-frame GPU mean | Frame-start interval p95 |
| --- | --- | --- | --- |
| High / day | 10.502 / 8.816 / 10.273 | 15.172 / 15.296 / 15.345 | 16.4 / 16.3 / 16.4 |
| High / night | 10.673 / 8.893 / 10.873 | 10.688 / 8.988 / 10.845 | 13.7 / 11.1 / 14.8 |
| Medium / day | 10.566 / 8.788 / 10.422 | 10.436 / 8.932 / 10.325 | 13.8 / 11.8 / 13.4 |
| Medium / night | 10.609 / 8.783 / 10.514 | 8.456 / 8.580 / 8.384 | 13.5 / 11.0 / 12.9 |
| Low / day | 10.511 / 8.570 / 10.618 | 7.423 / 7.767 / 7.505 | 14.4 / 11.0 / 14.2 |
| Low / night | 10.648 / 8.764 / 10.859 | 6.976 / 6.947 / 6.959 | 13.3 / 11.2 / 14.7 |

`beginFrame` mean fell from 1.81–1.92 ms to 0.107–0.122 ms. Whole-frame CPU
call mean was 15.1–18.9% lower than the average of the two controls. High/day
frame-start timing remained essentially unchanged with its longer GPU work.
These CPU elapsed calls include submission/waits, and frame-start intervals
are not display presentation timestamps. GPU interval changes do not represent
a cloud shader speedup; this change only removes CPU preparation work.

Six independent motion comparisons cover all three qualities, day and night:
128 warmup frames followed by 64 frames of a 6° camera turn, with a fresh cloud
history for each variant. The resolved cloud buffer, sampled at 320×180 from
the 1080p render, matched exactly in all four floating-point RGBA channels.
Other hardware remains deferred. Repeated near-material synchronization is
the next measured CPU candidate; it is unchanged here.

Validation: TypeScript and production build passed; the full local Vitest run
passed 5,842 tests with four skipped across 594 files (including two ignored
local audit fixtures). GPU lifecycle passed 147 checks/14 cases and pipeline
706 checks/18 cases, with resources released and only six expected WebGL messages
from deliberate shader failures. ESLint passed with `storage/local/**`
excluded; bare `npm run lint` reports 28 existing `no-explicit-any` errors in
ignored `storage/local/textures/dem-rebuild-2026-10-21/tooling/` scripts.

Local ignored evidence: `tmpscreenshots/cloud-tuning/cpu-prep-baseline/`
(stage intervals and `night.cpuprofile`) and `cpu-retry-integrated/`
(`paired.json`, `parity.json`); runners and logs are under
`.superpowers/cloud-tuning/` with the same prefixes.

### Acquiring endpoint materials and owners together (2026-10-24)

Each selected receiver previously synchronized its near material four times
per active frame: once for preparation and three times while separately
building bindings and draw-attribution owners. `getEndpointMaterials` now
returns both maps from one acquisition. Preparation and acquisition immediately
before the near draw remain separate, so live owner changes after preparation
are still observed. No material state is cached across frames.

The native pipeline regression counts actual `ShaderMaterial.copy` calls.
It first failed with four copies instead of two, then passed with two for the
Earth sphere, terrain/water receivers and Jupiter at the eligible blend
weights. Runtime checks cover current-output ownership, live uniforms, defines
and opacity after preparation, stale plans and shader-failure recovery.

These measurements compare the previous material path **with the healthy-frame
retry guard already enabled** against the combined acquisition. High was run
in one fresh browser, Medium/Low in another; each original/production/original
group shares its runtime, pose, resource counts and source generation. All
18 intervals contain 1,024 valid GPU samples balanced across 64 phases.
Environment: RTX 5070 Ti, Chrome 155 native ANGLE/D3D11, 1920×1080/DPR 1.
Values are milliseconds in original/production/original order.

| Quality / view | CPU call mean | Cloud composition CPU mean | Frame-start interval p95 |
| --- | --- | --- | --- |
| High / day | 8.586 / 8.063 / 8.808 | 3.571 / 3.052 / 3.707 | 16.2 / 16.4 / 16.4 |
| High / night | 8.922 / 8.214 / 8.824 | 4.054 / 3.323 / 4.020 | 11.4 / 10.7 / 10.8 |
| Medium / day | 9.091 / 8.043 / 8.617 | 3.996 / 3.282 / 3.800 | 12.2 / 10.2 / 11.1 |
| Medium / night | 8.959 / 8.260 / 8.973 | 4.097 / 3.493 / 4.098 | 11.5 / 10.3 / 11.8 |
| Low / day | 9.140 / 8.791 / 9.305 | 4.074 / 3.541 / 4.088 | 11.7 / 11.3 / 12.8 |
| Low / night | 9.184 / 8.280 / 8.873 | 4.111 / 3.442 / 3.986 | 12.4 / 10.9 / 11.6 |

Relative to the average of both controls, CPU call mean fell another
4.7–9.2%; cloud composition CPU mean fell 13.2–17.7%. High/day remains GPU
limited. CPU elapsed includes command submission/waits, stage intervals are
nested, and frame-start intervals do not measure display presentation.
Cloud shaders and ray-marching budgets are unchanged.

Full near-endpoint comparison is **not bit-exact**. Independently reset motion
sequences also differed when comparing an implementation with itself; one
initial same-version control was substantially non-equivalent, with no proven
cause. A narrower replay therefore holds actual cloud overlay/shadow textures,
frame serial and wave time fixed while rendering original/production/original
endpoints at each of 64 poses in a 6° turn. It samples the complete near HDR
endpoint, including surface and water, at 320×180 from the 1080p render.

The stated diagnostic limit was one RGBA16F step per changed channel and
0.01% changed channels. Daytime replay passed at all three qualities (3–39
changed channel values out of 14,745,600; maximum 0.000244141). Night replay
failed that limit for both production and unchanged controls: production had
16,468–17,112 changed values, maximum 0.0000152588 and two half-float steps;
controls had 15,899–23,732, maximum up to 0.000038147 and twelve steps.
Those failures remain recorded. This comparison is inconclusive about strict
pixel parity and does not prove identical independent temporal histories.

TypeScript/build, 5,843 local unit tests (four skipped, 594 files including the
two existing ignored audit fixtures) and ESLint excluding the known local
`storage/local/**` scripts passed. The native pipeline passed 665 checks across
19 cases, including the new copy budget and existing failure recovery.
Lifecycle also passed 147 checks/14 cases. Both GPU probes released their
resources; six expected WebGL messages came from deliberate shader failures.

Ignored evidence is under `tmpscreenshots/cloud-tuning/material-sync-final/`
(High) and `material-sync-remaining/` (Medium/Low), with `paired.json`,
`parity.json` and `summary.json`. Earlier independent-history controls and
strict replay attempts remain in `material-sync-integrated/`,
`material-parity-controls/` and `material-sync-replay/`. Runners and validation
logs are under `.superpowers/cloud-tuning/` with `material-sync` prefixes.

## Orbit calculation CPU followup (2026-10-24)

After committing the two cloud preparation changes as `609ffca1`, a fresh
High/night profile identified orbital updates as a remaining shared scene
cost. `SceneManager.update` averaged 2.867 ms per frame; a separate 1,024-frame
CPU sample attributed 1,717 ms inclusive to `KeplerianModel.getStateByEpoch`
over an 8,822 ms recording. Relation getters rebuild models on every access,
including repeated accesses inside the anomaly solver.

`KeplerianModel` now reuses values within each calculation: eccentricity in
the iterative solver, related physical models when computing `mu`, the
explicit period, and repeated state parameters. Position and velocity share
one orbital quaternion. There is no cache across calls; replacing an orbit,
mass or parent is still reflected immediately, including at the same epoch.
The solver equations, iteration limit, tolerance and public API are unchanged.
Regression tests use actual Actor relations: the high-eccentricity example
previously read its orbit 19 times in one solve and now reads it once.

The comparison restores the original four method/property descriptors from
`609ffca1` or installs the production descriptors on the same runtime.
Both variants retain the committed cloud optimizations. Each of the six
original/production/original groups has matching camera, viewport, quality,
resource counts and source generation; all 18 intervals have 1,024 valid,
non-disjoint GPU samples balanced across 64 phases. Environment: RTX 5070 Ti,
Chrome 155 native ANGLE/D3D11, 1920×1080/DPR 1. Values below are milliseconds
in original/production/original order.

| Quality / view | CPU call mean | Scene update CPU mean | Frame-start interval p95 |
| --- | --- | --- | --- |
| High / day | 7.082 / 6.002 / 6.908 | 2.922 / 1.893 / 2.875 | 15.0 / 15.1 / 15.0 |
| High / night | 7.070 / 6.006 / 7.006 | 2.904 / 1.875 / 2.876 | 8.9 / 8.8 / 8.8 |
| Medium / day | 7.184 / 5.907 / 6.962 | 2.960 / 1.873 / 2.884 | 8.8 / 8.0 / 8.2 |
| Medium / night | 7.037 / 6.105 / 7.054 | 2.802 / 1.833 / 2.825 | 8.1 / 7.2 / 8.3 |
| Low / day | 6.961 / 5.953 / 6.889 | 2.845 / 1.859 / 2.813 | 8.2 / 7.6 / 7.9 |
| Low / night | 6.978 / 6.037 / 7.033 | 2.801 / 1.830 / 2.807 | 7.9 / 7.1 / 8.3 |

Relative to the average of the controls, CPU call mean fell 13.3–16.5% and
scene update mean fell 34.3–35.9%, releasing about 1 ms per frame. High/day
remains GPU limited. CPU elapsed includes command submission/waits, stages
are nested, and frame-start intervals are not display presentation times.
GPU means varied by −2.8% to +1.3% relative to controls; no shader speedup is
claimed. This is a shared scene improvement measured with clouds active.

Numeric comparison covered 159 shipped actors plus 16 synthetic elliptic and
hyperbolic variants at 65 epochs: 11,375 states and 91,000 scalar comparisons
of position, velocity, `mu` and mean motion, with zero `Object.is` differences.
The existing undefined mean motion (`NaN`) of roots without an orbit is
preserved on both paths. Independent unit checks cover rotated positions and
velocities, live data replacement, explicit periods and missing masses.
This comparison validates orbital outputs; it does not resolve the earlier
night near-endpoint pixel comparison limitation.

TypeScript/build and 5,856 local unit tests passed (four skipped, 595 files,
including the two existing ignored audit fixtures). ESLint passed with the
same exclusion for known errors in local `storage/local/**` scripts.
The browser comparison completed without unexpected runtime/WebGL errors.
Independent code and evidence reviews found no actionable issues.

Ignored evidence is in `tmpscreenshots/cloud-tuning/cpu-after-preparation/`
and `orbital-preparation-integrated/` (`paired.json`, `parity.json`,
`summary.json`). Runners and validation logs use `orbital` prefixes under
`.superpowers/cloud-tuning/`.

## Single-relation lookup CPU followup (2026-10-24)

The profile after the orbital change still showed substantial relation lookup
work: `hasMany` accounted for 517 ms inclusive over 1,024 sampled frames.
`hasOne` delegated to `hasMany().first()`, scanning the complete related table
and allocating a collection on every access. Multiple matches also constructed
models that the caller never used.

`Model.hasOne` now finds and constructs the first matching record directly.
It preserves strict key comparison, custom owner/primary keys, absent-owner
handling and fresh reads on every call. `hasMany` is unchanged. Twelve new
tests cover early stopping and model construction as well as key semantics,
missing records, replacement, deletion and addition of data.

The comparison switches only `Model.prototype.hasOne` between the exact
`609ffca1` implementation and the new method; both paths retain the previous
orbital optimization. Six original/production/original groups have matching
camera, viewport, quality, resource counts and source generation. All 18
intervals contain 1,024 valid non-disjoint samples balanced across 64 phases.
Environment: RTX 5070 Ti, Chrome 155 native ANGLE/D3D11, 1920×1080/DPR 1.
Values are milliseconds in original/production/original order.

| Quality / view | CPU call mean | Scene update CPU mean | Frame-start interval p95 |
| --- | --- | --- | --- |
| High / day | 7.000 / 6.179 / 6.899 | 2.455 / 1.503 / 2.427 | 16.0 / 16.0 / 15.9 |
| High / night | 7.068 / 5.999 / 6.947 | 2.343 / 1.389 / 2.315 | 10.0 / 9.1 / 9.5 |
| Medium / day | 6.858 / 5.895 / 7.011 | 2.213 / 1.397 / 2.295 | 8.6 / 8.2 / 9.5 |
| Medium / night | 7.116 / 6.363 / 7.146 | 2.113 / 1.291 / 2.145 | 8.6 / 8.2 / 9.0 |
| Low / day | 6.938 / 6.096 / 7.123 | 2.156 / 1.284 / 2.228 | 8.9 / 8.1 / 9.3 |
| Low / night | 7.063 / 6.377 / 7.100 | 2.162 / 1.311 / 2.158 | 8.8 / 8.5 / 9.0 |

Relative to the average of both controls, CPU call mean fell another
9.9–15.0%; scene update mean fell 38.0–41.4%. This releases roughly 0.9 ms of
scene work per frame in these views. High/day remains GPU limited. CPU elapsed
includes submission/waits, stages are nested, and frame-start intervals do not
measure display presentation. Whole-frame GPU means changed by −4.8% to +0.1%;
this is not a shader optimization. Compare variants within each group, rather
than absolute timings from different profiling sessions.

All five single relations for each of 159 shipped actors matched (795 relation
results). Position, velocity and orientation at 65 epochs also matched exactly:
10,335 states, 103,350 finite scalar values, zero `Object.is` differences.
These checks validate the returned data and motion; they make no new claim
about full near-endpoint pixel parity. The native browser run completed without
unexpected runtime/WebGL errors.

TypeScript/build and 5,868 local unit tests passed (four skipped, 596 files,
including the two existing ignored audit fixtures). ESLint passed with the
same exclusion for known errors in local `storage/local/**` scripts.
Independent code and evidence reviews found no actionable issues.

Ignored evidence is under `tmpscreenshots/cloud-tuning/cpu-after-orbits/`
and `relation-lookup-integrated/` (`paired.json`, `parity.json`, `summary.json`).
The runner is `.superpowers/cloud-tuning/relation-lookup-run.mjs`; its summary
uses the existing `summarize-orbital-preparation.mjs` validator. Validation logs
use `relation` prefixes in the same directory.

## Stationary weather evolution (2026-10-24)

The scene backend creates a private effect with zero local weather offset and
velocity. The upstream density sampler still normalizes its planetary position
and calculates radial evolution from that zero offset at every primary/solar
sample. `sceneCloudStationaryWeather` selects a zero evolution vector at effect
creation when both vectors are zero. Nonzero components retain the original
formula, including an initially zero offset with nonzero velocity. The owned
effect keeps these parameters for its lifetime; adding runtime weather motion
requires recreating the specialized effect. Generic appearance bindings and lab
effects are not specialized. Density textures, their offsets, layer profiles,
quality/sample budgets, lighting, shadow generation and temporal resolve retain
their existing behavior.

This is a small improvement inside the layer, not a solution to the remaining
High daytime cost above it. A fresh prototype A/B/A run with 1,024 balanced
current samples measured 2.721 / 2.616 / 2.735 ms inside: a 4.1% reduction
against the mean controls. Its separate 512-sample whole-frame intervals were
8.345 / 8.253 / 8.369 ms, a 1.2% reduction. The initial shorter run's full-frame
controls varied substantially; it is not used to claim a larger gain.

Final integrated measurements used RTX 5070 Ti, Chrome 155, native ANGLE/D3D11,
1920 x 1080, DPR 1 and Solar epoch 2451545. The control restores only the original
weather evolution formula. Each interval contains 512 nondisjoint GPU samples
on High or 256 on Medium/Low, equally covering all 64 noise phases. Controls
bracket production; camera, quality, visible terrain/water, texture/geometry
counts and source generation match within every group. Current and full-frame
intervals are measured separately and are not additive. Values are GPU means:

| Quality / view | Current original / production / original | Full frame original / production / original |
| --- | --- | --- |
| High / above | 8.363 / 8.313 / 8.376 ms | 14.270 / 14.178 / 14.373 ms |
| High / inside | 2.750 / 2.633 / 2.714 ms | 8.241 / 8.076 / 8.252 ms |
| Medium / above | 2.824 / 2.771 / 2.769 ms | 7.509 / 7.463 / 7.484 ms |
| Low / above | 0.673 / 0.672 / 0.673 ms | 6.876 / 6.856 / 6.874 ms |

The integrated High inside pass improves 3.6%, and its whole GPU interval 2.1%.
The other views show small or negligible changes; no general acceleration of
High above, Medium or Low is claimed. Other-hardware validation remains deferred.

All seven defined current channels matched bit for bit at frames 0/1/63/64/121
for Low/Medium/High, day/night, and above/inside/transition views (18 combinations).
Same-source repeats also matched, with no nonfinite values. Independent
128-frame histories above the layer matched at their final resolved output
in all six quality/lighting combinations. Moving-camera checks used independent
effects, 128 warmup frames and 64 captures of a six-degree turn at 320 x 180,
sampled from the 1080p overlay. High above and inside matched all sampled RGBA
values with nonzero cloud coverage. This is not full-resolution motion parity.

The permanent `stationary-weather-evolution` GPU case executes the installed
evolution block at Earth/Jupiter radii and counts normalization calls. Before
the adapter it failed with one call; afterward it verifies zero evolution and
zero calls. Nonzero X/Y offset and velocity fixtures execute the original
formula, including evolution after an initially zero offset begins moving.
Lighting, pipeline and lifecycle probes passed 2,845 checks across 77 cases,
all reporting resources released, with no unexpected runtime/WebGL errors.
The local unit suite passed 5,868 tests (four configured skips) in 596 files,
including the two existing ignored audit fixtures. TypeScript/production build
and ESLint passed with the existing `storage/local/**` tooling exclusion.
Independent code/evidence review found no actionable issues.

Two other daylight candidates were discarded: sharing the local solar/BSM
top-sphere distance measured 9.105 / 9.135 / 9.127 ms above the layer, and a
single-layer ambient-height specialization measured 9.035 / 8.991 / 9.115 ms.
Neither established a useful improvement over its bracketing controls, so
neither enters the production shader.

Ignored evidence: `tmpscreenshots/cloud-tuning/day-gpu-{stationary,shared-top,ambient}/`,
`day-gpu-stationary-confirm/` and `stationary-weather-integrated/` (timings,
current/history comparisons, motion captures, screenshots and validated summary).
The runners and summary validator use `day-gpu-*` / `stationary-weather-*`
under `.superpowers/cloud-tuning/`.

## Avoiding detail sampling in empty coarse density (2026-10-24)

The main current pass still sampled the erosion volume after coarse shape
sampling had reduced all four density channels to zero. Normalized R8 detail
and validated erosion strengths in [0, 1] cannot add density to that sample.
`sceneCloudDensitySampling` now keeps the existing distance/jitter LOD condition
and also requires a nonzero coarse density channel before sampling detail.
It uses exact zero, with no new threshold for faint edges. The later density
profile, normalization and coefficient arithmetic keep their original order.
Ray positions, integration budgets, texture data/filtering, lighting, resolve
and shadow generation are unchanged. This applies to the private scene current
shader, including its primary and solar density samples; shared lab shaders
are unaffected.

The permanent `empty-density-detail-sampling` GPU case executes the installed
branch with an instrumented normalized texture lookup and the real debug sample
counter. It covers texture/erosion-strength endpoints, each contributing channel,
positive density of 1e-8, and both sides of the distance/jitter LOD boundary.
It failed before implementation because an empty sample still performed one
lookup. Afterward empty samples perform none, while positive samples retain
their expected erosion. The texture characterization test also pins RedFormat
and UnsignedByteType for the owned normalized volumes.

Final 1080p measurement uses RTX 5070 Ti, Chrome 155, native ANGLE/D3D11, DPR 1
and Solar epoch 2451545. The control removes only this new density condition,
retaining the preceding stationary-weather optimization. Each interval has
512 nondisjoint GPU samples on High, or 256 on Medium/Low, with all 64 noise
phases equally represented. Original controls bracket production. Current
and full-frame intervals are measured separately; their means are not additive.

| Quality / view | Current original / production / original | Full frame original / production / original |
| --- | --- | --- |
| High / above | 9.069 / 8.182 / 9.008 ms | 15.246 / 14.411 / 15.259 ms |
| High / inside | 2.725 / 2.626 / 2.610 ms | 8.242 / 8.270 / 8.268 ms |
| Medium / above | 2.692 / 2.506 / 2.694 ms | 7.392 / 7.163 / 7.405 ms |
| Low / above | 0.673 / 0.674 / 0.675 ms | 6.851 / 6.840 / 6.834 ms |

High above improves about 9.5% in the current pass and 5.5% over the whole GPU
interval. Medium above improves about 6.9% / 3.2%. No consistent High-inside
gain is claimed; its current-pass control spread is larger than the production
change. Low already disables detail and shows no material change. An earlier
independent prototype above measured 8.993 / 8.139 / 8.995 ms for current and
14.832 / 13.894 / 14.797 ms for the full GPU interval, supporting the gain.

At 1080p, all seven defined current channels matched bit for bit at frames
0/1/63/64/121 for Low/Medium/High, day/night, and above/inside/transition views
(18 combinations). Same-source repeats matched, with no nonfinite values.
Independent 128-frame histories matched at their final resolved output above
the layer for all six quality/lighting combinations. High moving-camera
comparisons above and inside also matched: independent effects, 128 warmup
frames, then 64 captures of a six-degree turn into a 320 x 180 floating-point
target sampled from the 1080p overlay. This is not full-resolution motion parity.

The same native GPU/backend at 2560 x 1440, DPR 1, used 512 samples per interval
on High. Above the layer, current measured 12.690 / 10.777 / 12.732 ms, and the
whole GPU frame 21.113 / 19.285 / 21.289 ms: about 15.2% / 9.0% reductions.
Inside changes were small (about 1.2% / 0.8%). All timing groups retained camera,
quality, terrain/water counts, texture/geometry counts and source generation;
effective cloud weight was one and all 64 phases were equally represented.

At 1440p, the five current-frame comparisons and repeats matched above and
inside; the final 128-frame history above also matched. The initial inside
history comparison failed strict equality on two color-channel values, each
differing by 0.0001220703125 (one half-float step at those values), with exact
opacity and no nonfinite values. A fresh inside run compared all 128 current
frames and independent original/production/original 128-frame histories; all
matched exactly. The first discrepancy remains in the evidence, its cause is
unresolved, and complete bit-for-bit 1440p equivalence is not claimed. The
initial strict runner stopped after the saved timings/parity, so that run has
no completed `scene.json`; the follow-up run completed normally.

Cost probes first separated solar geography and erosion sensitivity. Reusing
one solar UV measured 8.738 ms and disabling solar erosion 7.813 ms against
9.036 / 9.159 ms controls; both alter the image and remain diagnostics only.
Replacing the solar sixth power with explicit products measured 9.076 ms,
and solar-only empty-shape rejection measured 9.083 ms against 9.046 / 9.085 ms;
neither established a useful current-pass gain. A shared zero-shape early
return did help, but the shipped condition only skips detail, preserving the
later density arithmetic rather than adding assumptions about its result.

Lighting, pipeline and lifecycle probes passed 2,880 checks across 78 cases,
all reporting resources released. The local unit suite passed 5,868 tests
(four configured skips, 596 files including the two existing ignored audit
fixtures). TypeScript/production build and ESLint passed with the existing
`storage/local/**` tooling exclusion. Independent code/evidence review found
no actionable issue and agreed that the 1440p limitation must remain recorded.
Other-hardware and full-resolution motion validation remain outside this step.

Ignored evidence is under `tmpscreenshots/cloud-tuning/density-empty-detail/`,
`empty-density-integrated/`, `empty-density-1440/` and
`empty-density-history-1440/`. The `empty-density-*` runners/summary validator
and `solar-density-progress.md` under `.superpowers/cloud-tuning/` retain the
measurements, exact comparisons, observed discrepancy and follow-up. The
summary reports that discrepancy explicitly; it does not turn the initial
strict comparison into a passing run.

## Residual GPU cost after density shortcuts (2026-10-24)

The accepted stationary-weather and empty-detail changes are in `790497b6`.
A fresh native RTX 5070 Ti / ANGLE D3D11 / Chrome 155 profile at 1920 x 1080,
DPR 1, Solar epoch 2451545 measured High at the same daytime cloud edge.
Each interval contains 256 nondisjoint GPU samples, balanced across all 64
noise phases. Camera, quality, visible terrain/water, resource counts and source
generation match within each view, with effective cloud weight one. Timings
are means from separate intervals, so stages are not additive:

| View | Main current | Temporal resolve | Shadow update | Scene depth | Full frame before / after |
| --- | --- | --- | --- | --- | --- |
| Above | 8.129 ms | 0.0345 ms | 1.945 ms | 0.786 ms | 14.311 / 14.218 ms |
| Inside | 2.595 ms | 0.0338 ms | 1.924 ms | 0.527 ms | 8.124 / 8.134 ms |

The main march remains the largest measured cloud stage above the layer.
Inside, shadow generation is a substantial share of cloud work. Temporal
resolve is already small at both viewpoints. This profile does not establish
a new speedup; compare future candidates against controls in their own runs.

A disposable candidate passed each exact `cloudECEFToPlanet * position` result
into both geography and media sampling, keeping independent coordinates for
every primary/solar sample. High intervals used 512 nondisjoint samples each,
with balanced phases and unchanged per-view scene state. Production controls
bracketed the candidate:

| View | Current production / shared position / production | Full frame production / shared position / production |
| --- | --- | --- |
| Above | 8.095 / 8.045 / 8.161 ms | 14.240 / 14.312 / 14.254 ms |
| Inside | 2.614 / 2.663 / 2.581 ms | 8.222 / 8.333 / 8.262 ms |

The roughly 1% current-pass change above did not improve the whole GPU frame;
inside both intervals became slower. The candidate is rejected. Its source
stays in ignored diagnostic tooling; expanded pixel-parity checks and product
integration are unnecessary for this losing candidate.

Two further disposable candidates targeted shadow current. The combination of
linear-profile and stationary-weather specialization measured 1.967 ms against
2.003 / 1.989 ms shadow controls; its whole-frame interval did not improve.
It is rejected. Exact-zero detail rejection with explicit base-level reads
measured 1.745 ms in shadows and 13.872 ms for the whole GPU frame, against
14.224 / 14.019 ms full-frame controls. This supports the latter candidate;
the constants specialization remains absent from the shadow shader.

`adaptSceneCloudDensityLookups` now owns the existing normalized-volume LOD0
reads and exact-zero detail condition. The current adapter calls it before its
unchanged ray guard; the scene backend also applies it to shadow current before
the existing shadow numerical guard and packed-output preparation. Shadow
profiles, weather evolution, samples, cascades, target sizes and resolve retain
their existing behavior. Generic lab shaders are unaffected.

The `shadow-empty-density-detail-sampling` regression runs the installed shadow
detail block through the existing GPU fixture. The fixture now counts implicit
lookups as well as actual/detail-debug reads. It failed before integration on
an empty sample with counts 1/1/1 instead of 0/0/0. After integration, empty
samples skip detail; all four contributing and faint-positive channels retain
their erosion/LOD behavior with explicit sampling. Lighting passed 2,064 checks
across 46 cases, with resources released.

Final integrated timing uses the same native environment and fixed epoch, with
512 samples per High interval and 256 per Medium/Low interval. Every group has
balanced 64-phase coverage, nondisjoint finite queries and matching camera,
quality, terrain/water counts, texture/geometry counts and source generation.
Controls remove only the shadow LOD/detail adapter. Values are GPU means:

| Quality / view | Shadow update original / production / original | Full frame original / production / original |
| --- | --- | --- |
| High / above | 2.049 / 1.755 / 2.033 ms | 14.421 / 14.152 / 14.394 ms |
| High / inside | 2.023 / 1.772 / 2.054 ms | 8.306 / 8.038 / 8.278 ms |
| Medium / above | 0.745 / 0.684 / 0.762 ms | 7.203 / 7.068 / 7.161 ms |
| Low / above | 0.180 / 0.180 / 0.181 ms | 6.948 / 6.856 / 6.855 ms |

High shadow updates improve about 14.0% above and 13.1% inside, with whole GPU
interval reductions of 1.8% and 3.1%. Medium improves about 9.3% / 1.6%.
Low already disables detail; its shadow change is negligible and the whole-frame
control spread prevents claiming a useful Low speedup.

Both the prototype and final installed implementation matched all defined
current and resolved shadow cascade channels bit for bit at frames
0/1/63/64/121 for Low/Medium/High above, inside and at the transition (nine
combinations), including same-source repeats. Independent
original/production/original 128-frame histories above matched their final
resolved output for each quality. No nonfinite values were found. Final High
moving-camera overlays above and inside also matched all sampled RGBA values:
independent effects, 128 warmup frames, 64 captures of a six-degree turn into
a 320 x 180 target sampled from the 1080p overlay, with nonzero cloud coverage.
This does not establish full-resolution motion or other-hardware equivalence.

Final lighting, pipeline and lifecycle probes passed 3,143 checks across
79 cases, each reporting resources released, with no unexpected runtime/WebGL
errors. The local unit suite passed 5,868 tests (four configured skips, 596
files including the two existing ignored audit fixtures). TypeScript/production
build and ESLint passed with the existing `storage/local/**` tooling exclusion.
Independent read-only code and evidence reviews found no actionable issue.

Ignored evidence: `tmpscreenshots/cloud-tuning/residual-density-1080/`,
`shared-position-1080-v2/`, `shadow-constants-1080/`,
`shadow-empty-parity-1080/` and `shadow-empty-integrated-1080/`. The corresponding
`residual-density-*`, `shared-position-*` and `shadow-empty-*` tooling/logs under
`.superpowers/cloud-tuning/` retain the raw measurements, summary validation,
RED/GREEN regression, history/motion comparisons and project-check output.

## Full-resolution High motion validation (2026-10-25)

After the shadow optimization was committed as `6aa311ce`, the next validation
replaced the previous 320 x 180 motion readback with the native resolved High
cloud buffer. RTX 5070 Ti, Chrome 155, native ANGLE/D3D11, DPR 1 and fixed Solar
epoch 2451545 were used at 1920 x 1080 and 2560 x 1440. Above/inside viewpoints
retain the same daytime edge, at 12/6 km with pitches 8/0 degrees.

Each view/resolution runs independent original/production/original effects.
The original restores only the recent stationary-weather formula, main
empty-detail condition and shadow LOD/empty-detail adapter. Earlier density,
lighting, ray guards and CPU changes remain common to all variants. The render
clock and simulation epoch are fixed; only the camera rotation and effect
frame advance. Every effect receives 128 warmup frames, followed by:

- 32 captured frames turning through 1.5 degrees;
- 32 captured frames turning a further 6 degrees;
- 64 captured frames holding the final camera pose.

The harness checks that `historyRenderTarget` is the actual output texture,
has full viewport dimensions and uses half floats. It reads all native RGBA16F
channels without a filtering copy, downsampling or display quantization. Each
complete readback is compared using SHA-256; this is a full-buffer fingerprint
comparison, not a retained array-by-array comparison. Nonfinite values are
rejected independently. Streaming fingerprints keep memory bounded; numeric
readbacks are retained for a few mismatching frames only if a difference occurs.

| Viewport / view | Frames compared | Original / production fingerprint differences | Same-source repeat differences |
| --- | --- | --- | --- |
| 1920 x 1080 / above | 128 | 0 | 0 |
| 1920 x 1080 / inside | 128 | 0 | 0 |
| 2560 x 1440 / above | 128 | 0 | 0 |
| 2560 x 1440 / inside | 128 | 0 | 0 |

All 512 captured frame positions matched, including every held-camera frame;
the independent original repeats matched too. All cases contained clouds and
partially transparent pixels. The validator checks frame indices, turn angles,
phases, viewport, camera, quality, visible terrain/water counts, resource counts
and source generation. Both browser runs completed without unexpected
runtime/WebGL errors. These instrumented readbacks are not performance timings.

Full scene screenshots and native 512 x 512 edge crops were saved for original
and production at frames 0/31/63/127. Inspected above-layer crops during the turn
and after stopping showed no new visible break or trail. The inside view is
mostly dense fog and provides less silhouette detail; its full-buffer opacity
and color comparisons still cover the complete image. Temporal RGB/alpha deltas
are recorded, but include motion and sampling noise and are not a separate
objective ghosting score. This establishes no observed regression from these
three optimizations in the sampled High/day scenes, not absence of every
possible temporal artifact or coverage of other qualities, lighting or GPUs.

The earlier two-channel 1440p history discrepancy did not recur here. Its
original evidence and unresolved cause remain documented above; these new
sequences do not invalidate that observation. No product-code change was needed.

Ignored evidence is in `tmpscreenshots/cloud-tuning/full-motion-1080/` and
`full-motion-1440/` (`motion.json`, `summary.json`, `scene.json`, full screenshots
and edge crops). The `full-resolution-motion-*` harness/validator and
`full-motion-*` logs are under `.superpowers/cloud-tuning/`.

## Conservative empty-space research (2026-10-25)

Research on `6aa311ce` checked whether empty regions justify another primary
march optimization. The current march already takes a longer LOD-dependent step
after rejecting weather. An empty point alone does not prove the next interval
empty; increasing that step can miss a thin cloud. The owned appearance uses
one active layer, so empty gaps between separate layers are not the target.

The live Earth weather texture is 2048 x 1024 and contains only 13 exactly-zero
source texels (0.00062%). No completely zero expanded tile was found at tested
sizes 1/2/4/8/16/32, including a one-texel border with repeat-U/clamp-V addressing.
These are conservative LOD-0 support checks, not bounds for arbitrary mip levels.
A hierarchy that only recognizes zero weather has little opportunity in this
source; changing small positive values to zero would change the density model.

A disposable primary-march counter captured noise phases 0/21/42/63 at High,
1920 x 1080/DPR 1, fixed Solar epoch 2451545. The actual interleaved current
buffer is 480 x 270; this is not a full-resolution overlay capture. It retains
primary density/transmittance decisions and exports counts instead of color.

| View | Weather-rejected iterations | Media-rejected iterations | Shaded iterations |
| --- | --- | --- | --- |
| Above, 12 km / 8 degrees | 0.0156% | 63.47% | 36.52% |
| Inside, 6 km / 0 degrees | 0.0100% | 21.18% | 78.81% |
| Transition, 110 km / 14 degrees | 0.0125% | 77.42% | 22.56% |

All observed weather rejections were exactly zero. Media rejection means the
existing extinction threshold rejected the sample after shape/detail/profile
evaluation; it does not prove every rejected sample is exactly empty. Counts
cover four sampled phases, not every camera or noise phase, and are not timings.
The transition view has the expected 0.5 effective cloud weight; the first two
views have full weight. Instrumentation can change shader compilation.

Two throwaway prototypes captured the actual 128-cubed R8 shape texture using
`texelFetch`, then built maximum-value grids over 4-cubed and 8-cubed source
cells. A voxel border on both sides includes the trilinear support and wraps
in all axes. The nearest-filtered R8 grids contain 32 KiB / 4 KiB of texel data.
At each original primary sample, an upper bound rejects coarse density only
when all weather channels are below `1 - shapeMax - 1e-5`. This assumes the
checked stationary weather, disabled turbulence and unit shape amounts. The
extra margin makes the condition stricter, rather than increasing extinction
thresholds. Rejected samples retain the original short-step recurrence and
iteration budget; this prototype does not jump across multiple sample positions.

RTX 5070 Ti, Chrome 155 native ANGLE/D3D11 used production / 4-cell / 8-cell /
production controls. Each current and whole-frame interval collected 512
nondisjoint GPU samples, balanced across all 64 noise phases. Separate stage
and frame means are not additive. Map construction/upload and shader warmup
are outside these steady-state timings. Values are milliseconds:

| View / interval | Production before | 4-cell bound | 8-cell bound | Production after |
| --- | --- | --- | --- | --- |
| Above / current | 7.553 | 7.704 | 7.773 | 7.567 |
| Above / whole frame | 13.228 | 13.324 | 13.523 | 13.305 |
| Inside / current | 2.647 | 2.668 | 2.909 | 2.629 |
| Inside / whole frame | 7.849 | 7.938 | 7.984 | 7.823 |

Neither candidate beat either control in this series. The smaller-cell variant
increased current-pass means by about 1.9% above / 1.1% inside relative to the
mean controls; its whole-frame means increased 0.4% / 1.3%. The larger-cell
inside interval also had a long timing tail, so its 10.3% mean increase is not
a universal slowdown estimate. Both candidates are rejected. Full image parity
and motion validation were not expanded for these unsuccessful timing probes;
no image-equivalence or other-hardware claim is made.

This rejects the tested per-sample bound, not all spatial skipping algorithms.
A useful next experiment would need to amortize the bound over multiple sample
positions, prove weather/height/shape bounds across the entire skipped region
including filtering and seams, and preserve iteration/step bookkeeping. That
is a larger traversal change; a current-point zero test is insufficient.
No product shader, quality setting or resource lifecycle was changed here.

Both completed browser experiments reported no unexpected runtime/WebGL errors.
Summary validators checked counts, noise-phase balance, means, scene state and
the expected first-use allocation of the two diagnostic bound textures.
Ignored evidence: `tmpscreenshots/cloud-tuning/empty-space-classify-1080-v2/`
and `shape-bound-1080/`. Their `empty-space-*` / `shape-bound-*` harnesses,
validators and logs remain under `.superpowers/cloud-tuning/`. The initial
classification attempt stopped before measurements on a probe setup ordering
error; its failed log is retained separately.

## Skipping density work across empty intervals (2026-10-25)

The follow-up on `6aa311ce` tested reusing an empty-region bound across multiple
primary samples. Two disposable variants use the same padded 4/8-voxel shape
cells as the preceding experiment. Their ray/cell intersection bounds a segment
whose weather, vertical envelope and coarse shape cannot produce density.
The original iteration count and float step multiply/add are still executed
for every skipped position, preserving the existing sample grid and budget.
Geography, weather and media sampling are bypassed while the interval is valid.

The interval test accounts for more than zero density at its first point:

- An R8 maximum grid includes the cell's trilinear shape support and wrapping.
- An 8 MiB RGBA8 table stores weather minima/maxima over expanded UV cells,
  using texels read from the actual generated LOD-0/1 textures. Every bilinear
  footprint in the expanded rectangle is included; interpolation between the
  two mips remains within their combined extrema.
- Conservative angular-displacement checks restrict the whole segment to that
  rectangle. Longitude wrapping and clamped latitude are included; near-pole
  and future-LOD-above-1 cases fall back to the original march.
- Radial extrema over the segment bound the unimodal vertical envelope. The
  entire segment must remain inside the one active layer.
- A strictly positive weather lower bound prevents the original march's
  empty-weather branch from changing to its longer step. Only zero media with
  the original short-step behavior is eligible.

The prototype shortens the computed cell exit by 8 m, expands radial heights
by 4 m and adds strict density margins. These are safeguards for this Earth-scale
experiment, not a general floating-point proof for arbitrary worlds/hardware.
Stationary weather, disabled turbulence, one active layer and unit shape amounts
are checked. Failed bounds are retried at the next cell boundary. All three
diagnostic textures are allocated/uploaded before the timing controls, and their
construction cost is excluded from steady-state timings.

On RTX 5070 Ti, Chrome 155 native ANGLE/D3D11, High at 1920 x 1080/DPR 1 and
fixed Solar epoch 2451545, both variants matched the original current color and
defined depth/velocity channels at frames 0/1/21/42/63/64/121, above and inside
the layer. Independently accumulated final 128-frame resolved histories matched
too. Every case also repeated the original source; all comparisons had zero
mismatches and nonfinite values. This is stationary validation, not motion or
other-quality/hardware coverage. Current buffers were 480 x 270.

Separate instrumented captures at phases 0/21/42/63 measured actual reuse:

| View / cell side | Later iterations bypassed with cached bound | Successful interval proofs | Later bypasses per successful proof |
| --- | --- | --- | --- |
| Above / 4 voxels | 4.37% | 3.13% of attempts | 10.07 |
| Above / 8 voxels | 1.75% | 1.54% of attempts | 15.82 |
| Inside / 4 voxels | 1.50% | 1.03% of attempts | 10.64 |
| Inside / 8 voxels | 0.11% | 0.13% of attempts | 11.85 |

The initiating sample can also bypass media, but already computed geography and
weather; it is excluded from the cached-bypass column. These counters describe
instrumented shader execution and are not timings. Their low proof-success
rates explain why successful reuse alone does not establish an acceleration.

Each timing interval collected 512 nondisjoint GPU samples balanced over all
64 noise phases, with production / 4-cell / 8-cell / production controls.
Separate current/frame means below are milliseconds and are not additive:

| View / interval | Production before | 4-cell interval | 8-cell interval | Production after |
| --- | --- | --- | --- | --- |
| Above / current | 8.629 | 11.122 | 10.672 | 8.576 |
| Above / whole frame | 14.662 | 17.323 | 16.754 | 14.732 |
| Inside / current | 2.603 | 3.765 | 3.453 | 2.604 |
| Inside / whole frame | 8.135 | 9.400 | 9.001 | 8.235 |

Both variants are slower than both controls in every measured interval. Relative
to the mean controls, current work increases 24-29% above and 33-45% inside;
whole-frame time increases about 10-18%. Reject both prototypes: the region
proof costs more than the small amount of sampling it avoids. Retain the
current march and defer this approach until a concrete cheaper-bound design
justifies another experiment. This does not rule out every spatial traversal
algorithm or different density representation.

The browser experiment and summary validation completed successfully, with no
unexpected runtime/WebGL errors. The summary checks all pixel comparisons,
counter consistency, raw timing means, phase balance and stable scene/resource
state. No motion/1440p/other-quality expansion was warranted for these rejected
candidates. No product code or quality setting changed, and no new unit-suite,
build or lint result is claimed for this documentation/research step.

Ignored evidence is in `tmpscreenshots/cloud-tuning/cell-skip-1080/` (`parity.json`,
`counts.json`, `cycles.json`, `resources.json`, `summary.json`, `scene.json`).
The `cell-skip-*` probe, runner, validator and log under `.superpowers/cloud-tuning/`
retain the disposable implementation and raw results.

## Native Medium/Low motion validation (2026-10-25)

The High motion protocol above was extended on `6aa311ce` to Medium and Low,
using the same RTX 5070 Ti / Chrome 155 / native ANGLE-D3D11 environment, DPR 1,
JD 2451545, daytime cloud edge and above/inside views. Each independent effect
receives 128 warmup frames, then 32 slow-turn frames, 32 faster-turn frames and
64 frames holding the final pose. Epoch and render clock remain fixed.

Readbacks cover every native RGBA16F resolved-cloud pixel. Medium/Low buffers
are deliberately smaller than the viewport; the probe asserts the configured
scale, actual output texture, half-float format and current-buffer dimensions.
It applies no additional downsampling. Full scene PNGs remain at viewport size;
512-pixel scene crops map the native edge position into screen coordinates.

| Viewport | Quality | Native resolved buffer | Captured frame positions, above + inside | Production vs original | Original vs its repeat |
| --- | --- | --- | ---: | ---: | ---: |
| 1920 × 1080 | Medium | 1344 × 756 | 256 | 0 differences | 0 differences |
| 1920 × 1080 | Low | 960 × 540 | 256 | 0 differences | 0 differences |
| 2560 × 1440 | Medium | 1792 × 1008 | 256 | 0 differences | 100 differing frames |
| 2560 × 1440 | Low | 1280 × 720 | 256 | 0 differences | 0 differences |

This initial matrix contains 1,024 frame positions and 3,072 complete-buffer
readbacks. Comparisons use SHA-256 of the unmodified half-float bits; finite
values, opacity/edge coverage, frame indices, poses, quality and scene state
are checked separately. The original variant reverses only stationary weather,
the main empty-detail gate and the shadow LOD/empty-detail adapter. Shader-source
hashes confirm that the original repeats match each other and differ from
production. Earlier guards and optimizations remain common to both variants.

The first 1440p run is **not a full parity pass**: Medium original-repeat differed
at above frames 3–59 and inside frames 3–45, despite production matching the
first original sequence throughout. Its strict summary retains `status: mismatch`
and exits nonzero. The initial differing pixel arrays were not retained, so their
pointwise error magnitude cannot be recovered from the fingerprints alone.

An extended Medium 1440p run added a production repeat and retained original and
production pixels at frames 3/16/32/45 for numeric comparisons. All fingerprints
matched in that run, but new intermediate scene snapshots exposed terrain
residency changing from 147 to 156 meshes during the first above sequence
(268 to 269 renderer geometries). The validator rejected the unequal input
states; that run is retained as diagnostic evidence, not a controlled pass.

The final follow-up first traverses the complete motion path until two
consecutive 128-frame traces have identical camera, geometry/resource counts
and source generation, with full cloud weight and no in-flight source loads.
It required three sweeps above and two inside. Then it creates fresh independent
original / production / original-repeat / production-repeat effects and runs
the same warmup and capture protocol. This run passed all checks:

- Both views matched all 128 complete-buffer fingerprints across all four
  variants, including the held-camera phase (256 positions, 1,024 readbacks).
- Intermediate scene state at frames 3/16/32/45 and final state matched across
  variants. All 24 selected numeric comparisons had zero differences in RGBA.
- No nonfinite values or unexpected runtime/WebGL errors were observed.

This establishes no observed optimization regression in the tested Medium/Low
scenes. It does **not** identify the cause of the first control variation or prove
that it was caused by terrain residency. The successful controlled repeat does
not erase the initial failed result. No product shader correction was inferred
from the inconsistent control alone.

Reviewed above-layer images at the fast-turn endpoint and after stopping show
no new visible discontinuity or trail. Inside-layer images are mostly opaque
fog and provide weaker silhouette evidence. Temporal RGB/alpha deltas are
recorded but are not an independent ghosting metric. Other lighting, planets,
camera paths and hardware remain outside this validation; these readbacks are
not performance timings.

The temporary validator was also tightened: any production or same-source
fingerprint difference now writes `status: mismatch` and fails. Deliberately
altered, otherwise consistent report fixtures verified this rejection; the old
validator incorrectly accepted such a report. Geometry-state mismatches remain
failures too.

Ignored evidence under `tmpscreenshots/cloud-tuning/`:

- `quality-motion-1080/`: complete matrix, strict pass.
- `quality-motion-1440/`: complete matrix, original-repeat mismatch retained.
- `quality-motion-medium-repeat-1440/`: extended capture with matching pixels,
  rejected intermediate geometry state.
- `quality-motion-medium-stable-1440/`: controlled extended capture, strict pass.

The `full-resolution-motion-*` harness, `quality-motion-*` logs/checklist and
negative-control validator check remain under `.superpowers/cloud-tuning/`.
This step changes documentation and disposable diagnostics only; no fresh
unit-suite, build, lint or GPU-performance result is claimed here.

### Additional Solar cloud profiles (2026-10-25)

Venus, Saturn, Uranus and Neptune now have separate volume presets (parameters
and source semantics are listed above). This extension changes configuration,
tests and documentation; the shared renderer, shaders and quality budgets are
unchanged. The existing source images are reused through the production loader.

Validation used the actual Solar UI boot on an NVIDIA RTX 5070 Ti, ANGLE/D3D11,
1920 × 1080, DPR 1, epoch 2451545. All four profiles completed nine cases each:
High outside the cutoff, half transition, above, inside and below the layer;
Medium and Low above and inside. Above views sit 8 km above the shell and look
10 degrees below the local horizon. Inside views sit at 45% of layer thickness.
Neptune's camera uses a bright sunlit mask sample so the sparse authored clouds
are actually visible; the other bodies use their subsolar direction.

All 32 volume snapshots had finite, nonempty native RGBA16F output. All four far
cases released the backend, and transition cases reached weight 0.5. The output
dimensions matched the established terrestrial/giant quality scales. The browser
reported no unexpected runtime or WebGL errors. Screenshots were inspected for
the distinct deck structure and sparse Neptune mask; lower quality changes fine
structure and lighting, so this is not pixel equality across presets.

The local GPU calibration recorded 24 intervals, 64 consecutive phase-balanced
samples each. Times below are current-pass p50 milliseconds, above / inside:

| Planet | High | Medium | Low |
| --- | --- | --- | --- |
| Venus | 6.96 / 3.43 | 3.32 / 1.50 | 0.90 / 0.27 |
| Saturn | 4.63 / 6.67 | 2.11 / 2.30 | 0.59 / 0.65 |
| Uranus | 4.34 / 6.05 | 1.87 / 2.10 | 0.55 / 0.57 |
| Neptune | 3.07 / 1.41 | 1.14 / 0.29 | 0.35 / 0.07 |

These short samples cover raymarch plus packed-output unpacking, not the whole
frame, and do not establish speedups or support on other hardware. Native
screenshots, camera states, configuration, pixel summaries and raw query samples
are in `tmpscreenshots/cloud-tuning/planet-profiles-final/`; the disposable runner
and probe are `.superpowers/cloud-tuning/planet-profiles-{run.mjs,probe.js}`.

`npm test -- --run` passed 5915 tests (4 skipped), production build passed, and
scoped ESLint/Prettier checks passed. The GPU receiver probe passed 174 checks
including Neptune's preserved RGB far map and Korriban's far-only endpoint.
The normal-app flight probe with `SCENE_CLOUD_FLIGHT_START=peak` then passed
280 checks / 15 cases at 1280 × 800, including all four added profile cases,
all qualities, Earth/Jupiter return paths, settings toggles, Korriban, the lens
scenario and three matched scene exits. No unexpected WebGL errors were reported;
owned resources were released. This focused scope does not repeat the full cold
Earth altitude/performance matrix. Evidence is in
`tmpscreenshots/scene-clouds/flight-{report,evidence}.json` and its checkpoint PNGs.

## Titan coverage and profile validation (2026-10-25)

The generated map and Titan profile were checked in the actual Solar application
on NVIDIA RTX 5070 Ti / ANGLE D3D11, 1920 × 1080, DPR 1, epoch 2451545. A sunlit
nonzero coverage sample was selected explicitly so a sparse mask could not pass
the visual check through an empty view. Nine cases covered High outside the
cutoff, half transition, above, inside and below the layer, plus Medium/Low above
and inside. All eight near outputs were finite, nonempty RGBA16F; the distant
case released the backend and the blend case reached weight 0.5.

Five additional same-camera on/off comparisons covered a cloud edge above and
inside, a clear downward view, a night-side cloud and the whole moon. The clear
view produced exactly zero RGBA cloud output and identical PNG screenshots with
clouds on/off. Cloudy views retained the existing haze; inside a dense system
the cloud volume is nearly opaque. No unexpected runtime or WebGL errors occurred.
Evidence and the disposable runners are respectively in
`tmpscreenshots/cloud-tuning/titan-{initial,extra}/` and
`.superpowers/cloud-tuning/titan-{run.mjs,probe.js,extra-run.mjs,extra-probe.js}`.

The 64-sample current-pass intervals (raymarch plus packed-output unpacking)
recorded p50 above / inside of 5.41 / 5.96 ms on High, 3.24 / 2.67 ms on Medium,
and 0.78 / 0.28 ms on Low. These are local calibration samples, not whole-frame
times, a comparison against another implementation or evidence for other GPUs.

`npm test -- --run` passed 5929 tests with 4 skipped in 601 files, including
generator determinism, longitude continuity, poles, sparse spherical-area
coverage and unconverted scalar decoding. The production build, scoped ESLint
and Prettier checks passed. `cloud:manifest -- --check` verified all 805 local
assets. The GPU receiver probe passed 191 checks / 20 cases, including Titan's
PNG through the production loader and far composition on sphere, terrain and
water, with no unexpected WebGL errors.

The normal-app flight probe (`SCENE_CLOUD_FLIGHT_START=peak`, 1280 × 800) passed
321 checks / 16 cases, including Titan above/inside on all three qualities,
backend release outside the cutoff, switching between bodies, settings toggles,
the lens scenario and three matched Solar exits. Owned resources were released
and no unexpected WebGL errors were reported. Its report and checkpoints are in
`tmpscreenshots/scene-clouds/flight-{report,evidence}.json` and the adjacent PNGs;
the console log is `tmpscreenshots/cloud-tuning/titan-flight.log`. This focused
scope does not repeat the full cold Earth altitude/performance matrix.

## Extrasolar profile validation (2026-10-25)

The actual application was checked on NVIDIA RTX 5070 Ti / ANGLE D3D11 at
1920 × 1080, DPR 1, epoch 2451545. TOI-519b, Ohann, Adriana, Yavin Prime,
Korriban, Darkness, Halcyra and Thalorn were visited in their six native scenes.
The 33 High-quality cases cover each body outside the cutoff, halfway through
the transition, above the layer and inside it, plus a below-cloud view on
Korriban. Korriban's camera targets a bright sunlit sample of its real cloud map.

All 25 near snapshots contained finite, nonempty native RGBA16F cloud output.
All eight midpoint cases reached weight 0.5 and all eight far cases released the
volume backend. Same-camera cloud on/off screenshots above each body visibly
differed, preserving the catalog's warm or blue decks and Korriban's white cloud
systems over terrain. The browser reported no unexpected runtime or WebGL
errors; switching scenes and leaving the final scene released cloud derivatives
and backend resources. Screenshots and per-case camera, configuration, buffer
and ownership records are in `tmpscreenshots/cloud-tuning/extrasolar-native/`;
the disposable runner is `.superpowers/cloud-tuning/extrasolar-run.mjs`.

The initial attempted Sgr A* I near flight stopped at the existing `lens`
fallback, with zero cloud/depth/shadow passes and no backend. This is a retained
composition limitation, not successful volume validation for that planet.
These checks establish behavior on the current GPU; they do not establish
performance improvements or acceptance on other hardware.

`npm test -- --run` passed 5938 tests with 4 skipped in 601 files. The catalog
preparation checks cover resource ownership, sync/async decoding, positive
appearance coverage, empty RGB mask backgrounds, untouched borrowed samplers,
explicit disable and missing-source behavior. Production build, scoped ESLint
and Prettier checks passed. No new assets or resource database changes were
needed for these nine profiles.

The normal-app flight probe (`SCENE_CLOUD_FLIGHT_START=peak`, 1280 × 800) passed
651 checks / 25 cases with no unexpected WebGL errors. It exercises all eight
new active profiles above/inside on High, Medium and Low, verifies native
half-float finiteness and the one-volume render budget, and releases the backend
outside each cutoff. The Sagittarius case explicitly verifies the retained
`lens` fallback at Sgr A* I and the original black-hole view. Three matched Solar
exits released cloud/depth/prepared owners and returned to the same renderer
geometry/texture counts. Reports and checkpoints are in
`tmpscreenshots/scene-clouds/flight-{report,evidence}.json`; the log is
`tmpscreenshots/cloud-tuning/extrasolar-flight.log`. This focused scope does not
repeat the full cold Earth altitude/performance matrix.

## Korriban atmosphere and terrain clearance (2026-10-25)

The adjusted atmosphere and 26–31 km cloud layer were checked in the actual
Horuset application on NVIDIA RTX 5070 Ti / ANGLE D3D11, 1920 × 1080, DPR 1,
epoch 2451545. Twelve before/after cases used identical camera positions and
orientations: ground with clouds on/off, valley, mountain, an upward mountain
view, above the layer with clouds on/off, inside, below, half transition, orbit
and night. Four further cases covered above/inside on Medium and Low.

All 13 active after-change cloud buffers were finite, nonempty RGBA16F. The
transmittance and irradiance LUTs and all 32 scattering LUT slices were finite.
The midpoint reached volume weight 0.5; orbit and disabled clouds released the
backend, and leaving the scene released both backend and prepared resources.
No unexpected runtime or WebGL errors occurred. Same-camera images show stronger
neutral atmospheric haze and limb scattering while retaining the authored
surface and cloud colors. The sky visibility factor at the 23.584 km mountain
view fell from 1 to 0.654; the night and orbital factors remained 1.

A separate data audit confirmed the 2.166 km minimum clearance above the current
terrain bound and the 0.027% difference from Earth's Rayleigh optical column.
Every atmosphere field except the Rayleigh coefficient triplet is unchanged.
`npm test -- --run` passed 5938 tests with 4 skipped in 601 files. Production
build, scoped ESLint and profile formatting checks passed.

Evidence is in `tmpscreenshots/cloud-tuning/korriban-atmosphere-{before,after}/`,
`korriban-atmosphere-comparison.json` and `korriban-density-audit.json` under the
same parent directory. The disposable capture runner is
`.superpowers/cloud-tuning/korriban-atmosphere-run.mjs`. Its final run used a
fresh Vite process to avoid duplicate store modules after development hot reload.
