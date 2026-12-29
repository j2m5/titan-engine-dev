import { giantInFrontOfLens, withoutGiantSurface } from './clouds/giantView'
import { HalfFloatType, Mesh, PerspectiveCamera, Scene, Vector2, WebGLRenderer } from 'three'
import {
  BlendFunction,
  BloomEffect,
  ChromaticAberrationEffect,
  type Effect,
  EffectComposer,
  EffectPass,
  Pass,
  ToneMappingEffect,
  ToneMappingMode
} from 'postprocessing'
import { AtmosphereEffect } from '@/core/graphic/effects/atmosphere/AtmosphereEffect'
import { captureAtmosphereFrame, type AtmosphereFrameSnapshot } from './effects/atmosphere/atmosphereFrame'
import { bindObserver } from './effects/atmosphere/refractionShader'
import { includeRefractedEdges } from './effects/atmosphere/refractionCulling'
import { bindAtmosphereSky } from '@/core/sky/atmosphereSkyVisibility'
import { createSceneEndpointPasses } from './sceneEndpointPasses'
import type { LensFrontSorter } from './passes/LensFrontSorter'
import { SceneCloudRuntime } from '@/core/clouds/SceneCloudRuntime'
import type { CloudSampling } from '@/core/clouds/scene/CloudFrame'
import { CloudBlendPass } from './clouds/CloudBlendPass'
import { SceneCloudComposition, CloudEndpointCapturePass } from './clouds/SceneCloudComposition'
import type { AtmosphereRegistry } from '@/core/services/AtmosphereRegistry'
import type { DepthVolumeRegistry } from '@/core/services/DepthVolumeRegistry'
import { LensRegistry } from '@/core/services/LensRegistry'
import { createAtmosphereEffectPasses, createTerminalEffectPasses } from '@/core/graphic/passes/TerminalEffectPasses'
import { LensFlareEffect } from '@/core/graphic/effects/lensflare/LensFlareEffect'
import { ExposureEffect } from '@/core/graphic/effects/grading/ExposureEffect'
import { ColorGradeEffect } from '@/core/graphic/effects/grading/ColorGradeEffect'
import { DitheringEffect } from '@/core/graphic/effects/dithering/DitheringEffect'
import { config } from '@/core/framework/config'
import { screenshotSize, type ScreenshotSize } from '@/core/graphic/screenshot'
import type { Settings } from '@/core/ports/Settings'
import { WaterMaterial } from '@/core/renderables/Water/WaterMaterial'
import type { PrepareOrbitLines } from './passes/OverlayPass'

// Опции эффектов вынесены в константы под контракт-тесты
// (tests/graphic/PostprocessingContract.spec.ts)

// Инвариант bloom-guard: luminanceThreshold (1.0) обязан оставаться ВЫШЕ
// LDR-клампа планеты (0.99, PlanetSurfaceCommon) — её диффуз не блумит.
// HDR-глинт океана добавляется ПОСЛЕ клампа и блумит намеренно. Честные
// HDR-источники: звёзды, диск ЧД, туманности, глинт

/**
 * Форма гало. levels — докуда оно дотягивается: уровень удваивает охват.
 * radius — вес mix(резкий уровень, размытый нижний), 0..1; выше 1 это
 * экстраполяция с отрицательным вкладом. intensity — сила.
 * Ручки связаны: вклад самого широкого мипа равен radius^(levels − 1).
 *
 * Сдержанное фотографичное свечение: ограничиваем охват мипов, чтобы яркий
 * источник сохранял мягкую кромку, а гало не засвечивало весь кадр.
 * Порог остаётся частью bloom-guard. Настройка общая для звёзд, диска ЧД,
 * туманностей и глинта океана.
 *
 * ADD корректно добавляет рассеянный свет в HDR. SCREEN при dst > 1 и
 * слабом bloom мог ЗАТЕМНЯТЬ поверхность: src - min(dst * src, 1) < 0.
 * GPU-регрессия внешнего свечения и фоновой засветки: stellarBloom.gpu.ts.
 */
