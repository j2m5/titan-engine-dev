import { Frustum, MathUtils, Matrix4, PerspectiveCamera, Sphere, Vector3, Vector4 } from 'three'
import { figureAxes, inverseAtmosphereFigure } from '@/core/renderables/utils/bodyFigure'
import { SpaceScale } from '@/core/constants'
import { AtmosphereRegistry, type AtmosphereEntry } from '@/core/services/AtmosphereRegistry'
import { orderSlots } from './atmosphereDepthMath'
import { ATMOSPHERE_SLOTS } from './atmosphereSlotShader'
import { maxRefraction, refractionAtCamera, type ObserverRefraction } from './observerRefraction'

// Контраст пропадает в равноденствие. Знак меняется вместе с направлением
// на Солнце, ось берём из экваториальной системы наблюдаемого тела.
function seasonalHaze(entry: AtmosphereEntry, sun: Vector3): Vector4 | undefined {
  const contrast = entry.config.seasonalHaze
  if (!contrast || !Number.isFinite(contrast) || contrast <= 0) return undefined
  const pole = new Vector3().setFromMatrixColumn(entry.object.matrixWorld, 1).normalize()
  const season = MathUtils.clamp(-2.4 * pole.dot(sun), -1, 1)
  if (!season) return undefined
  return Object.freeze(new Vector4(pole.x, pole.y, pole.z, season * Math.min(contrast, 0.35)))
}

export interface AtmosphereFrameSnapshot {
  readonly serial: number
  readonly refraction?: ObserverRefraction
  readonly dropped: readonly AtmosphereEntry[]
  readonly slots: readonly {
    readonly index: number
    readonly entry: AtmosphereEntry
    readonly generation: number
    readonly centerKm: Vector3
    readonly sunDirection: Vector3
    readonly figure?: Vector4
    readonly hazePole?: Vector4
  }[]
}

/** Geometry is copied once; entry identity and captured generation let consumers reject stale LUTs. */
export function captureAtmosphereFrame(
  camera: PerspectiveCamera,
  registry: AtmosphereRegistry,
  serial: number,
  airPhase = 0,
  viewportHeight = 0
): AtmosphereFrameSnapshot {
  const cameraWorld = new Vector3().setFromMatrixPosition(camera.matrixWorld)
  const frustum = new Frustum().setFromProjectionMatrix(
    new Matrix4().multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse)
  )
  const shell = new Sphere()
  const entries = registry.entries()
  const refraction = refractionAtCamera(entries, cameraWorld, airPhase)
  const margin = refraction ? maxRefraction(refraction) : 0
  const items = entries
    .filter((entry) => {
      if (!entry.ready) return false
      shell.center.setFromMatrixPosition(entry.object.matrixWorld)
      // Консервативная граница растянутого экватора, в том числе у края экрана.
      shell.radius = entry.config.topRadius * SpaceScale * (entry.figure ? Math.exp(entry.figure.x) : 1)
      if (margin) shell.radius += margin * shell.center.distanceTo(cameraWorld)
      return shell.containsPoint(cameraWorld) || frustum.intersectsSphere(shell)
    })
    .map((entry) => {
      const centerWorld = new Vector3().setFromMatrixPosition(entry.object.matrixWorld)
      const datumKm = entry.config.bottomRadius + (entry.config.densityOriginKm ?? 0)
      const axes = entry.figure
        ? figureAxes(entry.figure, centerWorld.distanceTo(cameraWorld) / (SpaceScale * datumKm), new Vector3())
        : undefined
      return {
        entry,
        centerKm: centerWorld
          .clone()
          .sub(cameraWorld)
          .multiplyScalar(1 / SpaceScale),
        topRadiusKm: entry.config.topRadius * (axes?.x ?? 1),
        figure: axes && Object.freeze(inverseAtmosphereFigure(axes, entry.object.matrixWorld)),
        sunDirection: entry.eclipse?.binary ? entry.eclipse.star.clone().normalize() : centerWorld.negate().normalize()
      }
    })
  // Диск меньше полупикселя в диаметре уже отображается точкой. Порог
  // учитывает увеличение камеры и разрешение в том числе при съёмке.
  const focalPixels = 0.5 * viewportHeight * camera.projectionMatrix.elements[5]
  const minAngular = focalPixels > 0 ? 0.25 / focalPixels : 1e-5
  const { chosen, dropped } = orderSlots(items, ATMOSPHERE_SLOTS, minAngular)
  const slots = chosen.map(({ entry }, index) => {
    const item = items.find((item) => item.entry === entry)!
    return Object.freeze({
      index,
      entry,
      generation: entry.generation,
      figure: item.figure,
      hazePole: seasonalHaze(entry, item.sunDirection),
      centerKm: Object.freeze(item.centerKm),
      sunDirection: Object.freeze(item.sunDirection)
    })
  })
  return Object.freeze({ serial, refraction, slots: Object.freeze(slots), dropped: Object.freeze(dropped) })
}
