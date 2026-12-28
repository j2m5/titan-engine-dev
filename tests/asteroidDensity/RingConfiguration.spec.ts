import { AsteroidRingSystem } from '@/core/renderables/DetailedRingStreamingSystem'
import type { Actor } from '@/core/models/Actor'
import type { IRingRenderingObject } from '@/core/models/types'

const actor = (data?: Partial<IRingRenderingObject>, id = 42): Actor => ({
  getAttribute: (key: string) => key === 'id' ? id : 'Configuration ring',
  renderingObject: data === undefined ? null : { getAttribute: () => data }
}) as unknown as Actor

describe('Ring configuration', () => {
  it('resolves defaults without a rendering object and preserves a zero ring ID', () => {
    expect(AsteroidRingSystem.resolveConfig(actor(undefined, 0))).toMatchObject({
      innerRadiusKm: 70000, outerRadiusKm: 140000, ringId: 0,
      densityPerUnit: 500, profile: 'stony', dustEnabled: true,
      lodThresholdsKm: { l0: 6000, l1: 12000, l0Near: 2500, l0NearExit: 3200 }
    })
  })

  it('applies model visuals and density before explicit configuration', () => {
    const model = actor({ innerRadius: 123, outerRadius: 456, asteroidDensityScale: 0.25,
      profile: 'icy', dustColor: '#112233', thicknessKm: 800, ringshineStrength: 0 })
    expect(AsteroidRingSystem.resolveConfig(model)).toMatchObject({
      innerRadiusKm: 123, outerRadiusKm: 456, densityPerUnit: 125,
      profile: 'icy', dustColor: '#112233', thicknessKm: 800, ringshineStrength: 0
    })
    expect(AsteroidRingSystem.resolveConfig(model, {
      densityPerUnit: 0, thicknessKm: 20, profile: 'stony', ringshineStrength: 2
    })).toMatchObject({ densityPerUnit: 0, thicknessKm: 20, profile: 'stony', ringshineStrength: 2 })
  })

  it('preserves explicit false and zero visual values while falling back for unknown profiles', () => {
    expect(AsteroidRingSystem.resolveConfig(actor({ dustEnabled: false, dustColor: 0,
      dustTauGrazing: 0, spinPeriodHours: 0, asteroidDensityScale: 0, profile: 'unknown' })))
      .toMatchObject({ dustEnabled: false, dustColor: 0, dustTauGrazing: 0,
        spinPeriodHours: 0, densityPerUnit: 0, profile: 'stony', dustBleedKm: 600 })
  })

  it.each([
    [NaN, Infinity, -Infinity, 0.55, 0, 0],
    [-1, -2, -3, 0, 0, 0],
    [1, 2, 3, 0.95, 1, 1],
    [0.7, 0.3, 0.4, 0.7, 0.3, 0.4]
  ])('normalizes dust parameters after overrides (%s, %s, %s)',
    (dustPhaseG, dustPhaseStrength, dustExtinction, g, strength, extinction) => {
      expect(AsteroidRingSystem.resolveConfig(actor(), { dustPhaseG, dustPhaseStrength, dustExtinction }))
        .toMatchObject({ dustPhaseG: g, dustPhaseStrength: strength, dustExtinction: extinction })
    })

  it('retains shallow nested overrides and caller-owned profile arrays', () => {
    const lodThresholdsKm = { l0: 9000, l1: 15000, l0Near: 2000, l0NearExit: 3000 }
    const densityProfileSource = new Float32Array([0.2, 1, 0.4])
    const config = AsteroidRingSystem.resolveConfig(actor(), { lodThresholdsKm, densityProfileSource })
    expect(config.lodThresholdsKm).toBe(lodThresholdsKm)
    expect(config.densityProfileSource).toBe(densityProfileSource)
    expect(lodThresholdsKm).toEqual({ l0: 9000, l1: 15000, l0Near: 2000, l0NearExit: 3000 })
  })

  it('validates model ringshine before an explicit override replaces it', () => {
    expect(() => AsteroidRingSystem.resolveConfig(actor({ ringshineStrength: -1 }), { ringshineStrength: 1 }))
      .toThrow(/Configuration ring.*ringshineStrength/)
  })
})
