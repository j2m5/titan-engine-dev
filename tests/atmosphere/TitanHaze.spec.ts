import { RenderingObjects } from '@storage/database'
import type { AtmosphereConfig, DensityProfileLayer } from '@/core/renderables/Atmosphere/AtmosphereConfig'
import { adjustAtmosphereForTerrainFloor } from '@/core/renderables/Atmosphere/terrainFloorAdjust'

const titan = RenderingObjects.find((row) => row.actorId === 53)!.data as unknown as AtmosphereConfig
const adjusted = adjustAtmosphereForTerrainFloor(titan, titan.terrainFloorMeters ?? 0)
const datum = titan.bottomRadius - adjusted.bottomRadius

function density([lower, upper]: DensityProfileLayer[], h: number): number {
  const d = h < lower.width ? lower : upper
  const rho = d.expTerm * Math.exp(d.expScale * h) + d.linearTerm * h + d.constantTerm
  return Math.max(0, Math.min(1, rho))
}

// Прямая видимость от озёр до заданной высоты. Интегрируем тот же профиль, что и в LUT.
function transmission(km: number): number[] {
  return adjusted.mieExtinction.map((extinction, channel) => {
    const step = km / 512
    let depth = 0
    for (let i = 0; i < 512; i++) {
      const h = datum + (i + 0.5) * step
      depth += step * (density(adjusted.mieDensity, h) * extinction +
        density(adjusted.rayleighDensity, h) * adjusted.rayleighScattering[channel])
    }
    return Math.exp(-depth)
  })
}

describe('Туман Титана', () => {
  it('полушарный контраст задан только для Титана и не перекрывает основной цвет', () => {
    const active = RenderingObjects.filter(row => row.data.seasonalHaze)
    expect(active.map(row => row.actorId)).toEqual([53])
    expect(titan.seasonalHaze).toBeGreaterThan(0)
    expect(titan.seasonalHaze).toBeLessThanOrEqual(0.35)
  })

  it('приглушает контуры материков с орбиты, сильнее всего в синем канале', () => {
    const [red, green, blue] = transmission(titan.topRadius - titan.bottomRadius)
    expect(red).toBeLessThan(0.17)
    expect(green).toBeLessThan(red * 0.8)
    expect(blue).toBeLessThan(green * 0.8)
    expect(blue).toBeGreaterThan(0.005)
  })

  it('оставляет видимость в нижнем километре и не создаёт энергию', () => {
    expect(Math.min(...transmission(1))).toBeGreaterThan(0.98)
    titan.mieScattering.forEach((s, i) => expect(s).toBeLessThanOrEqual(titan.mieExtinction[i]))
  })

  it('пик аэрозоля над метановыми облаками не сдвигается при учёте рельефа', () => {
    const peak = titan.mieDensity[0].width
    expect(peak).toBeGreaterThan(30)
    for (const h of [0, 30, peak - 0.001, peak, peak + 0.001, 150, 300]) {
      expect(density(adjusted.mieDensity, h + datum)).toBeCloseTo(density(titan.mieDensity, h), 9)
    }
    expect(density(titan.mieDensity, peak - 0.001)).toBeCloseTo(1, 4)
    expect(density(titan.mieDensity, peak)).toBeCloseTo(1, 4)
  })
})