export const BLOOM_OPTIONS = {
  radius: 0.8,
  levels: 7,
  blendFunction: BlendFunction.ADD,
  mipmapBlur: true,
  luminanceThreshold: 1,
  luminanceSmoothing: 0.0025,
  intensity: 0.36
} as const

// A/B-сравнение кривой: заменить mode на ToneMappingMode.ACES_FILMIC
export const TONE_MAPPING_OPTIONS = {
  mode: ToneMappingMode.AGX,
  blendFunction: BlendFunction.NORMAL
} as const

/**
 * Порядок эффектов в проходах — несущий, поэтому вынесен в константы.
 *
 * Константы совпадают с ФАКТИЧЕСКОЙ сборкой пасса, но не задают её:
 * `EffectPass.setEffects` пересортировывает эффекты по убыванию `attributes`,
 * и `LensFlareEffect` (CONVOLUTION) уезжает в начало независимо от аргументов.
 * Проверять порядок можно только на собранном пассе — см. тесты
 * tests/graphic/GradingContract.spec.ts.
 *
 * Экспозиция стоит ПОСЛЕ блума не ради порога: `EffectPass.render` зовёт
 * `update` каждого эффекта по входному таргету всего пасса, поэтому
 * `BloomEffect` считает свой luminancePass по кадру ДО пасса при любом порядке.
 * Причина в другом: текстура блума сгенерирована из неэкспонированного входа,
 * и экспозиция перед блумом отмасштабировала бы базу, но не наложение — база
 * и свечение разъехались бы по яркости.
 *
 * Дизеринг всегда последний: после него только квантование в канвас.
 */
export const HDR_EFFECT_ORDER = ['lensFlare', 'bloom', 'exposure', 'toneMapping'] as const
export const LDR_EFFECT_ORDER = ['chromaticAberration', 'colorGrade', 'dithering'] as const

/**
 * Сборка эффектных проходов. Вынесена из `initialize()` намеренно: конструктор
 * `EffectPass` не требует WebGLRenderer, поэтому тесты порядка и проводки
 * ручек читают СОБРАННЫЙ пасс, а не константы и не свои копии эффектов.
 */
export function createEffectPasses(camera: PerspectiveCamera): readonly [EffectPass, EffectPass] {
  return createTerminalEffectPasses(camera, ...createColorEffects())
}

function createColorEffects(): readonly [readonly Effect[], readonly Effect[]] {
  const bloomEffect: BloomEffect = new BloomEffect({ ...BLOOM_OPTIONS })

  const lensFlareEffect: LensFlareEffect = new LensFlareEffect({
    intensity: config('lensFlare.intensity'),
    glareStrength: config('lensFlare.glareStrength'),
    ghostAmount: config('lensFlare.ghostAmount'),
    ghostVignette: config('lensFlare.ghostVignette'),
    ghostChromatic: config('lensFlare.ghostChromatic'),
    streakAmount: config('lensFlare.streakAmount'),
    streakThreshold: config('lensFlare.streakThreshold'),
    streakScale: config('lensFlare.streakScale'),
    streakTint: config('lensFlare.streakTint'),
    streakSourceCeiling: config('lensFlare.streakSourceCeiling'),
    // порог — общий с bloom: два разных числа разъехались бы при первой правке
    thresholdLevel: BLOOM_OPTIONS.luminanceThreshold
  })

  const exposureEffect: ExposureEffect = new ExposureEffect({
    exposure: config('grading.exposure'),
    midtoneExposure: config('grading.midtoneExposure'),
    highlightExposure: config('grading.highlightExposure'),
    temperature: config('grading.temperature'),
    tint: config('grading.tint')
  })

  const chromaticAberrationEffect: ChromaticAberrationEffect = new ChromaticAberrationEffect({
    // Нейтральная оптика: звёзды и контуры сохраняют совпадающие цветовые каналы.
    offset: new Vector2(0, 0),
    radialModulation: true,
    modulationOffset: 0.4
  })

  const toneMappingEffect: ToneMappingEffect = new ToneMappingEffect({ ...TONE_MAPPING_OPTIONS })

  const colorGradeEffect: ColorGradeEffect = new ColorGradeEffect({
    contrast: config('grading.contrast'),
    saturation: config('grading.saturation'),
    shadowTint: config('grading.shadowTint'),
    shadowLift: config('grading.shadowLift'),
    highlightTint: config('grading.highlightTint'),
    highlightGain: config('grading.highlightGain')
  })

  const hdrEffects = {
    bloom: bloomEffect,
    lensFlare: lensFlareEffect,
    exposure: exposureEffect,
    toneMapping: toneMappingEffect
  } as const

  const ldrEffects = {
    chromaticAberration: chromaticAberrationEffect,
    colorGrade: colorGradeEffect,
    dithering: new DitheringEffect()
  } as const

  return [HDR_EFFECT_ORDER.map((key) => hdrEffects[key]), LDR_EFFECT_ORDER.map((key) => ldrEffects[key])]
}

