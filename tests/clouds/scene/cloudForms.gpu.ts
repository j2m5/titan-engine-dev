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
      const code = adaptCloudAppearanceShader(mat.fragmentShader, pass, 3, true)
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
        testCover: { value: new Vector4(c, c, c, 0) },
        cloudForm: { value: [1, 2, 3, 0].map((id) => new Vector4(id, 0.01, 0.02, 0.1)) },
        cloudDomain: { value: [1, 2, 9, 1].map((k) => new Vector4(1 / 8000, 1 / 700, 1 / k, 0.25)) }
      })
    const point = new Vector3(-6371000, 0, 0)
    const c = sample(point, 0.44)
    const delta = (a: number[], b: number[]) => Math.max(...a.map((v, i) => Math.abs(v - b[i])))
    check(delta(c, sample(point, 0.44, 0.85, shadow)) < 1e-5, 'shadow uses the same density')
    check(
      sample(point, 0.45, 0).every((v) => v === 0) && sample(point, 0).every((v) => v === 0),
      'empty mask and inter-layer gaps'
    )
    check(Math.max(...c) > 0 && Math.max(...c) - Math.min(...c.slice(0, 3)) > 0.01, 'distinct silhouettes')
    check(sample(point, 0.5)[2] > 0, 'thin high layer')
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
