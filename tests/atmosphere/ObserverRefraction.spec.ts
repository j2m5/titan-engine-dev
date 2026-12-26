import { describe, expect, it } from 'vitest'
import { Object3D, PerspectiveCamera, Texture, Vector3 } from 'three'
import { RenderingObjects } from '@storage/database'
import { SpaceScale } from '@/core/constants'
import { captureAtmosphereFrame } from '@/core/graphic/effects/atmosphere/atmosphereFrame'
import { bendDirection } from '@/core/graphic/effects/atmosphere/observerRefraction'
import { AtmosphereRegistry } from '@/core/services/AtmosphereRegistry'
import type { AtmosphereConfig } from '@/core/renderables/Atmosphere/AtmosphereConfig'
import { adjustAtmosphereForTerrainFloor } from '@/core/renderables/Atmosphere/terrainFloorAdjust'
import { withGiantFloor } from '@/core/renderables/Atmosphere/giantFloor'
import { giantDescent } from '@/config/giantDescent'

function atmosphere(actorId: number): AtmosphereConfig {
  const row = RenderingObjects.find((entry) => entry.actorId === actorId)
  return row!.data as unknown as AtmosphereConfig
}

function observe(source: AtmosphereConfig, altitudeKm = 0, parent?: number) {
  const registry = new AtmosphereRegistry()
  const camera = new PerspectiveCamera(35, 1, 1e-6, 1e7)
  const object = new Object3D()
  const giant = parent && giantDescent(parent)
  const config = giant
    ? withGiantFloor(source, giant)
    : adjustAtmosphereForTerrainFloor(source, source.terrainFloorMeters ?? 0)
  object.position.set(0, -(source.bottomRadius + altitudeKm) * SpaceScale, 0)
  object.updateMatrixWorld(true)
  registry.register({
    actorId: 1,
    generation: 0,
    name: 'Air',
    ready: true,
    object,
    config,
    lut: { transmittance: new Texture(), scattering: new Texture(), irradiance: new Texture() }
  })
  return captureAtmosphereFrame(camera, registry, 1).refraction
}

describe('Рефракция у наблюдателя', () => {
  const earth = atmosphere(47)

  it('поднимает видимый горизонт на полградуса в земном воздухе и направляет зенит от центра', () => {
    const view = observe(earth)
    expect(view).toBeDefined()
    expect(view!.up.distanceTo(new Vector3(0, 1, 0))).toBeLessThan(1e-8)
    expect(view!.rise).toBeGreaterThan(0.0087)
    expect(view!.rise).toBeLessThan(0.011)
  })

  it('оставляет вакуум и внешнюю камеру без линзы, плавно ослабляет её при подъёме', () => {
    const ground = observe(earth)!.rise
    expect(observe(earth, 8)!.rise / ground).toBeCloseTo(0.368, 2)
    expect(observe(earth, 59.99)?.rise ?? 0).toBeLessThan(1e-8)
    expect(observe(earth, 60)).toBeUndefined()
    expect(observe(earth, 1000)).toBeUndefined()
    expect(observe({ ...earth, refractivity: 0 })).toBeUndefined()
    expect(observe({ ...earth, rayleighScattering: [0, 0, 0], refractivity: undefined })).toBeUndefined()
  })

  it('сохраняет плотность на уровне отсчёта при переносе пола в котловину или под облака', () => {
    expect(observe({ ...earth, terrainFloorMeters: -20000 }, 2)!.rise).toBeCloseTo(observe(earth, 2)!.rise, 10)
    const saturn = atmosphere(50)
    expect(observe(saturn, 0, 11)!.rise).toBeCloseTo(observe(saturn)!.rise, 10)
    expect(observe(atmosphere(75), -1)!.rise).toBeGreaterThan(0.006)
  })

  it('отделяет пыль от преломления газа и ограничивает предельные профили', () => {
    expect(observe(atmosphere(48))!.rise).toBeLessThan(0.0004)
    expect(observe(atmosphere(53))!.rise).toBeGreaterThan(observe(earth)!.rise)
    expect(observe(atmosphere(46))!.rise).toBeGreaterThan(observe(earth)!.rise)
    expect(observe({ ...earth, refractivity: Number.NaN })).toBeUndefined()
    expect(observe({ ...earth, refractivity: -1 })).toBeUndefined()
    expect(observe({ ...earth, refractivity: 0.1 })!.rise).toBeLessThan(0.03)
  })

  it('считает конечный профиль у поверхности каждого мира с атмосферой', () => {
    for (const { data } of RenderingObjects) {
      if (!data || !('rayleighDensity' in data)) continue
      const view = observe(data as unknown as AtmosphereConfig)
      expect(view?.rise).toBeGreaterThan(0)
      expect(view!.rise).toBeLessThan(0.03)
      expect(view!.width).toBeGreaterThan(0)
    }
  })

  it('совмещает прицел с видимым направлением и восстанавливает исходный луч для клика', () => {
    const level = new Vector3(0, 0, -1)
    const air = observe({ ...earth, horizonShimmer: 0 })!
    const center = bendDirection(level.clone(), air, true)
    expect((Math.asin(center.y) * 180) / Math.PI).toBeCloseTo(0.48, 2)
    const horizon = bendDirection(level.clone(), air, false)
    expect(horizon.y).toBeCloseTo(-air.rise, 5)
    for (const id of [46, 47, 48, 53, 75]) {
      const view = observe(atmosphere(id))!
      for (const phase of [0, 1, 4.7]) {
        const optics = { ...view, phase }
        let last = -Infinity
        for (const degrees of [-90, -70, -5, -2, -1, -0.5, 0, 0.1, 0.5, 1, 2, 45, 80, 90]) {
          const angle = (degrees * Math.PI) / 180
          const ray = new Vector3(0.6 * Math.cos(angle), Math.sin(angle), 0.8 * Math.cos(angle))
          const apparent = bendDirection(ray.clone(), optics, true)
          expect(apparent.y).toBeGreaterThan(last)
          last = apparent.y
          expect(bendDirection(apparent, optics, false).distanceTo(ray)).toBeLessThan(1e-10)
        }
      }
    }
  })

  it('оставляет в узком поле зрения дальнюю оболочку поднятого светила', () => {
    const registry = new AtmosphereRegistry()
    const camera = new PerspectiveCamera(0.18, 1, 1e-6, 1e7)
    camera.rotation.x = (0.48 * Math.PI) / 180
    camera.updateMatrixWorld(true)
    const register = (id: number, position: Vector3) => {
      const object = new Object3D()
      object.position.copy(position).multiplyScalar(SpaceScale)
      object.updateMatrixWorld()
      registry.register({
        actorId: id,
        generation: 0,
        name: String(id),
        ready: true,
        object,
        config: earth,
        lut: { transmittance: new Texture(), scattering: new Texture(), irradiance: new Texture() }
      })
    }
    register(1, new Vector3(0, 0, -1500000))
    register(2, new Vector3(0, 0, 1500000))
    expect(captureAtmosphereFrame(camera, registry, 0).slots).toHaveLength(0)
    register(3, new Vector3(0, -6360, 0))
    const frame = captureAtmosphereFrame(camera, registry, 1)
    expect(frame.slots.map(({ entry }) => entry.actorId)).toEqual([1, 3])
  })
})
