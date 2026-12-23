import { Color, type Data3DTexture, Group, PerspectiveCamera, Vector3, type WebGLRenderer } from 'three'
import type { Actor } from '@/core/models/Actor'
import { AllowedCategories } from '@/core/models/types'
import type { UpdateContext } from '@/core/UpdateContext'
import type { DepthVolumeRegistry } from '@/core/services/DepthVolumeRegistry'
import { toThreeJSUnits, fromAstronomicalUnits } from '@/core/helpers/scaling'
import { asteroidBeltParameters, type AsteroidBeltParameters } from './AsteroidBeltParameters'
import { createBeltNoise, systemBeltDustFragment } from './SystemBeltDust'
import { SystemBeltPoints } from './SystemBeltPoints'
import { AsteroidRingSystem, type AsteroidRingConfig } from '@/core/renderables/DetailedRingStreamingSystem'
import { shapeModelStorage } from '@/core/renderables/DetailedRingStreamingSystem/archetypes/ShapeModelStorage'
import { deriveCascades, PIXEL_RAD, type CascadeSpec } from '@/core/renderables/DetailedRingStreamingSystem/cascadeScale'
import {
  buildBeltAngularProfile,
  buildBeltDensityProfile
} from '@/core/renderables/DetailedRingStreamingSystem/beltDensityProfile'
import { distanceToTorus, nextState, BeltLodState } from '@/core/renderables/DetailedRingStreamingSystem/beltDistance'
import { RingDustVolume } from '@/core/renderables/DetailedRingStreamingSystem/dust/RingDustVolume'
import { ringLightDirection } from '@/core/renderables/DetailedRingStreamingSystem/ringLightDirection'
import { BeltPointLayer } from '@/core/renderables/DetailedRingStreamingSystem/BeltPointLayer'
import {
  ASTEROID_PROFILES,
  asteroidProfileNameOf,
  type AsteroidProfileName
} from '@/core/renderables/DetailedRingStreamingSystem/AsteroidProfiles'
import { resolveLightTint } from '@/core/helpers/lightSource'
import type { AsteroidImpostorLibrary } from '@/core/renderables/DetailedRingStreamingSystem/impostors/AsteroidImpostorLibrary'
import type { RingImpostorRegistration } from '@/core/renderables/DetailedRingStreamingSystem/AsteroidRingSystem'

/** Средняя дистанция состояния Mid — до неё стример спит, а не создаётся заново (см. спеку §4) */
const MID_THRESHOLD_AU = 1

/**
 * Пояс астероидов масштаба системы (категория asteroidBelt, id 11).
 *
 * Три состояния по расстоянию камеры до ТОРА (см. distanceToTorus):
 *  - Near — стример (AsteroidRingSystem, три тира L0/Near/L1) создан и виден;
 *  - Mid  — стример спит (visible = false, сектора деактивирует его же
 *           updateView по isEffectivelyVisible), не уничтожается;
 *  - Far  — стример ещё не создан (пул ~14 МБ не аллоцируется до первого
 *           приближения).
 *
 * Пылевая лента охватывает весь тор. У глобального пояса точки продолжают
 * L1 в окрестности камеры, у троянских роёв они распределены по всему объёму.
 */
class AsteroidBelt extends Group {
  // Не "model": three.js уже объявляет это имя публичным на Object3D (см.
  // TitanThree/three-types.d.ts) — приватное поле того же имени ломает наследование
  private readonly actor: Actor
  private readonly params: AsteroidBeltParameters
  /** Один профиль на камни стримера и на дальний слой пыли — щели и сгущения совпадают */
  private readonly densityProfile: Float32Array
  /** Азимутальный профиль (дуги) — тоже один на все три слоя; null без дуг в данных */
  private readonly angularProfile: Float32Array | null
  private readonly depthVolumeRegistry: DepthVolumeRegistry | null

  private readonly innerRadiusTu: number
  private readonly outerRadiusTu: number
  private readonly halfThicknessTu: number
  private readonly nearThresholdTu: number
  private readonly midThresholdTu: number = fromAstronomicalUnits(MID_THRESHOLD_AU)
  /** Каскады классов размеров — считаются один раз, используются и порогом Near, и стримером */
  private readonly cascades: readonly CascadeSpec[]

