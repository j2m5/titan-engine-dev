import { giantDescent } from '@/config/giantDescent'
import { sceneCloudPresets } from '@/config/clouds'
import type { EnabledCloudConfig } from './CloudConfig'
import type { SceneCloudDescriptor, SurfaceCloudMap } from './SceneCloudConfig'
import { resolveCloudConfig, resolveSurfaceCloudMap } from './validateCloudConfig'

function surfaceFromVolume(config: EnabledCloudConfig): SurfaceCloudMap | null {
  if (config.farMap) return config.farMap
  const layer = config.layers[0]
  return config.farAppearance === 'surface-map' && config.layers.length === 1 && layer.pattern.kind === 'mask'
    ? { pattern: layer.pattern, mapping: config.mapping, color: layer.color }
    : null
}

export function resolveSceneClouds(
  actorId: number,
  value: unknown,
  availableResourceIds: ReadonlySet<number>
): SceneCloudDescriptor {
  const preset = sceneCloudPresets.get(actorId)
  const qualityProfile = preset?.qualityProfile ?? 'terrestrial'
  const empty = { volume: null, far: null, qualityProfile, issues: [] } as const
  const minBaseMeters = -1000 * (giantDescent(actorId)?.limitKm ?? 0)
  const explicit = resolveCloudConfig(value, availableResourceIds, minBaseMeters)
  if (explicit.state === 'off') return { ...empty, state: 'off' }

  if (explicit.state === 'unconfigured' && !preset) return { ...empty, state: 'unconfigured' }
  const checkedFar = preset?.far ? resolveSurfaceCloudMap(preset.far, availableResourceIds) : { far: null, issues: [] }
  if (explicit.state === 'configured') {
    const far = surfaceFromVolume(explicit.config)
    if (explicit.config.farAppearance === 'surface-map' && explicit.config.layers.length > 1 && !far)
      return {
        ...empty,
        state: 'invalid',
        far: checkedFar.far,
        issues: [{ path: 'farMap', message: 'Multiple layers require a far map' }]
      }
    return { ...empty, state: 'configured', volume: explicit.config, far }
  }
  if (explicit.state === 'invalid') return { ...empty, state: 'invalid', far: checkedFar.far, issues: explicit.issues }
  const volume = preset?.volume ? resolveCloudConfig(preset.volume, availableResourceIds, minBaseMeters) : null
  const issues = [...checkedFar.issues, ...(volume?.state === 'invalid' ? volume.issues : [])]
  if (
    volume?.state === 'configured' &&
    volume.config.layers.length > 1 &&
    volume.config.farAppearance === 'surface-map' &&
    checkedFar.far?.mapping.longitudeOffsetRadians !== volume.config.mapping.longitudeOffsetRadians
  )
    issues.push({ path: 'far', message: 'Preset needs a matching far map' })
  return {
    ...empty,
    state: issues.length ? 'invalid' : 'configured',
    volume: !issues.length && volume?.state === 'configured' ? volume.config : null,
    far: checkedFar.far,
    issues
  }
}
