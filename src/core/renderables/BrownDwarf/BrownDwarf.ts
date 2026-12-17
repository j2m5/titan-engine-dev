import { BufferGeometry, Camera, Color, Matrix4, Mesh, Scene, Vector3, type WebGLRenderer } from 'three'
import { Actor } from '@/core/models/Actor'
import { SolarRadius } from '@/core/constants'
import { fromAstronomicalUnits, toThreeJSUnits } from '@/core/helpers/scaling'
import { lightColorOf } from '@/core/helpers/lightSource'
import { visibleBandRadianceRatio } from '@/core/materials/shaders/lib/helpers'
import type { DynamicNode } from '@/core/renderables/utils/DynamicNode'
import { UpdateContext } from '@/core/UpdateContext'
import { BrownDwarfMaterial } from '@/core/renderables/BrownDwarf/BrownDwarfMaterial'
import { brownDwarfParameters, BrownDwarfParameters } from '@/core/renderables/BrownDwarf/BrownDwarfParameters'
import { ownsSceneSubtree } from '@/core/lifecycle/Disposable'
import { createBrownDwarfHaze } from './BrownDwarfHaze'
import { weatherPhase } from './BrownDwarfWeather'
import { SphereDetail } from '@/core/renderables/utils/SphereDetail'

/**
 * Диск коричневого карлика.
 *
 * Поле облаков считается аналитически в шейдере (bdField, чанк
 * brownDwarfSurface): CPU передаёт только числовые параметры через материал,
 * запекания и текстуры больше нет. Погода привязана к эпохе симуляции.
 */
class BrownDwarf extends Mesh {
  // Дымка заимствует геометрию тела. При разборке сцены освобождаем её один раз.
  public readonly [ownsSceneSubtree] = true
  public model: Actor
  declare public geometry: BufferGeometry
  declare public material: BrownDwarfMaterial

  private readonly haze: ReturnType<typeof createBrownDwarfHaze>
  private readonly radius: number
  private readonly weatherPeriodHours: number
  /** Грубая сфера вдали, плотная 256 — пока диск крупно в кадре */
  private readonly sphereDetail: SphereDetail
  /** Переиспользуемые буферы перевода камеры в объектные координаты */
  private readonly cameraWorld: Vector3 = new Vector3()
  private readonly inverseModel: Matrix4 = new Matrix4()
  private illuminator?: DynamicNode
  private readonly origin = new Vector3()
  private readonly lightPower = new Color(0, 0, 0)

  public constructor(model: Actor) {
    super()
    this.model = model
    this.radius = toThreeJSUnits(this.model.physicalObject?.getAttribute('radius') ?? 0)

    const params: BrownDwarfParameters = brownDwarfParameters(model)

    this.sphereDetail = new SphereDetail(this, this.radius, { denseSegments: 256, circumscribeDense: false })
    this.material = new BrownDwarfMaterial(params)
    this.weatherPeriodHours = params.weatherPeriodHours
    this.haze = createBrownDwarfHaze(this.geometry, this.material, this.radius)
    this.add(this.haze)

    this.name = this.model.getAttribute('name', '') + 'BrownDwarf'
    this.userData.type = 'brownDwarf'
    this.userData.clickable = true

    // Камера в объектных координатах обновляется строго в onBeforeRender, а не
    // в updateObject: SceneManager.update отрабатывает ДО того, как
    // WebGLRenderer.render вызовет scene.updateMatrixWorld(), поэтому там
    // matrixWorld тела отстаёт на кадр, и рисунок запаздывал бы за вращением.
    // three же зовёт onBeforeRender в момент рендера, когда матрицы актуальны.
    //
    // Камера берётся из аргумента, а НЕ из ctx.camera: three передаёт сюда
    // камеру текущего прохода, что важно для проходов вне главного цикла
    // (Postprocessing.captureScreenshot рендерит вне цикла кадра). Прецедент —
    // BlackHole.onBeforeRender.
    this.onBeforeRender = (_renderer: WebGLRenderer, _scene: Scene, camera: Camera): void => {
      this.sphereDetail.observe(camera)

      camera.getWorldPosition(this.cameraWorld)

      this.material.uniforms.uCameraObject.value
        .copy(this.cameraWorld)
        .applyMatrix4(this.inverseModel.copy(this.matrixWorld).invert())
      this.updateLightDirection(this.inverseModel)
    }
    // Кромка может остаться в кадре, когда сам диск уже отсечён.
    this.haze.onBeforeRender = this.onBeforeRender
  }

  /** Поток в видимом диапазоне относительно Солнца на 1 а.е. Расстояние меняется вместе с орбитой. */
  public setIlluminator(star: DynamicNode, exposure: number): void {
    this.illuminator = star
    const radius = star.model.physicalObject?.getAttribute('radius', 0) ?? 0
    const temperature = star.model.physicalObject?.getAttribute('temperature', 0) ?? 0
    const luminosity = (radius / SolarRadius) ** 2 * visibleBandRadianceRatio(temperature, 5772)
    this.lightPower.copy(lightColorOf(star.model)).multiplyScalar(luminosity * exposure * fromAstronomicalUnits(1) ** 2)
  }

  /** Вычитаем мировые координаты на CPU до передачи в float-юниформы, особенно важно на тысячах а.е. */
  public updateLightDirection(worldToBody: Matrix4): void {
    if (!this.illuminator) return
    const direction: Vector3 = this.material.uniforms.uLightDirection.value
    direction.setFromMatrixPosition(this.illuminator.matrixWorld).sub(this.origin.setFromMatrixPosition(this.matrixWorld))
    const distanceSq = direction.lengthSq()
    this.material.uniforms.uIrradiance.value.copy(this.lightPower).multiplyScalar(distanceSq > 0 ? 1 / distanceSq : 0)
    direction.transformDirection(worldToBody)
  }

  public updateObject(ctx: UpdateContext): void {
    this.sphereDetail.update(ctx.camera)
    this.haze.geometry = this.geometry
    this.haze.visible = this.material.uniforms.uHaze.value > 0
    this.material.uniforms.uWeatherPhase.value = weatherPhase(ctx.epoch, this.weatherPeriodHours)
  }

  public dispose(): void {
    this.haze.material.dispose()
    this.geometry.dispose()
    this.material.dispose()
  }
}

export { BrownDwarf }
