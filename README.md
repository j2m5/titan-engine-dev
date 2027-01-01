# Titan Engine

Titan Engine is a browser based space simulator built with TypeScript, Three.js, WebGL and a custom React interface in [TitanUI](src/ui/TitanUI). It includes custom GLSL rendering and tools for managing 3D simulations.

Explore the live scenario list in [`src/config/scenarios.ts`](src/config/scenarios.ts). It includes the Milky Way, the Solar System, exoplanets and fictional systems.

## Milky Way

Open **Milky Way** to see the disk from above the galactic plane. **Play tour** starts a 90-second flight past the Sun and along the Local Arm to a young cluster. The timeline and keys **1–7** jump to specific views. **Space** pauses or resumes the tour.

Drag to look around or use **WASD** to leave the route. **R/F** move up and down, **Q/E** roll the camera and the arrow keys change the viewing direction. Scroll to adjust speed, hold **Shift** to boost and press **Esc** to return to the saved tour position. **H** hides or reveals the controls.

The [galaxy model](docs/superpowers/specs/2027-01-01-milky-way-design.md) uses kiloparsecs. Nearby arm segments follow astronomical measurements. Individual stars, distant arms, dust and nebulae are procedural. The scenario needs WebGL 2 with floating-point render targets and uses no external star catalog. Choose **High** in Settings for full-resolution volume rendering. PNG captures always use the high-quality settings.

## Screenshots

