import { describe, expect, it } from 'vitest'
import { refineSurveyedTerrain } from '../../scripts/lib/surveyedTerrain'

const width = 128
const height = width / 2
const middle = (height / 2) * width + width / 2
const grid = (f: (x: number, y: number) => number) =>
  Float64Array.from({ length: width * height }, (_, i) => f(i % width, Math.floor(i / width)))
const brightness = grid((x) => Math.cos((2 * Math.PI * x) / 16))
const ridge = grid((x) => 2800 * Math.cos((2 * Math.PI * x) / 16))

describe('bounded relief of surveyed worlds', () => {
  for (const body of ['mercury', 'venus'] as const) {
    it(`${body} keeps albedo out of a flat plain, and adds bounded, latitude-aware detail on slopes`, () => {
      const plains = grid(() => -1800)
      const input = ridge.slice()
      // One equatorial texel spans 1 km.
      const radius = (1000 * width) / (2 * Math.PI)
      const flat = refineSurveyedTerrain(body, plains, width, height, radius, brightness)
      const enhanced = refineSurveyedTerrain(body, input, width, height, radius, brightness)
      const neutral = refineSurveyedTerrain(body, input, width, height, radius, grid(() => 0))
      expect(flat).toEqual(plains)
      expect(input).toEqual(ridge)
      expect(enhanced[middle] - neutral[middle]).toBeGreaterThan(10)
      expect(enhanced[0]).toBe(input[0])
      expect(enhanced.at(-1)).toBe(input.at(-1))
      const cap = body === 'mercury' ? 200 : 120
      expect(enhanced.every((h, i) => Math.abs(h - input[i]) <= cap)).toBe(true)
      const extreme = grid((x, y) => (y * width + x === middle ? 1e6 : Math.sin(x)))
      const spike = refineSurveyedTerrain(body, input, width, height, radius, extreme)
      expect(Math.abs(spike[middle] - input[middle])).toBeLessThanOrEqual(cap)
    })
  }

  for (const body of ['ceres', 'moon'] as const) {
    it(`${body} retains steep peak heights, valley depths, offsets and the longitude seam`, () => {
      const dem = grid((x) => (x === 0 ? 4200 : x === 64 ? -4000 : 0))
      const output = refineSurveyedTerrain(body, dem, width, height, 30000)
      const shifted = refineSurveyedTerrain(body, dem.map(v => v + 3200), width, height, 30000)
      expect(output.every((v, i) => Math.abs(v - dem[i]) <= 40)).toBe(true)
      expect(shifted.every((v, i) => Math.abs(v - output[i] - 3200) < 1e-6)).toBe(true)
      expect(output[middle - 63]).toBeCloseTo(output[middle + 63], 7)
      expect(output[middle]).toBeLessThan(-4000)
    })
  }

  it('rejects a missing or misregistered raster before filtering', () => {
    expect(() => refineSurveyedTerrain('moon', new Float64Array(2), 2, 1, 1000)).toThrow()
    expect(() => refineSurveyedTerrain('moon', ridge, width, height, Infinity)).toThrow()
    expect(() => refineSurveyedTerrain('moon', ridge, 10, 5, 1000)).toThrow()
    expect(() => refineSurveyedTerrain('venus', ridge, width, height, 1000)).toThrow()
    expect(() => refineSurveyedTerrain('mercury', ridge, width, height, 1000, ridge.slice(1))).toThrow()
  })
})
