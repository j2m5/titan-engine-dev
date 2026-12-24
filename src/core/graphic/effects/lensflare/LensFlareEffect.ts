import { BlendFunction, Effect, EffectAttribute, KawaseBlurPass, KernelSize, Resolution, ShaderPass } from 'postprocessing'
import {
  Color,
  FloatType,
  HalfFloatType,
  Mesh,
  NearestFilter,
  OrthographicCamera,
  Scene,
  Uniform,
  WebGLRenderTarget,
  type InstancedBufferGeometry,
  type Texture,
  type TextureDataType,
  type WebGLRenderer
} from 'three'

import { lensFlare } from '@/config/lensFlare'
import { AnamorphicStreakMaterial } from './AnamorphicStreakMaterial'
import { DownsampleThresholdMaterial } from './DownsampleThresholdMaterial'
import { LocalContrastMaterial } from './LocalContrastMaterial'
import { LocalGlarePass } from './LocalGlarePass'
import { FlareGridMaterial } from './FlareGridMaterial'
import { FlareSelectMaterial } from './FlareSelectMaterial'
import { FlareGhostMaterial } from './FlareGhostMaterial'
import { FlareWindowMaterial } from './FlareWindowMaterial'
import { createSpriteQuad } from './flareSprites'
import { flareGridSize, type FlareGridSize } from './flareGrid'
import { FLARE_GHOSTS } from './flareGhosts'

const fragmentShader: string = `
  uniform sampler2D ghostBuffer;
  uniform sampler2D streakBuffer;
  uniform float ghostAmount;
  uniform float streakAmount;
  uniform float intensity;
  uniform sampler2D glareCore;
  uniform sampler2D glareScatter;
  uniform float glareStrength;

  vec3 applyLocalGlare(vec3 scene, vec2 uv) {
    const float cutoff = 0.001;
    vec3 light = texture(glareScatter, uv).rgb;
    float y = luminance(light);
    if (y <= cutoff) return scene;

    // В самом источнике сохраняем детали диска и его исходный цвет.
    vec4 core = textureLod(glareCore, uv, 0.0);
    float source = smoothstep(0.06, 0.65, luminance(core.rgb));
    float amount = glareStrength * smoothstep(cutoff, 0.012, y) * (1.0 - source);
    vec3 halo = light * (0.17 * amount / (1.0 + 4.0 * y));

    // Ослабляем только пики над местным фоном. На светлой поверхности
    // сохраняем контраст, чтобы не смывать рельеф и рисунок облаков.
    float localY = max(luminance(scene), 0.0);
    float peaks = max(0.0, localY - 1.10 * core.a) / max(localY, 0.0001);
    float surface = smoothstep(0.038, 0.106, core.a);
    float transmission = pow(1.0 + 9.0 * y, -1.29 * amount);
    return scene * (1.0 - (1.0 - transmission) * (1.0 - surface) * peaks) + halo;
  }

  void mainImage(const vec4 inputColor, const vec2 uv, out vec4 outputColor) {
    vec3 scene = inputColor.rgb;
    if (glareStrength > 0.0) scene = applyLocalGlare(scene, uv);

    // Множители здесь, а не в проходах: при пропуске проходов устаревшее
    // содержимое буферов умножается на ноль
    vec3 flare = texture(ghostBuffer, uv).rgb * ghostAmount
      + texture(streakBuffer, uv).rgb * streakAmount;
    outputColor = vec4(scene + flare * intensity, inputColor.a);
  }
`

export type UniformMap<T> = Omit<Map<string, Uniform>, 'get'> & {
  get: <K extends keyof T>(key: K) => T[K]
  set: <K extends keyof T>(key: K, value: T[K]) => void
}

export interface LensFlareEffectOptions {
  blendFunction?: BlendFunction
  resolutionScale?: number
  width?: number
  height?: number
  resolutionX?: number
  resolutionY?: number
  intensity?: number
  glareStrength?: number
  ghostAmount?: number
  ghostVignette?: number
  ghostChromatic?: number
  thresholdLevel?: number
  streakAmount?: number
  streakThreshold?: number
  streakScale?: number
  streakTint?: readonly [number, number, number]
  streakSourceCeiling?: number
}