/** `?atmoDebug=<1|2|3|4>` — дебаг-вид эффекта атмосферы в основной сцене (0 — выключен). */
export function readAtmosphereDebugView(search: string = location.search): number {
  const raw = new URLSearchParams(search).get('atmoDebug')
  const value = raw === null ? 0 : Number(raw)
  return Number.isInteger(value) && value >= 1 && value <= 4 ? value : 0
}

class Postprocessing {
  public composer: EffectComposer | null = null
  private prefix: readonly Pass[] = []
  private atmosphere: AtmosphereEffect | null = null
  private composition: SceneCloudComposition | null = null
  private blend = new CloudBlendPass()
  private serial = 0
  private airPhase = 0
  private contextLost = false
  private restoreAfterLoss = false
  private readonly onContextLost = (event: Event): void => {
    event.preventDefault()
    this.restoreAfterLoss ||= this.composer !== null
    this.contextLost = true
    this.cloudRuntime?.setContextLost(true)
    this.blend.setNear(null, 0)
    this.atmosphere?.setCloudOverlay(null)
    this.releaseComposers()
  }
  private readonly onContextRestored = (): void => {
    if (!this.contextLost) return
    const initialized = this.restoreAfterLoss
    this.restoreAfterLoss = false
    this.contextLost = false
    this.cloudRuntime?.setContextLost(false)
    if (initialized) {
      this.initialize()
      const size = this.renderer.getSize(new Vector2())
      this.setSize(size.x, size.y)
    }
  }
  private lensFront: LensFrontSorter | null = null

  public constructor(
    private readonly renderer: WebGLRenderer,
    private readonly scene: Scene,
    private readonly camera: PerspectiveCamera,
    private readonly atmosphereRegistry: AtmosphereRegistry,
    private readonly depthVolumeRegistry: DepthVolumeRegistry,
    private readonly lensRegistry: LensRegistry = new LensRegistry(),
    public readonly cloudRuntime?: SceneCloudRuntime,
    private readonly settings?: Pick<Settings, 'showClouds' | 'cloudQuality'>,
    private readonly prepareOrbitLines?: PrepareOrbitLines
  ) {
    this.cloudRuntime?.bindRenderer(this.renderer)
    this.attachContextListeners()
  }
  private attachContextListeners(): void {
    this.renderer.domElement?.addEventListener?.('webglcontextlost', this.onContextLost)
    this.renderer.domElement?.addEventListener?.('webglcontextrestored', this.onContextRestored)
  }

  /**
   * Список пассов в порядке рендера. Вынесен из `initialize()`: composer
   * требует рендерер, а порядок — несущий инвариант и проверяется тестом.
   *
   * Пыль колец — сразу за сценой, в тот же буфер (без swap): её марш режется
   * по глубине сцены, а глубина готова только после RenderPass.
   *
   * Меш чёрной дыры — свой пасс за объёмами: сэмплирует копию кадра (сцена и
   * объёмы за дырой лензируются сильным полем), пишет свою глубину.
   *
   * Линза — следом: сдвигает готовый кадр снаружи меша чёрной дыры, читает
   * соседей и глубину.
   *
   * Оверлеи (линии орбит) — после линз: схематичные линии не искривляются,
   * атмосфера следом тонирует их как прежде.
   *
   * Прозрачное перед активной чёрной дырой (кольца, гало, импосторы, объёмы)
   * размечает LensFrontSplitPass до основного прохода, рисует LensFrontPass
   * поверх лензированного кадра — иначе проходы дыры берут его как фон.
   * Оверлеи идут после него: линии орбит остаются поверх всего.
   *
   * Атмосфера — СВОЙ пасс между линзой и HDR-проходом: она тонирует и гало
   * пыли, а блум считает яркость по входу своего пасса, значит должен видеть
   * уже затуманенный кадр.
   */
  public buildPasses(): readonly Pass[] {
    return this.buildPipeline().passes
  }

