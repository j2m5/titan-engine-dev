import { DataTexture } from 'three'
import { expect, it } from 'vitest'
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
