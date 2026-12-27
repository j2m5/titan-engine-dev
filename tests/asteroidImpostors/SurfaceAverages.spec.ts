import { DataTexture, DataUtils, FloatType, HalfFloatType, NoColorSpace, RGBAFormat, SRGBColorSpace, Vector3, type WebGLRenderer } from 'three'
import { AsteroidSurfaceAverages } from '@/core/renderables/DetailedRingStreamingSystem/impostors/AsteroidSurfaceAverages'

describe('средние PBR-карт', () => {
  const renderer = {} as WebGLRenderer
  it('декодирует sRGB до усреднения, ARM оставляет линейной', async () => {
    const diffuse = new DataTexture(new Uint8Array([128, 0, 255, 255, 255, 128, 0, 255, 0, 255, 128, 255]), 3, 1)
    diffuse.colorSpace = SRGBColorSpace
    const arm = new DataTexture(new Uint8Array([128, 255, 0, 255]), 1, 1)
    arm.colorSpace = NoColorSpace
    const averages = new AsteroidSurfaceAverages(renderer)
    const result = await averages.prepare(diffuse, arm)
    result.diffuse.toArray().forEach(n => expect(n).toBeCloseTo((1 + .21586050011389926) / 3, 10))
    expect(result.arm).toEqual(new Vector3(128 / 255, 1, 0))
    averages.clear()
  })

  it('учитывает версию карты и не отдаёт кэш для мутации потребителю', async () => {
    const data = new Float32Array([.2, .4, .8, 1]), diffuse = new DataTexture(data, 1, 1, RGBAFormat, FloatType)
    const averages = new AsteroidSurfaceAverages(renderer)
    const first = await averages.prepare(diffuse, diffuse)
    first.diffuse.set(5, 5, 5)
    expect((await averages.prepare(diffuse, diffuse)).diffuse.x).toBeCloseTo(.2, 7)
    data[0] = .7
    diffuse.needsUpdate = true
    expect((await averages.prepare(diffuse, diffuse)).diffuse.x).toBeCloseTo(.7, 7)
    const dispose = vi.fn()
    diffuse.addEventListener('dispose', dispose)
    averages.clear()
    expect(dispose).not.toHaveBeenCalled()
  })

  it('различает два способа декодирования одной карты и повторно использует оба результата', async () => {
    const pixel = new Uint8Array([128, 64, 0, 255]), texture = new DataTexture(pixel, 1, 1)
    texture.colorSpace = SRGBColorSpace
    const averages = new AsteroidSurfaceAverages(renderer)
    const first = await averages.prepare(texture, texture)
    expect(first.diffuse.x).toBeCloseTo(.2158605, 7)
    expect(first.arm.x).toBe(128 / 255)
    pixel[0] = 255
    expect(await averages.prepare(texture, texture)).toEqual(first)
    texture.colorSpace = NoColorSpace
    expect((await averages.prepare(texture, texture)).diffuse.x).toBe(1)
  })

  it('отклоняет некорректный размер до вычисления шагов уменьшения', async () => {
    const averages = new AsteroidSurfaceAverages(renderer)
    const texture = new DataTexture(new Uint8Array(8), 1.5, 1)
    await expect(averages.prepare(texture, texture)).rejects.toThrow('Карта поверхности')
  })

  it('отклоняет неполные данные RGBA до декодирования отсутствующих half-float в нули', async () => {
    const averages = new AsteroidSurfaceAverages(renderer)
    const texture = new DataTexture(new Uint16Array([DataUtils.toHalfFloat(1), 0, 0, 0]), 2, 1, RGBAFormat, HalfFloatType)
    await expect(averages.prepare(texture, texture)).rejects.toThrow('Недостаточно данных')
  })

  it('отклоняет неконечные каналы, затем читает исправленные half-float без смены версии', async () => {
    const pixels = new Uint16Array([0x7c00, 0, 0, 0, DataUtils.toHalfFloat(.5), 0, 0, 0])
    const texture = new DataTexture(pixels, 2, 1, RGBAFormat, HalfFloatType)
    const averages = new AsteroidSurfaceAverages(renderer)
    await expect(averages.prepare(texture, texture)).rejects.toThrow('Неконечный цвет')
    pixels[0] = DataUtils.toHalfFloat(.25)
    expect((await averages.prepare(texture, texture)).diffuse.x).toBe(.375)
  })
})
