import { describe, expect, it } from 'vitest'
import { measureWaterArea } from '../../scripts/lib/waterLevelMeasure'
import { resolveWaterCaps } from '@/core/terrain/waterRegions'
import type { HeightMapData } from '@/core/terrain/heightMapFormat'

const map: HeightMapData = {
  width: 8, height: 4, minMeters: -100, maxMeters: 100,
  data: Uint16Array.from([0, 10000, 30000, 65535].flatMap(h => Array(8).fill(h)))
}

describe('площадь жидкой поверхности по карте высот', () => {
  it('учитывает площадь каждой широтной полосы, исключает сушу ровно на уровне', () => {
    const cap = measureWaterArea(map, { levelMeters: -80 })
    expect(cap.percent).toBeCloseTo(50 * (1 - Math.SQRT1_2), 8)
    expect(cap.maxPercent).toBeCloseTo(100, 8)
    expect(cap.wetTexels).toBe(8)
    expect(measureWaterArea(map, { levelMeters: 100 }).wetTexels).toBe(24)
    expect(measureWaterArea(map, { levelMeters: -100 }).percent).toBe(0)
  })

  it('подбирает ближайшую достижимую долю без дробления плато и даёт обратимый уровень', () => {
    for (const [targetPercent, wetTexels] of [[0, 0], [13, 8], [32, 8], [36, 16], [50, 16], [83, 24], [100, 32]]) {
      const area = measureWaterArea(map, { targetPercent })
      expect(area.wetTexels).toBe(wetTexels)
      expect(measureWaterArea(map, { levelMeters: area.levelMeters })).toEqual(area)
    }
  })

  it('считает перекрывающиеся области у шва карты один раз и сообщает предел в долях всей сферы', () => {
    const caps = resolveWaterCaps([[22.5, 0, 25], [22.5, 360, 24]], 'lake')
    const result = measureWaterArea(map, { targetPercent: 70 }, caps)
    expect(result.wetTexels).toBe(2)
    expect(result.maxPercent).toBeCloseTo(50 * Math.SQRT1_2 / 4, 8)
    expect(result.percent).toBeCloseTo(result.maxPercent, 8)
    expect(measureWaterArea(map, { levelMeters: -80 }, caps).percent).toBe(0)
    expect(measureWaterArea(map, { levelMeters: result.levelMeters }, caps)).toEqual(result)
  })

  it('обрабатывает карту единственной высоты, пустую область и недопустимые параметры', () => {
    const plateau = { ...map, minMeters: -45, maxMeters: -45 }
    expect(measureWaterArea(plateau, { levelMeters: -45 }).percent).toBe(0)
    const full = measureWaterArea(plateau, { targetPercent: 60 })
    expect(full.levelMeters).toBeGreaterThan(-45)
    expect(full.percent).toBeCloseTo(100)
    const tiny = resolveWaterCaps([[0, 0, 0.1]], 'lake')
    expect(measureWaterArea(map, { targetPercent: 80 }, tiny).maxPercent).toBe(0)
    for (const p of [-1, 101, Infinity, NaN]) expect(() => measureWaterArea(map, { targetPercent: p })).toThrow()
    expect(() => measureWaterArea(map, { levelMeters: NaN })).toThrow()
  })
})
