import { vi } from 'vitest'
import { AdditiveBlending, CustomBlending, Group, Matrix4, PerspectiveCamera, Vector3 } from 'three'
import '@/core/framework/TitanThree'
import type { UpdateContext } from '@/core/UpdateContext'

// resourceStorage тянет текстуры при создании L0-материала — в jsdom их нет
vi.mock('@/core/services/ResourceStorage', () => ({
  resourceStorage: { getTexture: () => null }
}))

import { AsteroidRingSystem } from '@/core/renderables/DetailedRingStreamingSystem'
import { Actor } from '@/core/models/Actor'
import { internalsOf, poolOf } from '../helpers/ringSystemInternals'
import { DepthVolumeRegistry } from '@/core/services/DepthVolumeRegistry'
import { disposeSceneTree } from '@/core/lifecycle/disposeSceneTree'

const makeFakeActor = (): Actor =>
  ({
    getAttribute: () => 42,
    renderingObject: {
      getAttribute: () => ({ innerRadius: 70000, outerRadius: 140000 })
    }
  }) as unknown as Actor

describe('AsteroidRingSystem dust integration', () => {
  it.each([40, 41])('lights ice ring %i through a single depth-clipped dust volume', (id) => {
    const registry = new DepthVolumeRegistry()
    const system = new AsteroidRingSystem(Actor.find(id)!, {}, registry)
    try {
      const { dustVolume, pool } = internalsOf(system)
      const material = dustVolume!.dustMaterial
      const u = material.uniforms
      expect(registry.volumes()).toEqual([dustVolume])
      expect(material.blending).toBe(CustomBlending)
      expect(material.defines.DUST_PHASE_HG).toBe('1')
      expect(material.defines.DUST_LIGHT_AT_ORIGIN).toBeUndefined()
      expect(u.uDustPhaseG.value).toBe(0.7)
      expect(u.uDustPhaseStrength.value).toBe(0.92)
      expect(u.uDustExtinction.value).toBe(1)
      expect(u.uDustColor.value.getHex()).toBe(0x7f9db8)
      expect(u.uDustDensity.value * (u.uDustRingOuter.value - u.uDustRingInner.value)).toBeCloseTo(4)
      expect(pool.billboardMaterial.uniforms.uDustDepthCoverage.value).toBe(true)
      const rocks = [pool.geometryMaterial.uniforms, pool.billboardMaterial.uniforms]
      for (const rock of rocks) {
        expect(rock.uDustDensity.value).toBe(0)
        expect(rock.uDustPlanetRadius.value).toBeGreaterThan(0)
      }
      window.__titanRingDust!.set({ density: 1.5 })
      window.__titanRingDust!.setRockFogEnabled(true)
      expect(rocks.map((rock) => rock.uDustDensity.value)).toEqual([0, 0])
      expect(u.uDustDensity.value).toBe(1.5)
    } finally {
      disposeSceneTree(system)
    }
    expect(registry.volumes()).toHaveLength(0)
  })

  it('keeps the original Saturn and the standalone rock fog paths', () => {
    const saturn = new AsteroidRingSystem(Actor.find(39)!, {}, new DepthVolumeRegistry())
    const standalone = new AsteroidRingSystem(Actor.find(40)!)
    try {
      const material = internalsOf(saturn).dustVolume!.dustMaterial
      expect(material.blending).toBe(AdditiveBlending)
      expect(material.defines.DUST_PHASE_HG).toBeUndefined()
      expect(material.uniforms.uDustColor.value.getHex()).toBe(0x9b968c)
      for (const system of [saturn, standalone]) {
        const { pool, dustVolume } = internalsOf(system)
        const density = dustVolume!.dustMaterial.uniforms.uDustDensity.value
        expect(density).toBeGreaterThan(0)
        expect(pool.geometryMaterial.uniforms.uDustDensity.value).toBe(density)
        expect(pool.billboardMaterial.uniforms.uDustDensity.value).toBe(density)
        expect(pool.billboardMaterial.uniforms.uDustDepthCoverage.value).toBe(false)
      }
    } finally {
      disposeSceneTree(standalone)
      disposeSceneTree(saturn)
    }
  })

  it('limits scattering and extinction after overrides and rejects nonfinite inputs', () => {
    const ring = Actor.find(40)!
    expect(AsteroidRingSystem.resolveConfig(ring, {
      dustPhaseG: 4, dustPhaseStrength: -1, dustExtinction: 7
    })).toMatchObject({ dustPhaseG: 0.95, dustPhaseStrength: 0, dustExtinction: 1 })
    expect(AsteroidRingSystem.resolveConfig(ring, {
      dustPhaseG: Infinity, dustPhaseStrength: NaN, dustExtinction: -Infinity
    })).toMatchObject({ dustPhaseG: 0.55, dustPhaseStrength: 0, dustExtinction: 0 })
  })

  it('can disable either the new lighting or the whole dust layer on an ice ring', () => {
    const ring = Actor.find(40)!
    const registry = new DepthVolumeRegistry()
    const classic = new AsteroidRingSystem(ring, { dustPhaseStrength: 0, dustExtinction: 0 }, registry)
    const off = new AsteroidRingSystem(ring, { dustEnabled: false }, registry)
    try {
      expect(registry.volumes()).toEqual([internalsOf(classic).dustVolume])
      expect(internalsOf(classic).dustVolume!.dustMaterial.blending).toBe(AdditiveBlending)
      expect(poolOf(classic).geometryMaterial.uniforms.uDustDensity.value).toBeGreaterThan(0)
      expect(internalsOf(off).dustVolume).toBeNull()
      expect(poolOf(off).geometryMaterial.uniforms.uDustDensity.value).toBe(0)
      expect(poolOf(off).billboardMaterial.uniforms.uDustDepthCoverage.value).toBe(false)
    } finally {
      disposeSceneTree(off)
      disposeSceneTree(classic)
    }
  })

  it.each([10, 17])('uses final camera after parent motion and camera correction by %s', (cameraShift) => {
    const system = new AsteroidRingSystem(makeFakeActor())
    const parent = new Group()
    parent.add(system)
    const camera = new PerspectiveCamera(50, 1, 0.1, 10000)
    camera.position.set(100, 20, 30)
    camera.updateMatrixWorld(true)
    parent.updateMatrixWorld(true)
    const sectors = vi.spyOn(internalsOf(system).cascades, 'update')
    try {
      parent.position.x = 10
      system.updateObject({ delta: 0.025, epoch: 2451545, elapsed: 0, camera } as UpdateContext)
      expect(sectors).not.toHaveBeenCalled()
      camera.position.x += cameraShift
      camera.lookAt(parent.position)
      camera.updateMatrixWorld(true)
      system.updateView?.(camera)

      const expected = system.worldToLocal(camera.getWorldPosition(new Vector3()))
      expect(expected.x).toBeCloseTo(100 + cameraShift - 10, 12)
      const pool = poolOf(system)
      for (const uniforms of [pool.geometryMaterial.uniforms, pool.billboardMaterial.uniforms,
        internalsOf(system).dustVolume!.dustMaterial.uniforms]) {
        expect(uniforms.uDustCamRingPos.value.distanceTo(expected)).toBeLessThan(1e-10)
      }
      expect(sectors).toHaveBeenCalledTimes(1)
      const [angle, radius, height, viewProjection, localToWorld, delta] = sectors.mock.calls[0]
      expect(angle).toBeCloseTo(Math.atan2(expected.z, expected.x), 12)
      expect(radius).toBeCloseTo(Math.hypot(expected.x, expected.z), 12)
      expect(height).toBeCloseTo(expected.y, 12)
      expect(viewProjection.elements).toEqual(new Matrix4().multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse).elements)
      expect(localToWorld.elements[12]).toBe(10)
      expect(delta).toBe(0.025)
    } finally {
      system.dispose()
    }
  })

  it('adds a RingDustVolume child by default', () => {
    const system = new AsteroidRingSystem(makeFakeActor())
    const dust = system.children.find((c) => c.name === 'RingDustVolume')
    expect(dust).toBeDefined()
  })

  it('калибрует плотность через целевой tau грейзинг-луча (dustTauGrazing / ширину кольца)', () => {
    // Явный override: тест проверяет формулу калибровки, а не дефолт
    const system = new AsteroidRingSystem(makeFakeActor(), { dustTauGrazing: 0.3 })
    const u = poolOf(system).billboardMaterial.uniforms
    const width = u.uDustRingOuter.value - u.uDustRingInner.value
    expect(u.uDustDensity.value).toBeCloseTo(0.3 / width, 10)
  })

  it('передаёт гейт и рамп в материалы камней', () => {
    const system = new AsteroidRingSystem(makeFakeActor())
    const u = poolOf(system).billboardMaterial.uniforms
    expect(u.uDustAnglePower.value).toBe(2)
    expect(u.uDustNearFade.value).toBeGreaterThan(0)
  })

  it('регистрирует объём пыли в реестре пасса, когда реестр передан', () => {
    const registry = new DepthVolumeRegistry()
    const system = new AsteroidRingSystem(makeFakeActor(), {}, registry)
    const dust = system.children.find((c) => c.name === 'RingDustVolume')
    expect(registry.volumes()).toEqual([dust])
  })

  it('respects dustEnabled: false override', () => {
    const system = new AsteroidRingSystem(makeFakeActor(), { dustEnabled: false })
    const dust = system.children.find((c) => c.name === 'RingDustVolume')
    expect(dust).toBeUndefined()
    const uniforms = poolOf(system).billboardMaterial.uniforms
    expect(uniforms.uDustDensity.value).toBe(0)
  })
})
