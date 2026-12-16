import { describe, expect, it, vi } from 'vitest'
import { BufferGeometry, Group, Material, Mesh, type WebGLRenderer } from 'three'
import { disposeSceneTree } from '@/core/lifecycle/disposeSceneTree'
import { TerrainPatchGroup } from '@/core/terrain/TerrainPatchGroup'
import { TerrainHeightField } from '@/core/terrain/TerrainHeightField'
import { SyncTerrainPatchBuilder, type TerrainPatchBuilder } from '@/core/terrain/terrainPatchBuilder'
import { FakeAsyncBuilder } from './fakeAsyncBuilder'

class PatchGroup extends TerrainPatchGroup {
  public constructor(public readonly material: Material, builder: TerrainPatchBuilder = new SyncTerrainPatchBuilder()) {
    super(new TerrainHeightField({ width: 4, height: 2, data: new Uint16Array(8), minMeters: 0, maxMeters: 0 }, 1737.4),
      material, { domElement: { height: 1080 } } as WebGLRenderer, undefined, undefined, undefined, undefined, builder)
  }
}

describe('TerrainPatchGroup ownership', () => {
  it.each(['standalone', 'scene'] as const)('%s disposal releases each patch geometry and the shared material once', (mode) => {
    const material = new Material()
    const materialDisposed = vi.spyOn(material, 'dispose')
    const group = new PatchGroup(material)
    const geometries = group.children.map((child) => vi.spyOn((child as Mesh).geometry, 'dispose'))
    expect(geometries).toHaveLength(24)
    const root = new Group().add(group)

    if (mode === 'scene') disposeSceneTree(root)
    else group.dispose()
    group.dispose()
    disposeSceneTree(group)

    expect(materialDisposed).toHaveBeenCalledTimes(1)
    for (const disposed of geometries) expect(disposed).toHaveBeenCalledTimes(1)
    expect(group.children).toHaveLength(0)
  })

  it('cancellation before any completed patch releases its material and field once and ignores late results', () => {
    const builder = new FakeAsyncBuilder()
    const material = new Material()
    const materialDisposed = vi.spyOn(material, 'dispose')
    const group = new PatchGroup(material, builder)
    const ready = vi.fn()
    group.whenReady(ready)

    group.dispose()
    group.dispose()
    builder.flush()
    group.whenReady(ready)

    expect(materialDisposed).toHaveBeenCalledTimes(1)
    expect(builder.released).toHaveLength(1)
    expect(group.pendingCount).toBe(0)
    expect(group.children).toHaveLength(0)
    expect(ready).not.toHaveBeenCalled()
  })

  it('standalone disposal cleans nested water groups and ordinary subobjects', () => {
    const terrain = new PatchGroup(new Material())
    const water = new PatchGroup(new Material())
    const subobject = new Mesh(new BufferGeometry(), new Material())
    terrain.add(water, subobject)
    const waterMaterial = vi.spyOn(water.material, 'dispose')
    const geometry = vi.spyOn(subobject.geometry, 'dispose')
    const material = vi.spyOn(subobject.material, 'dispose')

    terrain.dispose()

    expect(waterMaterial).toHaveBeenCalledTimes(1)
    expect(geometry).toHaveBeenCalledTimes(1)
    expect(material).toHaveBeenCalledTimes(1)
    expect(terrain.children).toHaveLength(0)
  })

  it('disposes subobjects attached to a patch without disposing the pooled patch twice', () => {
    const group = new PatchGroup(new Material())
    const patch = group.children[0] as Mesh
    const subobject = new Mesh(new BufferGeometry(), new Material())
    patch.add(subobject)
    const disposed = vi.spyOn(subobject.geometry, 'dispose')

    group.dispose()

    expect(disposed).toHaveBeenCalledTimes(1)
    expect(patch.children).toHaveLength(0)
  })
})
