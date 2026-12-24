import { Color, HalfFloatType, PerspectiveCamera, WebGLRenderer, WebGLRenderTarget } from 'three'
import type { Effect } from 'postprocessing'
import { createEffectPasses } from '@/core/graphic/Postprocessing'

// Линейный HDR на входе и экранный код после поправки экспозиции, AgX и грейдинга.
// Входы точно представимы в half-float, выходы округлены до десятых долей кода.
const grayRamp = [
  [0, 0], [1 / 1024, 0.3], [1 / 256, 3.5], [1 / 64, 23], [1 / 32, 36.5],
  [1 / 16, 73.3], [0.125, 116.2], [0.25, 159], [0.5, 196.7], [0.75, 210],
  [1, 214.8], [1.5, 218.8], [2, 221.5], [3, 227.4], [4, 233.6], [8, 245.6], [16, 251.3]
]

/** Контрольный кадр в рабочих проходах. Отключаем рассеяние света для чистого замера кривой. */
export function checkGrading(): object {
  const size = 32
  const renderer = new WebGLRenderer()
  const gl = renderer.getContext()
  const camera = new PerspectiveCamera()
  const [hdr, ldr] = createEffectPasses(camera)
  const input = new WebGLRenderTarget(size, size, { type: HalfFloatType, depthBuffer: false })
  const mapped = input.clone()
  const pixels = new Uint8Array(size * size * 4)

  // Усреднение по однотонному полю убирает дизеринг с точностью лучше одного кода.
  function measure(color: Color, throughHDR = true): number[] {
    renderer.setRenderTarget(input)
    renderer.setClearColor(color, 1)
    renderer.clear()
    if (throughHDR) hdr.render(renderer, input, mapped, 0, false)
    ldr.render(renderer, throughHDR ? mapped : input, null, 0, false)
    gl.readPixels(0, 0, size, size, gl.RGBA, gl.UNSIGNED_BYTE, pixels)
    if (gl.getError() !== gl.NO_ERROR) throw new Error('Grading readback failed')
    const mean = [0, 0, 0]
    for (let i = 0; i < pixels.length; i += 4) {
      for (let c = 0; c < 3; c++) mean[c] += pixels[i + c] / (size * size)
    }
    return mean
  }

  try {
    renderer.setSize(size, size)
    for (const effect of (hdr as unknown as { effects: Effect[] }).effects) {
      if (effect.name === 'BloomEffect' || effect.name === 'LensFlareEffect') effect.blendMode.opacity.value = 0
    }
    ldr.renderToScreen = true
    for (const pass of [hdr, ldr]) {
      pass.setSize(size, size)
      pass.initialize(renderer, false, HalfFloatType)
    }

    const reference = new Color(0.125, 0.125, 0.125)
    const initial = measure(reference)
    const gray = grayRamp.map(([value]) => measure(new Color(value, value, value)))
    camera.rotateY(Math.PI / 2)
    camera.updateMatrixWorld()
    const repeat = measure(reference)
    // Вход прямо в LDR-проход. Линейные 0.21404114 соответствуют опоре 0.5 sRGB.
    const pivot = measure(new Color(0.21404114, 0.21404114, 0.21404114), false)
    const bright = measure(new Color(0.875, 0.5, 0.25), false)
    const dark = measure(new Color(0.0625, 0.125, 0.25), false)
    const maxCodeError = Math.max(
      ...pivot.map(c => Math.abs(c - 127.5)),
      ...gray.flatMap((rgb, i) => rgb.map(c => Math.abs(c - grayRamp[i][1])))
    )
    const maxColorError = Math.max(
      ...bright.map((c, i) => Math.abs(c - [253.8, 199.1, 146.8][i])),
      ...dark.map((c, i) => Math.abs(c - [64, 88.9, 122][i]))
    )
    const monotone = gray.every((rgb, i) => i === 0 || rgb.every((c, j) => c >= gray[i - 1][j]))
    const stable = repeat.every((c, i) => c === initial[i])
    const result = { gray, pivot, bright, dark, maxCodeError, maxColorError, monotone, stable }
    if (gray[0].some(c => c !== 0) || !monotone || !stable || maxCodeError >= 1 || maxColorError >= 1) {
      throw Object.assign(new Error('Unexpected camera response: ' + JSON.stringify(result)), { results: result })
    }
    return result
  } finally {
    renderer.setRenderTarget(null)
    input.dispose()
    mapped.dispose()
    hdr.dispose()
    ldr.dispose()
    renderer.dispose()
    renderer.forceContextLoss()
  }
}
