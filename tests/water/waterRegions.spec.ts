import { describe, expect, it } from 'vitest'
import { Vector3 } from 'three'
import { resolveWaterCaps, waterRegion } from '@/core/terrain/waterRegions'
import { Actor } from '@/core/models/Actor'
import { midbandParamsOf, resolveMidbandParams } from '@/core/terrain/midbandParams'
import { terrainHeightFieldFor } from '@/core/terrain/TerrainHeightField'

function dir(lat: number, lon: number): Vector3 {
  const phi = lat * Math.PI / 180, theta = lon * Math.PI / 180
  return new Vector3(-Math.cos(theta) * Math.cos(phi), Math.sin(phi), Math.sin(theta) * Math.cos(phi))
}

describe('локальные бассейны на сферической карте высот', () => {
  it('отклоняет пропуски в данных бассейнов до передачи в шейдер и воркер', () => {
    expect(() => resolveWaterCaps(new Array(2), 'lake')).toThrow(/waterRegions/)
    expect(() => resolveWaterCaps([new Array(3)], 'lake')).toThrow(/waterRegions/)
  })

  it('маски покидают сухие впадины неизменными и берегут профиль берега внутри озера', () => {
    const width = 128, height = width / 2
    const map = { data: new Uint16Array(width * height), minMeters: 0, maxMeters: 5, width, height }
    const params = { midbandFlat: 1, midbandStrength: 1, bedrockStrength: 0.6, landform: 'none' }
    const dry = terrainHeightFieldFor(map, 3000, resolveMidbandParams(params, 'dry'))
    const wet = terrainHeightFieldFor(map, 3000, resolveMidbandParams({
      ...params, waterLevelMeters: 0, waterRegions: [[0, 0, 6], [90, 0, 16]]
    }, 'lake'))
    for (const d of [dir(0, 359), dir(0, 1), dir(82, 166)]) {
      expect(wet.heightMeters(d)).toBeCloseTo(0, 9)
    }
    for (const d of [dir(0, 155), dir(40, 0), dir(-80, 60)]) {
      expect(Math.abs(dry.heightMeters(d))).toBeGreaterThan(1e-6)
      expect(wet.heightMeters(d)).toBeCloseTo(dry.heightMeters(d), 9)
    }
  })

  it('Титан ограничивает области распространения, Земля и Явин IV допускают океан на любой широте', () => {
    const titan = midbandParamsOf(Actor.find(29)!)
    expect(titan.waterCaps).toHaveLength(2)
    for (const point of [dir(70, 232), dir(78, 290), dir(85, 202), dir(-72.5, 0), dir(-72.5, 358)]) {
      expect(waterRegion(titan.waterCaps, point)).toBe(1)
    }
    for (const point of [dir(0, 340), dir(-83, 200), dir(-72, 90)]) {
      expect(waterRegion(titan.waterCaps, point)).toBe(-1)
    }
    expect(waterRegion(titan.waterCaps, dir(51, 10), 0.1)).toBe(0)
    for (const id of [7, 83]) expect(midbandParamsOf(Actor.find(id)!).waterCaps).toBeUndefined()
  })
})
