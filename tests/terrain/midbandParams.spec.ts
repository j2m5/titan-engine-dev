import { describe, expect, it } from 'vitest'
import { Actor } from '@/core/models/Actor'
import {
  MIDBAND_DEFAULTS,
  midbandCacheKey,
  midbandParamsOf,
  midbandWavelengthMeters,
  resolveMidbandParams
} from '@/core/terrain/midbandParams'

describe('midbandParams: ручки геометрии средней полосы', () => {
  it('выветривание стенок меняет ключ поля и проверяется при чтении', () => {
    for (const scarpWeathering of [-1, 1.01, '0', NaN]) {
      expect(() => resolveMidbandParams({ scarpWeathering }, 'rock')).toThrow(/scarpWeathering/)
    }
    const a = resolveMidbandParams({ scarpWeathering: 0.8 }, 'rock')
    expect(midbandCacheKey(a)).not.toEqual(midbandCacheKey(MIDBAND_DEFAULTS))
  })

  it('bedrock: валидирует параметры уступов и разделяет физические поля в кеше', () => {
    for (const bedrockStrength of [-0.01, 1.01, NaN, Infinity, 'strong']) {
      expect(() => resolveMidbandParams({ bedrockStrength }, 'Mars')).toThrow(/bedrockStrength/)
    }
    for (const bedrockStepMeters of [0, -100, NaN, Infinity, 'wide']) {
      expect(() => resolveMidbandParams({ bedrockStepMeters }, 'Mars')).toThrow(/bedrockStepMeters/)
    }
    const off = resolveMidbandParams({}, 'Moon')
    const on = resolveMidbandParams({ bedrockStrength: 0.6, bedrockStepMeters: 800 }, 'Mars')
    expect(on.bedrockStrength).toBe(0.6)
    expect(off.bedrockStrength).toBe(0)
    expect(midbandCacheKey(on)).not.toBe(midbandCacheKey(off))
    expect(midbandCacheKey(on)).not.toBe(midbandCacheKey({ ...on, bedrockStepMeters: 1000 }))
  })

  it('дефолты и авто-длина волны', () => {
    expect(MIDBAND_DEFAULTS).toEqual({
      landform: 'none',
      landformSeed: 0,
      bedrockStrength: 0,
      bedrockStepMeters: 800,
      bedrockWeathering: 0,
      midbandStrength: 1,
      midbandWavelengthKm: null,
      midbandFlat: 0.15,
      midbandSlopeRef: 0.15,
      midbandRidge: 1,
      midbandWarp: 0.35,
      midbandShade: 0.5,
      waterLevelMeters: null,
      midbandWaterFadeMeters: null
    })
    expect(resolveMidbandParams(undefined, 'Луна')).toEqual(MIDBAND_DEFAULTS)
    expect(resolveMidbandParams({}, 'Луна')).toEqual(MIDBAND_DEFAULTS)
  })

  it('λ₀ = clamp(1.2·тексель, 800, 3000) м; явная ручка перебивает', () => {
    // Луна 8192 → тексель ≈ 1333 м → 1.2·1333
    expect(midbandWavelengthMeters(1333, MIDBAND_DEFAULTS)).toBeCloseTo(1599.6, 6)
    expect(midbandWavelengthMeters(500, MIDBAND_DEFAULTS)).toBe(800)
    expect(midbandWavelengthMeters(5000, MIDBAND_DEFAULTS)).toBe(3000)
    expect(midbandWavelengthMeters(1333, { ...MIDBAND_DEFAULTS, midbandWavelengthKm: 2.2 })).toBe(2200)
  })

  it('валидация громкая, с именем тела', () => {
    expect(() => resolveMidbandParams({ midbandStrength: -1 }, 'Титания')).toThrow(/Титания.*midbandStrength/)
    expect(() => resolveMidbandParams({ midbandWavelengthKm: 0 }, 'Титания')).toThrow(/midbandWavelengthKm/)
    expect(() => resolveMidbandParams({ midbandSlopeRef: 0 }, 'Титания')).toThrow(/midbandSlopeRef/)
    expect(() => resolveMidbandParams({ midbandFlat: 'x' }, 'Титания')).toThrow(/не число/)
    expect(() => resolveMidbandParams({ midbandWarp: -0.1 }, 'Титания')).toThrow(/midbandWarp/)
    expect(() => resolveMidbandParams({ midbandRidge: -1 }, 'Титания')).toThrow(/midbandRidge/)
    expect(() => resolveMidbandParams({ midbandShade: -0.1 }, 'Титания')).toThrow(/midbandShade/)
  })

  // ручка пиксельная (альбедо в шейдере), не геометрическая: два тела с разной
  // силой затенения обязаны делить одно кешированное поле высот
  it('midbandShade не входит в ключ кеша поля', () => {
    expect(midbandCacheKey({ ...MIDBAND_DEFAULTS, midbandShade: 0 })).toBe(midbandCacheKey(MIDBAND_DEFAULTS))
    expect(resolveMidbandParams({ midbandShade: 0 }, 'x').midbandShade).toBe(0)
  })

  it('ключ кеша различает параметры, одинаковые параметры — один ключ', () => {
    expect(midbandCacheKey(MIDBAND_DEFAULTS)).toBe(midbandCacheKey({ ...MIDBAND_DEFAULTS }))
    expect(midbandCacheKey(MIDBAND_DEFAULTS)).not.toBe(midbandCacheKey({ ...MIDBAND_DEFAULTS, midbandStrength: 0 }))
    expect(midbandCacheKey(MIDBAND_DEFAULTS)).not.toBe(midbandCacheKey({ ...MIDBAND_DEFAULTS, midbandWavelengthKm: 2 }))
  })

  it('midbandParamsOf combines the finer lunar regolith profile with the unchanged noise defaults', () => {
    expect(midbandParamsOf(Actor.find(19)!)).toEqual({
      ...MIDBAND_DEFAULTS,
      landform: 'impact',
      landformSeed: 19,
      bedrockStrength: 0.3,
      bedrockWeathering: 0.32,
      bedrockStepMeters: 92
    })
  })

  it('keeps terrain profiles and surface seeds distinct in both the worker and the field cache', () => {
    const moon = midbandParamsOf(Actor.find(19)!)
    expect(midbandCacheKey(moon)).not.toBe(midbandCacheKey({ ...moon, landform: 'none' }))
    expect(midbandCacheKey(moon)).not.toBe(midbandCacheKey({ ...moon, landformSeed: 5 }))
    expect(midbandParamsOf(Actor.find(8)!)).toMatchObject({ landform: 'aeolian', landformSeed: 8 })
    expect(midbandParamsOf(Actor.find(7)!)).toMatchObject({ landform: 'eroded' })
    expect(midbandParamsOf(Actor.find(20)!)).toMatchObject({ landform: 'volcanic' })
    expect(midbandParamsOf(Actor.find(21)!)).toMatchObject({ landform: 'ice-ridges', landformSeed: 21 })
    expect(() => resolveMidbandParams({ landform: 'unknown' }, 'Mars')).toThrow(/Mars.*landform/)
  })

  it('водные бассейны входят в ключ поля, передаются в воркер и проверяются до построения', () => {
    const data = { waterLevelMeters: 0 }
    const lake = resolveMidbandParams({ ...data, waterRegions: [[60, 200, 8]] }, 'lake')
    expect(midbandCacheKey(lake)).not.toBe(midbandCacheKey(resolveMidbandParams(data, 'ocean')))
    expect(midbandCacheKey(lake)).not.toBe(midbandCacheKey(
      resolveMidbandParams({ ...data, waterRegions: [[60, 200, 9]] }, 'other')
    ))
    expect(midbandCacheKey(structuredClone(lake))).toBe(midbandCacheKey(lake))
    for (const waterRegions of [[], null, [1], [[91, 0, 12]], [[0, NaN, 55]], [[45, 70]], [[0, 0, 0]], [[0, 0, 181]]]) {
      expect(() => resolveMidbandParams({ ...data, waterRegions }, 'lake')).toThrow(/waterRegions/)
    }
  })

  it('waterLevelMeters и midbandWaterFadeMeters: из data, дефолт null; входят в ключ кеша', () => {
    const p = resolveMidbandParams({ waterLevelMeters: -667.2, midbandWaterFadeMeters: 120 }, 'x')
    expect(p.waterLevelMeters).toBe(-667.2)
    expect(p.midbandWaterFadeMeters).toBe(120)
    const d = resolveMidbandParams({}, 'x')
    expect(d.waterLevelMeters).toBeNull()
    expect(d.midbandWaterFadeMeters).toBeNull()
    expect(midbandCacheKey(p)).not.toBe(midbandCacheKey(d))
    expect(midbandCacheKey(resolveMidbandParams({ waterLevelMeters: 0 }, 'x'))).not.toBe(midbandCacheKey(d))
    expect(() => resolveMidbandParams({ midbandWaterFadeMeters: 0 }, 'x')).toThrow('> 0')
    expect(() => resolveMidbandParams({ waterLevelMeters: 'a' }, 'x')).toThrow('не число')
  })

  it('midbandParamsOf: Земля (7) несёт уровень 0, Явин IV (83) −667.2, Луна (19) — null', () => {
    expect(midbandParamsOf(Actor.find(7)!).waterLevelMeters).toBe(0)
    expect(midbandParamsOf(Actor.find(83)!).waterLevelMeters).toBe(-667.2)
    expect(midbandParamsOf(Actor.find(19)!).waterLevelMeters).toBeNull()
  })
})
