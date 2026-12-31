import { describe, expect, it } from 'vitest'
import { Vector3 } from 'three'
import { Actor } from '@/core/models/Actor'
import { WaterShader } from '@/core/materials/shaders/WaterShader'
import { BEDROCK_STEP_RADIANS } from '@/core/terrain/cubeSphere'
import { LandformField } from '@/core/terrain/landformField'
import { midbandCacheKey, midbandParamsOf, resolveMidbandParams } from '@/core/terrain/midbandParams'
import { terrainHeightFieldFor } from '@/core/terrain/TerrainHeightField'

const radius = 6100000
const step = radius * BEDROCK_STEP_RADIANS
const params = { landform: 'eroded', waterLevelMeters: 0, bedrockStrength: 0.28, midbandStrength: 0 }
const plain = resolveMidbandParams(params, 'coast')
const beach = resolveMidbandParams({ ...params, shoreReliefMeters: 8 }, 'coast')
const direction = (i: number) => new Vector3(Math.sin(0.39 * i), Math.cos(i * 0.71), Math.cos(0.39 * i)).normalize()

describe('coastal relief shared with the water column', () => {
  it('uses the same amplitude and solid radius in terrain and water on Yavin IV only', () => {
    for (const id of [83, 7, 29]) {
      const actor = Actor.find(id)!
      const p = midbandParamsOf(actor)
      const shader = new WaterShader(actor)
      if (id === 83) {
        expect(p.shoreReliefMeters).toBeGreaterThan(0)
        expect(shader.defines.USE_SHORE_RELIEF).toBeTruthy()
        expect(shader.uniforms.uShoreRelief.value.toArray()).toEqual([radius, p.shoreReliefMeters])
      } else {
        expect(p.shoreReliefMeters).toBeUndefined()
        expect(shader.defines.USE_SHORE_RELIEF).toBeUndefined()
      }
    }
  })

  it('validates the envelope and keeps field caches distinct', () => {
    expect(midbandCacheKey(plain)).not.toEqual(midbandCacheKey(beach))
    for (const shoreReliefMeters of [-1, 13, '8', NaN])
      expect(() => resolveMidbandParams({ ...params, shoreReliefMeters }, 'test')).toThrow(/shoreReliefMeters/)
    for (const invalid of [{ landform: 'none' }, { waterLevelMeters: null }, { bedrockStrength: 0 }])
      expect(() => resolveMidbandParams({ ...params, ...invalid, shoreReliefMeters: 5 }, 'test')).toThrow(/shoreReliefMeters/)
  })

  it('requires an active landform after resolving terrain defaults', () => {
    const shore = { waterLevelMeters: 0, shoreReliefMeters: 5 }
    for (const data of [shore, { ...shore, landform: 'eroded' }, { ...shore, bedrockStrength: 0.3 }])
      expect(() => resolveMidbandParams(data, 'coast')).toThrow(/shoreReliefMeters/)
  })

  it('adds coves and headlands at the datum, preserves inland and deep water, bounds mesh and camera', () => {
    const field = new LandformField(beach, radius, step)
    const control = new LandformField(plain, radius, step)
    const map = { width: 16, height: 8, minMeters: 0, maxMeters: 0, data: new Uint16Array(128) }
    const planet = terrainHeightFieldFor(map, radius / 1000, beach)
    let low = 0, high = 0
    for (let i = 0; i < 384; ++i) {
      const p = direction(i)
      const h = field.heightMeters(p, 0, 0)
      low = Math.min(low, h)
      high = Math.max(high, h)
      expect(planet.heightMeters(p)).toBeCloseTo(h, 6)
      expect(Math.abs(h)).toBeLessThanOrEqual(8)
      for (const m of [-100, 100])
        expect(field.heightMeters(p, m, 0.3)).toEqual(control.heightMeters(p, m, 0.3))
      for (const meters of [-60, -8, 0, 5]) {
        const a = { min: meters, max: meters + 1 }
        const extent = 5 / radius
        const b = p.clone().addScaledVector(new Vector3(1, 0, 0), 0.9 * extent).normalize()
        const upper = field.upperMeters(p, extent, a, { min: 0, max: 0.2 })
        expect(field.heightMeters(b, a.max, 0.2)).toBeLessThanOrEqual(upper + 1e-8)
      }
    }
    expect(low).toBeLessThan(-3)
    expect(high).toBeGreaterThan(3)
  })

  it('uses analytic lateral and altitude gradients and tapers detail on coarse tiles', () => {
    const field = new LandformField(beach, radius, step)
    const value = (p: Vector3, m: number, grid = 0) => {
      const s = { heightMeters: 0, tiltE: 0, tiltN: 0, envelope: 0, octaveWeightSum: 0 }
      field.addSample(p, m, 0.05, grid, s, true, 0.2, -0.07, 0, 0)
      return s
    }
    for (let i = 0; i < 150; ++i) {
      const p = direction(i)
      const east = new Vector3(p.z, 0, -p.x).normalize()
      const north = new Vector3().crossVectors(p, east)
      const m = (i % 7 - 3) * 11
      const sample = value(p, m)
      expect(sample.heightMeters).toBeCloseTo(field.heightMeters(p, m, 0.05), 8)
      for (const [axis, slope, tilt] of [[east, 0.2, sample.tiltE], [north, -0.07, sample.tiltN]] as const) {
        const h = (d: number) => field.heightMeters(p.clone().addScaledVector(axis, d / radius).normalize(), m + slope * d, 0.05)
        expect(tilt).toBeCloseTo((h(0.005) - h(-0.005)) / 0.01, 5)
      }
      expect(value(p, 0, 1000).heightMeters).toBe(0)
    }
  })
})
