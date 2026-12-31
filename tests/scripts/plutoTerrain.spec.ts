import { describe, expect, it } from 'vitest'
import { combinePlutoHeights, decodePlutoStereo } from '../../scripts/lib/plutoTerrain'

const width = 1024
const height = width / 2
const n = width * height
const at = (lat: number, lon: number) => Math.floor((90 - lat) * height / 180) * width + Math.floor(lon * width / 360)

describe('Сборка рельефа Плутона', () => {
  it('отвергает другую редакцию GeoTIFF до чтения растра с фиксированной раскладкой', () => {
    expect(() => decodePlutoStereo(Buffer.alloc(1024), width, height)).toThrow(/SHA-256/)
  })

  it('сохраняет абсолютные отметки в глубине съёмки, включая ноль и впадины', () => {
    const base = new Float64Array(n).fill(2900)
    const dem = new Float32Array(n)
    dem[at(-12.55, 163.06)] = 5272
    dem[at(0, 77)] = -3250
    const map = combinePlutoHeights(base, dem, width, height)
    expect(map[at(-12.55, 163.06)]).toBe(5272)
    expect(map[at(0, 78)]).toBe(0)
    expect(map[at(0, 77)]).toBe(-3250)
  })

  it('устраняет ступень на 0° в стереомозаике и не выравнивает соседний склон', () => {
    const dem = new Float32Array(n).fill(1000)
    const north = at(77, 0)
    for (let x = 0; x < width / 2; x++) dem[north + x] = 300 + 5 * x
    for (let x = 1; x <= width / 2; x++) dem[north + width - x] = 1000 - 5 * x
    const map = combinePlutoHeights(new Float64Array(n), dem, width, height)
    const west = north + width - 1
    expect(map[north] - map[west]).toBeCloseTo(5, 6)
    expect(map[north] + map[west]).toBeCloseTo(1295, 6)
    expect(map[north + 12]).toBe(dem[north + 12])
    expect(map[west - 12]).toBe(dem[west - 12])
  })

  it('стыкует измерения через меридиан и берёт форму подложки в пропусках', () => {
    const base = new Float64Array(n)
    const dem = new Float32Array(n).fill(1800)
    const equator = at(0, 0)
    dem[equator] = NaN
    dem[equator + 100] = NaN
    base[equator + 100] = 123
    const map = combinePlutoHeights(base, dem, width, height)
    expect(map[equator + 100] - map[equator]).toBeCloseTo(123, 5)
    expect(map[equator + 1]).toBeGreaterThan(map[equator])
    expect(map[equator + 1]).toBeLessThan(map[equator + 4])
    expect(map[equator + 4]).toBeLessThan(1800)
    expect(map[equator + 20]).toBeCloseTo(1800, 9)
    for (let x = 1; x <= 10; x++) {
      expect(map[equator + x]).toBeCloseTo(map[equator + width - x], 4)
      expect(map[equator + x] - map[equator + x - 1]).toBeGreaterThanOrEqual(0)
    }
  })

  it('сохраняет ширину перехода в километрах на разных широтах', () => {
    const dem = new Float32Array(n).fill(2000)
    for (const lat of [0, 60]) dem[at(lat, 90)] = NaN
    const map = combinePlutoHeights(new Float64Array(n), dem, width, height)
    const low = map[at(0, 90) + 3]
    const high = map[at(60, 90) + 6]
    expect(Math.abs(low - high)).toBeLessThan(20)
    expect(low).toBeGreaterThan(400)
    expect(high).toBeLessThan(1900)
  })

  it('в грубой краевой полосе сохраняет крупную отметку DEM и мелкие формы подложки', () => {
    const dem = new Float32Array(n).fill(1000)
    const base = Float64Array.from({ length: n }, (_, i) => (i % 2 ? 80 : -80))
    for (let y = 0; y < height; y++) dem[y * width] = NaN
    const map = combinePlutoHeights(base, dem, width, height)
    const i = at(0, 0) + 22
    expect((map[i] + map[i + 1]) / 2).toBeCloseTo(1000, 0)
    expect(map[i + 1] - map[i]).toBeGreaterThan(140)
    expect(map[i + 65]).toBe(1000)
  })

  it('приглушает рябь внутри равнины Спутника и сохраняет горы и соседние районы', () => {
    const dem = new Float32Array(n).fill(-1200)
    const middle = at(19.51, 178.69)
    const outside = at(19.51, 358.69)
    const block = at(24, 160)
    dem[middle] = dem[outside] = -900
    dem[block] = 2600
    const map = combinePlutoHeights(new Float64Array(n), dem, width, height)
    expect(map[middle]).toBeGreaterThan(-1200)
    expect(map[middle]).toBeLessThan(-1080)
    expect(map[outside]).toBe(-900)
    expect(map[block]).toBe(2600)
  })

  it('не превращает разброс в одном полярном пикселе в иглу', () => {
    const dem = new Float32Array(n).fill(1700)
    dem[15] = 3200
    const map = combinePlutoHeights(new Float64Array(n), dem, width, height)
    expect(map[15]).toBeCloseTo(map[15 + width / 2], 0)
    expect(map[15]).toBeCloseTo(1700, -1)
  })

  it('не записывает карту при разных разрешениях или отсутствии измерений', () => {
    const base = new Float64Array(n)
    expect(() => combinePlutoHeights(base, new Float32Array(2), width, height)).toThrow()
    expect(() => combinePlutoHeights(base, new Float32Array(n).fill(NaN), width, height)).toThrow()
  })
})
