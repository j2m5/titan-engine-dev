import { RenderingObjects } from '@storage/database'
import type { IRenderingObject } from '@/core/models/types'
import { describe, expect, it } from 'vitest'
import { resolveWaterFoamParams } from '@/core/terrain/waterFoamParams'
import { resolveWaterProfile } from '@/core/terrain/waterProfile'
import { resolveWaterSurfaceParams } from '@/core/terrain/waterSurfaceParams'
import { resolveWaterCaps } from '@/core/terrain/waterRegions'

const FOAM_KEYS = [
  'waterProfile',
  'waterRegions',
  'waterSedimentColor',
  'waterBankColor',
  'waterSwell',
  'waterFoamStrength',
  'waterFoamShoreMeters',
  'waterFoamSurfStrength',
  'waterFoamSurfMeters',
  'waterFoamWavelengthMeters',
  'waterFoamPeriodSeconds',
  'waterFoamNoiseScale',
  'waterFoamColor',
  'terrainWetBandMeters',
  'terrainWetDarken'
]

describe('Данные пены прибоя и мокрой кромки', () => {
  const dataOf = (row: IRenderingObject): Record<string, unknown> | undefined => row.data as Record<string, unknown> | undefined

  it('у тел без waterLevelMeters ручки пены/кромки не заданы', () => {
    const offenders = RenderingObjects.filter((row: IRenderingObject): boolean => {
      const data = dataOf(row)
      return data?.waterLevelMeters === undefined && FOAM_KEYS.some((key: string): boolean => data?.[key] !== undefined)
    })
    expect(offenders).toEqual([])
  })

  it('у всех тел с жидкой поверхностью корректные параметры пены и мокрого берега', () => {
    const water = RenderingObjects.filter((row: IRenderingObject): boolean => dataOf(row)?.waterLevelMeters !== undefined)
    expect(water.map(row => row.actorId)).toEqual(expect.arrayContaining([7, 29, 83]))
    for (const row of water) {
      const context = `actorId ${row.actorId}`
      const profile = resolveWaterProfile(row.data, context)
      expect(() => resolveWaterCaps(profile.waterRegions, context)).not.toThrow()
      expect(() => resolveWaterFoamParams(profile, context)).not.toThrow()
      expect(() => resolveWaterSurfaceParams(profile, context)).not.toThrow()
    }
  })
})