export interface LensFlareEffectUniforms {
  ghostBuffer: Uniform<Texture | null>
  streakBuffer: Uniform<Texture | null>
  glareCore: Uniform<Texture | null>
  glareScatter: Uniform<Texture | null>
  glareStrength: Uniform<number>
  ghostAmount: Uniform<number>
  streakAmount: Uniform<number>
  intensity: Uniform<number>
}

export const lensFlareEffectOptionsDefaults = {
  blendFunction: BlendFunction.NORMAL,
  resolutionScale: 0.5,
  width: Resolution.AUTO_SIZE,
  height: Resolution.AUTO_SIZE,
  intensity: lensFlare.lensFlare.intensity,
  glareStrength: lensFlare.lensFlare.glareStrength,
  ghostAmount: 1,
  ghostVignette: 2,
  ghostChromatic: 1,
  streakAmount: 0
} satisfies LensFlareEffectOptions

/** Таргет сетки: Float32 (центр яркости в Float16 ошибался бы до 0.5 px), читается texelFetch */
function createGridTarget(name: string): WebGLRenderTarget {
  const target = new WebGLRenderTarget(1, 1, {
    depthBuffer: false,
    type: FloatType,
    minFilter: NearestFilter,
    magFilter: NearestFilter,
    generateMipmaps: false
  })
  target.texture.name = name
  return target
}

function createHalfFloatTarget(name: string): WebGLRenderTarget {
  const target = new WebGLRenderTarget(1, 1, { depthBuffer: false, type: HalfFloatType })
  target.texture.name = name
  return target
}

/**
 * Локальная засветка, призраки и анаморфный штрих используют общий
 * предразмытый свет текущего кадра. Призраки рисуются спрайтами от
 * ярких ячеек буфера локального контраста.
 *
 * Reference (штрих и порог): https://www.froyok.fr/blog/2021-09-ue4-custom-lens-flare/
 */
export class LensFlareEffect extends Effect {
  declare uniforms: UniformMap<LensFlareEffectUniforms>

  readonly resolution: Resolution
  readonly renderTarget1: WebGLRenderTarget
  readonly renderTarget2: WebGLRenderTarget

  readonly thresholdMaterial: DownsampleThresholdMaterial
  readonly thresholdPass: ShaderPass
  readonly preBlurPass: KawaseBlurPass
  readonly glarePass: LocalGlarePass
  readonly localContrastMaterial: LocalContrastMaterial
  readonly localContrastPass: ShaderPass

  readonly streakSourceTarget: WebGLRenderTarget
  readonly streakSourcePass: KawaseBlurPass
  readonly streakTarget: WebGLRenderTarget
  readonly streakMaterial: AnamorphicStreakMaterial
  readonly streakPass: ShaderPass

  // Сетка источников и отбор: Float32, размер — сетка (flareGrid.ts)
  readonly gridFluxTarget: WebGLRenderTarget
  readonly gridCentroidTarget: WebGLRenderTarget
  readonly sourceFluxTarget: WebGLRenderTarget
  readonly sourceCentroidTarget: WebGLRenderTarget
  readonly gridFluxMaterial: FlareGridMaterial
  readonly gridCentroidMaterial: FlareGridMaterial
  readonly gridFluxPass: ShaderPass
  readonly gridCentroidPass: ShaderPass
  readonly selectFluxMaterial: FlareSelectMaterial
  readonly selectCentroidMaterial: FlareSelectMaterial
  readonly selectFluxPass: ShaderPass
  readonly selectCentroidPass: ShaderPass
  // Окно источников: поток и сумма квадратов соседей — копии раздробленного диска
  readonly sourceWindowTarget: WebGLRenderTarget
  readonly windowMaterial: FlareWindowMaterial
  readonly windowPass: ShaderPass

  // Спрайты призраков — четверть разрешения.
  // Поля верхнего уровня: Effect.dispose() обходит Object.keys(this)
  readonly ghostTarget: WebGLRenderTarget
  readonly ghostGeometry: InstancedBufferGeometry
  readonly ghostMaterial: FlareGhostMaterial

