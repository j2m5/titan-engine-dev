import { afterEach, describe, expect, it } from 'vitest'
import { BufferAttribute, Material, Mesh, Scene, Texture, type WebGLRenderer } from 'three'
import { WebGLAttributes } from 'three/src/renderers/webgl/WebGLAttributes.js'
import { WebGLGeometries } from 'three/src/renderers/webgl/WebGLGeometries.js'
import '@/core/framework/TitanThree'
import { Actor } from '@/core/models/Actor'
import { RenderableFactory } from '@/core/renderables/RenderableFactory'
import { TerrainSphere } from '@/core/renderables/TerrainSphere'
import { WaterSphere } from '@/core/renderables/Water/WaterSphere'
import { DynamicNode } from '@/core/renderables/utils/DynamicNode'
import { AtmosphereRegistry } from '@/core/services/AtmosphereRegistry'
import { DepthVolumeRegistry } from '@/core/services/DepthVolumeRegistry'
import { HeightFieldGate } from '@/core/services/HeightFieldGate'
import { SceneObserver } from '@/core/services/SceneObserver'
import { heightFieldStorage } from '@/core/services/HeightFieldStorage'
import { resourceStorage } from '@/core/services/ResourceStorage'
import type { ResourceObserver } from '@/core/services/ResourceObserver'
import { heightPathOf } from '@/core/terrain/heightPath'
import { SyncTerrainPatchBuilder } from '@/core/terrain/terrainPatchBuilder'
import { FakeAsyncBuilder } from '../terrain/fakeAsyncBuilder'
import { disposeSceneTree } from '@/core/lifecycle/disposeSceneTree'
import { boulderObstaclesFor } from '@/core/terrain/TerrainBoulderObstacles'

function seedTextures(): void {
  for (const name of ['', 'default.png', 'night.jpg', 'star.png', Actor.find(7)!.resources.where('resourceType', 'diffuse').first()!.getAttribute('path') as string]) {
    const texture = new Texture()
    texture.name = name
    texture.image = { width: 4, height: 2 }
    resourceStorage.addTexture(texture)
  }
}

afterEach(() => {
  heightFieldStorage.clear()
  resourceStorage.deleteAllTextures()
})

