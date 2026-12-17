import { it, expect } from 'vitest'
import { ActorResource, Resources } from '@storage/database'
import { resolveSceneClouds } from '@/core/clouds/resolveSceneClouds'
it('registers a linear, terrain-anchored Yavin IV map separately from Yavin Prime', () => {
  const descriptor = resolveSceneClouds(83, undefined, new Set([253]))
  expect(descriptor.far?.pattern.map.resourceId).toBe(253)
  expect(descriptor.volume?.layers.map((l) => l.form)).toEqual(['cumulus', 'cumulus', 'cirrus'])
  expect(descriptor.far?.pattern).toMatchObject({ decode: { channel: 'r', sampleSpace: 'linear' } })
  expect(Resources.find((r) => r.id === 253)).toMatchObject({ resourceType: 'cloud', colorSpace: '', wrapS: 1000 })
  expect(ActorResource.find((r) => r.id === 522)).toMatchObject({ actorId: 83, resourceId: 253 })
  expect(resolveSceneClouds(83, undefined, new Set()).state).toBe('invalid')
})