  gridSize: FlareGridSize = flareGridSize(1, 1)

  private readonly ghostScene: Scene = new Scene()
  // Вершинный шейдер спрайтов пишет клип-координаты сам — камера формальная
  private readonly spriteCamera: OrthographicCamera = new OrthographicCamera()
  private readonly clearColor: Color = new Color()

  constructor(options?: LensFlareEffectOptions) {
    const {
      blendFunction,
      resolutionScale,
      width,
      height,
      resolutionX = width,
      resolutionY = height,
      intensity,
      glareStrength,
      ghostAmount,
      ghostVignette,
      ghostChromatic,
      thresholdLevel,
      streakAmount,
      streakThreshold,
      streakScale,
      streakTint,
      streakSourceCeiling
    } = {
      ...lensFlareEffectOptionsDefaults,
      ...options
    }

    // Ручки, общие композиту и спрайтам: одни объекты Uniform
    const shared = {
      ghostAmount: new Uniform(ghostAmount),
      streakAmount: new Uniform(streakAmount),
      intensity: new Uniform(intensity)
    }

    super('LensFlareEffect', fragmentShader, {
      blendFunction,
      attributes: EffectAttribute.CONVOLUTION,
      uniforms: new Map<string, Uniform>(
        Object.entries({
          ghostBuffer: new Uniform(null),
          streakBuffer: new Uniform(null),
          glareCore: new Uniform(null),
          glareScatter: new Uniform(null),
          glareStrength: new Uniform(glareStrength),
          ...shared
        } satisfies LensFlareEffectUniforms)
      )
    })

    this.renderTarget1 = createHalfFloatTarget('LensFlare.Target1')
    this.renderTarget2 = createHalfFloatTarget('LensFlare.Target2')

    this.thresholdMaterial = new DownsampleThresholdMaterial()
    this.thresholdPass = new ShaderPass(this.thresholdMaterial)
    this.preBlurPass = new KawaseBlurPass({ kernelSize: KernelSize.SMALL })
    this.glarePass = new LocalGlarePass(this.renderTarget2.texture)
    this.localContrastMaterial = new LocalContrastMaterial()
    this.localContrastPass = new ShaderPass(this.localContrastMaterial)

    // Источник штриха: понижение предразмытого буфера ядром MEDIUM. Понижение
    // двойное: у KawaseBlurPass свой resolutionScale = 0.5
    this.streakSourceTarget = createHalfFloatTarget('LensFlare.StreakSource')
    this.streakSourcePass = new KawaseBlurPass({ kernelSize: KernelSize.MEDIUM })
    this.streakTarget = createHalfFloatTarget('LensFlare.Streak')
    this.streakMaterial = new AnamorphicStreakMaterial()
    this.streakPass = new ShaderPass(this.streakMaterial)

    this.gridFluxTarget = createGridTarget('LensFlare.GridFlux')
    this.gridCentroidTarget = createGridTarget('LensFlare.GridCentroid')
    this.sourceFluxTarget = createGridTarget('LensFlare.SourceFlux')
    this.sourceCentroidTarget = createGridTarget('LensFlare.SourceCentroid')
    this.gridFluxMaterial = new FlareGridMaterial('flux')
    this.gridCentroidMaterial = new FlareGridMaterial('centroid')
    this.gridFluxPass = new ShaderPass(this.gridFluxMaterial)
    this.gridCentroidPass = new ShaderPass(this.gridCentroidMaterial)
    this.selectFluxMaterial = new FlareSelectMaterial('flux', this.gridCentroidTarget.texture)
    this.selectCentroidMaterial = new FlareSelectMaterial('centroid', this.gridCentroidTarget.texture)
    this.selectFluxPass = new ShaderPass(this.selectFluxMaterial)
    this.selectCentroidPass = new ShaderPass(this.selectCentroidMaterial)
    this.sourceWindowTarget = createGridTarget('LensFlare.SourceWindow')
    this.windowMaterial = new FlareWindowMaterial()
    this.windowPass = new ShaderPass(this.windowMaterial)

    this.ghostTarget = createHalfFloatTarget('LensFlare.Ghosts')
    this.ghostGeometry = createSpriteQuad()
    this.ghostMaterial = new FlareGhostMaterial(
      { ghostAmount: shared.ghostAmount, intensity: shared.intensity },
      this.sourceFluxTarget.texture,
      this.sourceCentroidTarget.texture,
      this.sourceWindowTarget.texture
    )
    const ghostMesh = new Mesh(this.ghostGeometry, this.ghostMaterial)
    ghostMesh.frustumCulled = false
    this.ghostScene.add(ghostMesh)

    this.uniforms.get('ghostBuffer').value = this.ghostTarget.texture
    this.uniforms.get('streakBuffer').value = this.streakTarget.texture
    this.uniforms.get('glareCore').value = this.glarePass.core.texture
    this.uniforms.get('glareScatter').value = this.glarePass.scatter.texture

    this.resolution = new Resolution(this, resolutionX, resolutionY, resolutionScale)
    this.resolution.addEventListener('change', this.onResolutionChange)

    this.ghostVignette = ghostVignette
    this.ghostChromatic = ghostChromatic
    if (thresholdLevel !== undefined) this.thresholdLevel = thresholdLevel
    if (streakThreshold !== undefined) this.streakMaterial.streakThreshold = streakThreshold
    if (streakScale !== undefined) this.streakMaterial.streakScale = streakScale
    if (streakTint !== undefined) this.streakMaterial.streakTint.set(streakTint[0], streakTint[1], streakTint[2])
    if (streakSourceCeiling !== undefined) this.streakMaterial.streakSourceCeiling = streakSourceCeiling
  }