Earth
![earth](https://github.com/user-attachments/assets/3c87abd8-790e-4ea4-b541-cfd094f0b600)

Saturn
![saturn](https://github.com/user-attachments/assets/42de41d2-fa33-4ae8-89c3-4655e7b89612)

Uranus with one of its satellites
![uranus](https://github.com/user-attachments/assets/dbf32848-bc4f-442e-8c29-f3a3a295b484)

Neptune
![neptune](https://github.com/user-attachments/assets/45ee5775-8b7d-4d0a-b0da-5d43b662d4a0)

Pluto and Charon
![pluto](https://github.com/user-attachments/assets/cfec26e7-d187-44a5-bedd-507374ccc5e5)

## Requirements and commands

Use Node.js 24 and npm. Install the locked dependencies and start the Vite development server:

```sh
npm ci
npm run dev
```

The development server is available at <http://127.0.0.1:8085>. Common project checks and builds:

```sh
npm run typecheck
npm run lint
npm test -- --run
npm run build
npm run preview
```

`npm run typecheck` uses `tsc -b` to check two projects. [tsconfig.app.json](tsconfig.app.json) checks the browser code and database without Node or Vitest globals. [tsconfig.tools.json](tsconfig.tools.json) covers tests, scripts, Vite and Playwright configuration.

`npm test` runs typecheck and starts Vitest in watch mode. Add `-- --run` for a single run. Vitest pins the sky to Gaia and uses a local test storage configuration independently of your development `.env`. The optional `npm run test:perf` checks performance budgets and is timing sensitive, so run it separately from correctness checks.

### Rebuilding the Google Sans webfont

The checked-in `GoogleSans-Regular.woff2` is a lossless WOFF2 conversion of the full `GoogleSans-Regular.ttf` source, made with `wawoff2@2.0.1`. To reproduce it without adding font tooling to the application dependencies, install the codec into a temporary prefix and run its converter from the repository root:

```powershell
npm.cmd install --prefix .superpowers/sdd/2026-10-15-audit-remediation/font-tools wawoff2@2.0.1 --ignore-scripts --no-audit --no-fund
node .superpowers/sdd/2026-10-15-audit-remediation/font-tools/node_modules/wawoff2/bin/woff2_compress.js src/ui/TitanUI/assets/fonts/GoogleSans-Regular.ttf src/ui/TitanUI/assets/fonts/GoogleSans-Regular.woff2
```

## Environment

Copy [`.env.example`](.env.example) to `.env` and adjust the build-time settings as needed. Vite embeds every `VITE_` value into browser code, so these settings are public and must not contain credentials.

| Variable | Example/default | Purpose |
| --- | --- | --- |
| `VITE_APP_NAME` | `Titan Engine` | Application title |
| `VITE_SHOW_STATS_PANEL` | `false` | Only the exact value `true` enables the stats panel |
| `VITE_FS_DRIVER` | `local` | Selects `local` or `s3` resource loading |
| `VITE_FILE_BUCKET` | `textures` | Resource directory or bucket name |
| `VITE_S3_URL` | empty | S3-compatible endpoint; needed with the `s3` driver |
| `VITE_SKY_SOURCE` | `gaia` | Selects `gaia` or `cubemap`; changing it requires a rebuild |

For local resources, `LocalFileSystemDriver` serves files from `/images/<bucket>/<filename>`. The default `textures` bucket therefore needs `public/images/textures` to point to `storage/images/textures`. Ensure the target directory exists and the link path does not, then create a junction in PowerShell:

```powershell
New-Item -ItemType Junction -Path public/images/textures -Target (Resolve-Path storage/images/textures)
```

On macOS/Linux, from the repository root:

```sh
ln -s ../../storage/images/textures public/images/textures
```

Do not replace `public/images`; it contains tracked application images. Texture, heightmap and model resources are owner-provided and are not included by `npm ci` or a Git clone. After obtaining the resource archive/local copy and creating the mapping, check required local files without contacting cloud storage:

```sh
npm run cloud:manifest -- --check
```

Run `npm run cloud:verify` to check the published resources from a clean checkout. It sends anonymous HTTP HEAD requests and compares sizes, single-part ETags, content types, cache policy and CORS against the [version list](storage/cloud-resources.lock) and the Pages configuration. It retries network failures, HTTP 408, 429 and server errors. Set `VITE_S3_URL`, `VITE_FILE_BUCKET` and `CLOUD_ORIGIN` to check a different deployment.

When replacing a resource, start from the complete local archive. Run `npm run cloud:manifest -- --write-lock`, review the changed paths in `storage/cloud-resources.lock` and preview the upload with `npm run cloud:sync -- --dry-run`. The archive owner can then run `npm run cloud:sync` with local S3 credentials, verify the result with `npm run cloud:verify` and commit the updated version list with the code. Keep the texture archive and credentials outside Git.

With `VITE_FS_DRIVER=local`, the production build copies the linked archive into `dist/images/textures` for local preview. With `VITE_FS_DRIVER=s3`, the [Vite plugin](vite/cloudPublicAssetsPlugin.ts) skips that directory even when the link points to a disconnected drive. Both builds include the scenario images and license notices. Files imported directly by application modules, including the optional generated cloud coverage maps, still follow Vite's normal asset pipeline.

During a flight, the streamer retries a texture only while the scene still needs it. After a network failure, download timeout or HTTP 408, 429 or 5xx response, the [default delays](src/config/streaming.ts) are 1 second, then 3 seconds, then 30 seconds after each further failure. A visible `Retry-After` header can extend the wait. The next streaming update checks the memory budget before retrying. Missing files, decode failures and heightmaps keep their 30-second delay.

`npm run fetch:gaia-sky` downloads only the Gaia sky files into `public/images/textures/sky/gaia`; it does not fetch planetary resources. The Gaia sky map is by Eric Bruneton and is built from ESA Gaia DR2 and Tycho-2 catalogues; it is used with the author's permission for non-commercial purposes. For S3 mode, configure a readable endpoint and bucket with CORS that permits requests from the app.

## Terrain flights

With the planetary resources available, start `npm run dev` and open [Europa](http://127.0.0.1:8085/tests/terrain/flight.html#europa/descent), [Pluto](http://127.0.0.1:8085/tests/terrain/flight.html#pluto/descent), [Olympus Mons](http://127.0.0.1:8085/tests/terrain/flight.html#mars/olympus-descent) or [Tycho](http://127.0.0.1:8085/tests/terrain/flight.html#moon/tycho-descent). Adjust the port to match Vite. The development page offers 339 views and routes across 62 worlds in six systems. Press H to hide the controls. Click the scene to take over, then use WASD, R/F, right drag and the mouse wheel to fly.

Compare [Pluto’s blue haze](http://127.0.0.1:8085/tests/terrain/flight.html#pluto/haze) with [Triton’s thin crescent](http://127.0.0.1:8085/tests/terrain/flight.html#triton/haze). Watch the auroras on [Io](http://127.0.0.1:8085/tests/terrain/flight.html#io/aurora), [Europa](http://127.0.0.1:8085/tests/terrain/flight.html#europa/aurora), [Ganymede](http://127.0.0.1:8085/tests/terrain/flight.html#ganymede/aurora) and [Callisto](http://127.0.0.1:8085/tests/terrain/flight.html#callisto/aurora) in Jupiter’s shadow. The [thin atmospheres guide](docs/thin-atmospheres.md) explains the viewing angles, eclipse dates and visual approximations.

Descend into [a crater on Korriban I](http://127.0.0.1:8085/tests/terrain/flight.html#korriban-i/descent) or fly over [Veyra’s ice ridges](http://127.0.0.1:8085/tests/terrain/flight.html#veyra/rift). The [procedural surface guide](docs/procedural-surfaces.md) covers the six views available on each of the 33 procedural worlds, the geometry behind the craters and the cost of rendering them.

The [rocky terrain guide](docs/rocky-landscapes.md) and [ice terrain guide](docs/icy-landscapes.md) cover the heightmap landmarks, procedural geology, camera clearance, GPU measurements and reproducible checks. The main simulator uses the same terrain renderer.

Explore [Earth’s surf](http://127.0.0.1:8085/tests/terrain/flight.html#earth/shore), [Yavin IV’s shallows](http://127.0.0.1:8085/tests/terrain/flight.html#yavin-iv/shore) and [Titan’s methane lakes](http://127.0.0.1:8085/tests/terrain/flight.html#titan/low). The [oceans and lakes guide](docs/liquid-worlds.md) lists all 15 water routes and explains how to add a liquid surface to another planet.

Watch [Tatooine’s two suns](docs/tatooine-sunlight.md) set behind a ridge or compare the Moon from 7.6 and 41 km above Earth. The [atmospheric refraction guide](docs/atmospheric-refraction.md) gives the camera positions, simulation times and optical settings for each view.

## Halley's Comet

In **Solar system**, press **/** and type **Halley**. Press **Enter** to fly to the nucleus at the current simulation date. For the active comet, open **Info** and choose **Go to perihelion**. This pauses the clock at the next passage and frames both tails. **Reset date to now** restores the current date.

[Start the guided flight](http://localhost:8085/tests/comet/flight.html#flight) or [inspect the jets](http://localhost:8085/tests/comet/flight.html#jets) on the development server. Press **H** to hide the controls, **Space** to pause, or drag to orbit. The [Halley guide](docs/halley.md) describes the two reference dates, the Keplerian approximation and the editor settings for other comets.

## Tests and GPU checks

`npm test -- --run` works from a clean clone without the external resource archive. Measurements of actual water textures and terrain heightmaps run only when the corresponding local files exist; Vitest reports those measurements as skipped otherwise. Water precision guards and the moonlet upload-manifest checks always run. A present but invalid water texture still fails its measurements. Use `npm run cloud:manifest -- --check` to require all runtime resources locally before uploading them.

The standard Vitest suite runs in jsdom. GPU and native-browser checks run separately in Playwright with real WebGL2, isolated pages and one worker:

```sh
npx playwright install chromium
npm run build
npm run test:browser
```

The runner starts its own development server on port 8091 and production preview on 8092, using the built application's base path. It runs the GPU probes, native worker and camera-flight checks, real HTTP texture cancellation, and production startup checks. Missing WebGL2, failed assertions, browser exceptions and console/shader errors fail the run. Local outputs are in `playwright-report/` and `test-results/`.

The [Pages workflow](.github/workflows/deploy.yml) runs checks in parallel. Publication requires all of them to pass.

- The build job runs ESLint and `npm run build` (including both TypeScript projects). With `TITAN_BROWSER_SUITE=build`, Playwright tests the exact `dist` directory that goes to Pages via Vite preview. The same runner also runs the interactive scenarios in `brownDwarf.e2e.ts` against the development server.
- Vitest splits the test files across two runners.
- On master, a separate runner verifies the published assets with `npm run cloud:verify`. Pull requests check that the version list matches the runtime manifest in Vitest without contacting the bucket.
- With `TITAN_BROWSER_SUITE=sharded`, Playwright excludes the files assigned to the build job and needs only the development server. Two runners share the GPU probes tagged `@slow-gpu` and five share the remaining tests. `--fully-parallel` lets Playwright split tests within a file. Each runner still uses one worker. Each browser job keeps its own report and failure diagnostics for seven days.

Leave `TITAN_BROWSER_SUITE` unset for the full local run. Use `production` for the preview checks alone or `development` for all development checks, including the interactive scenarios. To reproduce a CI shard in PowerShell, use its index and total from GitHub Actions. For a slow GPU shard, use `--grep` in place of `--grep-invert`.

```powershell
$env:TITAN_BROWSER_SUITE = 'sharded'
try {
  npm run test:browser -- --fully-parallel --grep-invert '@slow-gpu' --shard=1/5
} finally {
  Remove-Item Env:TITAN_BROWSER_SUITE
}
```

The default browser checks use SwiftShader so CI does not need a physical GPU. Playwright splits `@slow-gpu` tests in declaration order. The ice terrain catalog runs with Neptune, Uranus and Darkness. The larger rocky catalog runs with Venus and Earth. Each atmosphere group has a 15-minute timeout. The manual `checkAtmosphereTerminator()` call still checks all five planets.

To check the split after changing GPU probes, add `--list` to the command above, replace `--grep-invert` with `--grep` and run once with `--shard=1/2` and once with `--shard=2/2`.

To compare the checks on installed Chrome and its native GPU in PowerShell:

```powershell
$env:TITAN_BROWSER_CHANNEL = 'chrome'
$env:TITAN_BROWSER_GPU = 'native'
npm run test:browser
Remove-Item Env:TITAN_BROWSER_CHANNEL, Env:TITAN_BROWSER_GPU
```

For an individual manual probe, start `npm run dev`, open the app in WebGL2-capable Chrome or Firefox, and paste the following into the browser developer console. The sequence stops on a thrown failure; the black-hole depth probe runs with both 0 and 4 samples.

```js
const probes = [
  ['/tests/atmosphere/terminator.gpu.ts', 'checkAtmosphereTerminator'],
  ['/tests/blackHole/insideDepth.gpu.ts', 'checkBlackHoleInsideDepth'],
  ['/tests/star/lodPhotometry.gpu.ts', 'checkStarLodPhotometry'],
  ['/tests/star/granulationFiltering.gpu.ts', 'checkStarGranulationFiltering'],
  ['/tests/star/granulationPhotometry.gpu.ts', 'checkStarGranulationPhotometry'],
  ['/tests/star/cameraFinalization.gpu.ts', 'checkStarCameraFinalization'],
  ['/tests/star/prominences.gpu.ts', 'checkStarProminences'],
  ['/tests/graphic/stellarBloom.gpu.ts', 'checkStellarBloom'],
  ['/tests/textures/ImageBitmapLifecycle.gpu.ts', 'checkImageBitmapLifecycle'],
];
for (const [path, name] of probes) {
  const module = await import(path);
  const check = module[name];
  console.log(path, name === 'checkBlackHoleInsideDepth'
    ? [await check(0), await check(4)]
    : await check());
}
```

Context restoration tests in Vitest dispatch mocked DOM events. The ImageBitmap lifecycle GPU probe forces real context loss/restoration on an isolated renderer, verifies identical rendered pixels after source re-upload, and checks that final texture disposal closes the bitmap. It does not cover full application recovery. To check application recovery, open a WebGL scenario, obtain its WebGL context from the renderer in the debugger, call `WEBGL_lose_context.loseContext()`, then `restoreContext()` and confirm the scene renders again.

The native terrain worker cancellation check runs independently of the GPU checks. With the development server running, await it in the browser console:

```js
const { checkWorkerCancellation } = await import('/tests/terrain/WorkerCancellation.browser.ts');
console.log(await checkWorkerCancellation());
```

It queues three synthetic 1024² near-shadow tiles, releases the scenario, and checks that no abandoned callbacks run and a new native-worker result matches the warmed result. Reported timings describe this controlled synthetic load, not a production benchmark; the check has no millisecond performance threshold.

### Sustained scenario measurements

The benchmark uses the application's asset settings from Vite `.env` files and process environment overrides. For local mode, map the real resource archive as described above, then run:

```sh
npm run benchmark:browser
```

Cloud assets do not require a local archive. For the public Yandex Cloud bucket, run:

```powershell
$env:TITAN_BROWSER_CHANNEL = 'chrome'
$env:VITE_FS_DRIVER = 's3'
$env:VITE_S3_URL = 'https://storage.yandexcloud.net'
$env:VITE_FILE_BUCKET = 'textures'
npm run benchmark:browser
Remove-Item Env:TITAN_BROWSER_CHANNEL, Env:VITE_FS_DRIVER, Env:VITE_S3_URL, Env:VITE_FILE_BUCKET
```

The report records the actual browser-side storage configuration and successful asset responses. Cloud runs include real network/cache behavior; they are not directly comparable with local-archive startup timings.

This starts a separate local server on port 8093 and uses the browser's native GPU at 1280×720, DPR 1. It warms Solar system, Sagittarius A* and Alkaid once, then repeats six rounds with a ten-second camera orbit per scenario (18 measured scenario runs). This is an opt-in development-build measurement; it is not part of deployment CI. Missing assets or browser errors fail it instead of recording placeholder scenes as successful measurements.

The command writes `benchmark-results/scenario-soak.json` even if measurement setup or a run fails. The report includes environment, startup times, frame interval p50/p95/p99/max, active and post-teardown resource counts, JS heap after explicit GC, request counts, warnings and failed requests. Per-scenario summaries show how many asteroid atlas slots were ready and list any fallback reasons. Check these values before comparing startup times. Warmup rows are separate from the summaries. The run requires a native GPU and reuse of one renderer, context and canvas. On return to the menu, it checks that terrain and water groups have unregistered, the ring dust console has released the scene, and asteroid impostors have released their jobs and GPU memory.

The resource counters measure objects. Persistent Gaia and renderer caches can remain between scenarios. Compare warmed rows for the same scenario and hardware before concluding there is a leak or performance regression. No universal FPS threshold is imposed.

For isolated nebula GPU timings, run `npm run benchmark:nebula` (set `TITAN_BROWSER_CHANNEL=chrome` to use installed Chrome). This uses native WebGL2 elapsed queries around the production depth-volume pass at 1920×1080, DPR 1. It compares full/half/quarter resolution, temporal accumulation, primary steps and self-shadow steps on W26, Alkaid and both Crab layers, in close and inside views. It requires the native timer extension and rejects software rendering. It does not need downloaded texture assets.

Defaults are three rounds, 24 warmup frames and 60 measured frames per case. `TITAN_NEBULA_ROUNDS`, `TITAN_NEBULA_WARMUP` and `TITAN_NEBULA_SAMPLES` override these values; use one round and eight samples for a smoke run only. `benchmark-results/nebula/report.json` contains actual GPU/browser information, source parameters, every sample, p50/p95 and a depth-copy control; nearby PNGs are diagnostic previews. The output is replaced on the next run, so copy reports before comparing revisions. Disjoint timers, context loss and browser errors fail the run and preserve a failed report. Baking, compilation, scene preparation and readback are outside measurement. These are pass timings for baked clouds without opaque occluders or impostors, not application FPS. See the [native profiling report](docs/nebula-profiling-2026-10-18.md) for results and limits.

To change duration, scenario IDs or use installed Chrome, for example:

```powershell
$env:TITAN_BROWSER_CHANNEL = 'chrome'
$env:TITAN_SOAK_ROUNDS = '10'
$env:TITAN_SOAK_DWELL_MS = '15000'
$env:TITAN_SOAK_SCENARIOS = '1,2,13'
npm run benchmark:browser
Remove-Item Env:TITAN_BROWSER_CHANNEL, Env:TITAN_SOAK_ROUNDS, Env:TITAN_SOAK_DWELL_MS, Env:TITAN_SOAK_SCENARIOS
```

Include scenario 18 to exercise the Milky Way. The benchmark fits the complete tour into the measurement window for each visit.

The first screen loads independently of the simulation runtime. Its production browser check enforces zero WebGL contexts before selection and a 600 kB uncompressed JavaScript budget; selecting a scenario requests the deferred runtime. See [hardening results](docs/project-hardening-2026-10-18.md) for the measured before/after comparison and dependency audit.

## Data editor

The data editor is available in development mode only. Saves go through the Vite development server and update files in `storage/database`. The production build excludes the editor client, and the production preview and GitHub Pages deployment have no save API. Review and back up edited database files before committing them.

The [December audit](docs/project-audit-2026-12-27.md) covers scene teardown, GPU checks, the editor, TypeScript and the production build. The [October audit](docs/project-audit-2026-10-15.md) records the earlier validation and save-path changes.

## Data sources

The live moving-target flight regression uses the actual anime timeline, CameraController and SceneObserver. Run it separately while the app is idle; it takes about seven seconds and checks follow cancellation, arrival distance, aim, and control/speed restoration. It clears its timers and flight in a final cleanup block.

```js
const { checkMovingTargetFlight } = await import('/tests/transitions/MovingTargetFlight.browser.ts');
console.log(await checkMovingTargetFlight());
```