  private lodState: BeltLodState = BeltLodState.Far
  private streamer: AsteroidRingSystem | null = null
  private frameContext: UpdateContext | null = null
  private readonly impostorRegistration: RingImpostorRegistration | null
  private disposed = false
  private readonly dustVolume: RingDustVolume | null
  private readonly dustNoise: Data3DTexture | null
  private readonly pointLayer: BeltPointLayer | SystemBeltPoints
  private readonly isSystemBelt: boolean

  private readonly _cameraLocal = new Vector3()
  private readonly _worldPos = new Vector3()
  private readonly _localLightDir = new Vector3()

  public constructor(
    model: Actor,
    depthVolumeRegistry: DepthVolumeRegistry | null = null,
    impostors: AsteroidImpostorLibrary | null = null,
    private readonly renderer?: WebGLRenderer
  ) {
    super()
    this.actor = model
    this.isSystemBelt = model.parent?.getAttribute('categoryId') === AllowedCategories.barycenter
    this.depthVolumeRegistry = depthVolumeRegistry
    this.params = asteroidBeltParameters(model)
    this.densityProfile = buildBeltDensityProfile(this.params.structure)
    this.angularProfile = buildBeltAngularProfile(this.params.structure)

    this.innerRadiusTu = toThreeJSUnits(this.params.innerRadiusKm)
    this.outerRadiusTu = toThreeJSUnits(this.params.outerRadiusKm)
    this.halfThicknessTu = toThreeJSUnits(this.params.thicknessKm) * 0.5

    this.cascades = deriveCascades({
      sizeRangeKm: this.params.sizeRangeKm,
      spacingKm: this.params.spacingKm,
      halfThicknessKm: this.params.thicknessKm * 0.5
    })
    // Для входа в Near и смены точек на билборды берём порог L1 крупнейших тел.
    // Младшие каскады стримера по-прежнему используют свои instanceMaxDistance.
    this.nearThresholdTu = toThreeJSUnits(this.cascades[this.cascades.length - 1].lodThresholdsKm.l1)

    this.dustNoise = this.isSystemBelt && this.params.dustEnabled && this.params.dustClumpStrength > 0
      ? createBeltNoise(this.params.seed)
      : null
    this.dustVolume = this.params.dustEnabled ? this.__createDustVolume() : null
    if (this.dustVolume) this.add(this.dustVolume)

    this.pointLayer = this.__createPointLayer()
    this.add(this.pointLayer)

    // Стример строится лениво, на первом подлёте; формы камней печём сейчас,
    // под экраном загрузки, а не в кадре подлёта (см. prewarmArchetypes)
    AsteroidRingSystem.prewarmArchetypes(this.actor, this.__streamerOverrides())
    this.impostorRegistration = impostors ? AsteroidRingSystem.registerImpostors(this.actor, this.__streamerOverrides(), impostors, false) : null

    this.name = 'AsteroidBelt'
  }

