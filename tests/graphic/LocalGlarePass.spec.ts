import {
  HalfFloatType,
  Texture,
  WebGLRenderTarget,
  type Mesh,
  type Scene,
  type ShaderMaterial,
  type WebGLRenderer
} from 'three'
import { LocalGlarePass } from '@/core/graphic/effects/lensflare/LocalGlarePass'

// Сохраняем значения в момент отрисовки. Горизонтальный и вертикальный проходы
// могут использовать один и тот же материал с разными входами.
function trace(pass: LocalGlarePass, frame: WebGLRenderTarget) {
  const writes: WebGLRenderTarget[] = []
  const draws: { material: ShaderMaterial; input: Texture; prefiltered?: Texture }[] = []
  const renderer = {
    setRenderTarget(target: WebGLRenderTarget) { writes.push(target) },
    render(scene: Scene) {
      const material = (scene.children[0] as Mesh).material as ShaderMaterial
      draws.push({
        material,
        input: material.uniforms.inputBuffer.value,
        prefiltered: material.uniforms.prefiltered?.value
      })
    }
  } as unknown as WebGLRenderer
  pass.initialize(renderer, false, HalfFloatType)
  pass.render(renderer, frame)
  return { writes, draws }
}

describe('Карта локальной засветки', () => {
  it('собирает видимый свет и исходный фон, размывает в два шага без обратного чтения', () => {
    const prefiltered = new Texture()
    const frame = new WebGLRenderTarget(1600, 900)
    const pass = new LocalGlarePass(prefiltered)
    pass.setSize(1600, 900)
    const { writes, draws } = trace(pass, frame)

    expect(writes).toEqual([pass.core, expect.any(WebGLRenderTarget), pass.scatter])
    expect(new Set(writes).size).toBe(3)
    expect(draws).toHaveLength(3)
    expect(draws[0].prefiltered).toBe(prefiltered)
    expect(draws[0].input).toBe(frame.texture)
    expect(draws[1].input).toBe(pass.core.texture)
    expect(draws[2].input).toBe(writes[1].texture)
    for (const target of writes) {
      expect(target.texture.type).toBe(HalfFloatType)
      expect(target.depthBuffer).toBe(false)
      expect([target.width, target.height]).toEqual([256, 144])
    }
    pass.dispose()
    frame.dispose()
    prefiltered.dispose()
  })

  it('сохраняет размер карты при удвоении DPR и меняет ширину по аспекту', () => {
    const prefiltered = new Texture()
    const pass = new LocalGlarePass(prefiltered)
    const frame = new WebGLRenderTarget(1, 1)
    const { writes } = trace(pass, frame)
    const sizes = [[1600, 900, 256], [3200, 1800, 256], [2560, 1080, 341], [900, 1600, 81]]
    for (const [width, height, cols] of sizes) {
      pass.setSize(width, height)
      for (const target of writes) expect([target.width, target.height]).toEqual([cols, 144])
    }
    pass.setSize(0, 0)
    expect(pass.core.width).toBeGreaterThan(0)
    expect(Number.isFinite(pass.core.width)).toBe(true)
    pass.setSize(1920, 1)
    expect(pass.core.width).toBeLessThanOrEqual(2048)
    pass.dispose()
    frame.dispose()
    prefiltered.dispose()
  })

  it('освобождает все свои буферы и материалы, оставляет обе входные текстуры владельцам', () => {
    const prefiltered = new Texture()
    const frame = new WebGLRenderTarget(1600, 900)
    const pass = new LocalGlarePass(prefiltered)
    const { writes, draws } = trace(pass, frame)
    const releasedInput = vi.fn()
    const disposed = vi.fn()
    frame.texture.addEventListener('dispose', releasedInput)
    prefiltered.addEventListener('dispose', releasedInput)
    for (const target of writes) target.addEventListener('dispose', disposed)
    const materials = [...new Set(draws.map(draw => draw.material))].map(material => vi.spyOn(material, 'dispose'))

    pass.dispose()
    expect(disposed).toHaveBeenCalledTimes(3)
    expect(releasedInput).not.toHaveBeenCalled()
    for (const material of materials) expect(material).toHaveBeenCalledTimes(1)
    frame.dispose()
    prefiltered.dispose()
  })
})
