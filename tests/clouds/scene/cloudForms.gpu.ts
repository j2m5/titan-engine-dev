import { Data3DTexture, LinearFilter, RedFormat, RepeatWrapping, Vector3, Vector4, type ShaderMaterial } from 'three'
import { CloudsEffect } from '@takram/three-clouds'
import { PerspectiveCamera } from 'three'
import { adaptCloudAppearanceShader } from '@/core/clouds/appearance/cloudAppearanceShader'

export function checkCloudForms(
  draw: (shader: string, uniforms: ShaderMaterial['uniforms']) => number[],
  check: (ok: boolean, label: string) => void
) {
  const effect = new CloudsEffect(new PerspectiveCamera())
  const noise = new Data3DTexture(
    Uint8Array.from({ length: 512 }, (_, i) => 92 + ((i * 73 + Math.floor(i / 9)) % 160)),
    8,
    8,
    8
  )
  noise.format = RedFormat
  noise.wrapS = noise.wrapT = noise.wrapR = RepeatWrapping
  noise.minFilter = noise.magFilter = LinearFilter
  noise.needsUpdate = true
  try {
    // Exercise the actual primary-ray branch. Long empty steps used to
    // overshoot the next deck by up to 4 km, leaving rings in the gaps.
    const shader = adaptCloudAppearanceShader(effect.cloudsPass.currentMaterial.fragmentShader, 'cloud', 3, [
      'band',
      'cumulus',
      'deck'
    ])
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
    const source = (pass: 'cloud' | 'shadow') => {
      const mat = pass === 'cloud' ? effect.cloudsPass.currentMaterial : effect.shadowPass.currentMaterial
      const code = adaptCloudAppearanceShader(mat.fragmentShader, pass, 4, [
        'cumulus',
        'stratocumulus',
        'cirrus',
        'deck'
      ])
      const body = code.match(/\/\/ cloud forms begin[^]*?\/\/ cloud forms end/)?.[0]
      if (!body) throw Error('Missing layer silhouettes')
      return `uniform sampler3D shapeTexture,shapeDetailTexture;
 uniform sampler2D localWeatherTexture;
 uniform vec3 testPoint;
 uniform vec4 testCover;
 uniform float testH;
 ${body}
 void main(){gl_FragColor=cloudFormDensity(testPoint,vec4(testH),testCover,0.0);}`
    }
    const cloud = source('cloud'),
      shadow = source('shadow')
    const sample = (point: Vector3, h: number, c = 0.85, pass = cloud) =>
      draw(pass, {
        shapeTexture: { value: noise },
        shapeDetailTexture: { value: noise },
        localWeatherTexture: { value: null },
        testPoint: { value: point },
        testH: { value: h },
        testCover: { value: new Vector4(c, c, c, c) },
        cloudForm: { value: [1, 2, 3, 4].map((id) => new Vector4(id, 0.01, 0.02, 0.1)) },
        cloudThickness: { value: new Vector4(3000, 1500, 4000, 3000) },
        cloudDomain: { value: [1, 2, 9, 3.8].map((k) => new Vector4(1 / 8000, 1 / 700, 1 / k, 0.25)) }
      })
    const point = new Vector3(-6371000, 0, 0)
    // Instrument the noise calls on the GPU. Thin clouds have a bounded
    // vertical envelope even when the map and layer taper are nonzero.
    for (const kernel of [cloud, shadow]) {
      const instrument = (mip: number) =>
        kernel
          .replace('float cloudMass(vec3 p) {', 'float reads=0.; float cloudMass(vec3 p) { reads+=1.;')
          .replace('testCover,0.0);', `testCover,${mip.toFixed(1)}); gl_FragColor.a=reads;`)
      const near = sample(point, 0.02, 0.85, instrument(0))
      check(near[1] === 0 && near[2] === 0 && near[3] <= 4, 'Empty banks and cirrus sampled 3D noise: ' + near[3])
      const distant = sample(point, 0.02, 0.85, instrument(2))
      check(distant[1] > 0 && distant[2] > 0, 'Distant projected coverage survives envelope culling')
    }
    const c = sample(point, 0.44)
    const delta = (a: number[], b: number[]) => Math.max(...a.map((v, i) => Math.abs(v - b[i])))
    check(delta(c, sample(point, 0.44, 0.85, shadow)) < 1e-5, 'shadow uses the same density')
    check(
      sample(point, 0.45, 0).every((v) => v === 0) && sample(point, 0).every((v) => v === 0),
      'empty mask and inter-layer gaps'
    )
    const sweep = Array.from({ length: 48 }, (_, i) => sample(point.clone().setY(i * 759), 0.48, 0.65))
    check(
      sweep.some(
        (values) =>
          Math.max(...values.slice(0, 3)) > 0 &&
          Math.max(...values.slice(0, 3)) - Math.min(...values.slice(0, 3)) > 0.01
      ),
      'distinct silhouettes'
    )
    const occupied = sweep.findIndex((values) => Math.max(...values.slice(0, 3)) > 0.01)
    check(
      delta(sweep[occupied], sample(point.clone().setY(occupied * 759), 0.48, 0.65, shadow)) < 1e-5,
      'shadow matches a filled cell'
    )
    check(
      sweep.some((v) => v[2] > 0),
      'thin high layer'
    )
    // Measured red channel of the pinned Worley texture centres on 0.79.
    const data = noise.image.data as Uint8Array
    for (let i = 0; i < data.length; i++) data[i] = 168 + ((i * 79 + Math.floor(i / 9)) % 68)
    noise.needsUpdate = true
    const masses = Array.from({ length: 48 }, (_, i) => sample(point.clone().setY(i * 1711), 0.43, 0.57))
    for (const i of [0, 1, 2])
      check(masses.some((v) => v[i] < 0.025) && masses.some((v) => v[i] > 0.16), 'broken silhouettes for channel ' + i)
    check(
      masses.every((v) => v[3] > 0.25),
      'dense cover beneath folds'
    )
    const folds = Array.from({ length: 20 }, (_, i) => sample(point.clone().setY(i * 1711), 0.8, 0.8)[3])
    check(
      Math.min(...folds) < 0.06 && Math.max(...folds) > 0.37,
      'uneven deck roof ' + [Math.min(...folds), Math.max(...folds)]
    )
    for (const p of [point, new Vector3(0, 6371000, 0)])
      check(
        delta(sample(p.clone().setZ(-0.02), 0.44), sample(p.clone().setZ(0.02), 0.44)) < 2 / 255,
        'continuous seam and pole'
      )
  } finally {
    noise.dispose()
    effect.dispose()
  }
}
