import { BoxGeometry, Matrix4, OrthographicCamera } from 'three'
import { SectorManager } from '@/core/renderables/DetailedRingStreamingSystem/SectorManager'
import { SectorGrid } from '@/core/renderables/DetailedRingStreamingSystem/SectorGrid'
import { AsteroidGenerator } from '@/core/renderables/DetailedRingStreamingSystem/AsteroidGenerator'
import { InstancePool } from '@/core/renderables/DetailedRingStreamingSystem/InstancePool'

function setup() {
  const grid = new SectorGrid({ innerRadius: 497.5, outerRadius: 502.5, cellSize: 5, ringId: 555, densityPerUnit: 1.24 })
  const info = grid.getSectorInfo(0, 0, 0)
  const generator = new AsteroidGenerator({ thickness: 1, minScale: 0.5, maxScale: 1 })
  const pool = new InstancePool({ maxInstances: 300 }, { maxInstances: 300 }, { maxInstances: 300 },
    Array.from({ length: 3 }, () => new BoxGeometry()), Array.from({ length: 3 }, () => new BoxGeometry()), 2.5, undefined, false, false, true)
  const manager = new SectorManager(grid, generator, pool, { l0MaxDistance: 40, l1MaxDistance: 80, nearEnterDistance: 3, nearExitDistance: 8 })
  const camera = new OrthographicCamera(-1, 1, 1, -1, 0.1, 1000)
  camera.position.set(info.centerX, 500, info.centerZ); camera.up.set(0, 0, -1); camera.lookAt(info.centerX, 0, info.centerZ); camera.updateMatrixWorld()
  const vp = camera.projectionMatrix.clone().multiply(camera.matrixWorldInverse)
  const update = (distance: number, delta: number) => {
    manager.update(info.centerAngle, info.centerRadius + distance, 0, vp, new Matrix4(), delta)
    pool.commitUpdates()
  }
  const mixes = () => [...pool.geometryMeshes, ...pool.nearMeshes].flatMap(mesh => {
    const fade = mesh.geometry.getAttribute('instanceFade'), mix = mesh.geometry.getAttribute('instanceDetailMix')
    return Array.from({ length: mesh.count }, (_, i) => i).filter(i => fade.getX(i) !== 0).map(i => mix.getX(i))
  })
  return { pool, generator, info, update, mixes }
}

describe('Сектора в разрозненных свободных диапазонах', () => {
  it.each([0, 20, 50])('сохраняет матрицы и порядок архетипов на дистанции %s', distance => {
    const { pool, generator, info, update } = setup()
    const ids = generator.archetypeAssignment(info.seed, info.instanceCount, 3)
    const groups = generator.generateMatricesGrouped(info.seed, info.instanceCount, info.bounds, 3, ids)
    const k = groups.findIndex(g => g.length >= 4 * 16)
    const far = distance === 50
    const stream = far ? pool.billboardStream : distance === 0 ? pool.nearStreamBase + k : k
    const mesh = far ? pool.billboardMesh : distance === 0 ? pool.nearMeshes[k] : pool.geometryMeshes[k]
    const matrices = far ? generator.generateMatrices(info.seed, info.instanceCount, info.bounds) : groups[k]
    const n = matrices.length / 16
    const first = pool.allocate(stream, n - 2)!
    const busy = pool.allocate(stream, mesh.instanceMatrix.count - n)!
    pool.release(first)
    update(distance, 1)
    expect(pool.getPressureInfo().totalFailures).toBe(0)
    for (let i = 0; i < n; i++) {
      const slot = i < first.count ? i : busy.count + i
      expect(mesh.geometry.getAttribute('instanceFade').getX(slot)).toBe(1)
      expect(mesh.geometry.getAttribute('instanceDetailEnd').getX(slot)).toBeCloseTo(40 - info.boundingRadius)
      if (far) expect(mesh.geometry.getAttribute('instanceArchetype').getX(slot)).toBe(ids[i])
      const offset = slot * 16
      expect(mesh.instanceMatrix.array.slice(offset, offset + 16)).toEqual(matrices.slice(i * 16, i * 16 + 16))
    }
    update(150, 1)
    pool.release(busy)
    expect(pool.allocate(stream, mesh.instanceMatrix.count)).not.toBeNull()
  })
})

