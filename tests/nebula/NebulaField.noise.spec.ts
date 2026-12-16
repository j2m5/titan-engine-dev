import { Vector3 } from 'three'
import { NebulaField } from '@/core/renderables/Nebula/fields/NebulaField'
import { mergeNebulaParams } from '@/core/renderables/Nebula/NebulaParams'

describe('NebulaField noise', () => {
  const points = Array.from({ length: 41 }, (_, i) => new Vector3((i - 20) / 50, 0.1, -0.15))

  it('keeps detail halfway between billow and ridged without changing either endpoint', () => {
    const sample = (ridged: number, frequency = 2) => {
      const field = new NebulaField(mergeNebulaParams({ noise: { ridged, contrast: 1, frequency } }))
      return points.map(p => field.sampleDensity(p))
    }
    const billow = sample(0), ridged = sample(1), middle = sample(0.5)
    for (let i = 0; i < points.length; i++) expect(billow[i] + ridged[i]).toBeCloseTo(1)
    expect(Math.max(...middle) - Math.min(...middle)).toBeGreaterThan(0.05)
    expect(sample(0.5, 5)).not.toEqual(middle)
  })

  it('tunes filament frequency and seed independently of the gas envelope and dust', () => {
    const field = (filamentStrength: number, filamentSeed: number, filamentFrequency = 12) =>
      new NebulaField(mergeNebulaParams({ noise: { filamentStrength, filamentSeed, filamentFrequency, boundaryWarp: 0.1 } }))
    const a = field(0.8, 1), b = field(0.8, 2)
    const gas = (f: NebulaField) => points.map(p => f.sampleDensity(p))
    expect(gas(a)).not.toEqual(gas(b))
    expect(gas(a)).not.toEqual(gas(field(0.8, 1, 21)))
    expect(gas(a)).toEqual(gas(field(0.8, 1)))
    expect(gas(field(0, 1))).toEqual(gas(field(0, 2, 20)))
    for (const p of points) {
      expect(a.sampleDustDensity(p)).toEqual(b.sampleDustDensity(p))
      expect(a.boundaryAt(p)).toEqual(b.boundaryAt(p))
    }
  })

  it('introduces spatial variation inside the proxy', () => {
    const field = new NebulaField(mergeNebulaParams({ noise: { warpStrength: 0.4 } }))
    const samples: number[] = []
    for (let i = 0; i < 40; i++)
      samples.push(field.sampleDensity(new Vector3(Math.sin(i) * 0.4, Math.cos(i) * 0.3, (i % 7) * 0.1)))
    const max = Math.max(...samples)
    const min = Math.min(...samples)
    expect(max - min).toBeGreaterThan(0.02) // real spatial structure, not a flat blob
  })

  it('is deterministic for a fixed seed', () => {
    const a = new NebulaField(mergeNebulaParams({ seed: 5 }))
    const b = new NebulaField(mergeNebulaParams({ seed: 5 }))
    const probe = new Vector3(0.2, -0.1, 0.3)
    expect(a.sampleDensity(probe)).toBe(b.sampleDensity(probe))
  })

  it('stays within [0,1]', () => {
    const field = new NebulaField(mergeNebulaParams({ noise: { contrast: 2.5 } }))
    for (let i = 0; i < 60; i++) {
      const d = field.sampleDensity(new Vector3((i % 5) * 0.3 - 0.6, (i % 3) * 0.4 - 0.4, (i % 7) * 0.2 - 0.7))
      expect(d).toBeGreaterThanOrEqual(0)
      expect(d).toBeLessThanOrEqual(1)
    }
  })
})
