import type { Actor } from '@/core/models/Actor'
import { config as appConfig } from '@/core/framework/config'
import { resolveLightTint } from '@/core/helpers/lightSource'
import { resourceStorage } from '@/core/services/ResourceStorage'
import { ASTEROID_PROFILES, asteroidDetailPaths, type AsteroidProfileName } from './AsteroidProfiles'
import { prewarmCloseupLayout } from './AsteroidCloseupGeometry'
import { instancePoolCapacities } from './InstancePool'
import { archetypeLayout, getArchetypeGeometries } from './archetypes/ArchetypeLibrary'
import type { AsteroidRingConfig } from './ringConfiguration'
import type { AsteroidImpostorLibrary } from './impostors/AsteroidImpostorLibrary'
import { impostorSourceFingerprint } from './impostors/impostorSources'
import { instanceAttributeBytes } from './impostors/impostorBudget'
import type { AsteroidSurfaceAverageValues, ImpostorLease, ImpostorSourceDescriptor } from './impostors/impostorTypes'

export interface RingImpostorRegistration {
  lease: ImpostorLease
  releaseOnDispose: boolean
  averages?: AsteroidSurfaceAverageValues
  pending?: Promise<void>
  appearanceFailed?: boolean
}

export interface RingImpostorDescription {
  source: ImpostorSourceDescriptor
  instanceBytes: number
}

/** Общие геометрии остаются в библиотеке после уничтожения кольца. */
export function prepareRingArchetypes(cfg: AsteroidRingConfig, asteroidSize: number) {
  // Библиотека запечённых архетипов-осколков. Сид каждого детерминирован
  // профилем и индексом → форма стабильна между сессиями и кольцами
  const l0Geometries = getArchetypeGeometries(cfg.profile, cfg.archetypeCount, cfg.asteroidShapeDetail, asteroidSize)
  // Та же библиотека (профиль/сид), повышенный detail — ближний тир
  const nearGeometries = getArchetypeGeometries(
    cfg.profile,
    cfg.archetypeCount,
    cfg.asteroidShapeNearDetail,
    asteroidSize
  )

  if (nearGeometries[0]) prewarmCloseupLayout(nearGeometries[0])
  return { l0Geometries, nearGeometries }
}

export function describeRingImpostors(cfg: AsteroidRingConfig): RingImpostorDescription {
  const { realModels } = archetypeLayout(cfg.profile, cfg.archetypeCount)
  return {
    source: {
      profile: cfg.profile,
      count: cfg.archetypeCount,
      detailL0: cfg.asteroidShapeDetail,
      detailNear: cfg.asteroidShapeNearDetail,
      realModels,
      sourceFingerprint: impostorSourceFingerprint(realModels),
      bakeVersion: appConfig('asteroidImpostor.bakeVersion')
    },
    instanceBytes: instanceAttributeBytes(
      instancePoolCapacities(
        cfg.maxL0Instances, cfg.maxL0NearInstances, cfg.maxL1Instances, cfg.archetypeCount, cfg.cascades ? cfg.profile : undefined
      )
    )
  }
}

export function ringDetailMaps(profile: AsteroidProfileName) {
  const paths = asteroidDetailPaths(ASTEROID_PROFILES[profile])
  return {
    diff: resourceStorage.getTexture(paths.diffuse),
    nor: resourceStorage.getTexture(paths.normal),
    arm: resourceStorage.getTexture(paths.arm)
  }
}

export function registerRingImpostors(
  model: Actor,
  cfg: AsteroidRingConfig,
  library: AsteroidImpostorLibrary,
  releaseOnDispose: boolean
): RingImpostorRegistration {
  const { source, instanceBytes } = describeRingImpostors(cfg)
  const registration: RingImpostorRegistration = { lease: library.acquire(source, instanceBytes), releaseOnDispose }
  if (!registration.lease.allowsAtlas()) return registration
  library.registerMaterialVariant(source, {
    ice: cfg.iceVariety !== undefined,
    cascade: cfg.cascades !== undefined,
    lightTint: resolveLightTint(model).active
  })
  const { diff, nor, arm } = ringDetailMaps(cfg.profile)
  if (diff && arm && nor) {
    registration.pending = registration.lease.prepareSurfaceAverages(diff, arm)
      .then(
        (averages) => { registration.averages = averages },
        () => { registration.appearanceFailed = true }
      )
      .finally(() => { registration.pending = undefined })
  }
  return registration
}
