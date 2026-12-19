import { Group, InstancedMesh, Matrix4, PerspectiveCamera, type WebGLRenderer } from 'three'
import { vi } from 'vitest'
import { disposeSceneTree } from '@/core/lifecycle/disposeSceneTree'
import { AsteroidShadows } from '@/core/renderables/DetailedRingStreamingSystem/AsteroidShadows'
import { InstancePool } from '@/core/renderables/DetailedRingStreamingSystem/InstancePool'
import { shapeModelGeometry } from '@/core/renderables/DetailedRingStreamingSystem/archetypes/ShapeModelFormat'

function fixture() {
  const base = shapeModelGeometry({
    positions: new Float32Array([0, 0, 1, 1, 0, 0, 0, 1, 0]),
    normals: new Float32Array([0, 0, 1, 1, 0, 0, 0, 1, 0]),
    indices: new Uint32Array([0, 1, 2])
  }, 1)
  const models = [base, base]
  const cfg = { maxInstances: 16 }
  const pool = new InstancePool(cfg, { ...cfg, closeupRadius: 1 }, cfg, models, models, 2.5)
  const root = new Group().add(...pool.getRenderObjects())
  const camera = new PerspectiveCamera(50, 1, 0.01, 100)
  camera.updateMatrixWorld(true)
  for (const [k, depths] of [[-8, -6, -4], [-7, -5, -3]].entries()) {
    const a = pool.allocate(pool.nearStreamBase + k, depths.length)!
    pool.writeMatrices(a.stream, a.offset, Float32Array.from(depths.flatMap(z => new Matrix4().makeTranslation(0, 0, z).elements)))
    pool.writeFade(a.stream, a.offset, a.count, 1)
  }
  pool.commitUpdates()
  pool.updateVisibility(camera)
  const meshes = pool.nearMeshes.map(m => m.children[0] as InstancedMesh)
  const previous = { name: 'scene' }
  const renderer = {
    xr: { isPresenting: false }, getContext: () => ({ isContextLost: () => false }),
    getRenderTarget: () => previous, getActiveCubeFace: () => 3, getActiveMipmapLevel: () => 2,
    autoClear: true, info: { autoReset: true }, shadowMap: { autoUpdate: true },
    setRenderTarget: vi.fn(), clearDepth: vi.fn(), render: vi.fn()
  }
  const shadows = new AsteroidShadows(renderer as unknown as WebGLRenderer, pool)
  return { root, pool, camera, meshes, previous, renderer, shadows }
}

it('shadows the four largest silhouettes even after all relief weights reach one', () => {
  const { root, renderer, pool, shadows, meshes, camera } = fixture()
  try {
    shadows.update(camera)
    expect(renderer.render).toHaveBeenCalledTimes(2)
    const lit = meshes.flatMap(mesh => {
      const relief = mesh.geometry.getAttribute('instanceRelief')
      return Array.from({ length: mesh.count }, (_, i) => i)
        .filter(i => relief.getZ(i) > 0).map(i => mesh.instanceMatrix.getComponent(i, 14))
    })
    expect(lit.sort((a, b) => a - b)).toEqual([-6, -5, -4, -3])
    const target = renderer.setRenderTarget.mock.calls[0][0]
    const released = vi.fn()
    target.addEventListener('dispose', released)
    expect(pool.geometryMaterial.uniforms.uRockShadowMap.value).toBe(target.depthTexture)
    shadows.dispose()
    expect(released).toHaveBeenCalledOnce()
    expect(pool.geometryMaterial.uniforms.uRockShadowMap.value).toBeNull()
  } finally {
    shadows.dispose()
    disposeSceneTree(root)
  }
})

it('restores render state and geometry materials even if a shadow draw fails', () => {
  const { root, renderer, pool, previous, shadows, meshes, camera } = fixture()
  const original = meshes.map(m => m.material)
  try {
    renderer.render.mockImplementationOnce(() => { throw new Error('test failure') })
    expect(() => shadows.update(camera)).toThrow('test failure')
    expect(renderer.setRenderTarget).toHaveBeenLastCalledWith(previous, 3, 2)
    expect(renderer).toMatchObject({ autoClear: true, info: { autoReset: true }, shadowMap: { autoUpdate: true } })
    for (const [k, mesh] of meshes.entries()) expect(mesh.material).toBe(original[k])
    expect(pool.geometryMaterial.uniforms.uRockShadowMap.value).toBeNull()
  } finally {
    shadows.dispose()
    disposeSceneTree(root)
  }
})
