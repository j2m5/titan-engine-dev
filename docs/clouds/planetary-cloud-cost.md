# Planetary cloud measurements, 2026-12-17 and 2026-12-18

## What these numbers cover

These are diagnostic measurements on AMD Radeon(TM) Graphics (0x1638),
ANGLE D3D11, hardware WebGL 2, Headless Chrome 159, Windows and DPR 1.
The planned RTX 5070 Ti comparison remains open. For the December 18
stage timings, only one GPU benchmark ran at a time. The earlier full-frame
matrix ran alongside other scene checks. Contention and differences in the
occupied area make it difficult to isolate shader cost in that matrix.

The reference uses the renderer from `67d60916` with measurement support
through `b8518e84`. The first Jupiter 1080p matrix measured `386c6a40`. The Earth matrices
and Jupiter 1440p measured `bace7236`, after skipping inactive channels
and smoothing the giant horizon. These early measurements predate the
oblique-ray attenuation fix in `ec741170` and the coordinate tolerance
adjustment in `57920971`. Each pair uses the same
source IDs, camera, projection, surface coordinates, render targets, epoch
2451545 and browser. The Earth views use 12 and 6 km and the Jupiter views
use 40 and 20 km. The map-derived RGBA hash may differ. The overhead Jupiter
view also gives a close coverage match. On Earth the same poses see
different cloud fractions.

