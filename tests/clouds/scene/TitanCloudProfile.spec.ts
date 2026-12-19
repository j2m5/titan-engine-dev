import { expect, it } from 'vitest'
import { DataTexture, NoColorSpace, RepeatWrapping } from 'three'
import { ActorResource, Resources } from '@storage/database'
import { resolveSceneClouds } from '@/core/clouds/resolveSceneClouds'
import { prepareCloudSource } from '@/core/clouds/appearance/prepareCloudSource'
import { prepareCloudSourceAsync } from '@/core/clouds/appearance/prepareCloudSourceAsync'

it('uses a dedicated linear coverage resource for both Titan cloud endpoints', async () => {
  const available = new Set(ActorResource.filter((row) => row.actorId === 29).map((row) => row.resourceId))
  const descriptor = resolveSceneClouds(29, undefined, available)
  expect(descriptor).toMatchObject({ state: 'configured', qualityProfile: 'terrestrial', issues: [] })
  const config = descriptor.volume!
  expect(config).not.toBeNull()
  const [convection, cap] = config.layers
  expect(convection.form).toBe('cumulus')
  expect(cap?.form).toBe('stratocumulus')
  expect(cap.pattern).toEqual(convection.pattern)
  expect(cap.baseAltitudeMeters).toBeGreaterThan(convection.baseAltitudeMeters + convection.thicknessMeters * 0.5)
  expect(cap.extinctionPerMeter).toBeLessThan(convection.extinctionPerMeter)
  expect(cap.detail.stretch).toBeGreaterThan(3)
  const layer = config.layers[0]
  expect(layer.pattern).toMatchObject({ kind: 'mask', encoding: 'scalar' })
  if (layer.pattern.kind !== 'mask') throw new Error('Titan requires a coverage mask')
  const resourceId = layer.pattern.map.resourceId
  expect(resourceId).not.toBe(67) // The surface image is not cloud coverage.
  expect(Resources.find((row) => row.id === resourceId)).toMatchObject({
    resourceType: 'cloud',
    lifecycle: 'streamable',
    path: 'planets/titan/titan_methane_coverage.png',
    colorSpace: NoColorSpace,
    wrapS: RepeatWrapping
  })
  expect(descriptor.far).toEqual({ pattern: layer.pattern, mapping: config.mapping, color: layer.color })

  const source = new DataTexture(new Uint8Array([0, 0, 0, 255, 128, 128, 128, 255, 255, 255, 255, 255]), 3, 1)
  source.colorSpace = NoColorSpace
  const resolve = (id: number) => (id === resourceId ? source : undefined)
  const prepared = prepareCloudSource(config, resolve)
  const asyncPrepared = await prepareCloudSourceAsync(config, resolve, { yield: async () => {} })
  try {
    const weather = prepared.textures.weather.image.data!
    // The thin cap shares the original methane field. No cloud should
    // appear on clear texels, and the column must retain the authored mask.
    expect(weather).toHaveLength(12)
    expect(Array.from(weather.slice(0, 4))).toEqual([0, 0, 0, 0])
    for (const [i, expected] of [0, 128, 255].entries()) {
      const remaining = (1 - weather[4 * i] / 255) * (1 - weather[4 * i + 1] / 255)
      expect(Math.abs(255 * (1 - remaining) - expected)).toBeLessThanOrEqual(1)
    }
    expect(asyncPrepared.textures.weather.image.data).toEqual(weather)
    expect(resolveSceneClouds(29, { enabled: false }, available)).toMatchObject({
      state: 'off',
      volume: null,
      far: null
    })
    available.delete(resourceId)
    expect(resolveSceneClouds(29, undefined, available)).toMatchObject({ state: 'invalid', volume: null, far: null })
  } finally {
    prepared.dispose()
    asyncPrepared.dispose()
    source.dispose()
  }
})
