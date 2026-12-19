import type { ShaderMaterial } from 'three'
import { sceneCloudLightGLSL } from '@/core/clouds/receivers/sceneCloudLight'

/** Trace where the actual cloud material looks up a vertical shadow edge.
 * A short ray has a crisp edge, a distant deck integrates both sides over
 * several frames. Both use a single sample outside the grazing PCF path. */
export function checkDistantDeckShadow(
  shader: string,
  draw: (fragment: string, uniforms: ShaderMaterial['uniforms']) => number[],
  check: (condition: boolean, label: string) => void
): void {
  const filter = shader.match(/float sampleShadowOpticalDepthPCF\([^]*?\n\}/)?.[0]
  if (!filter) throw new Error('Missing cloud shadow sampler')
  const fragment = `
#define SHADOW_SAMPLE_COUNT 1
const float PI2 = 6.28318530718;
const vec2 temporalJitter = vec2(0.), resolution = vec2(1.), shadowTexelSize = vec2(1./1024.);
uniform float phase, distanceToLayer, clipScale;
mat4 shadowMatrices[1];
vec2 hit; int calls = 0;
float interleavedGradientNoise(vec2 p) { return phase; }
vec2 vogelDisk(int i, int n, float phi) { return vec2(0.); }
vec2 getShadowUv(vec3 world, int index) { return vec2(.5); }
float readShadowOpticalDepth(vec2 uv, float top, float skip, int index) {
  calls++;
  hit = uv - .5;
  return step(.5003,uv.x);
}
${filter}
void main() {
  shadowMatrices[0] = mat4(clipScale);
  float occlusion = sampleShadowOpticalDepthPCF(vec3(0.),distanceToLayer+10000.,10000.,0.,0);
  gl_FragColor = vec4(hit*1024.,float(calls),occlusion);
}`
  const probe = (distance: number, phase = 0, scale = 5e-6) =>
    draw(fragment, {
      distanceToLayer: { value: distance },
      phase: { value: phase },
      clipScale: { value: scale }
    })
  const local = probe(18000)
  check(local[0] === 0 && local[1] === 0 && local[2] === 1, 'Local shadows stay sharp')
  const ring = Array.from({ length: 8 }, (_, i) => probe(90000, i / 8))
  const average = (c: number) => ring.reduce((s, v) => s + v[c], 0) / ring.length
  check(
    ring.every(([x, y, n]) => n === 1 && Math.hypot(x, y) <= 7.01),
    'Bounded single-sample deep shadow'
  )
  check(Math.hypot(average(0), average(1)) < 0.02, 'No lateral drift of the shadow')
  check(average(3) >= 0.25 && average(3) <= 0.75, 'Soft shadow over a deep deck: ' + average(3))
  const radius = (v: number[]) => Math.hypot(v[0], v[1])
  const relative = radius(ring[0]) / radius(probe(90000, 0, 2.5e-6))
  check(Math.abs(relative - 2) < 0.02, 'Penumbra has the same physical width across cascades: ' + relative)
  check(radius(probe(400000, 0, 0.002)) < 7.01, 'Grazing penumbra stays local to the footprint')
}

