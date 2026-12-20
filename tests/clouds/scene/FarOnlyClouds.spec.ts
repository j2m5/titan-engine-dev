import { afterEach, describe, expect, it, vi } from 'vitest'
import { DataTexture, PerspectiveCamera, RepeatWrapping, Vector2 } from 'three'
import { Actor } from '@/core/models/Actor'
import { toThreeJSUnits } from '@/core/helpers/scaling'
import { CloudRegistry } from '@/core/services/CloudRegistry'
import { AtmosphereRegistry } from '@/core/services/AtmosphereRegistry'
import { DepthVolumeRegistry } from '@/core/services/DepthVolumeRegistry'
import { RenderableFactory } from '@/core/renderables/RenderableFactory'
import { SceneCloudRuntime } from '@/core/clouds/SceneCloudRuntime'
import { resourceStorage } from '@/core/services/ResourceStorage'
import { resolveSceneClouds } from '@/core/clouds/resolveSceneClouds'
import { Resources, ActorResource } from '@storage/database'

afterEach(() => resourceStorage.deleteAllTextures())
describe('authored cloud endpoints without a ready atmosphere', () => {
  it('preserves every authored cloud resource and owner without diffuse inference', () => {
    const clouds = Resources.filter((r) => r.resourceType === 'cloud')
    expect(clouds.map((r) => r.id).sort((a, b) => a - b)).toEqual([26, 37, 113, 248, 256])
    for (const resource of clouds) expect(resource.wrapS, resource.path).toBe(RepeatWrapping)
    expect(
      ActorResource.filter((r) => clouds.some((c) => c.id === r.resourceId)).map((r) => [r.actorId, r.resourceId])
    ).toEqual([
      [7, 26],
      [13, 37],
      [88, 113],
      [29, 248],
      [83, 256]
    ])
  })
  it.each([
    [13, 37],
    [29, 248],
    [83, 256],
    [88, 113]
  ])('actor %i binds resource %i with no near work at the surface', (actorId, resourceId) => {
    const actor = Actor.find(actorId)!
    const descriptor = resolveSceneClouds(actorId, undefined, new Set([resourceId]))
    expect(descriptor.volume).not.toBeNull()
    expect(descriptor.far?.pattern.map.resourceId).toBe(resourceId)
    for (const key of [
      '',
      'default.png',
      'night.jpg',
      'star.png',
      ...actor.resources.all().map((r) => r.getAttribute('path')!),
      actor.children.where('categoryId', 6).first()?.resources.first()?.getAttribute('path') ?? ''
    ]) {
      const texture = new DataTexture(new Uint8Array(4), 1, 1)
      texture.name = key
      resourceStorage.addTexture(texture)
    }
    const registry = new CloudRegistry()
    const factory = new RenderableFactory(
      { domElement: { width: 16, height: 8 } } as never,
      {} as never,
      new AtmosphereRegistry(),
      new DepthVolumeRegistry(),
      undefined,
      undefined,
      undefined,
      null,
      null,
      registry
    )
    const node = factory.make(actor)
    expect(registry.entries()).toHaveLength(1)
    const receiver = registry.receivers(actorId)[0]
    const material = receiver.getEndpointMaterial('far')
    const prepare = vi.fn(),
      createBackend = vi.fn()
    const runtime = new SceneCloudRuntime(registry, { prepare, createBackend })
    const camera = new PerspectiveCamera()
    camera.position.z = 0.0001
    camera.updateMatrixWorld()
    const begin = (serial: number, height = 8) =>
      runtime.beginFrame(camera, new Vector2(2 * height, height), serial, 0.016, { serial, slots: [], dropped: [] }, false, 0)
    const sourcePath = actor.resources.where('id', resourceId).first()!.getAttribute('path')!
    resourceStorage.deleteTexture(sourcePath)
    begin(0)
    expect(material.uniforms.sceneCloudFarEnabled.value).toBe(false)
    expect(runtime.diagnostics.farFallbacks).toEqual([{ actorId, reason: 'resources' }])
    // Fit the disc to the vertical field of view, then resize across the
    // 128 px preview limit without moving the observer or loading the map.
    const radius = toThreeJSUnits(registry.entries()[0].datumRadiusMeters / 1000)
    camera.position.z = radius / Math.sin(camera.fov * Math.PI / 360)
    camera.updateMatrixWorld()
    begin(0.25, 127)
    expect(material.uniforms.sceneCloudFarEnabled.value).toBe(actorId === 83)
    if (actorId === 83) expect(material.uniforms.sceneCloudMap.value.name).toBe(`preview:${sourcePath}`)
    begin(0.5, 129)
    expect(material.uniforms.sceneCloudMap.value).toBeNull()
    expect(material.uniforms.sceneCloudFarEnabled.value).toBe(false)
    camera.position.z = 0.0001
    camera.updateMatrixWorld()
    begin(0.75)
    const snapshot = runtime.diagnostics.farFallbacks as Array<{ actorId: number; reason: 'resources' }>
    snapshot[0].actorId = -1
    snapshot.pop()
    expect(runtime.diagnostics.farFallbacks).toEqual([{ actorId, reason: 'resources' }])
    const source = new DataTexture(new Uint8Array([128, 128, 128, 255]), 1, 1)
    source.name = actor.resources.where('id', resourceId).first()!.getAttribute('path')!
    resourceStorage.deleteTexture(source.name)
    resourceStorage.addTexture(source)
    expect(begin(1)).toBeNull()
    expect(material.uniforms.sceneCloudMap.value).toBe(source)
    expect(material.uniforms.sceneCloudFarEnabled.value).toBe(true)
    expect(runtime.diagnostics.farFallbacks).toEqual([])
    resourceStorage.deleteTexture(source.name)
    begin(1.5)
    expect(material.uniforms.sceneCloudFarEnabled.value).toBe(false)
    expect(runtime.diagnostics.farFallbacks).toEqual([{ actorId, reason: 'resources' }])
    const replacement = new DataTexture(new Uint8Array([64, 64, 64, 255]), 1, 1)
    replacement.name = source.name
    resourceStorage.deleteTexture(source.name)
    resourceStorage.addTexture(replacement)
    begin(2)
    expect(runtime.diagnostics.farFallbacks).toEqual([])
    expect(material.uniforms.sceneCloudMap.value).toBe(replacement)
    registry.entries()[0].descriptor = resolveSceneClouds(actorId, { enabled: false }, new Set([resourceId]))
    begin(3)
    expect(runtime.diagnostics.farFallbacks).toEqual([])
    expect(material.uniforms.sceneCloudFarEnabled.value).toBe(false)
    registry.entries()[0].descriptor = resolveSceneClouds(actorId, undefined, new Set())
    begin(4)
    expect(material.uniforms.sceneCloudFarEnabled.value).toBe(false)
    expect(registry.entries()[0].descriptor.issues.length).toBeGreaterThan(0)
    expect(prepare).not.toHaveBeenCalled()
    expect(createBackend).not.toHaveBeenCalled()
    expect(runtime.diagnostics.depthPasses).toBe(0)
    expect(runtime.diagnostics.shadowUpdates).toBe(0)
    runtime.dispose()
    ;(node as { dispose?: () => void }).dispose?.()
  })
})
