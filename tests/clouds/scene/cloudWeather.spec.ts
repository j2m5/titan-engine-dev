import { DataTexture, SRGBColorSpace } from 'three'
import { expect, it } from 'vitest'
import { createJupiterCloudProfile } from '@/core/clouds/profiles/jupiterCloudProfile'
import { validCloudConfig } from '../cloudFixtures'
import { prepareCloudSource } from '@/core/clouds/appearance/prepareCloudSource'
import { prepareCloudSourceAsync } from '@/core/clouds/appearance/prepareCloudSourceAsync'
import { splitCoverage } from '@/core/clouds/appearance/cloudWeather'

it('divides optical depth instead of multiplying opacity', () => {
  expect(splitCoverage(0, [1, 1])).toEqual([0, 0])
  expect(splitCoverage(0.75, [1, 1])).toEqual([0.5, 0.5])
  expect(splitCoverage(1, [1, 0])).toEqual([1, 0])
  expect(splitCoverage(1, [1, 1]).filter((x) => x === 1)).toHaveLength(1)
})
it('packs two independent maps, never writes opacity into unused channels and preserves the source', async () => {
  const config = validCloudConfig()
  const layer = config.layers[0]
  if (layer.pattern.kind !== 'appearance') throw Error()
  layer.pattern.coverageRange = [0, 1]
  const upper = structuredClone(layer)
  if (upper.pattern.kind !== 'appearance') throw Error()
  upper.id = 'high'
  upper.pattern.map.resourceId = 33
  config.layers.push(upper)
  const resolve = (id: number) => (id === 32 ? first : second)
  const first = new DataTexture(Uint8Array.from([0, 0, 0, 255, 255, 255, 255, 255]), 2, 1)
  const second = new DataTexture(Uint8Array.from([255, 255, 255, 255]), 1, 1)
  const a = prepareCloudSource(config, resolve),
    b = await prepareCloudSourceAsync(config, resolve, { yield: async () => {} })
  expect(a.weather.mask).toBe(a.textures.weather)
  expect(a.weather.layerIds).toEqual(['jupiter-main', 'high'])
  expect([...a.weather.mask.image.data!]).toEqual([0, 255, 0, 0, 255, 255, 0, 0])
  expect(b.weather.mask.image.data).toEqual(a.weather.mask.image.data)
  a.dispose()
  b.dispose()
})
it('retains isolated convective cells on smooth giant belts and concentrates them at fronts', () => {
  const width = 64,
    height = 32
  const config = createJupiterCloudProfile()
  const field = (edge: boolean) => {
    const bytes = new Uint8Array(width * height * 4).fill(128)
    // Keep every fourth texel and its latitude constant between runs.
    if (edge) for (let i = 0; i < width * height; i += 4) bytes.fill(255, (i + 1) * 4, (i + 2) * 4)
    const source = new DataTexture(bytes, width, height)
    source.colorSpace = SRGBColorSpace
    const prepared = prepareCloudSource(config, () => source)
    try {
      const data = prepared.weather.mask.image.data!
      const towers: number[] = []
      for (let i = 0; i < width * height; i += 4) {
        const [upper, cells, deck] = data.subarray(i * 4, i * 4 + 3)
        const opacity = 1 - (1 - upper / 255) * (1 - cells / 255) * (1 - deck / 255)
        expect(Math.abs(opacity - (0.1 + (0.35 * 128) / 255))).toBeLessThan(0.007)
        towers.push(cells)
      }
      return towers
    } finally {
      prepared.dispose()
      source.dispose()
    }
  }
  const quiet = field(false)
  const front = field(true)
  expect(quiet.some((c) => c > 25)).toBe(true)
  expect(quiet.some((c) => c < 5)).toBe(true)
  expect(front.reduce((a, b) => a + b)).toBeGreaterThan(quiet.reduce((a, b) => a + b))
})

it('keeps the mapped front in the primary layer if no regional form is favoured', () => {
  expect(splitCoverage(0.75, [0, 0])).toEqual([0.75, 0])
  expect(splitCoverage(1, [0, 0, 0])).toEqual([1, 0, 0])
})
it('shares a mask even if the same decoding fields were declared in another order', () => {
  const config = validCloudConfig()
  const layer = config.layers[0]
  if (layer.pattern.kind !== 'appearance') throw Error()
  layer.pattern.coverageRange = [0, 1]
  layer.pattern.decode.sampleSpace = 'linear'
  const { kind, map, decode, coverageRange } = layer.pattern
  config.layers.push({
    ...layer,
    id: 'upper',
    pattern: {
      kind,
      decode: {
        sampleSpace: decode.sampleSpace,
        invert: decode.invert,
        channel: decode.channel,
        exponent: decode.exponent,
        inputRange: decode.inputRange
      },
      coverageRange,
      map
    }
  })
  const image = new DataTexture(Uint8Array.from([191, 191, 191, 255]), 1, 1)
  const prepared = prepareCloudSource(config, () => image)
  const [a, b] = prepared.weather.mask.image.data!
  expect(1 - (1 - a / 255) * (1 - b / 255)).toBeCloseTo(191 / 255, 2)
  prepared.dispose()
})