  private readonly onResolutionChange = (): void => {
    this.setSize(this.resolution.baseWidth, this.resolution.baseHeight)
  }

  override initialize(renderer: WebGLRenderer, alpha: boolean, frameBufferType: TextureDataType): void {
    for (const pass of [
      this.thresholdPass,
      this.preBlurPass,
      this.glarePass,
      this.localContrastPass,
      this.streakSourcePass,
      this.streakPass,
      this.gridFluxPass,
      this.gridCentroidPass,
      this.selectFluxPass,
      this.selectCentroidPass,
      this.windowPass
    ]) {
      pass.initialize(renderer, alpha, frameBufferType)
    }
  }

  override update(renderer: WebGLRenderer, inputBuffer: WebGLRenderTarget, _deltaTime?: number): void {
    this.thresholdPass.render(renderer, inputBuffer, this.renderTarget1)
    this.preBlurPass.render(renderer, this.renderTarget1, this.renderTarget2)
    if (this.glareStrength > 0) this.glarePass.render(renderer, inputBuffer)

    // Нулевой штрих — Kawase-источник и 129 выборок на пиксель не платятся
    if (this.streakAmount !== 0) {
      this.streakSourcePass.render(renderer, this.renderTarget2, this.streakSourceTarget)
      this.streakPass.render(renderer, this.streakSourceTarget, this.streakTarget)
    }

    this.localContrastPass.render(renderer, this.renderTarget2, this.renderTarget1)

    if (this.ghostAmount === 0) return

    this.gridFluxPass.render(renderer, this.renderTarget1, this.gridFluxTarget)
    this.gridCentroidPass.render(renderer, this.renderTarget1, this.gridCentroidTarget)
    this.selectFluxPass.render(renderer, this.gridFluxTarget, this.sourceFluxTarget)
    this.selectCentroidPass.render(renderer, this.gridFluxTarget, this.sourceCentroidTarget)
    this.windowPass.render(renderer, this.sourceFluxTarget, this.sourceWindowTarget)

    this.renderSprites(renderer, this.ghostScene, this.ghostTarget)
  }

