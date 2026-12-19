import {
  Data3DTexture,
  LinearFilter,
  PerspectiveCamera,
  RedFormat,
  RepeatWrapping,
  Vector3,
  Vector4,
  type ShaderMaterial
} from 'three'
import { CloudsEffect } from '@takram/three-clouds'
import { checkCloudMarch } from './cloudMarch.gpu'
import { installSceneCloudPatches } from '@/core/clouds/takram/sceneCloudLighting'
import { checkCloudScattering } from './cloudOptics.gpu'
import { checkDistantDeckShadow, checkSceneCloudSunShadowCulling } from './sunShadowCulling.gpu'
import { adaptSceneCloudSunShadow } from '@/core/clouds/takram/sceneCloudSunShadow'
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
    const shader = adaptCloudAppearanceShader(effect.cloudsPass.currentMaterial.fragmentShader, 'cloud', 3, [
      'band',
      'cumulus',
      'deck'
    ])
    checkCloudMarch(shader, draw, check)
    checkDistantDeckShadow(adaptSceneCloudSunShadow(shader, false), draw, check)
    const material = effect.cloudsPass.currentMaterial
    const original = material.fragmentShader
    material.fragmentShader = shader
    const binding = installSceneCloudPatches(effect, true)
    try {
      checkSceneCloudSunShadowCulling(material.fragmentShader, draw, check, true)
      checkCloudScattering(material.fragmentShader, draw, check)
    } finally {
      binding.dispose()
      material.fragmentShader = original
    }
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
    const sample = (
      point: Vector3,
      h: number,
      c = 0.85,
      pass = cloud,
      detail = noise,
      strength = 0.1,
      tilt = 0.25,
      span = 3000
    ) =>
      draw(pass, {
        shapeTexture: { value: noise },
        shapeDetailTexture: { value: detail },
        localWeatherTexture: { value: null },
        testPoint: { value: point },
        testH: { value: h },
        testCover: { value: new Vector4(c, c, c, c) },
        cloudForm: { value: [1, 2, 3, 4].map((id) => new Vector4(id, 0.01, 0.02, strength)) },
        cloudThickness: { value: new Vector4(span, 1500, 4000, 3000) },
        cloudDomain: { value: [1, 2, 9, 3.8].map((k) => new Vector4(1 / 8000, 1 / 700, 1 / k, tilt)) }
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
    // The projected form should conserve the character of each layer.
    // A grazing ray spends kilometres in a single height range. Filling
    // the whole cirrus shell there turns even empty air into a white bar.
    for (const kernel of [cloud, shadow]) {
      const far = kernel.replace('testCover,0.0);', 'testCover,4.0);')
      const core = sample(point, 0.48, 0.65, far)
      const underside = sample(point, 0.08, 0.65, far)
      const top = sample(point, 0.92, 0.65, far)
      check(
        core[3] > 0.35 && core[0] > 0.04 && core[0] < core[3],
        'Projected deck denser than broken convection: ' + core
      )
      check(core[2] > 0.01 && core[2] < core[0], 'Projected wisps remain thin: ' + core)
      check(underside[2] < 0.02 * core[2] && top[2] < 0.02 * core[2], 'Projected ice is confined to its spine')
      check(top[0] < 0.2 * core[0] && underside[0] > top[0], 'Projected cumulus has a rooted base and sparse crowns')
    }

    // Crossing a tall convective bank should reveal gaps to the lower
    // weather. At .36 height there is no shear or vertical parallax.
    for (const kernel of [cloud, shadow]) {
      const probe = (mip: number) =>
        kernel.slice(0, kernel.lastIndexOf('void main()')) +
        `
        void main() {
          float coverage=0.;
          for(int i=0;i<384;++i) {
            vec3 p=testPoint+vec3(0.,float(i)*521.,float(i)*831.);
            coverage+=sampleCloudLayer(0,1,p,normalize(p),.36,.74,${mip.toFixed(1)});
          }
          gl_FragColor=vec4(coverage/384.);
        }`
      for (const mip of [0, 4]) {
        const mass = (span: number) => sample(point, 0.36, 0.74, probe(mip), noise, 0.1, 0.25, span)[0]
        const shallow = mass(2000),
          tall = mass(4400)
        check(
          tall > 0.02 && tall < 0.82 * shallow,
          'Tall towers leave open sky between cores, mip ' + mip + ': ' + [shallow, tall]
        )
      }
    }

    // Even the maximum contribution of the smallest lobe cannot raise
    // this weak parent to the threshold. Neither pass needs a third fetch.
    for (const kernel of [cloud, shadow]) {
      const probe =
        kernel
          .slice(0, kernel.lastIndexOf('void main()'))
          .replace(
            /float cloudMass\(vec3 p\) \{[^]*?\}/,
            'float reads = 0.; float cloudMass(vec3 p) { reads++; return .15; }'
          ) +
        `
        void main() {
          float density = 0.;
          for (int form=1; form<=5; ++form) {
            if (form==3) continue;
            float h = form==4 ? .81 : .25;
            density += sampleCloudLayer(0,form,testPoint,normalize(testPoint),h,.18,0.);
          }
          gl_FragColor=vec4(density,reads,0.,1.);
        }`
      const [empty, reads] = sample(point, 0.25, 0.18, probe)
      check(empty === 0 && reads <= 8, 'Empty shoulders skip fine sampling: ' + [empty, reads])
    }

    // Trace the same bank along a set of parallel 31 km paths. The
    // 1 km synthetic noise lattice should carry smaller resolved billows
    // than its projection at a distance, in both passes.
    for (const kernel of [cloud, shadow]) {
      const probe = (mip: number) =>
        kernel.slice(0, kernel.lastIndexOf('void main()')) +
        `
        void main() {
          vec4 crossings=vec4(0.), previous=vec4(0.);
          for (int j=0; j<256; ++j) {
            vec3 p=testPoint+vec3(0.,float(j)*113.,float(j)*46.);
            vec4 value=step(vec4(.28),cloudFormDensity(p,vec4(.43,.48,.48,.81),testCover,${mip.toFixed(1)}));
            crossings += abs(value-previous);
            previous=value;
          }
          gl_FragColor=crossings;
        }`
      const crossings = (mip: number) => {
        const path = probe(mip)
        const sum = [0, 0, 0, 0]
        for (let i = 0; i < 10; i++) {
          const values = sample(point.clone().setZ(2143 * i), 0.43, 0.72, path)
          for (let j = 0; j < 4; j++) sum[j] += values[j]
        }
        return sum
      }
      const close = crossings(0),
        coarse = crossings(2)
      check(
        close[0] > coarse[0] * 1.3 && close[3] > coarse[3] * 1.3,
        'Embedded cells break up tower shoulders and deck roofs: ' + [close, coarse]
      )
    }

    // Sample cloud density along two orthogonal arcs of the equator and
    // meridian. Stretch must work even where the old world axis was radial.
    const textureBasis = cloud.slice(0, cloud.lastIndexOf('void main()'))
    const textureProbe =
      textureBasis +
      `
    void main() {
      vec3 variation = vec3(0.);
      for (int j=0; j<64; ++j) {
        vec3 p = vec3(-6371000., 439.*float(j), 713.*float(j));
        float h = .49;
        float centre = sampleCloudLayer(2, 3, p, normalize(p), h, .7, 0.);
        vec3 east = p+vec3(0.,0.,130.);
        vec3 north = p+vec3(0.,130.,0.);
        float along = sampleCloudLayer(2, 3, east, normalize(east), h, .7, 0.);
        float across = sampleCloudLayer(2, 3, north, normalize(north), h, .7, 0.);
        variation += vec3(abs(centre-along), abs(centre-across), centre);
      }
      gl_FragColor=vec4(variation,1.);
    }`
    // A perfectly eastward jet should still bend and break into separate
    // plumes, rather than producing parallel stripes across the sky.
    const [along, across, density] = sample(point, 0.49, 0.7, textureProbe)
    check(density > 0.5 && across > along * 2, `Cirrus threads persist along flow: ${along} vs ${across}`)

    const belt = textureProbe
      .replaceAll('sampleCloudLayer(2, 3', 'sampleCloudLayer(2, 5')
      .replaceAll('h, .7, 0.', 'h, .17, 0.')
    const [zonal, meridional, cover] = sample(point, 0.49, 0.17, belt, noise, 0.1, 0)
    check(
      cover > 0 && zonal > 0 && zonal < meridional * 0.68,
      'Belts have shorter structure across the zonal flow: ' + [zonal, meridional, cover]
    )

    // Eroded jets need openings even when the finest 3D texture is
    // disabled. Check both the resolved band and the projected mass.
    for (const mip of [0, 4]) {
      const layer = belt.replaceAll('h, .17, 0.', `h, .17, ${mip.toFixed(1)}`)
      const intact = sample(point, 0.49, 0.17, layer, noise, 0.1, 0)[2]
      const torn = sample(point, 0.49, 0.17, layer, noise, 0.8, 0)[2]
      check(torn > intact * 0.2 && torn < intact * 0.86, 'Eroded belts at mip ' + mip + ': ' + [torn, intact])
    }

    const [east, north] = sample(point, 0.49, 0.7, textureProbe, noise, 0.1, 0)
    check(east > north * 0.1 && east < north * 0.55, `Bends in zonal ice plumes: ${east} vs ${north}`)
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
    // The highest-detail material should carve away margins, without
    // punching transparent holes in a saturated core or darkening it.
    const strong = new Data3DTexture(new Uint8Array([0]), 1, 1, 1)
    strong.format = RedFormat
    strong.needsUpdate = true
    try {
      const detailed = '#define SHAPE_DETAIL\n' + cloud
      const profile = Array.from({ length: 64 }, (_, i) => {
        const p = point.clone().setY(i * 873)
        return [sample(p, 0.38, 0.9)[0], sample(p, 0.38, 0.9, detailed, strong, 0.75)[0]]
      })
      check(
        profile.some(([raw, fine]) => raw > 0.895 && fine > 0.89),
        'Dense core survives fine erosion'
      )
      check(
        profile.some(([raw, fine]) => raw > 0.1 && raw < 0.7 && fine < raw - 0.05),
        'Fine erosion frays margins'
      )
      // In the installed, linearly filtered Worley detail texture the
      // 10th and 90th percentiles are .58 and .83. At those values a
      // margin should visibly break up, leaving the coarse core stable.
      const shoulder = profile.findIndex(([raw]) => raw > 0.42 && raw < 0.56)
      if (shoulder < 0) throw Error('Missing cloud shoulder in deterministic fixture')
      const at = point.clone().setY(shoulder * 873)
      const eroded = (texel: number) => {
        ;(strong.image.data as Uint8Array)[0] = texel
        strong.needsUpdate = true
        return sample(at, 0.38, 0.9, detailed, strong, 0.75)[0]
      }
      const valley = eroded(148),
        peak = eroded(212)
      check(
        peak - valley > 0.23 && peak <= profile[shoulder][0] + 0.001,
        'Worley detail cuts a visible notch at a shoulder: ' + [valley, peak, profile[shoulder][0]]
      )
    } finally {
      strong.dispose()
    }

    data.fill(255)
    noise.needsUpdate = true
    for (const kernel of [cloud, shadow]) {
      const foot = sample(point, 0.065, 0.9, kernel)
      check(foot[0] > 0.8, 'Convective cells form a distinct condensation base')
      const lower = sample(point, 0.01, 0.9, kernel)
      check(lower[3] < 0.1 && foot[3] > lower[3], 'A deck grades in below its dense interior')
    }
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
