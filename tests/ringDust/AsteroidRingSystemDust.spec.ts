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
  it('пыль и оба уровня камней используют одинаковый силуэт Урана', () => {
    const system = new AsteroidRingSystem(Actor.find(40)!, {}, new DepthVolumeRegistry())
    try {
      const { dustVolume, pool } = internalsOf(system)
      const camera = new PerspectiveCamera()
      const radius = pool.geometryMaterial.uniforms.uDustPlanetRadius.value
      camera.position.set(0, 0, 2.4 * radius)
      system.updateView(camera)
      for (const mat of [pool.geometryMaterial, pool.billboardMaterial, dustVolume!.dustMaterial]) {
        const axes = mat.uniforms.uPlanetAxes.value as Vector3
        expect(axes.x / axes.y).toBeCloseTo(25559 / 24973, 6)
        expect(mat.fragmentShader).toContain('planetShadowAt(p, uDustLightDirRing, uDustPlanetRadius, uPlanetAxes)')
      }
    } finally {
      disposeSceneTree(system)
    }
  })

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

  it.each([39, 40, 41, 45, 79, 92, 125, 132])('fades planetary dust outside ring %i in its own frame', (id) => {
    const system = new AsteroidRingSystem(Actor.find(id)!, { densityPerUnit: 1 }, new DepthVolumeRegistry())
    const parent = new Group()
    parent.add(system)
    parent.position.set(12345, -54321, 43210)
    parent.rotation.set(1.2, 0.3, -0.5)
    const camera = new PerspectiveCamera()
    try {
      const { dustVolume, pool } = internalsOf(system)
      const u = dustVolume!.dustMaterial.uniforms
      const { value: h } = u.uDustScaleHeight
      const { value: inner } = u.uDustRingInner
      const { value: outer } = u.uDustRingOuter
      const middle = (inner + outer) / 2
      const density = u.uDustDensity.value
      const sample = (r: number, y: number) => {
        camera.position.copy(system.localToWorld(new Vector3(0, y, -r)))
        system.updateView(camera)
        const weight = u.uDustViewWeight.value
        expect(dustVolume!.dustMaterial.visible).toBe(weight > 0)
        for (const { uniforms } of [pool.geometryMaterial, pool.billboardMaterial]) {
          expect(uniforms.uDustViewWeight.value).toBe(weight)
        }
        expect(u.uDustDensity.value).toBe(density)
        return weight
      }
      // A low-angle ray from the Neptune screenshot used to see a full-strength second ring.
      expect(sample(middle, -42 * h)).toBe(0)
      expect(sample(middle, 6 * h)).toBe(0)
      expect(sample(inner - 5 * h, 0)).toBe(0)
      expect(sample(outer + 5 * h, 0)).toBe(0)
      expect(sample(middle, 0)).toBe(1)
      expect(sample(outer, h)).toBeCloseTo(1)
      const near = sample(middle, 2 * h)
      expect(near).toBeGreaterThan(0)
      expect(near).toBeLessThan(1)
      expect(sample(middle, -2 * h)).toBeCloseTo(near)
      expect(sample(middle, 3 * h)).toBeLessThan(near)
      expect(sample(inner - h, 0)).toBeCloseTo(near)
      expect(sample(outer + h, 0)).toBeCloseTo(near)
      expect(sample(outer + h, 2 * h)).toBeLessThan(near)
      // Debug toggles and tuning must survive exits and re-entry.
      window.__titanRingDust!.setVolumeEnabled(false)
      window.__titanRingDust!.set({ density: 1.5 })
      camera.position.copy(system.localToWorld(new Vector3(middle, 0, 0)))
      system.updateView(camera)
      expect(dustVolume!.visible).toBe(false)
      expect(u.uDustDensity.value).toBe(1.5)
      expect(u.uDustViewWeight.value).toBe(1)
    } finally {
      disposeSceneTree(system)
    }
  })

  it('leaves dust in a system belt independent of the camera distance to the midplane', () => {
    const system = new AsteroidRingSystem(makeFakeActor(), { frame: 'system' })
    try {
      const { dustVolume, pool } = internalsOf(system)
      const camera = new PerspectiveCamera()
      camera.position.set(123, 123, 123)
      system.updateView(camera)
      for (const { uniforms } of [dustVolume!.dustMaterial, pool.geometryMaterial, pool.billboardMaterial]) {
        expect(uniforms.uDustViewWeight.value).toBe(1)
      }
    } finally {
      disposeSceneTree(system)
    }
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