Each interval uses **64 consecutive GPU queries** after 120 stable frames.
This covers one complete noise cycle per repetition. The standard
[benchmark](scene-clouds.md#reusable-gpu-benchmark) uses 512 samples for
each of five stages. The matrix here uses `--stage=frame --samples=64
--repeats=2` to fit the available hardware. The local copies used extended
deadlines and stopped new resource requests after the first stable pose
to avoid repeated unrelated moon loads during timing. This limit applies
only to the two measurement copies. The application flight keeps live
asset streaming.

The full-frame matrix reports GPU milliseconds, rounded to one decimal.
Changes are calculated from unrounded values, with each repeat independent.
Memory counts the warmed unique weather and render target payloads,
including depth and mipmaps. Driver allocations, process memory and shared
scene assets are outside this estimate. The suggested limits are +5% on
Low and Medium, +15% on High and +16 MiB per active body.

Local evidence lives in `benchmark-results/planetary-clouds-2026-12-17/`.
Each body and resolution has `before/` and `after/` directories with PNGs
and raw `report.json`, plus `comparison.txt` from the paired Vitest check.
The snapshots run inside a parent checkout, so its Git metadata may refer
to the parent revision. Use the revisions above to reproduce the renderers.

## Reading the results

The measured texture and render target payload stays unchanged in all
matched views. The weather still fits in one RGBA texture. Frame time
exceeds the proposed limits in multiple views. In the early matrix the Earth 1440p High interior median grew from
695–725 ms to 2075–2083 ms. The two 1440p Medium interior medians on Earth
changed by −1% and −4%. Treat the early matrix as diagnostic. Its Earth
12 km view coincided with the upper shell, where a rounding defect could
discard the entire ray. The later per-stage comparison repeats both Earth
poses with the corrected intersection.

A fragmented layer exposes more of the ray behind it. The march can
continue past the first cloud into another layer, and nonempty steps now
sample both a group and its smaller lobes. Shadows use the same shapes.
The shader already skips inactive channels, samples outside the vertical
bounds and empty coverage. The primary ray now jumps to the first fine
sample in the next shell. This removes the rings caused by a long step
landing inside the deck. Two further experiments would be conservative
skipping inside sparse regions of a layer and caching the slowly varying
group term for secondary light rays. Compare silhouette, small shadow detail and temporal stability
in the fixed views before adopting either change. Keep the existing
sampling resolution and all layers.

### Automated checks and assets

The unfiltered Vitest suite runs independently of the paired-report check.
Of the 46 conditional skips, 43 require files missing from the local texture
archive. These are `terrain/landmarks` (37), `terrain/midbandBuildBudget` (3),
`terrain/detailTextureStats`, `terrain/poolValveMoon` and
`terrain/rockyLodBudget` (one each). The others are the opt-in performance
test in `asteroidBelt/SectorGridLazy`, the alternative no-tint configuration
of `w26/W26Nivalis`, and the hardware comparison in
`clouds/scene/cloudBudget`. The latter runs separately with the saved pairs.

The project bucket served the original maps for the main flight. The client
used locally generated Titan and Yavin IV coverage. The complete texture
manifest could not be verified against this partial local archive. See the
[asset instructions](scene-clouds.md#generating-yavin-iv) for both builds.
The Earth lab ran 457 checks and the Jupiter lab completed its five views.
The separate lab comparison also includes the six Earth weather regions.

### Flight in the application, December 18

The full flight on `57920971` covered 17 profiles, including the analytical
fallback under the Sgr A* lens. It passed 1,047 checks in 37 cases, recorded
310 checkpoints and reported zero WebGL errors. The three matched exits
each returned to one geometry and two textures, with no cloud, derivative,
depth or compositor owner. The earlier component probes ran separately.
The lighting fault-injection check deliberately invalidates a program. Its
warning fell within the recorded failure window.

The measurements below are absolute GPU milliseconds at **1280 × 800,
Medium**, DPR 1, in the main application. Each row has 64 valid full-frame
queries, with captures outside timing. The Jupiter camera points inward.
The original renderer did not cover these routes.

| Body and height | p50 ms | p95 ms | Peak MiB |
| --- | ---: | ---: | ---: |
| Jupiter −100 km | 18.66 | 19.55 | 58.67 |
| Jupiter −350 km | 5.77 | 16.22 | 58.67 |
| Jupiter −500 km | 7.60 | 18.47 | 58.67 |
| Yavin IV +23.7 km | 197.88 | 198.73 | 56.10 |

At and below the dark boundary the detail passes stop. The warmed targets
remain available for the return trip. Peak MiB covers the owned payload
during each interval. Raw timings, per-frame counters and the exit states
are in the local `tmpscreenshots/scene-clouds-initial/flight-evidence.json`.

The second **full application flight on `38ebcd22`** used the final
shader, including the shell boundary, gap and noise optimizations. All
1,047 checks across the same 37 cases and 310 checkpoints passed again.
There were zero WebGL errors. For every one of the 12 giants, the
depth, cloud and shadow counters stayed constant across the six views
at −350 and −500 km. All three exits returned to the original counts.
The same measurement settings gave the following results, stored in
`tmpscreenshots/scene-clouds/flight-evidence.json`.

| Body and height | p50 ms | p95 ms | Peak MiB |
| --- | ---: | ---: | ---: |
| Jupiter −100 km | 18.17 | 18.36 | 58.67 |
| Jupiter −350 km | 3.92 | 4.28 | 58.67 |
| Jupiter −500 km | 3.95 | 4.23 | 58.67 |
| Yavin IV +23.7 km | 199.58 | 200.35 | 56.10 |

The final lighting probe passed 4,936 checks. Both labs were repeated.
The Earth lab passed 457 checks. Jupiter released its resources and
its orbital on/off comparison had zero changed pixels. Neither lab
reported an unexpected WebGL error.

## Per-stage comparison, December 18

Both pairs use **Low, 1920 × 1080**, `--stage=all --samples=64 --repeats=1`.
The reference is the same as in the early matrix. Jupiter uses `af573170`,
which advances directly to the next shell. Earth uses `1cf54ef7`, which
also keeps the forward interval if the shell entry rounds behind the eye.
Local evidence is in `stages-jupiter` and `stages-earth`. Each paired
report passed the hardware, input and sampling compatibility checks.

The first table reads **before → after**. Visible area counts resolved
pixels with cloud alpha ≥0.1. Mean alpha includes the empty pixels. This
readback runs outside the timing intervals. Preparation and stability
are elapsed wall time including asset waits, shader compilation as applicable
and, for stability, 120 consecutive frames. The first pose includes cold
loads and CPU contention. The second can reuse the mask. Peak MiB uses
the same payload accounting as the flight.

| Body and pose | Visible % | Mean alpha % | Prepared seconds | Stable seconds | Peak MiB |
| --- | ---: | ---: | ---: | ---: | ---: |
| Jupiter above | 57.5 → 58.9 | 50.1 → 52.8 | 17.33 → 12.12 | 137.76 → 110.91 | 100.4 → 100.4 |
| Jupiter inside | 100.0 → 79.0 | 80.1 → 60.6 | 0.05 → 0.05 | 6.11 → 5.77 | 100.4 → 100.4 |
| Earth above | 59.6 → 29.5 | 44.4 → 10.7 | 73.60 → 68.36 | 293.63 → 284.08 | 102.4 → 102.4 |
| Earth inside | 100.0 → 42.5 | 98.2 → 22.8 | 0.19 → 0.19 | 25.44 → 27.92 | 102.4 → 102.4 |

The next table gives GPU milliseconds. Each stage is measured in its own
interval. The full frame includes other work and the rows cannot be added.

| Body and pose | Interval | p50 before | p50 after | p95 before | p95 after |
| --- | --- | ---: | ---: | ---: | ---: |
| Jupiter above | cloud-current | 15.22 | 27.96 | 15.46 | 28.33 |
| Jupiter above | cloud-resolve | 0.66 | 0.66 | 0.68 | 0.87 |
| Jupiter above | shadows | 2.42 | 3.14 | 2.46 | 3.32 |
| Jupiter above | depth | 9.96 | 4.47 | 10.76 | 5.40 |
| Jupiter above | frame | 56.35 | 56.49 | 57.10 | 57.65 |
| Jupiter inside | cloud-current | 9.50 | 16.36 | 9.59 | 16.57 |
| Jupiter inside | cloud-resolve | 0.68 | 0.67 | 0.71 | 0.73 |
| Jupiter inside | shadows | 2.43 | 3.13 | 2.47 | 3.25 |
| Jupiter inside | depth | 8.84 | 4.39 | 9.58 | 5.03 |
| Jupiter inside | frame | 47.65 | 44.87 | 48.23 | 46.68 |
| Earth above | cloud-current | 21.36 | 18.10 | 21.61 | 18.41 |
| Earth above | cloud-resolve | 0.40 | 0.40 | 0.42 | 0.41 |
| Earth above | shadows | 4.70 | 4.86 | 5.75 | 5.08 |
| Earth above | depth | 53.77 | 54.24 | 55.17 | 79.96 |
| Earth above | frame | 191.05 | 187.83 | 192.90 | 190.21 |
| Earth inside | cloud-current | 5.46 | 25.62 | 5.51 | 26.03 |
| Earth inside | cloud-resolve | 0.41 | 0.41 | 0.42 | 0.42 |
| Earth inside | shadows | 4.42 | 4.83 | 5.03 | 5.02 |
| Earth inside | depth | 64.81 | 65.16 | 65.08 | 65.42 |
| Earth inside | frame | 200.47 | 219.63 | 201.10 | 220.46 |

* Above Jupiter the visible fraction differs by 1.5 percentage points.
  Median volume time rose by 12.74 ms. Depth fell by 5.49 ms with the
  reference mesh hidden. The independently timed full frame rose 0.2%
  at the median and 1.0% at p95. Inside the layer both full-frame times
  fell, with 21 percentage points less visible coverage.
* On Earth at 12 km, both full-frame times fell slightly. The corrected
  case shows clouds over 29.5% of the image. An earlier diagnostic at
  the exact same altitude gave 0% even though the views one metre above
  and below had clouds. It is retained under `earth-boundary-diagnostic`
  and excluded from this table.
* At 6 km on Earth the full-frame median increased **9.6%** and p95
  **9.6%**, exceeding the Low target. The original view was almost
  opaque. The new view looks between layers. The median raymarch grew
  by 20.16 ms, while shadows, resolve and depth each changed by under
  0.5 ms. The repeated measurements below include a separate area comparison.

## Repeat after the final noise lookup change, December 18

The shader now rejects heights outside the possible bank and cirrus
envelopes before sampling the 3D noise. Once the group height is known,
it can also skip fine cells outside that bank, spine or cumulus crown.
Both rendering and shadow rays retain the distant mask. At the same height
on the GPU test fixture the four-channel sample originally issued nine
shape reads. It now issues at most four. The layers, ray resolution, step
size, lighting and noise textures are unchanged.

The repeated Earth comparison used Low at 1920 × 1080 with two repeats
of 64 samples for each timed stage after warmup. The `final-earth` pair
uses the same checked camera, source and buffer settings as the previous
stage table. It timed only `cloud-current` and `frame` in separate intervals.
Both runs allocated 102.4 MiB at peak. Timings are GPU milliseconds.
Percentage changes refer only to the same fixed pose in the same repeat.

| View | Run | Visible % | Mean alpha % | Volume p50 / p95 | Frame p50 / p95 | Δ frame p50 / p95 |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Original 12 km | 1 | 59.6 | 44.4 | 21.38 / 21.56 | 189.29 / 192.47 | — |
| Original 12 km | 2 | 59.6 | 44.4 | 21.35 / 21.60 | 189.09 / 191.62 | — |
| New 12 km | 1 | 29.4 | 10.7 | 17.63 / 17.86 | 185.13 / 186.43 | -2.2% / -3.1% |
| New 12 km | 2 | 29.4 | 10.7 | 17.60 / 17.95 | 185.11 / 185.56 | -2.1% / -3.2% |
| Similar area 12 km | 1 | 61.7 | 22.9 | 20.69 / 20.96 | 278.56 / 279.56 | — |
| Similar area 12 km | 2 | 61.7 | 22.9 | 20.70 / 20.95 | 278.64 / 279.54 | — |
| Original 6 km | 1 | 100.0 | 98.2 | 5.46 / 5.50 | 196.54 / 198.47 | — |
| Original 6 km | 2 | 100.0 | 98.2 | 5.47 / 5.50 | 196.47 / 197.12 | — |
| New 6 km | 1 | 42.5 | 22.8 | 24.07 / 24.43 | 216.02 / 216.88 | +9.9% / +9.3% |
| New 6 km | 2 | 42.5 | 22.8 | 24.11 / 24.42 | 216.23 / 218.24 | +10.1% / +10.7% |
| Similar area 6 km | 1 | 99.9 | 88.4 | 15.76 / 16.07 | 169.15 / 169.82 | — |
| Similar area 6 km | 2 | 99.9 | 88.4 | 15.79 / 16.15 | 169.15 / 169.71 | — |

The supplemental views were selected by area, without using their timing.
At 12 km the pitch changed from 8° to 30° down at the same surface point.
At 6 km the camera looks 28° down over the dense daylight region from
the application flight, UV (0.6103515625, 0.150390625). This matches
visible fraction to within 2.2 percentage points. Mean opacity still
differs and the new frustum changes terrain cost. These rows illustrate
workloads at comparable coverage and do not determine the budget.
See `final-earth/after/area.json` for the tested poses and samples.

The 6 km volume median fell from 25.62 ms in the previous stage run to
24.07–24.11 ms with early rejection. At 12 km it fell from 18.10 ms to
17.60–17.63 ms. At 6 km the fixed-pose **full frame still misses the
5% goal**, by roughly five percentage points. The denser area reaches
high opacity sooner, which can end the march earlier. A follow-up should
profile rays in the breaks between clouds, including light rays and the
high layer. The earlier Medium and High matrices have not been repeated
with this last optimization.

## Full-frame matrix

### Earth at 1920 × 1080

| View | Run | p50 before | p50 after | Δ | p95 before | p95 after | Δ | After MiB | Δ bytes |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| low above | 1 | 195.1 | 245.1 | +26% | 197.4 | 304.4 | +54% | 102.4 | 0 |
| low above | 2 | 194.4 | 222.2 | +14% | 197.5 | 291.6 | +48% | 102.4 | 0 |
| low inside | 1 | 204.2 | 236.7 | +16% | 223.4 | 321.5 | +44% | 102.4 | 0 |
| low inside | 2 | 199.1 | 238.6 | +20% | 204.9 | 267.3 | +30% | 102.4 | 0 |
| medium above | 1 | 280.9 | 342.4 | +22% | 287.1 | 449.0 | +56% | 112.7 | 0 |
| medium above | 2 | 282.3 | 376.4 | +33% | 295.4 | 419.7 | +42% | 112.7 | 0 |
| medium inside | 1 | 233.4 | 492.7 | +111% | 238.3 | 569.9 | +139% | 112.7 | 0 |
| medium inside | 2 | 232.3 | 498.8 | +115% | 236.4 | 647.9 | +174% | 112.7 | 0 |
| high above | 1 | 699.6 | 840.6 | +20% | 792.8 | 968.9 | +22% | 148.4 | 0 |
| high above | 2 | 661.6 | 806.7 | +22% | 696.2 | 887.3 | +27% | 148.4 | 0 |
| high inside | 1 | 416.7 | 821.1 | +97% | 448.2 | 1042.9 | +133% | 148.4 | 0 |
| high inside | 2 | 439.3 | 659.8 | +50% | 473.4 | 689.4 | +46% | 148.4 | 0 |

### Earth at 2560 × 1440

| View | Run | p50 before | p50 after | Δ | p95 before | p95 after | Δ | After MiB | Δ bytes |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| low above | 1 | 455.6 | 409.5 | -10% | 572.0 | 481.2 | -16% | 170.7 | 0 |
| low above | 2 | 525.4 | 407.6 | -22% | 717.2 | 470.2 | -34% | 170.7 | 0 |
| low inside | 1 | 398.5 | 365.0 | -8% | 442.4 | 373.1 | -16% | 170.7 | 0 |
| low inside | 2 | 331.2 | 378.0 | +14% | 353.8 | 396.1 | +12% | 170.7 | 0 |
| medium above | 1 | 476.3 | 597.5 | +25% | 508.6 | 654.4 | +29% | 187.4 | 0 |
| medium above | 2 | 487.6 | 700.0 | +44% | 580.9 | 907.6 | +56% | 187.4 | 0 |
| medium inside | 1 | 533.0 | 529.1 | -1% | 551.1 | 574.4 | +4% | 187.4 | 0 |
| medium inside | 2 | 538.7 | 517.4 | -4% | 689.8 | 566.0 | -18% | 187.4 | 0 |
| high above | 1 | 2137.4 | 2352.2 | +10% | 2834.9 | 2616.1 | -8% | 236.8 | 0 |
| high above | 2 | 2107.3 | 2218.1 | +5% | 2166.4 | 2534.9 | +17% | 236.8 | 0 |
| high inside | 1 | 725.3 | 2083.4 | +187% | 761.8 | 2207.9 | +190% | 236.8 | 0 |
| high inside | 2 | 695.0 | 2075.2 | +199% | 745.6 | 2406.6 | +223% | 236.8 | 0 |

### Jupiter at 1920 × 1080

| View | Run | p50 before | p50 after | Δ | p95 before | p95 after | Δ | After MiB | Δ bytes |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| low above | 1 | 59.6 | 120.0 | +101% | 62.1 | 154.9 | +149% | 100.4 | 0 |
| low above | 2 | 59.3 | 96.6 | +63% | 72.0 | 102.5 | +42% | 100.4 | 0 |
| low inside | 1 | 46.9 | 71.0 | +51% | 48.6 | 87.1 | +79% | 100.4 | 0 |
| low inside | 2 | 46.9 | 72.8 | +55% | 49.0 | 79.3 | +62% | 100.4 | 0 |
| medium above | 1 | 103.4 | 257.7 | +149% | 110.8 | 292.0 | +164% | 109.9 | 0 |
| medium above | 2 | 104.8 | 225.4 | +115% | 114.3 | 287.7 | +152% | 109.9 | 0 |
| medium inside | 1 | 87.9 | 202.3 | +130% | 89.1 | 226.7 | +154% | 109.9 | 0 |
| medium inside | 2 | 89.0 | 184.4 | +107% | 91.0 | 221.4 | +143% | 109.9 | 0 |
| high above | 1 | 281.0 | 794.6 | +183% | 300.4 | 850.5 | +183% | 140.4 | 0 |
| high above | 2 | 280.2 | 789.9 | +182% | 284.8 | 801.4 | +181% | 140.4 | 0 |
| high inside | 1 | 291.3 | 727.1 | +150% | 294.4 | 734.4 | +149% | 140.4 | 0 |
| high inside | 2 | 291.2 | 726.4 | +149% | 296.4 | 735.4 | +148% | 140.4 | 0 |

### Jupiter at 2560 × 1440

| View | Run | p50 before | p50 after | Δ | p95 before | p95 after | Δ | After MiB | Δ bytes |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| low above | 1 | 103.2 | 104.4 | +1% | 107.5 | 108.9 | +1% | 173.3 | 0 |
| low above | 2 | 102.7 | 93.4 | -9% | 104.2 | 96.7 | -7% | 173.3 | 0 |
| low inside | 1 | 82.3 | 77.8 | -5% | 86.5 | 94.6 | +9% | 173.3 | 0 |
| low inside | 2 | 83.5 | 78.0 | -7% | 97.9 | 164.7 | +68% | 173.3 | 0 |
| medium above | 1 | 180.7 | 238.5 | +32% | 183.5 | 242.2 | +32% | 188.7 | 0 |
| medium above | 2 | 181.5 | 233.4 | +29% | 185.5 | 235.6 | +27% | 188.7 | 0 |
| medium inside | 1 | 145.7 | 168.1 | +15% | 150.0 | 170.2 | +13% | 188.7 | 0 |
| medium inside | 2 | 145.4 | 168.8 | +16% | 148.3 | 171.0 | +15% | 188.7 | 0 |
| high above | 1 | 458.5 | 727.7 | +59% | 476.5 | 875.0 | +84% | 228.8 | 0 |
| high above | 2 | 455.3 | 728.2 | +60% | 464.0 | 836.4 | +80% | 228.8 | 0 |
| high inside | 1 | 485.1 | 557.5 | +15% | 581.3 | 667.1 | +15% | 228.8 | 0 |
| high inside | 2 | 491.1 | 556.1 | +13% | 657.9 | 643.3 | -2% | 228.8 | 0 |
