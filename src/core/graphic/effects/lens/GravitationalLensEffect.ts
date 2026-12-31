import { Effect, EffectAttribute, EffectPass } from 'postprocessing'
import { Matrix3, PerspectiveCamera, Uniform, Vector3, WebGLRenderTarget, WebGLRenderer } from 'three'
import { createSkyUniforms } from '@/core/materials/shaders/lib/chunks/SkySample'
import { buildGravitationalLensFragment, LENS_SLOTS } from '@/core/graphic/effects/lens/gravitationalLensShader'
import type { LensRegistry } from '@/core/services/LensRegistry'
import type { SkyLayer } from '@/core/graphic/passes/SkyLayer'

/**
 * Экранный проход дальнего поля гравитационной линзы: сдвигает готовый кадр
 * снаружи меша сильной зоны чёрной дыры (см. gravitationalLensShader.ts).
 * Свой EffectPass сразу за DepthVolumePass: читает соседние пиксели
 * (CONVOLUTION) и глубину, а лензировать должен уже и объёмы.
 * Здесь же восстанавливается покрытие кромки рельефа после MSAA,
 * пока в исходном буфере доступны пробы соседей и глубина сцены.
 */
export class GravitationalLensEffect extends Effect {
  private readonly camera: PerspectiveCamera
  private readonly registry: LensRegistry
  /** Слой видимого неба кадра: рисует BlackHolePass, вычитается в ветке кадра */
  public readonly skyLayer: SkyLayer | null
  private readonly cameraWorld = new Vector3()
  private readonly center = new Vector3()
  private readonly viewRotation = new Matrix3()
  private filled = 0

  public constructor(camera: PerspectiveCamera, registry: LensRegistry, skyLayer: SkyLayer | null = null) {
    const uniforms = new Map<string, Uniform>([
      ['uCount', new Uniform(0)],
      ['uTerrainMsaa4', new Uniform(false)],
      ['uCenterView', new Uniform(Array.from({ length: LENS_SLOTS }, () => new Vector3()))],
      ['uRs', new Uniform(new Array<number>(LENS_SLOTS).fill(1))],
      ['uSimRadius', new Uniform(new Array<number>(LENS_SLOTS).fill(0))],
      ['uProjection', new Uniform(camera.projectionMatrix)],
      ['uProjectionInverse', new Uniform(camera.projectionMatrixInverse)],
      ['uCameraWorldMatrix', new Uniform(camera.matrixWorld)],
      ['uLogFarFactor', new Uniform(Math.log2(camera.far + 1))],
      ['skybox', new Uniform(null)],
      ['uSkyLayer', new Uniform(null)]
    ])
    // Общие экземпляры (режим gaia): подъём уровня загрузки неба доходит сам
    for (const [name, uniform] of Object.entries(createSkyUniforms())) {
      uniforms.set(name, uniform as Uniform)
    }

    super('GravitationalLensEffect', buildGravitationalLensFragment(), {
      attributes: EffectAttribute.CONVOLUTION | EffectAttribute.DEPTH,
      uniforms
    })

    this.camera = camera
    this.registry = registry
    this.skyLayer = skyLayer
  }

  /** Линз в кадре после последнего update */
  public get lensCount(): number {
    return this.filled
  }

  public override update(renderer: WebGLRenderer, inputBuffer: WebGLRenderTarget, _deltaTime?: number): void {
    const camera = this.camera
    // Three.js ограничивает запрошенное число проб возможностями контекста.
    this.uniforms.get('uTerrainMsaa4')!.value = Math.min(inputBuffer.samples, renderer.capabilities.maxSamples) === 4
    this.uniforms.get('uProjection')!.value = camera.projectionMatrix
    this.uniforms.get('uProjectionInverse')!.value = camera.projectionMatrixInverse
    this.uniforms.get('uCameraWorldMatrix')!.value = camera.matrixWorld
    this.uniforms.get('uLogFarFactor')!.value = Math.log2(camera.far + 1)

    this.cameraWorld.setFromMatrixPosition(camera.matrixWorld)
    this.viewRotation.setFromMatrix4(camera.matrixWorldInverse)

    const centers = this.uniforms.get('uCenterView')!.value as Vector3[]
    const rs = this.uniforms.get('uRs')!.value as number[]
    const radii = this.uniforms.get('uSimRadius')!.value as number[]
    let count = 0
    // Кадр без линз не держит кубмапу: после смены сценария она разобрана,
    // и живая ссылка заставила бы three заново грузить её каждый кадр
    this.uniforms.get('skybox')!.value = null

    for (const entry of this.registry.entries()) {
      if (count >= LENS_SLOTS) break
      // Импостор активен — меш L0 невидим, сильной зоны в кадре нет, линза выключена
      if (!entry.object.visible) continue
      // Центр относительно камеры в float64, затем только поворот в вид
      entry.object.getWorldPosition(this.center)
      this.center.sub(this.cameraWorld).applyMatrix3(this.viewRotation)
      // Камера внутри сферы: весь экран рисует шейдер дыры
      if (this.center.length() < entry.simulationRadiusUnits) continue

      centers[count].copy(this.center)
      rs[count] = entry.rsUnits
      radii[count] = entry.simulationRadiusUnits
      if (count === 0) this.uniforms.get('skybox')!.value = entry.background()
      count++
    }

    this.filled = count
    this.uniforms.get('uCount')!.value = count
    // Слой рисует BlackHolePass в этом же кадре; без линз — не держим текстуру
    this.uniforms.get('uSkyLayer')!.value = count > 0 ? (this.skyLayer?.texture ?? null) : null
  }
}

export function createGravitationalLensPass(
  camera: PerspectiveCamera,
  registry: LensRegistry,
  skyLayer: SkyLayer | null = null
): EffectPass {
  return new EffectPass(camera, new GravitationalLensEffect(camera, registry, skyLayer))
}
