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
