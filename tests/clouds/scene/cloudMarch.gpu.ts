import { Vector3, Vector4, type ShaderMaterial } from 'three'

/** Geometry and distance sampling of the installed primary ray. */
export function checkCloudMarch(
  shader: string,
  draw: (shader: string, uniforms: ShaderMaterial['uniforms']) => number[],
  check: (ok: boolean, label: string) => void
) {
  // Exercise the actual primary-ray branch. Long empty steps used to
  // overshoot the next deck by up to 4 km, leaving rings in the gaps.
  const step = shader.match(/if \(insideLayerIntervals\(height\)\) \{([^]*?)continue;/)?.[1]
  if (!step) throw Error('Missing inter-layer march')
  for (const [height, cosine, expected] of [
    [16300, -1, 7600],
    [16300, 1, 4000],
    [16300, 0, Math.ceil(Math.sqrt(3700 * (2 * 70016300 + 3700)) / 400) * 400],
    [500, -1, 800],
    [32950, 1, 400]
  ]) {
    const [distance] = draw(
      `uniform float height;
uniform vec3 rayDirection;
void main(){
vec3 minIntervalHeights=vec3(100.,9000.,24000.);
vec3 maxIntervalHeights=vec3(1200.,20000.,33000.);
vec3 position=vec3(70000000.+height,0.,0.);
float rayDistance=0., stepSize=400., perspectiveStepScale=1.000001, maxStepSize=4000., mipLevel=1.;
${step}
gl_FragColor=vec4(rayDistance);
}`,
      { height: { value: height }, rayDirection: { value: new Vector3(cosine, Math.sqrt(1 - cosine ** 2), 0) } }
    )
    check(Math.abs(distance - expected) < 1, `Gap at ${height} m, cosine ${cosine}: ${distance} != ${expected}`)
  }
  // A close camera can look across a long empty upper envelope before
  // reaching a dense deck. Exercise the installed step schedule along
  // such a ray, without the early exits for opaque cloud or solid terrain.
  const march = shader.slice(shader.indexOf('vec4 marchClouds('))
  const start = march.slice(march.indexOf('float maxRayDistance ='), march.indexOf('vec3 position ='))
  const advance = march.match(/\/\/ Take a shorter step[^]*?(?=\n {2}\})/)?.[0]
  if (!advance) throw Error('Missing primary march advance')
  for (const [minStep, limit, count, distance] of [
    [25, 1000, 768, 120000],
    [50, 1000, 512, 120000],
    [100, 1000, 256, 120000],
    [200, 4000, 384, 220000],
    [400, 4000, 256, 220000],
    [800, 4000, 128, 220000]
  ]) {
    const marchFrom = (entry: number) =>
      draw(
        `uniform vec2 rayNearFar;
void main() {
const float jitter=.25, perspectiveStepScale=1.000001;
const float minStepSize=${minStep}., maxStepSize=${limit}.;
const int maxIterationCount=${count};
float nearSample=0., farSample=0., reached=0., samples=0.;
${start}
  if(i==0) nearSample=rayDistance;
  samples += 1.;
  if(rayDistance >= ${distance}.) { reached=1.; farSample=stepSize; break; }
  ${advance}
}
gl_FragColor=vec4(reached,nearSample,farSample,samples);
}`,
        { rayNearFar: { value: [entry, entry + distance + limit] } }
      )
    const [hit, first, last, steps] = marchFrom(0)
    check(hit === 1 && last <= limit, `Missed deck at ${distance} m with ${count} steps of ${minStep} m`)
    check(first <= minStep && first >= 0, 'Long sightlines retain fine detail at the camera')
    // Reserve room to keep marching beyond the edge on grazing rays.
    const budget = limit === 1000 ? 0.75 : 0.56
    check(steps <= count * budget, `Long cloud sightline used ${steps} of ${count} steps`)
    // An exterior view of a giant should spend fewer samples across
    // a belt. Preserve the entrance grid and ease into the finer sampling
    // as the camera approaches the upper layer.
    const [visible, startStep, endStep, overhead] = marchFrom(12000)
    check(visible === 1 && endStep <= limit && Math.abs(first - startStep) < 1, 'Exterior grid at ' + minStep)
    check(
      limit === 4000 ? overhead <= steps * 0.95 && overhead >= steps * 0.75 : Math.abs(overhead - steps) <= 1,
      `Exterior sightline at ${minStep} m used ${overhead} steps vs ${steps} in flight`
    )
    if (limit === 4000) {
      const halfway = marchFrom(5000)[3]
      check(halfway < steps && halfway > overhead, 'Gradual return to the in-flight grid at ' + minStep)
    }
  }

  // The footprint of a resolved billow depends on its size, not just
  // distance. Count the vacuum between the eye and the first sample.
  const level = march.match(/float mipLevel = [^;]*;/)?.[0]
  if (!level) throw Error('Missing sampling level')
  const setup = start.slice(0, start.indexOf('for (int i ='))
  const mip = (metres: number, entry: number, distance: number, minStep = 200) =>
    draw(
      `uniform vec4 cloudDomain[4];
     uniform vec2 rayNearFar;
     uniform float samplePosition, minStepSize;
     const float maxStepSize = 4000., jitter = .25, perspectiveStepScale = 1.000001;
     const int maxIterationCount = 384;
     const float rayStartTexelsPerPixel = 1.;
     void main() {
       ${setup}
       rayDistance = samplePosition;
       ${level}
       gl_FragColor = vec4(mipLevel);
     }`,
      {
        cloudDomain: { value: [1, 2, 4, 9].map((scale) => new Vector4(1 / (metres * scale), 0, 1, 0)) },
        rayNearFar: { value: [entry, entry + distance] },
        samplePosition: { value: distance },
        minStepSize: { value: minStep }
      }
    )[0]
  const reference = mip(12000, 0, 60000)
  check(reference > 0.25 && reference < 1, 'Fine cells keep a local sun ray at 60 km')
  check(Math.abs(mip(60000, 0, 300000) - reference) < 0.02, 'Large cells hold their shape at the same angular size')
  check(Math.abs(mip(60000, 220000, 80000) - reference) < 0.02, 'The path before the cloud shell counts for detail')
  const exterior = mip(60000, 12000, 288000, 800)
  const approaching = mip(60000, 5000, 295000, 800)
  const inside = mip(60000, 0, 300000, 800)
  check(Math.abs(inside - reference) < 0.02, 'Low preserves the local footprint in flight')
  check(
    exterior > approaching && approaching > inside && exterior < 1.1,
    'The exterior filter opens gradually on approach: ' + [exterior, approaching, inside]
  )

  // The camera height uniform and the ray/sphere roots round separately
  // in FP32. At a shell boundary the entry can be just behind the camera.
  const nearFar = shader.match(/vec2 getRayNearFar\([^]*?\n\}/)?.[0]
  if (!nearFar) throw Error('Missing cloud interval')
  const bounds = (height: number, entry: number, exit: number, ground: boolean) =>
    draw(
      `struct IntersectionResult { bool ground; vec4 first; vec4 second; };
uniform float cameraHeight, entry, rayExit;
uniform bool hitsGround;
const float minHeight=1000., maxHeight=12000., cameraNear=.5, maxRayDistance=2e6;
${nearFar}
void main() {
IntersectionResult hit = IntersectionResult(hitsGround, vec4(0.,16000.,entry,0.), vec4(0.,entry,rayExit,0.));
gl_FragColor=vec4(getRayNearFar(hit),0.,1.);
}`,
      {
        cameraHeight: { value: height },
        entry: { value: entry },
        rayExit: { value: exit },
        hitsGround: { value: ground }
      }
    )
  const above = bounds(12000, -0.5, 800000, true)
  check(above[0] >= 0 && above[0] < 1 && above[1] === 16000, 'Inward ray lost at upper cloud boundary')
  const below = bounds(999.99, -0.25, 11000, false)
  check(below[0] >= 0 && below[0] < 1 && below[1] === 11000, 'Upward ray lost at lower cloud boundary')
  check(bounds(12000, -1, -1, false)[1] < 0, 'Missed shell stays empty')
  check(bounds(14500, 2500, 900000, true)[0] === 2500, 'Exterior ray starts on shell')
}
