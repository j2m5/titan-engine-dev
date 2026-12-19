import type { IPlanetRenderingObject } from '@/core/models/types'

export type WaterRenderingData = Pick<
  IPlanetRenderingObject,
  Extract<keyof IPlanetRenderingObject, `water${string}` | `terrainWet${string}` | 'sunTintStrength'>
>

type Profile = NonNullable<WaterRenderingData['waterProfile']>

// Расстояния в метрах. Размер планеты и положение берегов приходят отдельно.
// Профили совместно используются материалами жидкости и прибрежной суши.
const profiles: Record<Profile, WaterRenderingData> = {
  ocean: {
    waterColor: 0x073251,
    waterShallowColor: 0x35a6b0,
    waterSedimentColor: 0xc3ac88,
    waterAbsorption: [0.26, 0.075, 0.042],
    waterSwell: 1,
    waterFoamShoreMeters: 9,
    waterFoamSurfStrength: 0.88,
    waterFoamSurfMeters: 165,
    waterFoamWavelengthMeters: 44,
    waterFoamPeriodSeconds: 7.6,
    terrainWetBandMeters: 1.6
  },
  tropical: {
    waterColor: 0x073f50,
    waterShallowColor: 0x56cfac,
    waterSedimentColor: 0xead6ac,
    waterAbsorption: [0.29, 0.064, 0.097],
    waterSwell: 0.72,
    waterRippleStrength: 0.82,
    waterWaveSpeed: 0.91,
    waterFoamStrength: 0.85,
    waterFoamShoreMeters: 6,
    waterFoamSurfStrength: 0.7,
    waterFoamSurfMeters: 108,
    waterFoamWavelengthMeters: 32,
    waterFoamPeriodSeconds: 6.8,
    terrainWetBandMeters: 1.2
  },
  methane: {
    waterColor: 0x171719,
    waterShallowColor: 0x554331,
    waterFresnelTint: 0xd1995a,
    waterAbsorption: [0.19, 0.26, 0.52],
    waterSwell: 0.024,
    waterWaveSpeed: 0.34,
    waterRoughness: 0.012,
    waterRippleStrength: 0.105,
    waterFoamStrength: 0,
    waterFoamSurfStrength: 0,
    terrainWetBandMeters: 0.55,
    terrainWetDarken: 0.24
  }
}

/** Явные параметры тела имеют приоритет. На сухих телах сохраняем нейтральный путь. */
export function resolveWaterProfile(data: WaterRenderingData, context: string): WaterRenderingData {
  const name = data.waterProfile ?? (Number.isFinite(data.waterLevelMeters) ? 'ocean' : undefined)
  if (name !== undefined && (typeof name !== 'string' || !Object.hasOwn(profiles, name))) {
    throw new Error(`waterProfile ${context}: неизвестный профиль ${String(name)}`)
  }
  if (data.waterSwell !== undefined && (!Number.isFinite(data.waterSwell) || data.waterSwell < 0 || data.waterSwell > 3)) {
    throw new Error(`waterSwell ${context}: ожидается число от 0 до 3`)
  }
  return name === undefined ? data : { ...profiles[name], ...data }
}
