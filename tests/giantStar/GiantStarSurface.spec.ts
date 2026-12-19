import { describe, it, expect } from 'vitest'
import { giantStarConvection } from '@/core/materials/shaders/lib/chunks/GiantStarConvection'
import { giantStarSurface } from '@/core/materials/shaders/lib/chunks/GiantStarSurface'
import { AppShaderChunk } from '@/core/materials/shaders/lib/chunks'
import { planckX, visibleBandRadianceRatio } from '@/core/materials/shaders/lib/helpers'
import { giantStarCellEnergy } from '@/core/renderables/GiantStar/GiantStarParameters'
import { withoutComments } from '../helpers/glsl'
import { gsCompose, gsEnergy, GS_HDR_CEILING } from './giantStarSurfaceMirror'
import { type Vec3 } from '../helpers/planckLimbMirror'

const COOL: Vec3 = [1, 0.3, 0.1]
const BASE: Vec3 = [1, 0.5, 0.2]
const HOT: Vec3 = [1, 0.7, 0.4]
const ENERGY: Vec3 = giantStarCellEnergy(3700, 700)
const SPREAD = 700 / 3700
const X: Vec3 = planckX(3700)

describe('gsEnergy — энергия ячейки', () => {
  it('три стопа воспроизводятся точно', () => {
    expect(gsEnergy(0, X[1], SPREAD)).toBeCloseTo(ENERGY[0], 12)
    expect(gsEnergy(0.5, X[1], SPREAD)).toBeCloseTo(ENERGY[1], 12)
    expect(gsEnergy(1, X[1], SPREAD)).toBeCloseTo(ENERGY[2], 12)
  })

  it('между стопами соответствует видимой яркости локальной температуры', () => {
    for (const [temperature, spread] of [[3700, 700], [3200, 900], [4500, 350], [3700, 0]]) {
      for (const t of [0.125, 0.25, 0.45, 0.625, 0.9]) {
        const kelvin = temperature + (2 * t - 1) * spread
        const value = gsEnergy(t, planckX(temperature)[1], spread / temperature)
        expect(value).toBeCloseTo(visibleBandRadianceRatio(kelvin, temperature), 10)
      }
    }
  })

  it('монотонна по t: горячая ячейка не бывает тусклее холодной', () => {
    const samples: number[] = [0, 0.25, 0.5, 0.75, 1].map((t: number) => gsEnergy(t, X[1], SPREAD))

    samples.forEach((value: number, i: number) => {
      if (i > 0) expect(value).toBeGreaterThan(samples[i - 1])
    })
  })
})

describe('gsCompose — композиция тела', () => {
  it('при нулевом контрасте весь диапазон t в центре диска даёт ровно базу', () => {
    for (const t of [0, 0.25, 0.5, 0.75, 1]) {
      expect(gsCompose(t, 1, BASE, BASE, BASE, [1, 1, 1], X, 0, 2, 1)).toEqual([2, 1, 0.4])
    }
  })

  it('в кадре W26 прохладные зоны краснее горячих, нагрев поднимает яркость каждого канала', () => {
    const samples = [0, 0.25, 0.5, 0.75, 1].map(t => gsCompose(t, 1, COOL, BASE, HOT, ENERGY, X, SPREAD, 2, 1))
    expect(samples[2][1] / samples[2][0]).toBeLessThan(0.3)
    for (let i = 1; i < samples.length; i++) {
      const current = samples[i], previous = samples[i - 1]
      expect(current[2] / current[0]).toBeGreaterThan(previous[2] / previous[0])
      current.forEach((value, channel) => expect(value).toBeGreaterThan(previous[channel]))
    }
  })

  it('цветовая коррекция сохраняет яркость ячейки перед лимбовым потемнением', () => {
    const y = ([r, g, b]: Vec3): number => 0.2126 * r + 0.7152 * g + 0.0722 * b

    for (const [i, color] of [COOL, BASE, HOT].entries()) {
      const centre = gsCompose(i / 2, 1, COOL, BASE, HOT, ENERGY, X, SPREAD, 2, 1)
      expect(y(centre)).toBeCloseTo(y(color) * ENERGY[i] * 2, 9)
    }
  })

  it('кромка темнее центра и краснее его', () => {
    const centre: Vec3 = gsCompose(0.5, 1, COOL, BASE, HOT, ENERGY, X, SPREAD, 2, 1)
    const limb: Vec3 = gsCompose(0.5, 0, COOL, BASE, HOT, ENERGY, X, SPREAD, 2, 1)

    expect(limb[0]).toBeLessThan(centre[0])
    expect(limb[2] / limb[0]).toBeLessThan(centre[2] / centre[0])
  })

  it('потолок HDR — предохранитель', () => {
    gsCompose(1, 1, COOL, BASE, [1, 1, 1], ENERGY, X, SPREAD, 1e4, 1).forEach((value: number) => {
      expect(value).toBe(GS_HDR_CEILING)
    })
  })

  it('экспозиция умножается ПОСЛЕ потолка', () => {
    expect(gsCompose(1, 1, COOL, BASE, [1, 1, 1], ENERGY, X, SPREAD, 1e4, 0.5)[0]).toBe(GS_HDR_CEILING * 0.5)
  })

  it('нулевая интенсивность гасит тело', () => {
    expect(gsCompose(0.7, 0.4, COOL, BASE, HOT, ENERGY, X, SPREAD, 0, 1)).toEqual([0, 0, 0])
  })

  it('на всём диапазоне значения конечны', () => {
    for (const t of [0, 0.3, 0.5, 0.9, 1]) {
      for (const mu of [0, 0.001, 0.5, 1]) {
        gsCompose(t, mu, COOL, BASE, HOT, ENERGY, X, SPREAD, 2, 1).forEach((value: number) => {
          expect(Number.isFinite(value)).toBe(true)
          expect(value).toBeGreaterThanOrEqual(0)
        })
      }
    }
  })
})

describe('чанк giantStarSurface — структура', () => {
  const code: string = withoutComments(giantStarSurface)

  it('зарегистрирован в реестре', () => {
    expect(AppShaderChunk.giantStarSurface).toBe(giantStarSurface)
  })

  it('константа потолка синхронизирована с зеркалом', () => {
    expect(giantStarConvection).toContain(`#define GS_HDR_CEILING ${GS_HDR_CEILING.toFixed(1)}`)
  })

  it('сам ничего не включает — зависимости подключает потребитель', () => {
    expect(giantStarSurface).not.toContain('#include')
  })

  it('уходит в базовый цвет до выборки шума, когда неразличим даже крупный поток', () => {
    const exit = code.indexOf('if (flowFade <= 0.0) return 0.5;')
    expect(exit).toBeGreaterThanOrEqual(0)
    expect(exit).toBeLessThan(code.indexOf('gsConvection('))
  })

  it('гасит мелкие октавы по их собственному масштабу и останавливает цикл', () => {
    expect(code).toContain('starGranulationFade(domainPerPixel * frequency)')
    expect(code).toContain('if (weight <= 0.0) break;')
  })

  it('нет степеней с неопределённым знаком основания', () => {
    expect(code).not.toMatch(/pow\s*\(/)
  })

  it('производных внутри чанка нет: масштаб домена приходит аргументом', () => {
    // Импостор зовёт функцию внутри ветки; производная там не определена
    expect(code).not.toMatch(/dFdx|dFdy|fwidth|starDomainPerPixel/)
  })

  it('лимб берётся из общего чанка', () => {
    expect(code).toContain('planckLimb(mu, planckX)')
  })
})
