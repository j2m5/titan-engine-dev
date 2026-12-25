import type { Camera, PerspectiveCamera, Scene, WebGLRenderer } from 'three'
import { BufferGeometry, Mesh, Vector3, Vector4 } from 'three'
import { smoothstep } from 'three/src/math/MathUtils'
import { Actor } from '@/core/models/Actor'
import { AllowedCategories } from '@/core/models/types'
import { toThreeJSUnits } from '@/core/helpers/scaling'
import { config } from '@/core/framework/config'
import type { UpdateContext } from '@/core/UpdateContext'
import { SphereDetail } from '@/core/renderables/utils/SphereDetail'
import { WhiteDwarfMaterial } from '@/core/renderables/WhiteDwarf/WhiteDwarfMaterial'
import { whiteDwarfParameters, WhiteDwarfParameters } from '@/core/renderables/WhiteDwarf/WhiteDwarfParameters'
import { frameCoverage, WHITE_DWARF_IMPOSTOR_PIXELS } from '@/core/helpers/apparentSize'
import { proximityExposure } from '@/core/renderables/WhiteDwarf/proximityExposure'

/** Диск белого карлика или центральное тело пульсара. */
class WhiteDwarf extends Mesh {
  public model: Actor
  public readonly isPulsar: boolean
  declare public geometry: BufferGeometry
  declare public material: WhiteDwarfMaterial

  private readonly radius: number
  private readonly sphereDetail: SphereDetail
  private readonly cameraWorld: Vector3 = new Vector3()
  private readonly bodyWorld: Vector3 = new Vector3()
  private readonly viewport = new Vector4()
  private readonly switchPixels = WHITE_DWARF_IMPOSTOR_PIXELS / (1 - config('whiteDwarf.lodHysteresis'))
  private readonly granulationStrength: number

  public constructor(model: Actor) {
    super()
    this.model = model
    this.isPulsar = model.getAttribute('categoryId') === AllowedCategories.pulsar
    this.radius = toThreeJSUnits(this.model.physicalObject?.getAttribute('radius') ?? 0)

    const params: WhiteDwarfParameters = whiteDwarfParameters(model)

    this.sphereDetail = new SphereDetail(this, this.radius, { denseSegments: 256, circumscribeDense: false })
    this.material = new WhiteDwarfMaterial(params, this.isPulsar)
    this.granulationStrength = params.granulation && !this.isPulsar
      ? smoothstep(params.granulation.contrast, 0, 0.25)
      : 0

    this.name = this.model.getAttribute('name', '') + 'WhiteDwarf'
    this.userData.type = 'whiteDwarf'
    this.userData.clickable = true

    const floor: number = config('whiteDwarf.proximityExposureFloor')
    const start: number = config('whiteDwarf.proximityExposureStart')
    const end: number = config('whiteDwarf.proximityExposureEnd')

    // Здесь доступны окончательные матрицы текущего прохода, включая смещение
    // камеры при слежении. Во время updateObject они ещё могут отставать на кадр.
    this.onBeforeRender = (renderer: WebGLRenderer, _scene: Scene, camera: Camera): void => {
      this.sphereDetail.observe(camera)

      const perspective = camera as PerspectiveCamera

      if (!perspective.isPerspectiveCamera) return

      camera.getWorldPosition(this.cameraWorld)
      this.bodyWorld.setFromMatrixPosition(this.matrixWorld)

      const distance = this.bodyWorld.distanceTo(this.cameraWorld)
      const coverage = frameCoverage(this.radius, distance, perspective.fov)

      const uniforms = this.material.uniforms
      uniforms.uProximityExposure.value = proximityExposure(coverage, floor, start, end)
      if (this.isPulsar) return

      this.updateDisc(perspective, renderer.getCurrentViewport(this.viewport), distance, coverage)
      if (this.granulationStrength > 0) {
        // На макроплане оставляем запас для светлых вершин гранул.
        uniforms.uGranulation.value.z = 1 - 0.49 * this.granulationStrength * smoothstep(coverage, 0.95, 1.95)
      }
    }
  }

  /** В зоне гистерезиса диск повторяет размер и покрытие дальней точки. */
  private updateDisc(camera: PerspectiveCamera, viewport: Vector4, distance: number, coverage: number): void {
    const pixels = coverage * viewport.w
    const point = WHITE_DWARF_IMPOSTOR_PIXELS
    const disc: Vector4 = this.material.uniforms.uDisc.value
    disc.w = smoothstep(pixels, 2 * point, 72)
    if (disc.w === 1 || distance === 0) return

    const grow = smoothstep(pixels, this.switchPixels, 2 * point)
    const diameter = point + (pixels - point) * grow
    // Проекция центра в double важна для звёзд далеко от начала координат.
    const center = this.bodyWorld.applyMatrix4(camera.matrixWorldInverse)
    if (center.z === 0) return
    disc.z = 2 * Math.abs(center.z) / (distance * diameter)
    center.applyMatrix4(camera.projectionMatrix)
    disc.x = viewport.x + (center.x + 1) * 0.5 * viewport.z
    disc.y = viewport.y + (center.y + 1) * 0.5 * viewport.w
  }

  public updateObject(ctx: UpdateContext): void {
    this.sphereDetail.update(ctx.camera)
    if (this.granulationStrength > 0) {
      // Замкнутые фазы сохраняют точность даже после долгого полёта.
      const t = ctx.elapsed * 0.047
      this.material.uniforms.uFlow.value.set(Math.sin(5 * t), Math.cos(6 * t), Math.sin(7 * t))
    }
  }

  public dispose(): void {
    this.geometry.dispose()
    this.material.dispose()
  }
}

export { WhiteDwarf }
