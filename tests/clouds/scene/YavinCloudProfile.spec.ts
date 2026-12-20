import { it, expect } from 'vitest'
import { ActorResource, Resources } from '@storage/database'
import { resolveSceneClouds } from '@/core/clouds/resolveSceneClouds'
import { resolveSurfaceCloudMap } from '@/core/clouds/validateCloudConfig'

it('описывает кучевые поля только на дальней карте и сохраняет плотность всех объёмных слоёв', () => {
  const ids = new Set([256])
  const { far, volume } = resolveSceneClouds(83, undefined, ids)
  expect(far?.form).toBe('cumulus')
  expect(volume?.farMap).toEqual(far)
  for (const layer of volume!.layers) {
    expect(layer.pattern).toEqual(far?.pattern)
    expect(layer.pattern).toMatchObject({ decode: { inputRange: [0, 1], exponent: 1 } })
  }
  const invalid = resolveSurfaceCloudMap({ ...far, form: 'unknown' }, ids)
  expect(invalid.far).toBeNull()
  expect(invalid.issues[0].path).toBe('form')
})

it('registers a linear, terrain-anchored Yavin IV map separately from Yavin Prime', () => {
  const descriptor = resolveSceneClouds(83, undefined, new Set([256]))
  expect(descriptor.far?.pattern.map.resourceId).toBe(256)
  expect(descriptor.volume?.layers.map((l) => l.form)).toEqual(['cumulus', 'cumulus', 'cirrus'])
  expect(descriptor.far?.pattern).toMatchObject({ decode: { channel: 'r', sampleSpace: 'linear' } })
  expect(Resources.find((r) => r.id === 256)).toMatchObject({ resourceType: 'cloud', colorSpace: '', wrapS: 1000 })
  expect(ActorResource.find((r) => r.id === 522)).toMatchObject({ actorId: 83, resourceId: 256 })
  expect(resolveSceneClouds(83, undefined, new Set()).state).toBe('invalid')
})