/** Execute the installed solar block: dark samples must not read density or the shadow map. */
export function checkSceneCloudSunShadowCulling(
  shader: string,
  draw: (fragment: string, uniforms: ShaderMaterial['uniforms']) => number[],
  check: (condition: boolean, label: string) => void,
  scaledLayers = false
): void {
  const march = shader.match(/float sceneCloudMarchSunOpticalDepth\([^]*?\n\}/)?.[0]
  const block = shader.match(/ {6}\/\/ March optical depth to the sun[^]*?(?= {6}vec3 radiance = vec3\(0.0\);)/)?.[0]
  if (!march || !block) throw new Error('Missing installed scene sun march or its call site')
  const fragment = `
uniform float fixtureMu, fixtureHeight, fixtureLambert;
uniform int maxIterationCountToSun;
uniform bool fixtureLight;
const float bottomRadius = 6360000.0, maxHeight = 8000.0, shadowTopHeight = 8000.0;
const float maxShadowFilterRadius = 1.0, mipLevel = 0.0, jitter = 0.5;
int fixtureSamples = 0, fixtureTailSamples = 0;
float fixtureTailStart = 0.0;
struct WeatherSample { float density; };
struct MediaSample { float extinction; vec4 weight; };
const vec4 cloudThickness = vec4(3000., 18000., 50000., 0.);
uniform vec4 fixtureWeights;
float remap(float x, float a, float b, float c, float d) { return mix(c, d, (x-a)/(b-a)); }
float remapClamped(float x, float a, float b) { return clamp((x-a)/(b-a), 0.0, 1.0); }
float raySphereSecondIntersection(vec3 origin, vec3 direction, vec3 center, float radius) { return 12000.0; }
vec2 getGlobeUv(vec3 position) { return vec2(0.0); }
WeatherSample sampleWeather(vec2 uv, float height, float mip) { return WeatherSample(1.0); }
MediaSample sampleMedia(WeatherSample weather, vec3 position, vec2 uv, float mip, float jitter) {
  fixtureSamples++;
  return MediaSample(0.001,vec4(0.));
}
float sampleShadowOpticalDepth(vec3 position, float start, float radius, float jitter) {
  fixtureTailSamples++;
  fixtureTailStart = start;
  return 0.8;
}
${sceneCloudLightGLSL}
${march}
void main() {
  vec3 surfaceNormal = vec3(sqrt(1.0-fixtureMu*fixtureMu), 0.0, fixtureMu);
  vec3 sunDirection = vec3(0.0, 0.0, 1.0);
  vec3 position = surfaceNormal * (bottomRadius + fixtureHeight);
  float height = fixtureHeight;
  MediaSample media = MediaSample(.001, fixtureWeights);
${block}
  vec3 direct, ambient;
  sceneCloudSplitLight(fixtureMu, vec3(1.0), vec3(0.5), vec3(1.0), fixtureLambert, 0.6, direct, ambient);
  gl_FragColor = fixtureLight
    ? vec4(direct.x, ambient.x, float(fixtureSamples), float(fixtureTailSamples))
    : vec4(opticalDepth, float(fixtureSamples), float(fixtureTailSamples), fixtureTailStart);
}`
  if (scaledLayers) {
    // Layer dimensions are in metres. A fixed Earth-sized shadow ray
    // overshoots a thin shelf and barely enters a giant convective cell.
    const cases = [
      [1, 0, 0, 0],
      [0, 1, 0, 0],
      [0.5, 0.5, 0, 0],
      [0, 0, 1, 0]
    ]
    const distances = cases.map((weight) => {
      const [depth, samples, tails, distance] = draw(fragment, {
        fixtureMu: { value: 0.6 },
        fixtureHeight: { value: 4000 },
        fixtureWeights: { value: weight },
        maxIterationCountToSun: { value: 4 },
        fixtureLight: { value: false }
      })
      check(samples === 4 && tails === 1 && distance <= 12000, 'Shadow respects sample and distance bounds')
      check(Math.abs(depth - (distance * 0.001 + 0.8)) < 1e-4, 'Scaled local and shadow-map intervals meet')
      return distance
    })
    const [small, large, mix, clipped] = distances
    check(small > 0 && large > 3 * small && clipped > large, 'Self-shadow follows layer depth: ' + distances)
    check(mix > small && mix < large, 'Overlapping layers interpolate the local shadow range')
    return
  }

  // The reference ramp starts at -0.08; even its first nonzero twilight samples keep full shadows.
  for (const [mu, lit] of [
    [-1, false],
    [-0.0801, false],
    [-0.08, false],
    [-0.0799, true],
    [-0.04, true],
    [0, true],
    [0.5, true],
    [1, true]
  ] as const)
    for (const budget of [1, 2, 4])
      for (const [height, tail] of [
        [6000, true],
        [8500, false]
      ] as const) {
        const value = draw(fragment, {
          fixtureMu: { value: mu },
          fixtureHeight: { value: height },
          maxIterationCountToSun: { value: budget },
          fixtureLight: { value: false },
          fixtureLambert: { value: 0.8 }
        })
        const label = `sun culling mu${mu}/budget${budget}/height${height}: ${value}`
        check(value.every(Number.isFinite), `${label}: finite`)
        check(Math.abs(value[0] - (lit ? (tail ? 2.0 : 1.2) : 0.0)) < 1e-6, `${label}: optical depth`)
        check(value[1] === (lit ? budget : 0), `${label}: local density sample budget`)
        check(value[2] === (lit && tail ? 1 : 0), `${label}: shadow-map sample budget`)
        check(value[3] === (lit && tail ? 1200 : 0), `${label}: complementary tail offset`)
      }
  for (const mu of [-1, -0.0801, -0.08])
    for (const [lambert, ambient] of [
      [0, 0],
      [0.8, 0.24],
      [1, 0.3]
    ]) {
      const value = draw(fragment, {
        fixtureMu: { value: mu },
        fixtureHeight: { value: 6000 },
        maxIterationCountToSun: { value: 4 },
        fixtureLight: { value: true },
        fixtureLambert: { value: lambert }
      })
      check(value[0] === 0, `culled sun has exactly zero reference direct light at ${mu}/${lambert}: ${value}`)
      check(Math.abs(value[1] - ambient) < 1e-6, `night ambient survives at ${mu}/${lambert}: ${value}`)
      check(value[2] === 0 && value[3] === 0, `night ambient needs no solar shadow samples: ${value}`)
    }
}