  private buildPipeline() {
    const atmosphereDebugView = readAtmosphereDebugView()
    const atmosphere = new AtmosphereEffect(this.camera, this.atmosphereRegistry, { debugView: atmosphereDebugView })
    const [atmospherePass, hdrPass, ldrPass] = createAtmosphereEffectPasses(
      this.camera,
      atmosphere,
      ...createColorEffects(),
      () => !this.cloudRuntime || !this.blend.enabled
    )
    const endpoint = createSceneEndpointPasses(
      {
        scene: this.scene,
        camera: this.camera,
        atmosphereRegistry: this.atmosphereRegistry,
        depthVolumeRegistry: this.depthVolumeRegistry,
        lensRegistry: this.lensRegistry,
        atmosphereDebugView,
        prepareOrbitLines: this.prepareOrbitLines
      },
      { effect: atmosphere, pass: atmospherePass }
    )
    this.lensFront = endpoint.lensFront
    this.prefix = endpoint.passes
    this.atmosphere = endpoint.atmosphere
    const passes = [...endpoint.passes, ...(this.cloudRuntime ? [this.blend] : []), hdrPass, ldrPass]
    return { passes, atmospherePass }
  }

  public initialize(): void {
    this.attachContextListeners()
    this.contextLost = this.renderer.getContext?.().isContextLost?.() ?? this.contextLost
    this.cloudRuntime?.setContextLost(this.contextLost)
    if (this.contextLost) {
      this.restoreAfterLoss = true
      return
    }
    if (this.composer) return
    this.blend = new CloudBlendPass()
    this.composer = new EffectComposer(this.renderer, {
      depthBuffer: true,
      frameBufferType: HalfFloatType,
      multisampling: 8
    })

    const { passes, atmospherePass } = this.buildPipeline()
    try {
      for (const pass of passes) this.composer.addPass(pass)
      // Только после addPass известны режим глубины и выход в HDR-буфер.
      // Компиляция идёт одновременно с подготовкой астероидов до первого кадра.
      atmospherePass.precompile(this.renderer)
    } catch (error) {
      // addPass может прерваться до передачи владения проходом композитору.
      try {
        for (const pass of passes) if (!this.composer.passes.includes(pass)) pass.dispose()
      } finally {
        this.releaseComposers()
      }
      throw error
    }
    if (this.cloudRuntime)
      this.composition = new SceneCloudComposition(this.renderer, this.scene, this.camera, this.cloudRuntime, () => {
        const endpoint = createSceneEndpointPasses({
          scene: this.scene,
          camera: this.camera,
          atmosphereRegistry: this.atmosphereRegistry,
          depthVolumeRegistry: this.depthVolumeRegistry,
          lensRegistry: this.lensRegistry,
          atmosphereDebugView: readAtmosphereDebugView(),
          prepareOrbitLines: this.prepareOrbitLines
        })
        const composer = new EffectComposer(this.renderer, {
          depthBuffer: true,
          frameBufferType: HalfFloatType,
          multisampling: 8
        })
        composer.autoRenderToScreen = false
        const capture = new CloudEndpointCapturePass()
        for (const pass of [...endpoint.passes, capture]) {
          pass.renderToScreen = false
          composer.addPass(pass)
        }
        return { composer, atmosphere: endpoint.atmosphere, capture, lensFront: endpoint.lensFront }
      })
  }

  /** Один снимок на кадр для CSS2D, выбора мышью и обоих проходов облаков. */
  public captureFrame(delta = 0): AtmosphereFrameSnapshot {
    this.scene.updateMatrixWorld(true)
    this.camera.updateMatrixWorld(true)
    if (delta > 0) this.airPhase = (this.airPhase + delta * 0.37) % (2 * Math.PI)
    return captureAtmosphereFrame(
      this.camera, this.atmosphereRegistry, ++this.serial, this.airPhase, this.renderer.domElement?.height
    )
  }

