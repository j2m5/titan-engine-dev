import { describe, expect, it } from 'vitest'
import { calibrateRelativeTerrain, registerCallisto, reliefProfiles } from '../../scripts/lib/relativeTerrain'
import { buildElevationHeightField } from '../../scripts/lib/synthHeightMap'
import { resolutionCeiling } from '../../scripts/lib/batchBodyRules'

describe('relative elevation rasters', () => {
  it('registers west-positive Callisto longitudes with the eastern colour grid, about pixel centres', () => {
    const src = Float64Array.from({ length: 32 }, (_, i) => i)
    const result = registerCallisto(src, 8, 4)
    expect(Array.from(result.slice(0, 8))).toEqual([1, 0, 7, 6, 5, 4, 3, 2])
    expect(result[8]).toBe(9)
    expect(result.at(-1)).toBe(26)
    expect(registerCallisto(result, 8, 4)).toEqual(src)
    expect(() => registerCallisto(src, 6, 3)).toThrow()
  })

  it('keeps shadows in volcanic depressions shallow, preserves a broad massif and softens spikes', () => {
    const w = 128, h = 64
    const a = new Float64Array(w * h)
    for (let y = 16; y < 48; y++) a.fill(12000, y * w + 35, y * w + 67)
    const p = 32 * w
    a[p + 85] = 12000
    a[p + 100] = -8000
    const field = calibrateRelativeTerrain('io', a, w, h, 1000)
    expect(field[p + 51]).toBeGreaterThan(11000)
    expect(field[p + 85]).toBeLessThan(8000)
    expect(field[p + 100]).toBeGreaterThan(-3000)
    expect(field[p + 100]).toBeLessThan(-200)
    expect(field[p + 10]).toBeCloseTo(0, 2)
  })

  it('preserves the ordering of the deepest Mimas samples without a quantile shelf', () => {
    const luminance = new Float64Array(256 * 128).fill(0.8)
    luminance[101] = 0.1
    luminance[102] = 0.05
    luminance[103] = 0
    const { heights, minMeters } = buildElevationHeightField(luminance, {
      widthTexels: 256, heightTexels: 128, ...reliefProfiles.mimas, smoothSigmaTexels: 0
    })
    expect(heights[101]).toBeGreaterThan(heights[102])
    expect(heights[102]).toBeGreaterThan(heights[103])
    expect(minMeters).toBeCloseTo(-reliefProfiles.mimas.peakMeters)
  })

  it('lowers the floor and peak of Herschel together and leaves the outer terrain unchanged', () => {
    const w = 720, h = w / 2
    const radius = reliefProfiles.mimas.radiusMeters
    const step = 2 * Math.PI * radius / w
    const center = 182 * w + 125 // 1.25° S, 62.75° E on the supplied raster
    const bump = new Float64Array(w * h)
    bump[center] = 2200
    bump[center + 17] = -3800
    const z = calibrateRelativeTerrain('mimas', bump, w, h, step)
    expect(z[center + 17]).toBeLessThan(-6800)
    expect(z[center] - z[center + 17]).toBeCloseTo(6000)
    expect(z[center + 32]).toBeGreaterThan(-2400)
    expect(z[center + 32]).toBeLessThan(-1000)
    expect(z[center + 43]).toBe(0)
    expect(z[center - 43]).toBe(0)
    expect(z[center + 180]).toBe(0)
    for (let x = 25; x < 42; ++x) {
      expect(z[center + x + 1] - z[center + x]).toBeGreaterThanOrEqual(0)
      expect(z[center + x + 1] - z[center + x]).toBeLessThan(0.17 * step)
    }
  })

  it('retains the Sedna grid when recalibrating its radius and vertical scale', () => {
    const profile = reliefProfiles.sedna
    expect(profile.radiusMeters).toBe(497500)
    expect(resolutionCeiling(profile.radiusMeters, profile.ceilingWidth)).toBe(4096)
    expect(profile.peakMeters / profile.radiusMeters).toBeLessThan(0.007)
  })

  it('gives Triton low hills and preserves depressions across the longitude seam', () => {
    const a = new Float64Array(64 * 32)
    a[16 * 64] = -900
    a[0] = 150
    const t = calibrateRelativeTerrain('triton', a, 64, 32, 1000)
    expect(t[16 * 64]).toBeLessThan(-300)
    expect(t[16 * 64 + 1]).toBeCloseTo(t[16 * 64 + 63], 6)
    expect(t[0]).toBeCloseTo(t[22], 6)
    expect(reliefProfiles.triton.peakMeters).toBeLessThanOrEqual(1000)
  })
})