  private __createDustVolume(): RingDustVolume {
    const p = this.params
    // Доля полутолщины тора, а не абсолютные км — масштабно-инвариантно для пояса
    const dustScaleHeight = p.dustScaleHeightFraction * this.halfThicknessTu
    // Калибровка ПО ВЕРТИКАЛИ: ∫exp(−|y|/H)dy = 2H, так что толща сквозь слой
    // сверху в средней плоскости равна плотность·2H. Кольцевая калибровка на
    // просвет через ширину (десятки а.е.) делала бы ленту невидимой сверху
    const dustDensity = p.dustTauVertical / (2 * dustScaleHeight)

    const volume = new RingDustVolume({
      innerRadius: this.innerRadiusTu,
      outerRadius: this.outerRadiusTu,
      dustScaleHeight,
      dustDensity,
      dustColor: new Color(p.dustColor),
      // В общем шейдере эта степень почти убирает угловое гашение.
      // У системных поясов видимость сразу следует из длины пути через пыль.
      anglePower: 1e-6,
      // Ближнее гашение — доля толщины пояса, как у стримера (dustNearFadeFraction)
      nearFade: 0.25 * toThreeJSUnits(p.thicknessKm),
      maxSteps: 16,
      planetRadius: 0,
      model: this.actor,
      // Звезда в начале координат пояса: лепесток дымки — по точке марша
      lightAtOrigin: true,
      radialProfile: this.densityProfile,
      // Дуги — тот же азимутальный профиль, что у секторов стримера и точек
      angularProfile: this.angularProfile ?? undefined,
      // У системного пояса свой компактный 3D-шум. Общая таблица градиентов здесь не нужна.
      clumpStrength: this.isSystemBelt ? 0 : p.dustClumpStrength,
      clumpScale: toThreeJSUnits(p.dustClumpScaleKm),
      // На просвет к звезде дымка ярче и окрашена в colorForward.
      phaseG: p.dustPhaseG,
      phaseStrength: p.dustPhaseStrength,
      colorForward: new Color(p.dustColorForward),
      // Поглощение: звезда, гало и фон за дымкой гаснут по пропусканию e^(−τ·k);
      // 0 — прежняя аддитивная дымка
      extinction: p.dustExtinction,
      registry: this.depthVolumeRegistry ?? undefined
    })

    if (this.isSystemBelt) {
      const material = volume.dustMaterial
      material.fragmentShader = systemBeltDustFragment
      if (this.dustNoise) {
        material.defines.DUST_CLUMPS = '1'
        material.uniforms.uDustClumpStrength.value = p.dustClumpStrength
        material.uniforms.uBeltNoise = { value: this.dustNoise }
      }
      if (p.dustExtinction > 0) material.defines.BELT_EXTINCTION = '1'
    }
    return volume
  }

  private __createPointLayer(): BeltPointLayer | SystemBeltPoints {
    const p = this.params
    // Тот же выбор профиля породы, что у стримера (см. ASTEROID_PROFILES) — цвет точек совпадает с камнями
    const profileName: AsteroidProfileName = asteroidProfileNameOf(p.profile)

    const params = {
      innerR: this.innerRadiusTu,
      outerR: this.outerRadiusTu,
      halfThickness: this.halfThicknessTu,
      count: p.pointCount,
      seed: p.seed,
      profile: this.densityProfile,
      angularProfile: this.angularProfile ?? undefined,
      color: new Color(ASTEROID_PROFILES[profileName].baseColor),
      lightTint: resolveLightTint(this.actor),
      // Типичное тело крупнейшего класса на пороге L1 занимает примерно пиксель.
      pointScale: (toThreeJSUnits(this.cascades[this.cascades.length - 1].typicalSizeKm) / PIXEL_RAD) * p.pointScale,
      maxDistance: this.nearThresholdTu
    }
    if (!this.isSystemBelt) return new BeltPointLayer(params)
    return new SystemBeltPoints({
      ...params,
      iceFraction: p.iceFraction,
      iceColor: new Color(ASTEROID_PROFILES[p.iceProfile].baseColor)
    })
  }

  private __createStreamer(): AsteroidRingSystem {
    return new AsteroidRingSystem(this.actor, this.__streamerOverrides(), this.depthVolumeRegistry, shapeModelStorage, this.impostorRegistration, this.renderer)
  }