  /** Спрайты сложением в очищенный таргет; состояние очистки рендерера возвращается */
  private renderSprites(renderer: WebGLRenderer, scene: Scene, target: WebGLRenderTarget): void {
    const autoClear = renderer.autoClear
    renderer.getClearColor(this.clearColor)
    const clearAlpha = renderer.getClearAlpha()

    renderer.autoClear = false
    renderer.setRenderTarget(target)
    renderer.setClearColor(0x000000, 0)
    renderer.clear(true, false, false)
    renderer.render(scene, this.spriteCamera)

    renderer.setClearColor(this.clearColor, clearAlpha)
    renderer.autoClear = autoClear
  }

  override setSize(baseWidth: number, baseHeight: number): void {
    const resolution = this.resolution
    resolution.setBaseSize(baseWidth, baseHeight)

    const { width, height } = resolution
    this.renderTarget1.setSize(width, height)
    this.renderTarget2.setSize(width, height)
    this.thresholdMaterial.setSize(width, height)
    this.preBlurPass.setSize(width, height)
    this.glarePass.setSize(baseWidth, baseHeight)
    this.localContrastMaterial.setSize(width, height)

    // Четверть базового разрешения: штрих и призраки — мягкие, мелких деталей нет
    const quarterWidth = Math.max(1, width >> 1)
    const quarterHeight = Math.max(1, height >> 1)
    this.streakSourceTarget.setSize(quarterWidth, quarterHeight)
    this.streakSourcePass.setSize(quarterWidth, quarterHeight)
    this.streakTarget.setSize(quarterWidth, quarterHeight)
    this.streakMaterial.setSize(quarterWidth, quarterHeight)
    this.ghostTarget.setSize(quarterWidth, quarterHeight)

    // Сетка: строки фиксированы, столбцы — по аспекту кадра
    this.gridSize = flareGridSize(width, height)
    const { cols, rows } = this.gridSize
    for (const target of [
      this.gridFluxTarget,
      this.gridCentroidTarget,
      this.sourceFluxTarget,
      this.sourceCentroidTarget,
      this.sourceWindowTarget
    ]) {
      target.setSize(cols, rows)
    }
    this.gridFluxMaterial.setSize(width, height, cols, rows)
    this.gridCentroidMaterial.setSize(width, height, cols, rows)
    this.selectFluxMaterial.setGrid(cols, rows)
    this.selectCentroidMaterial.setGrid(cols, rows)
    this.windowMaterial.setGrid(cols, rows)

    const aspect = width > 0 && height > 0 ? width / height : 1
    this.ghostMaterial.setGrid(cols, rows, aspect)
    this.ghostGeometry.instanceCount = cols * rows * FLARE_GHOSTS.length
  }

  override dispose(): void {
    super.dispose()
    // Геометрия в обход Effect.dispose не попадает — он разбирает только
    // Texture/Material/WebGLRenderTarget/Pass
    this.ghostGeometry.dispose()
  }

  get intensity(): number {
    return this.uniforms.get('intensity').value
  }

  set intensity(value: number) {
    this.uniforms.get('intensity').value = value
  }

  get glareStrength(): number {
    return this.uniforms.get('glareStrength').value
  }

  set glareStrength(value: number) {
    this.uniforms.get('glareStrength').value = value
  }

  get ghostAmount(): number {
    return this.uniforms.get('ghostAmount').value
  }

  set ghostAmount(value: number) {
    this.uniforms.get('ghostAmount').value = value
  }

  get streakAmount(): number {
    return this.uniforms.get('streakAmount').value
  }

  set streakAmount(value: number) {
    this.uniforms.get('streakAmount').value = value
  }

  get ghostVignette(): number {
    return this.ghostMaterial.ghostVignette
  }

  set ghostVignette(value: number) {
    this.ghostMaterial.ghostVignette = value
  }

  get ghostChromatic(): number {
    return this.ghostMaterial.ghostChromatic
  }

  set ghostChromatic(value: number) {
    this.ghostMaterial.ghostChromatic = value
  }

  get thresholdLevel(): number {
    return this.thresholdMaterial.thresholdLevel
  }

  set thresholdLevel(value: number) {
    this.thresholdMaterial.thresholdLevel = value
  }

  get thresholdRange(): number {
    return this.thresholdMaterial.thresholdRange
  }

  set thresholdRange(value: number) {
    this.thresholdMaterial.thresholdRange = value
  }
}