describe('Непрерывность покрытия при быстрых сменах LOD', () => {
  function scene() {
    const { pool, info, update } = setup()
    const coverage = () => [...pool.nearMeshes, ...pool.geometryMeshes, pool.billboardMesh]
      .reduce((sum, mesh) => {
        const fade = mesh.geometry.getAttribute('instanceFade')
        for (let i = 0; i < mesh.count; i++) sum += Math.abs(fade.getX(i))
        return sum
      }, 0) / info.instanceCount
    return { pool, info, update, coverage }
  }

  it('продолжает проявлять новый сектор при смене LOD, развороте и переходе на третий уровень', () => {
    const { pool, info, update, coverage } = scene()
    // Полное проявление занимает 250 мс независимо от числа смен LOD.
    update(50, 0.1)
    expect(coverage()).toBeCloseTo(0.4)
    update(20, 0.025)
    expect(coverage()).toBeCloseTo(0.5)
    expect(pool.billboardMesh.geometry.getAttribute('instanceFade').getX(0)).toBeCloseTo(-0.3)
    update(50, 0.025)
    expect(coverage()).toBeCloseTo(0.6)
    update(0, 0.025)
    expect(coverage()).toBeCloseTo(0.7)
    update(0, 0.075)
    expect(coverage()).toBeCloseTo(1)
    update(0, 1)
    expect(pool.getActiveCount().total).toBe(info.instanceCount)
  })

  it('теряет покрытие с обычной скоростью при выходе из кадра посреди перехода', () => {
    const { pool, update, coverage } = scene()
    update(50, 1)
    update(20, 0.05)
    update(150, 0.025)
    expect(coverage()).toBeCloseTo(0.9)
    update(20, 0.025)
    expect(coverage()).toBeCloseTo(1)
    update(150, 0.25)
    expect(pool.getActiveCount().total).toBe(0)
  })

  it.each([[0, 20, 50], [50, 20, 0]])('сохраняет силуэт на пути %s → %s → %s до окончания перехода', (a, b, c) => {
    const { update, coverage } = scene()
    update(a, 1)
    update(b, 0.05)
    expect(coverage()).toBeCloseTo(1)
    for (let frame = 0; frame < 30; frame++) {
      update(c, 0.01)
      expect(coverage()).toBeCloseTo(1)
    }
  })

  it('при развороте возвращается к уже выделенному L1 без третьей копии сектора', () => {
    const { pool, info, update, coverage } = scene()
    update(50, 1)
    update(20, 0.05)
    const reserved = pool.allocate(pool.billboardStream, pool.billboardMesh.instanceMatrix.count - info.instanceCount)!
    update(50, 0.01)
    expect(pool.getPressureInfo().totalFailures).toBe(0)
    expect(coverage()).toBeCloseTo(1)
    expect(pool.billboardMesh.geometry.getAttribute('instanceFade').getX(0)).toBeCloseTo(0.84)
    pool.release(reserved)
  })

  it('при выходе во время перехода даёт погаснуть обоим представлениям', () => {
    const { pool, update, coverage } = scene()
    update(50, 1)
    update(20, 0.01)
    update(150, 0.02)
    expect(coverage()).toBeGreaterThan(0.85)
    update(150, 1)
    expect(pool.getActiveCount().total).toBe(0)
  })
})

describe('Детали сектора независимы от fade', () => {
  it.each([0, 20])('новый геометрический сектор на дистанции %s начинает с полными деталями', distance => {
    const { update, mixes } = setup()
    update(distance, 0.01)
    expect(mixes().length).toBeGreaterThan(0)
    expect(mixes().every(value => value === 1)).toBe(true)
  })

  it('идентификаторы L1 не меняют матрицы; mix переживает реверс и переход через три тира', () => {
    const { pool, generator, info, update, mixes } = setup()
    update(50, 1)
    const geometry = pool.billboardMesh.geometry
    expect(Array.from(pool.billboardMesh.instanceMatrix.array).slice(0, info.instanceCount * 16))
      .toEqual(Array.from(generator.generateMatrices(info.seed, info.instanceCount, info.bounds)))
    expect(Array.from(geometry.getAttribute('instanceArchetype').array).slice(0, info.instanceCount))
      .toEqual(Array.from(generator.archetypeAssignment(info.seed, info.instanceCount, 3)))
    expect(geometry.getAttribute('instanceDetailEnd').getX(0)).toBeCloseTo(40 - info.boundingRadius)
    update(20, 0.05)
    expect(mixes().every(value => Math.abs(value - 0.2) < 1e-6)).toBe(true)
    update(50, 0.01)
    expect(mixes().every(value => Math.abs(value - 0.16) < 1e-6)).toBe(true)
    update(0, 0.01)
    expect(mixes().every(value => Math.abs(value - 0.2) < 1e-6)).toBe(true)
    update(20, 0.01)
    expect(mixes().every(value => Math.abs(value - 0.24) < 1e-6)).toBe(true)
    update(20, 1)
    expect(mixes().every(value => value === 1)).toBe(true)
  })
})
