import { resolveExosphere } from '@/core/renderables/Atmosphere/exosphereProfiles'
import { resolveBoulderDensity } from '@/core/terrain/boulderScatter'
import { resolveFrostParams } from '@/core/terrain/frostParams'
import { resolveMacroSlopeStructureParams } from '@/core/terrain/macroSlopeStructureParams'
import { resolveMidbandParams } from '@/core/terrain/midbandParams'
import { resolveRegolithParams } from '@/core/terrain/regolithParams'
import { validateCliffMaterial } from '@/core/terrain/steepDetailPaths'
import { resolveSteepZoneParams } from '@/core/terrain/steepZoneParams'
import { validateTerrainClass } from '@/core/terrain/terrainClassPresets'
import { resolveTerrainLightParams } from '@/core/terrain/terrainLightParams'
import { resolveWaterFoamParams } from '@/core/terrain/waterFoamParams'
import { resolveWaterProfile } from '@/core/terrain/waterProfile'
import { resolveWaterCaps } from '@/core/terrain/waterRegions'
import { resolveWaterSurfaceParams } from '@/core/terrain/waterSurfaceParams'

/** Проверяем явные настройки теми же функциями, что и при создании сферы и подгрузке рельефа. */
export function validatePlanetSurface(
  data: Record<string, unknown>,
  radiusKm: number | undefined,
  isPlanet: boolean
): void {
  const level = data.waterLevelMeters
  // Сохраняем проверку явно заданной воды у остальных категорий.
  const hasWaterSettings = level != null || data.waterProfile !== undefined ||
    data.waterRegions !== undefined || data.waterSwell !== undefined
  if (!isPlanet && !hasWaterSettings) return
  if (level != null) {
    if (typeof level !== 'number' || !Number.isFinite(level)) {
      throw new Error('data.waterLevelMeters must be a finite number')
    }
    if (radiusKm != null && radiusKm * 1000 + level <= 0) {
      throw new Error('data.waterLevelMeters must leave a positive liquid radius')
    }
  }

  // Шейдеры читают эти параметры даже на сухой планете.
  const profile = resolveWaterProfile(data, 'data')
  resolveWaterFoamParams(profile, 'data')
  resolveWaterSurfaceParams(profile, 'data')
  if (!isPlanet) {
    resolveWaterCaps(profile.waterRegions, 'data')
    return
  }

  if (data.terrainClass !== undefined) validateTerrainClass(data.terrainClass, 'data')
  resolveExosphere(data.exosphere)
  if (data.cliffMaterial !== undefined) validateCliffMaterial(data.cliffMaterial)
  // Средняя полоса уже проверяет proceduralSurface и waterRegions.
  resolveMidbandParams(data, 'data', 0, data.terrainClass === 'none' ? 'resolved' : 'pending-preset')
  resolveTerrainLightParams(data, 'data')
  // Наличие атмосферы влияет только на значение по умолчанию, границы общие.
  resolveRegolithParams(data, false, 'data')
  resolveMacroSlopeStructureParams(data, 'data')
  resolveSteepZoneParams(data, 'data')
  resolveFrostParams(data, 'data')
  resolveBoulderDensity(data.boulderDensity)
}