  /** Конфиг стримера поверх данных кольца — общий для прогрева и самой постройки */
  private __streamerOverrides(): Partial<AsteroidRingConfig> {
    const p = this.params

    const overrides: Partial<AsteroidRingConfig> = {
      innerRadiusKm: p.innerRadiusKm,
      outerRadiusKm: p.outerRadiusKm,
      thicknessKm: p.thicknessKm,
      planetRadiusKm: 0,
      frame: 'system',
      relativeOrigin: true,
      densityProfileSource: this.densityProfile,
      angularProfileSource: this.angularProfile ?? undefined,
      cascades: this.cascades as CascadeSpec[],
      // Габарит общий на пул: геометрия архетипа и масштаб карт деталей одни на
      // все каскады, класс задаётся окном minScale/maxScale (см. cascadeScale)
      asteroidSizeKm: p.sizeRangeKm[1],
      sizeExponent: p.sizeExponent,
      // Доля полутолщины тора, как у дальнего слоя пыли (__createDustVolume) — km для конфига кольца
      dustScaleHeightKm: p.dustScaleHeightFraction * (p.thicknessKm * 0.5),
      bleedFraction: { rocks: 0.01, dust: 0.03 },
      dustNearFadeFraction: 0.25,
      ringGapsFromTexture: false,
      planetshineStrength: 0,
      layerShadowStrength: 0,
      spinPeriodHours: p.spinPeriodHours,
      // Разреженный пояс: многие секторы 0 < weighted < 1 — без розыгрыша
      // теряли бы камень гарантированно (см. SectorGridConfig.stochasticCount)
      stochasticCount: true,
      profile: asteroidProfileNameOf(p.profile),
      // Ручки взгляда владельца (стартовые значения 1.35/0.8, тюнятся из данных):
      // cullFovScale расширяет конус отсечения — секторы вокруг кадра готовы
      // заранее, поворот камеры не встречает пустоту; fadeSeconds растягивает
      // проявление сектора — тело в 25 км не всплывает за 0.25 с.
      cullFovScale: p.cullFovScale,
      fadeSeconds: p.fadeSeconds
    }
    // Пыль уже посчитана дальним слоем — второй объём стримера был бы дублем
    if (this.dustVolume) overrides.dustEnabled = false
    // Воздушная перспектива на камнях без объёма: художественная ручка, при
    // толще ленты в сотые доли честная дымка внутри ничтожна. Цвет пыли и
    // выключенный угловой гейт — те же, что у объёма
    if (p.rockFogRangeKm > 0) {
      overrides.rockFog = { rangeKm: p.rockFogRangeKm, nearFadeFraction: 0.05 }
      overrides.dustColor = p.dustColor
      overrides.dustAnglePower = 1e-6
    }
    // Ледяная примесь (см. чанк AsteroidIce): доля 0 — опция не задаётся,
    // тексты программ прежние
    if (p.iceFraction > 0) {
      overrides.iceVariety = { fraction: p.iceFraction, profile: p.iceProfile }
    }

    return overrides
  }

  public updateObject(ctx: UpdateContext): void {
    this.frameContext = ctx
  }

  public updateView(camera: PerspectiveCamera): void {
    this.updateWorldMatrix(true, false)

    this._cameraLocal.copy(camera.getWorldPosition(this._worldPos))
    this.worldToLocal(this._cameraLocal)

    const distance = distanceToTorus(this._cameraLocal, this.innerRadiusTu, this.outerRadiusTu, this.halfThicknessTu)
    if (this.pointLayer instanceof SystemBeltPoints) this.pointLayer.setObserver(this._cameraLocal, distance)
    this.lodState = nextState(
      this.lodState,
      distance,
      { near: this.nearThresholdTu, mid: this.midThresholdTu },
      0.1
    )

    if (this.lodState === BeltLodState.Near && !this.streamer) {
      this.streamer = this.__createStreamer()
      // A lazily created child missed the simulation traversal of this frame.
      if (this.frameContext) this.streamer.updateObject(this.frameContext)
      this.add(this.streamer)
    }

    if (this.streamer) {
      this.streamer.visible = this.lodState === BeltLodState.Near
    }

    if (this.dustVolume) {
      // Звезда в нуле мира (см. resolveLightSource); пояс стоит там же, поэтому
      // направление на неё берётся от камеры — см. ringLightDirection
      this._localLightDir.set(0, 0, 0)
      this.worldToLocal(this._localLightDir)
      ringLightDirection(this._localLightDir, this._cameraLocal, this._localLightDir)
      this.dustVolume.updatePerFrame(this._cameraLocal, this._localLightDir)
    }
  }

  public dispose(): void {
    if (this.disposed) return
    this.disposed = true
    this.streamer?.dispose()
    this.impostorRegistration?.lease.release()
    this.dustVolume?.dispose()
    this.dustNoise?.dispose()
    this.pointLayer.dispose()
  }
}

export { AsteroidBelt }
