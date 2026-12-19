import { Group, InstancedMesh, Matrix4, PerspectiveCamera, Vector3 } from 'three'
import { vi } from 'vitest'
import { InstancePool } from '@/core/renderables/DetailedRingStreamingSystem/InstancePool'
import { shapeModelGeometry } from '@/core/renderables/DetailedRingStreamingSystem/archetypes/ShapeModelFormat'
import { disposeSceneTree } from '@/core/lifecycle/disposeSceneTree'

function shape(scale = 1) {
  return shapeModelGeometry({
    positions: new Float32Array([0, 0, 1, 1, 0, 0, 0, 1, 0]),
    normals: new Float32Array([0, 0, 1, 1, 0, 0, 0, 1, 0]),
    indices: new Uint32Array([0, 1, 2])
  }, scale)
}

function scene(depths: number[], x = 0) {
  const capacity = { maxInstances: 16 }
  const base = shape()
  const pool = new InstancePool(capacity, { ...capacity, closeupRadius: 1 }, capacity, [base], [base],
    2.5, undefined, true, true, true)
  const root = new Group()
  root.add(...pool.getRenderObjects())
  const near = pool.nearMeshes[0]
  const camera = new PerspectiveCamera(50, 1, 0.01, 1e4)
  const stream = pool.nearStreamBase
  const block = pool.allocate(stream, depths.length)!
  pool.writeMatrices(stream, 0, Float32Array.from(depths.flatMap(z => new Matrix4().makeTranslation(x, 0, z).elements)))
  pool.writeFade(stream, 0, depths.length, -0.75)
  pool.writeDetailEnd(block, 120)
  pool.writeDetailMix(block, 0.8)
  const view = (z = 0) => {
    camera.position.copy(root.position).add(new Vector3(0, 0, z))
    camera.updateMatrixWorld(true)
    pool.commitUpdates()
    pool.updateVisibility(camera)
    return near.children[0] as InstancedMesh | undefined
  }
  return { root, pool, near, stream, view, block }
}

it('routes only large visible rocks to a denser mesh, with the original instance and LOD state', () => {
  const { root, pool, near, stream, view, block } = scene([-4, -120, 10])
  try {
    expect(view(300)).toBeUndefined()
    const close = view()!
    expect(close).toBeInstanceOf(InstancedMesh)
    expect(close.count).toBe(1)
    expect(near.count).toBe(1)
    expect(close.material).toBe(near.material)
    expect(close.instanceMatrix.getComponent(0, 14)).toBe(-4)
    expect(near.instanceMatrix.getComponent(0, 14)).toBe(-120)
    expect(close.geometry.getIndex()!.count).toBe(48)
    expect(close.geometry.getAttribute('instanceFade').getX(0)).toBe(-0.75)
    expect(close.geometry.getAttribute('instanceDetailEnd').getX(0)).toBe(120)
    expect(close.geometry.getAttribute('instanceDetailMix').getX(0)).toBeCloseTo(0.8)
    expect(close.geometry.getAttribute('instanceRelief').getX(0)).toBe(1)
    const mid = view(21)!
    const weight = mid.geometry.getAttribute('instanceRelief').getX(0)
    expect(weight).toBeGreaterThan(0)
    expect(weight).toBeLessThan(1)
    pool.writeOrigins(stream, 0, 3, new Vector3(0, 0, 1))
    root.position.set(1e8, -1e8, 3e8)
    view(22)
    expect(close.geometry.getAttribute('instanceRelief').getX(0)).toBeCloseTo(weight)
    expect(close.geometry.getAttribute('instanceOrigin').getZ(0)).toBe(1)
    pool.release(block)
    view()
    expect(close.count).toBe(0)
    expect(near.count).toBe(0)
  } finally {
    disposeSceneTree(root)
  }
})

it('retires the refined copy when a real model replaces its placeholder', () => {
  const { root, pool, view } = scene([-4])
  try {
    const old = view()!
    const released = vi.fn()
    old.geometry.addEventListener('dispose', released)
    pool.replaceArchetypeGeometry(0, shape(0.9), shape(0.9))
    const current = view()!
    expect(old.parent).toBeNull()
    expect(released).toHaveBeenCalledOnce()
    expect(current.geometry.getAttribute('position').getZ(0)).toBeCloseTo(0.9)
    expect(current.count).toBe(1)
  } finally {
    disposeSceneTree(root)
  }
})

it('does not allocate detailed geometry for a 4% silhouette and retires it immediately on reset', () => {
  const { root, pool, near, view } = scene([-50])
  try {
    expect(view()).toBeUndefined()
    expect(near.count).toBe(1)
    const close = view(-45)!
    const released = vi.fn()
    close.geometry.addEventListener('dispose', released)
    pool.reset()
    expect(close.parent).toBeNull()
    expect(released).toHaveBeenCalledOnce()
  } finally {
    disposeSceneTree(root)
  }
})

it('eases the last detailed rock back to its unmodified shape when candidates trade places', () => {
  const { root, near, view } = scene([-3, -4, -5, -12, -12.01])
  try {
    const close = view()!
    expect(close.count).toBe(4)
    expect(near.count).toBe(1)
    const relief = close.geometry.getAttribute('instanceRelief')
    expect(relief.getX(0)).toBe(1)
    expect(relief.getX(3)).toBeLessThan(0.01)
  } finally {
    disposeSceneTree(root)
  }
})

it('allows room for protruding ridges and debris at the edge of the frame', () => {
  // At z = -4 the right plane is 1.10 radii from this center.
  const { root, view, pool } = scene([-4], 3.08)
  try {
    pool.geometryMaterial.uniforms.uShapeAmpMin.value = 0
    pool.geometryMaterial.uniforms.uShapeAmpMax.value = 0
    expect(view()?.count).toBe(1)
  } finally {
    disposeSceneTree(root)
  }
})

it('keeps the largest closeups within budget and renders every remaining instance once', () => {
  const z = [-11, -10, -9, -8, -7, -6, -5, -4, -3]
  const { root, near, view } = scene(z)
  try {
    const close = view()!
    expect(close.count).toBeLessThan(z.length)
    const depths = (m: InstancedMesh) => Array.from({ length: m.count }, (_, i) => m.instanceMatrix.getComponent(i, 14))
    expect(depths(close)).toContain(-3)
    expect([...depths(near), ...depths(close)].sort((a, b) => a - b)).toEqual(z)
  } finally {
    disposeSceneTree(root)
  }
})