  public render(delta?: number, cloudSampling: CloudSampling = 'temporal', frame?: AtmosphereFrameSnapshot): void {
    if (!this.composer || this.contextLost) return
    if (this.settings) this.cloudRuntime?.setOptions(this.settings.showClouds, this.settings.cloudQuality)
    const snapshot = frame ?? this.captureFrame(delta)
    const giant = this.cloudRuntime?.giantView?.(this.camera) ?? null
    const restoreSky = bindAtmosphereSky(snapshot)
    const restoreObserver = bindObserver(snapshot.refraction)
    let restoreEdges: (() => void) | undefined
    try {
      if (snapshot.refraction) restoreEdges = includeRefractedEdges(this.scene, this.camera, snapshot.refraction)
      this.atmosphere?.setFrame(snapshot)
      this.atmosphere?.setCloudOverlay(null)
      const lensBlocksClouds = this.lensRegistry.entries().some((entry) => {
        let visible = true
        entry.object.traverseAncestors((parent) => {
          if (!parent.visible) visible = false
        })
        return visible && entry.object.visible && !giantInFrontOfLens(giant, this.camera, entry)
      })
      const plan = giant?.black
        ? null
        : this.cloudRuntime?.beginFrame(
            this.camera,
            this.renderer.getDrawingBufferSize(new Vector2()),
            snapshot.serial,
            delta ?? 0,
            snapshot,
            lensBlocksClouds,
            readAtmosphereDebugView(),
            cloudSampling
          )
      const transition = giant && giant.nearWeight < 1
      const blendReady = plan || transition ? this.blend.prepare(this.renderer, this.composer.inputBuffer) : false
      if (!plan) {
        // The analytic giant transition shares the near composer even when volume rendering is off.
        if (!this.cloudRuntime?.isEnabled && !transition) this.composition?.releaseVolumeResources()
        else if (!this.cloudRuntime?.hasSuspendedBackend) this.composition?.cancelPreparation()
      }
      const detail = plan
        ? blendReady
          ? withoutGiantSurface(giant, () => this.composition?.prepare(plan, snapshot, giant))
          : this.cloudRuntime?.deferVolume(plan)
        : null
      const near =
        detail ?? (transition && blendReady ? this.composition?.prepareGiant(giant, snapshot, delta ?? 0) : null)
      const main = !giant?.black && (!near || near.weight < 1)
      const deck = giant && !near && giant.nearWeight === 1 ? giant : null
      for (const pass of this.prefix) pass.enabled = main
      if (deck) this.atmosphere?.setGiantView(deck)
      this.blend.setNear(near?.texture ?? null, near?.weight ?? 0, giant?.black)
      withoutGiantSurface(deck, () => this.composer!.render(delta))
      this.cloudRuntime?.recordPasses({ farRenders: main ? 1 : 0, finalRenders: 1 })
    } finally {
      restoreEdges?.()
      restoreObserver()
      if (giant) this.atmosphere?.setGiantView(null)
      restoreSky()
      this.blend.setNear(null, 0)
      this.atmosphere?.setFrame(null)
      this.lensFront?.restore()
    }
  }

  /**
   * Ресайз композера. Без него таргеты пассов остаются размера на момент
   * initialize(), и после ресайза окна кадр — апскейл устаревшего буфера.
   * composer.setSize ресайзит и рендерер, и все пассы.
   */
  public setSize(width: number, height: number): void {
    this.composer?.setSize(width, height)
    this.composition?.setSize(width, height)
  }
  public invalidateCloudHistory(): void {
    this.blend.setNear(null, 0)
    this.atmosphere?.setCloudOverlay(null)
    this.cloudRuntime?.resetHistory()
  }

