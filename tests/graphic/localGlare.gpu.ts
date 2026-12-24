import { EffectPass } from 'postprocessing'
import {
  DataUtils,
  HalfFloatType,
  Mesh,
  NoBlending,
  OrthographicCamera,
  PlaneGeometry,
  ShaderMaterial,
  Uniform,
  Vector2,
  WebGLRenderer,
  WebGLRenderTarget
} from 'three'
import { LensFlareEffect } from '@/core/graphic/effects/lensflare/LensFlareEffect'

// Измеряем саму оптику в линейном свете, без bloom и сжатия HDR.
// Слабая точка и фон на одинаковом удалении от центра диска, одиночная
// яркая звезда вдали. При скрытом диске остаётся освещённая поверхность.
const width = 512, height = 288
const cx = width / 2, cy = height / 2
const fixture = `
  uniform vec2 diskCenter;
  uniform float pixelRatioProbe;
  void main() {
    vec2 p = gl_FragCoord.xy / pixelRatioProbe;
    vec2 d = p - diskCenter;
    vec3 color = vec3(0.0078125);
    float radius = length(d);
    if (radius < 16.0) color = vec3(8.0, 6.0, 3.0) * (radius < 5.0 ? 1.25 : 1.0);
    if (p.x < 72.0 && p.y < 60.0) color = vec3(0.98);
    if (all(equal(floor(p), vec2(256.0, 181.0)))) color = vec3(0.25);
    if (all(equal(floor(gl_FragCoord.xy), vec2(440.0, 144.0) * pixelRatioProbe))) color = vec3(32.0);
    gl_FragColor = vec4(color, 0.625);
  }
`

export function checkLocalGlare(): object {
  const renderer = new WebGLRenderer({ alpha: true })
  const gl = renderer.getContext()
  const camera = new OrthographicCamera()
  const effect = new LensFlareEffect({ ghostAmount: 0, streakAmount: 0 })
  const pass = new EffectPass(camera, effect)
  const frame = new WebGLRenderTarget(width, height, { type: HalfFloatType, depthBuffer: false })
  const target = frame.clone()
  const material = new ShaderMaterial({
    uniforms: { diskCenter: new Uniform(new Vector2()), pixelRatioProbe: new Uniform(1) },
    vertexShader: 'void main() { gl_Position = vec4(position.xy, 0.0, 1.0); }',
    fragmentShader: fixture,
    blending: NoBlending, depthTest: false, depthWrite: false, toneMapped: false
  })
  const quad = new Mesh(new PlaneGeometry(2, 2), material)
  quad.frustumCulled = false

  function measure(dpr: number) {
    renderer.setPixelRatio(dpr)
    renderer.setSize(width, height)
    const w = width * dpr, h = height * dpr
    frame.setSize(w, h)
    target.setSize(w, h)
    pass.setSize(w, h)
    material.uniforms.pixelRatioProbe.value = dpr

    const draw = (x: number, strength: number, y = cy): Uint16Array => {
      effect.glareStrength = strength
      material.uniforms.diskCenter.value.set(x, y)
      renderer.setRenderTarget(frame)
      renderer.render(quad, camera)
      pass.render(renderer, frame, target, 0, false)
      const pixels = new Uint16Array(w * h * 4)
      renderer.readRenderTargetPixels(target, 0, 0, w, h, pixels)
      if (gl.getError() !== gl.NO_ERROR || gl.isContextLost()) throw new Error('Local glare WebGL error')
      return pixels
    }
    const at = (data: Uint16Array, x: number, y: number, c = 1): number =>
      DataUtils.fromHalfFloat(data[4 * (y * w + x) * dpr + c])
    const baseline = draw(cx, 0)
    const lit = draw(cx, 1)
    const edge = draw(0, 1)
    const corner = draw(width, 1, height)
    const hidden = draw(-20, 1)
    const hiddenOff = draw(-20, 0)
    const repeat = draw(cx, 1)
    const off = draw(cx, 0)

    const gain = (c: number) => at(lit, cx + 37, cy, c) - at(baseline, cx + 37, cy, c)
    const contrast = (pixels: Uint16Array) => at(pixels, cx, cy + 37) - at(pixels, cx + 37, cy)
    const coreError = Math.max(...[0, 1, 2].flatMap(c => [0, 10].map(dx =>
      Math.abs(at(lit, cx + dx, cy, c) - at(baseline, cx + dx, cy, c))
    )))
    const farError = Math.max(
      Math.abs(at(lit, 440, cy) - at(baseline, 440, cy)),
      Math.abs(at(edge, width - 2, cy) - at(baseline, width - 2, cy)),
      Math.abs(at(corner, width - 2, 1) - at(baseline, width - 2, 1))
    )
    const nearGain = gain(1)
    const edgeGain = at(edge, 37, cy) - at(baseline, 37, cy)
    // По диагонали угла тот же радиус от центра источника (26,5 × √2).
    const cornerGain = at(corner, width - 27, height - 27) - at(baseline, width - 27, height - 27)
    const nearContrast = contrast(lit), referenceContrast = contrast(baseline)
    const hiddenStable = hidden.every((v, i) => v === hiddenOff[i])
    const repeatStable = lit.every((v, i) => v === repeat[i])
    const offStable = off.every((v, i) => v === baseline[i])
    const alpha = at(lit, cx + 37, cy, 3)
    const result = {
      dpr, nearGain, edgeGain, cornerGain, nearContrast, referenceContrast, coreError, farError,
      hiddenStable, repeatStable, offStable, alpha, color: [gain(0), gain(1), gain(2)]
    }
    // Запас на различия фильтрации между реализациями WebGL2. Проверяем
    // и калибровку B, чтобы едва заметная засветка не считалась рабочей.
    if (!(nearGain > 0.021 && nearGain < 0.026 && gain(0) > nearGain && nearGain > gain(2) && gain(2) > 0 &&
      nearContrast > 0.2 * referenceContrast && nearContrast < 0.35 * referenceContrast &&
      coreError < 0.002 && farError < 0.001 && edgeGain > 0 && edgeGain <= nearGain * 1.1 &&
      cornerGain > 0 && cornerGain <= nearGain * 1.1 && hiddenStable && repeatStable && offStable && alpha === 0.625)) {
      throw Object.assign(new Error('Unexpected local glare: ' + JSON.stringify(result)), { results: result })
    }
    return result
  }

  try {
    pass.initialize(renderer, true, HalfFloatType)
    const normal = measure(1), retina = measure(2)
    const ratio = retina.nearGain / normal.nearGain
    if (!(ratio > 0.75 && ratio < 1.25)) throw new Error('Local glare DPR ratio: ' + ratio)
    return { normal, retina, ratio }
  } finally {
    renderer.setRenderTarget(null)
    frame.dispose()
    target.dispose()
    pass.dispose()
    material.dispose()
    quad.geometry.dispose()
    renderer.dispose()
    renderer.forceContextLoss()
  }
}