describe('HeightFieldGate with real surface ownership and Three GPU bookkeeping', () => {
  it.each(['context loss', 'menu exit', 'standalone'] as const)('%s releases real terrain, water, boulders and obstacles once', (mode) => {
    seedTextures()
    const actor = Actor.find(7)!
    heightFieldStorage['maps'].set(heightPathOf(actor)!, {
      width: 4, height: 2, minMeters: 0, maxMeters: 1000, data: new Uint16Array(8)
    })
    const canvas = Object.assign(new EventTarget(), { height: 1080 })
    let generation = 0
    let removed = 0
    let invalidDeletes = 0
    // WebGLRenderer keeps the same GL object on restore. Its resource managers
    // are rebuilt, while old geometry dispose listeners still close over old buffers.
    const gl = {
      ARRAY_BUFFER: 34962, ELEMENT_ARRAY_BUFFER: 34963, FLOAT: 5126, UNSIGNED_SHORT: 5123, UNSIGNED_INT: 5125,
      createBuffer: () => ({ generation }),
      bindBuffer: () => {}, bufferData: () => {},
      deleteBuffer: (buffer: { generation: number }) => {
        removed++
        if (buffer.generation !== generation) invalidDeletes++
      }
    } as unknown as WebGLRenderingContext
    // Register before the gate, as WebGLRenderer does in production.
    canvas.addEventListener('webglcontextrestored', () => { generation++ })
    const renderer = { domElement: canvas, extensions: { has: () => false } } as unknown as WebGLRenderer
    const builder = new SyncTerrainPatchBuilder()
    const scene = new Scene()
    const observer = new SceneObserver()
    const factory = new RenderableFactory(renderer, {} as ResourceObserver, new AtmosphereRegistry(), new DepthVolumeRegistry(), undefined, builder)
    const node = factory.make(actor) as DynamicNode
    scene.add(node)
    const terrain = node.renderable as TerrainSphere
    expect(terrain).toBeInstanceOf(TerrainSphere)
    expect(terrain.children.some((child) => child instanceof WaterSphere)).toBe(true)

    const attributes = new WebGLAttributes(gl)
    // @types/three omits the fourth argument supported by the installed Three implementation.
    const geometries = Reflect.construct(WebGLGeometries, [gl, attributes, { memory: { geometries: 0 } }, { releaseStatesOfGeometry: () => {} }]) as WebGLGeometries
    const patches: Mesh[] = []
    terrain.traverse((child) => {
      if (!(child instanceof Mesh)) return
      patches.push(child)
      geometries.get(child, child.geometry)
      geometries.update(child.geometry)
      if (child.geometry.index) attributes.update(child.geometry.index, gl.ELEMENT_ARRAY_BUFFER)
    })
    const surfacePatches = patches.filter((patch) => patch.geometry.hasAttribute('patchCenter'))
    expect(surfacePatches).toHaveLength(48)
    expect(boulderObstaclesFor(actor)).toBeDefined()
    const disposalCounts = patches.map((patch) => {
      const count = { value: 0 }
      patch.geometry.addEventListener('dispose', () => { count.value++ })
      return count
    })
    const materials = new Set<Material>(patches.flatMap((patch) => Array.isArray(patch.material) ? patch.material : [patch.material]))
    const materialCounts = [...materials].map((material) => {
      const count = { value: 0 }
      material.addEventListener('dispose', () => { count.value++ })
      return count
    })
    // Exercise terrain's real upload-only heap release before context loss.
    expect((surfacePatches[0].geometry.getAttribute('height') as BufferAttribute).array).toHaveLength(0)
    const gate = new HeightFieldGate(observer, scene, factory, renderer, builder)

    if (mode === 'context loss') {
      canvas.dispatchEvent(new Event('webglcontextlost'))
      expect(node.renderable).not.toBe(terrain)
    } else if (mode === 'menu exit') disposeSceneTree(scene)
    else terrain.dispose()
    terrain.dispose()
    expect(removed).toBeGreaterThan(0)
    const removedAtLoss = removed
    canvas.dispatchEvent(new Event('webglcontextrestored'))

    expect(generation).toBe(1)
    expect(removed).toBe(removedAtLoss)
    expect(invalidDeletes).toBe(0)
    expect(disposalCounts.every((count) => count.value === 1)).toBe(true)
    expect(materialCounts.every((count) => count.value === 1)).toBe(true)
    expect(boulderObstaclesFor(actor)).toBeUndefined()
    gate.dispose()
    disposeSceneTree(scene)
  })

  it('cancels an offscene upgrade on loss so worker completions cannot swap it during the lost interval', () => {
    seedTextures()
    const actor = Actor.find(7)!
    const canvas = Object.assign(new EventTarget(), { height: 1080 })
    const renderer = { domElement: canvas, extensions: { has: () => false } } as unknown as WebGLRenderer
    const builder = new FakeAsyncBuilder()
    const factory = new RenderableFactory(renderer, {} as ResourceObserver, new AtmosphereRegistry(), new DepthVolumeRegistry(), undefined, builder)
    const node = factory.make(actor) as DynamicNode
    const legacy = node.renderable
    const scene = new Scene().add(node)
    const gate = new HeightFieldGate(new SceneObserver(), scene, factory, renderer, builder)
    heightFieldStorage['maps'].set(heightPathOf(actor)!, {
      width: 4, height: 2, minMeters: 0, maxMeters: 1000, data: new Uint16Array(8)
    })
    factory.upgradePlanetToTerrain(node)
    expect(factory.hasPendingUpgrade(node)).toBe(true)
    builder.flush(3)

    canvas.dispatchEvent(new Event('webglcontextlost'))
    builder.flush()

    expect(factory.hasPendingUpgrade(node)).toBe(false)
    expect(node.renderable).toBe(legacy)
    expect(builder.released).toHaveLength(1) // Water uses its own synchronous builder.
    gate.dispose()
    disposeSceneTree(scene)
  })
})