  /**
   * Снимок текущего кадра в 4K «как на экране» (screenshotSize): высота 2160,
   * ширина по пропорции окна. Aspect камеры тот же, поэтому её не трогаем.
   * Рендер — вне цикла кадра, состояние сцены (LOD, размеры импосторов) из
   * последнего кадра: снимок — тот же вид, только крупнее. DOM-оверлеи
   * (подписи, маркеры, UI) в канвас не входят.
   *
   * Порядок несущий:
   * - pixelRatio 1 ДО ресайза: композер меряет таргеты в drawing-buffer-пикселях;
   * - ресайз без updateStyle: CSS-размер канваса не меняется, страница не дёргается;
   * - toBlob копирует битмап в момент вызова, кодирование асинхронное — возврат
   *   размера сразу следом снимок не портит;
   * - при возврате CSS-размер ДО pixelRatio: setPixelRatio сам пересчитывает
   *   канвас от текущего размера и на миг раздул бы его до 7680×4320;
   * - возврат в finally: исключение рендера не оставляет окно в 4K.
   */
  public captureScreenshot(): Promise<Blob | null> {
    const cssSize: Vector2 = this.renderer.getSize(new Vector2())
    const pixelRatio: number = this.renderer.getPixelRatio()
    const gl: WebGL2RenderingContext = this.renderer.getContext() as WebGL2RenderingContext
    // MSAA-таргеты композера — renderbuffer'ы: их предел бывает ниже текстурного
    const maxSize: number = Math.min(
      this.renderer.capabilities.maxTextureSize,
      gl.getParameter(gl.MAX_RENDERBUFFER_SIZE) as number
    )
    const size: ScreenshotSize = screenshotSize(cssSize.width, cssSize.height, maxSize)
    const canvas: HTMLCanvasElement = this.renderer.domElement
    // Capture renders outside the scene update loop. Change only the wave sampling
    // footprint, once per shared material, and preserve its exact screen value.
    const waterPixelAngles = new Map<WaterMaterial, number>()
    this.scene.traverse((object) => {
      if (!(object instanceof Mesh)) return
      const materials = Array.isArray(object.material) ? object.material : [object.material]
      for (const material of materials) {
        if (material instanceof WaterMaterial && !waterPixelAngles.has(material)) {
          waterPixelAngles.set(material, material.uniforms.uWaterPixelAngle.value)
        }
      }
    })
    let blob: Promise<Blob | null>

    try {
      this.invalidateCloudHistory()
      this.renderer.setPixelRatio(1)
      this.composer?.setSize(size.width, size.height, false)
      this.composition?.setSize(size.width, size.height)
      for (const material of waterPixelAngles.keys()) material.setPixelAngle(this.camera.fov, size.height)
      this.render(0, 'complete')
      blob = new Promise((resolve: (value: Blob | null) => void): void => canvas.toBlob(resolve, 'image/png'))
    } finally {
      for (const [material, angle] of waterPixelAngles) material.uniforms.uWaterPixelAngle.value = angle
      this.renderer.setSize(cssSize.width, cssSize.height, false)
      this.renderer.setPixelRatio(pixelRatio)
      this.composer?.setSize(cssSize.width, cssSize.height, false)
      this.composition?.setSize(cssSize.width, cssSize.height)
      this.invalidateCloudHistory()
    }

    return blob
  }

  private releaseComposers(): void {
    const target = this.renderer.getRenderTarget?.()
    if (
      target &&
      this.composer &&
      (target === this.composer.inputBuffer || target === this.composer.outputBuffer) &&
      !this.renderer.getContext?.().isContextLost?.()
    )
      this.renderer.setRenderTarget(null)
    try {
      this.composition?.dispose()
    } finally {
      try {
        this.composer?.dispose()
      } finally {
        this.composition = null
        this.composer = null
        this.prefix = []
        this.atmosphere = null
        const lensFront = this.lensFront
        this.lensFront = null
        lensFront?.restore()
      }
    }
  }
  public dispose(): void {
    this.restoreAfterLoss = false
    this.renderer.domElement?.removeEventListener?.('webglcontextlost', this.onContextLost)
    this.renderer.domElement?.removeEventListener?.('webglcontextrestored', this.onContextRestored)
    this.cloudRuntime?.resetScenario()
    this.releaseComposers()
    this.contextLost = false
  }
}

export { Postprocessing }
