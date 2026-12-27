import {
  Color,
  Group,
  Matrix4,
  type BufferGeometry,
  type InstancedMesh,
  Object3D,
  PerspectiveCamera,
  RepeatWrapping,
  SRGBColorSpace,
  Vector3,
  type IUniform,
  type WebGLRenderer,
  type Texture
} from 'three'
import { degToRad, smoothstep } from 'three/src/math/MathUtils'
import { Actor } from '@/core/models/Actor'
import { bodyFigureOf, figureAxes, type BodyFigure } from '@/core/renderables/utils/bodyFigure'
import type { IRingRenderingObject, RingMoonlet } from '@/core/models/types'
import { toThreeJSUnits } from '@/core/helpers/scaling'
import { getJ2000SecondsFromJD } from '@/core/helpers/jd'
import { resourceStorage } from '@/core/services/ResourceStorage'
import { readRingAlphaProfile, readRingAlphaBins, readRingBandBins } from './RingAlphaReadback'
import { createDustRadialTexture } from './dust/DustRadialProfile'
import { createRingBandTexture } from './dust/RingBandTexture'
import { RadialDensityProfile } from './RadialDensityProfile'
import { resolveRingMoonlets, resolveRingshineStrength, ringGapsOf, applyRingGapsToBins, type RingGap } from './ringMoonlets'
import { AngularDensityProfile } from './AngularDensityProfile'
import { ringLightDirection } from './ringLightDirection'
import { SectorGrid, SectorGridConfig } from './SectorGrid'
import { AsteroidGenerator, GeneratorConfig } from './AsteroidGenerator'
import { prewarmCloseupLayout } from './AsteroidCloseupGeometry'
import { InstancePool, PoolLayerConfig, instancePoolCapacities } from './InstancePool'
import { AsteroidShadows } from './AsteroidShadows'
import { SectorManager, LODThresholds } from './SectorManager'
import { CascadeSet } from './CascadeSet'
import type { CascadeSpec } from './cascadeScale'
import { FloatingOrigin } from './FloatingOrigin'
import { assertLodInvariant } from './streamerScale'
import { RingDustVolume } from './dust/RingDustVolume'
import { installRingDustDebug } from './dust/RingDustDebug'
import type { DepthVolumeRegistry } from '@/core/services/DepthVolumeRegistry'
import {
  ASTEROID_PROFILES,
  asteroidDetailPaths,
  asteroidProfileNameOf,
  type AsteroidProfileName
} from '@/core/renderables/DetailedRingStreamingSystem/AsteroidProfiles'
import { UpdateContext } from '@/core/UpdateContext'
import { archetypeLayout, getArchetypeGeometries } from './archetypes/ArchetypeLibrary'
import type { ShapeModelStorage } from './archetypes/ShapeModelStorage'
import { shapeModelGeometry } from './archetypes/ShapeModelFormat'
import { createMoonletMesh } from './moonletMesh'
import { config as appConfig } from '@/core/framework/config'
import { resolveLightTint } from '@/core/helpers/lightSource'
import type { AsteroidImpostorLibrary } from './impostors/AsteroidImpostorLibrary'
import { AsteroidImpostorBinding } from './impostors/AsteroidImpostorBinding'
import { impostorSourceFingerprint } from './impostors/impostorSources'
import { instanceAttributeBytes } from './impostors/impostorBudget'
import { wrapAsteroidSpinTime } from './impostors/impostorPose'
import type { AsteroidSurfaceAverageValues, ImpostorLease, ImpostorSourceDescriptor } from './impostors/impostorTypes'

export interface RingImpostorRegistration {
  lease: ImpostorLease
  releaseOnDispose: boolean
  averages?: AsteroidSurfaceAverageValues
  pending?: Promise<void>
  appearanceFailed?: boolean
}

/**
 * Масштабная высота тумана на камнях (rockFog) в долях ТОЛЩИНЫ ленты.
 * Замкнутая форма взвешивает плотность exp(−|y|/H); при H = 8·толщина на
 * верхней кромке (|y| = толщина/2) множитель exp(−1/16) ≈ 0.94 — «63% на
 * rangeKm» держится по всей высоте ленты в пределах ~6%.
 */
const ROCK_FOG_SCALE_HEIGHT_FACTOR = 8

/**
 * Конфигурация системы астероидного кольца
 */
interface AsteroidRingConfig {
  /** Внутренний радиус кольца в реальных км */
  innerRadiusKm: number
  /** Внешний радиус кольца в реальных км */
  outerRadiusKm: number
  /** Толщина кольца в реальных км (вертикальный разброс) */
  thicknessKm: number
  /** Размер сектора в реальных км (определяет гранулярность сетки) */
  cellSizeKm: number
  /** Базовая плотность экземпляров на единицу площади (Three.js units²) */
  densityPerUnit: number
  /** ID кольца для генерации seed'ов (должен быть уникальным для каждого кольца) */
  ringId: number
  /** Габарит отдельного астероида в реальных км (масштаб запечённого архетипа) */
  asteroidSizeKm: number
  /** Минимальный масштаб экземпляра */
  minScale: number
  /** Максимальный масштаб экземпляра */
  maxScale: number
  /** Показатель степенного закона розыгрыша масштаба; не задан — генератор берёт 1 (прежнее квадратичное смещение к мелким) */
  sizeExponent?: number
  /** Макс. экземпляров для L0 (geometry) буфера */
  maxL0Instances: number
  /**
   * Макс. экземпляров для Near (ближний тир, повышенный detail) буфера.
   * Своя, независимая от maxL0Instances конфигурация — Near-стримы держат
   * меньшую совокупную ёмкость: ближний тир населяет только окрестность
   * камеры.
   */
  maxL0NearInstances: number
  /** Макс. экземпляров для L1 (billboard) буфера */
  maxL1Instances: number
  /** LOD-пороги в реальных км */
  lodThresholdsKm: {
    /**
     * Порог L0 geometry (до ЦЕНТРА сектора) в км. ИНВАРИАНТ: l0 больше, чем
     * l0NearExit плюс полудиагональ ячейки, иначе окно Near накрывает окно
     * Geometry целиком и тир недостижим — сектора ходят Billboard↔Near.
     */
    l0: number
    /** Порог L1 billboard (до центра сектора) в км */
    l1: number
    /**
     * Порог входа в ближний тир (Near) — расстояние до БЛИЖАЙШЕЙ ТОЧКИ сектора
     * в км, в отличие от l0/l1, которые считают до центра: порог такого порядка
     * меньше полудиагонали сектора, и по центру тир не активировался бы никогда.
     * Ближайшая точка = центр − boundingRadius. В TU конвертируется при setup.
     */
    l0Near: number
    /**
     * Порог выхода из ближнего тира, по той же метрике. Обязан быть больше
     * l0Near: зазор между порогами — гистерезис против осцилляций на границе,
     * заодно даёт Near осознанную «липкость». В TU конвертируется при setup.
     */
    l0NearExit: number
  }
  /** Включена ли пылевая дымка */
  dustEnabled: boolean
  /** Цвет дымки: число 0xRRGGBB или строка '#rrggbb' */
  dustColor: number | string
  /** Масштабная полутолщина пылевого слоя H в км */
  dustScaleHeightKm: number
  /** Оптическая толща луча через ширину кольца в средней плоскости. */
  dustTauGrazing: number
  /** Асимметрия и сила рассеяния на просвет, доля поглощения фона. */
  dustPhaseG: number
  dustPhaseStrength: number
  dustExtinction: number
  /** Дистанция полного проявления пыли в км (рамп ближней зоны) */
  dustNearFadeKm: number
  /**
   * Planetshine (см. чанк AsteroidBrdf): цвет отражённого света планеты-хозяина,
   * число 0xRRGGBB или строка '#rrggbb'. Дефолт — тёплый серый под каменистую
   * планету; газовые гиганты задают свой в данных кольца.
   */
  planetshineColor: number | string
  /** Сила planetshine; при 1.5 на середине кольца вклад до четверти альбедо */
  planetshineStrength: number
  /** Сила подсветки от листа кольца, данные кольца ringshineStrength, дефолт 1 */
  ringshineStrength: number
  /**
   * Сила самозатенения слоя кольца (чанк RingDust, ringLayerShadow): смесь
   * между единицей и физической экспонентой по толще слоя, худший случай
   * (1 − сила). 1 — физика: у Сатурна (α ≈ 1, солнце ≤ 27° над плоскостью)
   * камни в слое чёрные, потому что рендер показывает и глубокие камни, которых
   * в плотном слое не видно. 0.25 — мягкая сезонная зависимость без регрессии.
   */
  layerShadowStrength: number
  /** Сила тинта камней по цвету полос кольца 0..1 */
  bandTintStrength: number
  /** Крутизна гейта по углу обзора */
  dustAnglePower: number
  /** Бюджет шагов марша объёма */
  dustMaxSteps: number
  /** Детализация икосферы запекания архетипа: three даёт 20·(detail+1)² граней, 3 → 320 треугольников */
  asteroidShapeDetail: number
  /**
   * Детализация икосферы запекания архетипа для ближнего тира (Near) —
   * отдельная, более высокая ступень detail той же библиотеки архетипов
   * (тот же профиль/сид, см. getArchetypeGeometries). 7 → 1280 треугольников:
   * уровень 4 (500) показывал полигональный контур вблизи рядом с реальными
   * моделями (у них near-ярус 2000); инстансов в Near мало, цена копеечная.
   */
  asteroidShapeNearDetail: number
  /**
   * Размер библиотеки запечённых архетипов (K); драуколлов K+1 (K Geometry-стримов
   * + 1 billboard). Машинерия рендера — в модельный слой (IRingRenderingObject)
   * не выносится, тюнится только в коде.
   */
  archetypeCount: number
  /** Мин. амплитуда ОСТАТОЧНОЙ деформации (доля радиуса; декорреляция повторов
   *  архетипов, НЕ формообразование — силуэт несёт запечённый меш архетипа;
   *  min=max=0 → рябь выключена) */
  shapeAmpMin: number
  /** Макс. амплитуда остаточной деформации (доля радиуса). Каждый инстанс
   *  берёт своё значение из [min,max] по декоррелированному хешу позиции —
   *  декоррелирует визуальные повторы K одинаковых запечённых мешей */
  shapeAmpMax: number
  /** Частота шума остаточной ряби (декорреляция повторов архетипов) */
  shapeFreq: number
  /** Профиль облика астероидов (см. AsteroidProfiles). Задаёт цвет/блик/etc. */
  profile: AsteroidProfileName
  /**
   * Ледяная примесь (см. чанк AsteroidIce): доля тел 0..1 с ручками профиля
   * `profile` вместо базового; выбор детерминирован позицией и един для
   * всех тиров. Задаёт только пояс; у колец не задано — тексты программ
   * прежние.
   */
  iceVariety?: { fraction: number; profile: AsteroidProfileName }
  /**
   * Распределение камней и пыли следует альфе текстуры 2D-кольца (радиальный
   * профиль плотности + профиль пыли). Тот же радиальный маппинг, что у
   * RingShader → щели/субкольца 3D совпадают с 2D. false → равномерно.
   */
  ringGapsFromTexture: boolean
  /**
   * Мягкость кромок субколец: сигма размытия радиального профиля плотности в км.
   * Камни немного выходят за текстурное субкольцо (~2σ), кромка — градиент, а не
   * «астероидный забор». 0 — резкие кромки, как в текстуре.
   */
  ringGapBleedKm: number
  /**
   * Мягкость согласования ПЫЛИ с текстурой кольца: сигма размытия радиального
   * профиля пыли в км. Пыль диффузнее камней → дефолт шире, чем ringGapBleedKm.
   * Порог alphaTest к пыли не применяется: тусклые полосы текстуры — это и есть
   * пыль, они получают пропорционально тусклую дымку.
   */
  dustBleedKm: number
  /** Повторов текстуры на радиус камня (в Three.js units) — тексель-плотность PBR-микрослоя */
  detailRepeats: number
  /** Доля цвета текстуры против грейда процедурного профиля (0 — только профиль, 1 — только текстура) */
  detailSaturation: number
  /** Компенсация средней яркости диффуза (фотограмметрия темнее процедурного альбедо) */
  detailBrightness: number
  /** Сила нормал-карты микрослоя */
  detailNormalScale: number
  /** Влияние AO-канала из ARM-текстуры */
  detailAoInfluence: number
  /** Влияние rough-канала из ARM-текстуры */
  detailRoughInfluence: number
  /**
   * Относительные координаты камней: матрицы инстансов хранят позицию от центра
   * сектора, а смещение сектора от ПЛАВАЮЩЕГО НАЧАЛА (квантованного по ячейке
   * вокруг камеры, см. FloatingOrigin) едет атрибутом instanceOrigin. Нужно
   * поясу: на десятках а.е. абсолютная позиция в float32 теряет сотни
   * километров. Кольца оставляют false — прежний абсолютный путь без группы
   * начала и с нулевым атрибутом.
   */
  relativeOrigin: boolean
  /**
   * Радиус планеты-хозяина в км; если задан — заменяет чтение
   * model.parent.physicalObject.radius в __setup (пояс без родителя-планеты
   * передаёт 0: тень планеты и planetshine гасятся существующими проверками
   * `<= 0`). undefined — прежнее чтение родителя.
   */
  planetRadiusKm?: number
  /**
   * Плоскость системы отсчёта. 'equatorial' (дефолт) — сегодняшний поворот
   * rotateX(90°) в экваториальную плоскость планеты-хозяина. 'system' — без
   * поворота: орбитальная плоскость движка уже XZ Three с +Y вверх
   * (ASTRO_TO_THREE, src/core/libs/frames.ts), пояс без родителя лежит в ней
   * напрямую.
   */
  frame?: 'equatorial' | 'system'
  /**
   * Сигмы размытия кромок как доля ШИРИНЫ кольца (в единицах сцены) вместо
   * ringGapBleedKm/dustBleedKm — масштабно-инвариантно для пояса любого
   * радиуса. Считается один раз в __setup, см. bleedSigmaTu.
   */
  bleedFraction?: { rocks: number; dust: number }
  /** Ближнее гашение пыли как доля ТОЛЩИНЫ кольца (единицы сцены) вместо dustNearFadeKm */
  dustNearFadeFraction?: number
  /**
   * Туман на камнях БЕЗ объёма пыли (пояс: объём живёт у узла, а камням нужна
   * воздушная перспектива). rangeKm — дистанция, на которой туман набирает
   * 1 − e⁻¹ ≈ 63% в средней плоскости ленты (на кромке ≈ 0.94 от этого,
   * см. ROCK_FOG_SCALE_HEIGHT_FACTOR); nearFadeFraction — ближнее гашение
   * как доля этой дистанции. Не задан — без dustEnabled тумана на камнях нет.
   */
  rockFog?: { rangeKm: number; nearFadeFraction: number }
  /**
   * Готовый радиальный профиль плотности пояса (см. buildBeltDensityProfile) —
   * бины в долях ширины кольца [0, 1]. Если задан, RadialDensityProfile строится
   * из него сразу в __setup, БЕЗ текстуры кольца (ringGapsFromTexture для этого
   * пути не читается — у пояса нет 2D-текстуры кольца).
   */
  densityProfileSource?: Float32Array
  /**
   * Азимутальный профиль плотности пояса (дуги, см. buildBeltAngularProfile) —
   * бины по долям оборота [0, 1) от atan2(z, x). Взвешивает счёт камней
   * секторов (SectorGrid.setAngularProfile) и пыль объёма стримера. Кольца
   * его не задают — их путь не меняется.
   */
  angularProfileSource?: Float32Array
  /**
   * Высота вертикального слоя сетки секторов в км; не задана или ≥ толщины —
   * один слой на всю толщину (плоская сетка, прежний путь колец). Задана и
   * меньше толщины — объёмная сетка (несколько слоёв по Y), и генератор
   * обязан рисовать высоту камня ВНУТРИ своей ячейки (см. GeneratorConfig.volumetric
   * в __setup): порознь эти два флага размазали бы камни по всей толщине
   * вокруг центра каждой ячейки.
   */
  cellHeightKm?: number
  /**
   * Средний период вращения камней вокруг своей оси, часы; 0 (дефолт) — вращение
   * выключено (uSpinPeriod 0, GLSL-ветка не исполняется — прежний вид). Конверсия
   * в секунды симуляции (×3600) — на CPU при установке юниформа (см. __setup).
   * Время вращения идёт по ctx.epoch (см. updateObject), не по рендер-часам.
   */
  spinPeriodHours: number
  /**
   * Розыгрыш Бернулли для секторов с weighted < 0.5 (см. SectorGridConfig).
   * Дефолт false — кольца получают старый код побайтно; пояс задаёт true в
   * configOverrides (AsteroidBelt.__createStreamer): у него много секторов с
   * 0 < weighted < 1, и без розыгрыша они гарантированно теряли бы камень.
   */
  stochasticCount: boolean
  /**
   * Каскады классов размеров: по спецификации — своя сетка, генератор и доля
   * пула (см. __setup), общий пул и билборд-материал. Не задано — один каскад
   * из сегодняшних полей конфига (cellSizeKm/minScale/maxScale/lodThresholdsKm/
   * densityPerUnit) — путь колец, побайтно как раньше.
   */
  cascades?: CascadeSpec[]
  /**
   * Запас отсечения секторов вокруг видимого конуса: множитель fov камеры
   * отсечения (см. updateView) — секторы вокруг кадра населяются заранее, и
   * поворот камеры находит их уже готовыми вместо резкого появления за 0.25 с.
   * Цена — больше активных секторов, примерно пропорционально телесному углу
   * (кв. масштаба). Не задан или 1 — путь БЕЗ отдельной камеры отсечения:
   * матрица берётся из camera.projectionMatrix как раньше (кольца остаются
   * бит-в-бит — реальная камера сцены может нести настройки проекции, которых
   * у пересобранной камеры отсечения не будет).
   */
  cullFovScale?: number
  /** Длительность проявления сектора, секунды; не задана — 0.25 (прежнее поведение) */
  fadeSeconds?: number
}

/**
 * Конфигурация по умолчанию (рассчитана на кольцо типа Сатурна).
 */
const DEFAULT_CONFIG: Partial<AsteroidRingConfig> = {
  thicknessKm: 400,
  cellSizeKm: 2000,
  densityPerUnit: 500,
  asteroidSizeKm: 10,
  minScale: 0.3,
  maxScale: 1.6,
  maxL0Instances: 50000,
  maxL0NearInstances: 20000,
  maxL1Instances: 100000,
  lodThresholdsKm: {
    // l0 > l0NearExit + полудиагональ ячейки (3200 + ~1414) — см. инвариант
    // в докблоке типа: иначе тир Geometry недостижим
    l0: 6000,
    l1: 12000,
    l0Near: 2500,
    l0NearExit: 3200
  },
  dustEnabled: true,
  dustColor: 0x9b968c,
  dustScaleHeightKm: 200,
  dustTauGrazing: 0.52,
  dustPhaseG: 0.55,
  dustPhaseStrength: 0,
  dustExtinction: 0,
  dustNearFadeKm: 3000,
  planetshineColor: 0xb8ad9c,
  planetshineStrength: 1.5,
  ringshineStrength: 1,
  layerShadowStrength: 0.25,
  bandTintStrength: 1,
  dustAnglePower: 2,
  dustMaxSteps: 16,
  asteroidShapeDetail: 3,
  asteroidShapeNearDetail: 7,
  archetypeCount: 14,
  shapeAmpMin: 0.03,
  shapeAmpMax: 0.06,
  shapeFreq: 1.4,
  profile: 'stony',
  ringGapsFromTexture: true,
  ringGapBleedKm: 300,
  dustBleedKm: 600,
  detailRepeats: 2.0,
  detailSaturation: 0.35,
  detailBrightness: 1.6,
  detailNormalScale: 1.0,
  detailAoInfluence: 0.8,
  detailRoughInfluence: 0.7,
  relativeOrigin: false,
  spinPeriodHours: 0,
  stochasticCount: false
}

/**
 * AsteroidRingSystem — основной оркестратор системы визуализации астероидов в кольце.
 *
 * Добавляется как child к Ring mesh.
 *
 * Состоит из:
 * - SectorGrid: полярная сетка секторов
 * - CascadeSet: список SectorManager (lifecycle секторов, LOD-решения); кольцо — набор из одного
 * - InstancePool: GPU-буферы (L0 geometry + L1 billboard)
 * - AsteroidGenerator: детерминированная процедурная генерация
 */
class AsteroidRingSystem extends Group {
  public model: Actor

  /** Первый каскад — совместимость с путём колец (там он единственный) */
  declare private sectorGrid: SectorGrid
  declare private generator: AsteroidGenerator
  /** Сетки/генераторы ВСЕХ каскадов — density-профиль и debug-статистика идут по ним, не по первому */
  declare private cascadeGrids: SectorGrid[]
  declare private cascadeGenerators: AsteroidGenerator[]
  declare private pool: InstancePool
  declare private cascades: CascadeSet

  private readonly config: AsteroidRingConfig

  private dustVolume: RingDustVolume | null = null
  private removeDustDebug?: () => void

  /**
   * Плавающее начало и группа-носитель мешей пула: при relativeOrigin меши —
   * дети группы, её position держит начало (CPU, double через иерархию), а
   * атрибут instanceOrigin — смещение сектора от него. null — прежний путь
   * колец: меши прямые дети системы, начала нет.
   */
  private floatingOrigin: FloatingOrigin | null = null
  private originGroup: Group | null = null

  /** Реестр пасса пыли; null — объём в графе есть, но пасс его не рисует (тесты, автономные сцены) */
  private readonly dustRegistry: DepthVolumeRegistry | null

  /**
   * Хранилище реальных моделей форм; null — хвост библиотеки остаётся на
   * процедурных заглушках (тесты, автономные сцены). См. __requestShapeModels.
   */
  private readonly shapeModels: ShapeModelStorage | null

  // Reusable objects
  private readonly _localCamPos = new Vector3()
  private readonly planetFigure: BodyFigure | undefined
  private readonly _worldPos = new Vector3()
  private readonly _viewProjMatrix = new Matrix4()
  private readonly _lightWorldPos = new Vector3()
  private readonly _localLightDir = new Vector3()

  /**
   * Камера отсечения — используется ТОЛЬКО для построения расширенной
   * view-projection при cullFovScale (см. updateView); никогда не рендерит.
   */
  private readonly _cullCamera = new PerspectiveCamera()
  private preloadFraction = 1

  /** Флаг: система была деактивирована (parent invisible) */
  private wasDeactivated = false
  private frameDelta = 0

  // Троттлинг dev-предупреждения об исчерпании пула инстансов
  private lastPoolWarnAt = 0
  private lastPoolFailures = 0

  // Радиальный профиль плотности строится один раз, когда текстура кольца
  // догрузилась; до этого плотность равномерная
  private densityProfileReady = false
  private ringInnerTU = 0
  private ringOuterTU = 0

  /** Лунки кольца из данных (у пояса — пусто), см. ringMoonlets.ts и __buildMoonlets */
  private moonlets: RingMoonlet[] = []
  /** Щели лунок в юнитах сцены — для readback-профилей (камни, пыль, полосы) */
  private ringGapsTu: RingGap[] = []
  /** Меши лунок (по приходу модели), см. __buildMoonlets */
  private readonly moonletMeshes: InstancedMesh[] = []

  /**
   * Текстуры, созданные системой (полосы кольца и радиальный профиль пыли):
   * живут только в юниформах, а обход графа юниформы не трогает — их
   * освобождает dispose() системы
   */
  private bandTexture: Texture | null = null
  private dustRadialTexture: Texture | null = null

  /** Система разобрана: асинхронные приходы (модели форм, лунки) ничего не делают */
  private disposed = false
  private impostorBinding: AsteroidImpostorBinding | null = null
  private readonly shadows?: AsteroidShadows

  // После восстановления Three заново подписывается на dispose. Старые
  // буферы и карту глубины освобождаем, пока они принадлежат текущему
  // контексту. Базовые инстансы остаются у пула, Near восстановится из них.
  private readonly releaseCloseups = (): void => {
    this.pool.releaseCloseups()
    this.shadows?.dispose()
  }

  /** Сигмы размытия кромок (units сцены): из bleedFraction × ширина или из ringGapBleedKm/dustBleedKm — см. __setup */
  private bleedSigmaTu: { rocks: number; dust: number } = { rocks: 0, dust: 0 }

  public constructor(
    model: Actor,
    configOverrides: Partial<AsteroidRingConfig> = {},
    dustRegistry: DepthVolumeRegistry | null = null,
    shapeModels: ShapeModelStorage | null = null,
    private readonly impostorRegistration: RingImpostorRegistration | null = null,
    private readonly renderer?: WebGLRenderer
  ) {
    super()
    this.model = model
    this.dustRegistry = dustRegistry
    this.shapeModels = shapeModels

    // `IRenderingObject.data` — это `Record<string, unknown>`, форма утверждается локально
    const renderData = model.renderingObject?.getAttribute('data') as IRingRenderingObject | undefined
    this.config = AsteroidRingSystem.resolveConfig(model, configOverrides)
    if (this.config.frame !== 'system') this.planetFigure = bodyFigureOf(model.parent)
    this.moonlets = resolveRingMoonlets(renderData, model.getAttribute('name', '') as string)
    this.ringGapsTu = ringGapsOf(this.moonlets, toThreeJSUnits)

    this.__setup()
    if (renderer && renderer.capabilities?.maxTextureSize >= 1024) this.shadows = new AsteroidShadows(renderer, this.pool)
    renderer?.domElement?.addEventListener?.('webglcontextlost', this.releaseCloseups)
  }

  /**
   * Итоговый конфиг системы: DEFAULT_CONFIG < данные модели < configOverrides.
   * Вынесен из конструктора, чтобы прогрев (prewarmArchetypes) считал ключи
   * библиотеки архетипов из того же конфига, что и сама система.
   */
  public static resolveConfig(model: Actor, configOverrides: Partial<AsteroidRingConfig> = {}): AsteroidRingConfig {
    // `IRenderingObject.data` — это `Record<string, unknown>`, форма утверждается локально
    const renderData = model.renderingObject?.getAttribute('data') as IRingRenderingObject | undefined

    const config = {
      ...DEFAULT_CONFIG,
      innerRadiusKm: renderData?.innerRadius ?? 70000,
      outerRadiusKm: renderData?.outerRadius ?? 140000,
      ringId: model.getAttribute('id') ?? 1,
      ringshineStrength: resolveRingshineStrength(renderData, model.getAttribute('name', '') as string),
      // Пер-кольцевая плотность: базовая × множитель из модели (1 при отсутствии).
      // Явный override в configOverrides имеет приоритет (спред ниже).
      densityPerUnit: (DEFAULT_CONFIG.densityPerUnit ?? 500) * (renderData?.asteroidDensityScale ?? 1),
      ...AsteroidRingSystem.__modelVisualOverrides(renderData),
      ...configOverrides
    } as AsteroidRingConfig
    // У g = 1 фазовая функция вырождается при взгляде прямо на звезду.
    const bounded = (value: number, max: number, fallback = 0) =>
      Number.isFinite(value) ? Math.min(max, Math.max(0, value)) : fallback
    config.dustPhaseG = bounded(config.dustPhaseG, 0.95, 0.55)
    config.dustPhaseStrength = bounded(config.dustPhaseStrength, 1)
    config.dustExtinction = bounded(config.dustExtinction, 1)
    return config
  }

  /**
   * Запечь архетипы обоих ярусов (L0 и Near) в модульный кэш библиотеки, не
   * строя систему. Пояс строит стример лениво, на первом подлёте, и синхронный
   * бейк форм (десятки–сотни мс на профиль) приходился ровно на кадр подлёта.
   * Прогрев при сборке сцены переносит его под экран загрузки; стример затем
   * берёт те же геометрии из кэша — ключи из того же resolveConfig.
   */
  public static prewarmArchetypes(model: Actor, configOverrides: Partial<AsteroidRingConfig> = {}): void {
    const cfg = AsteroidRingSystem.resolveConfig(model, configOverrides)
    AsteroidRingSystem.__prepareArchetypes(cfg, toThreeJSUnits(cfg.asteroidSizeKm))
  }

  private static __prepareArchetypes(cfg: AsteroidRingConfig, asteroidSize: number) {
    // Библиотека запечённых архетипов-осколков. Сид каждого детерминирован
    // профилем и индексом → форма стабильна между сессиями и кольцами
    const l0Geometries = getArchetypeGeometries(cfg.profile, cfg.archetypeCount, cfg.asteroidShapeDetail, asteroidSize)
    // Та же библиотека (профиль/сид), повышенный detail — ближний тир
    const nearGeometries = getArchetypeGeometries(
      cfg.profile,
      cfg.archetypeCount,
      cfg.asteroidShapeNearDetail,
      asteroidSize
    )

    if (nearGeometries[0]) prewarmCloseupLayout(nearGeometries[0])
    return { l0Geometries, nearGeometries }
  }

  public static describeImpostors(model: Actor, overrides: Partial<AsteroidRingConfig> = {}): { source: ImpostorSourceDescriptor; instanceBytes: number } {
    const cfg = AsteroidRingSystem.resolveConfig(model, overrides)
    const { realModels } = archetypeLayout(cfg.profile, cfg.archetypeCount)
    return {
      source: { profile: cfg.profile, count: cfg.archetypeCount, detailL0: cfg.asteroidShapeDetail, detailNear: cfg.asteroidShapeNearDetail,
        realModels, sourceFingerprint: impostorSourceFingerprint(realModels), bakeVersion: appConfig('asteroidImpostor.bakeVersion') },
      instanceBytes: instanceAttributeBytes(instancePoolCapacities(
        cfg.maxL0Instances, cfg.maxL0NearInstances, cfg.maxL1Instances, cfg.archetypeCount, cfg.cascades ? cfg.profile : undefined
      ))
    }
  }

  private static detailMaps(profile: AsteroidProfileName) {
    const paths = asteroidDetailPaths(ASTEROID_PROFILES[profile])
    return {
      diff: resourceStorage.getTexture(paths.diffuse),
      nor: resourceStorage.getTexture(paths.normal),
      arm: resourceStorage.getTexture(paths.arm)
    }
  }

  public static registerImpostors(model: Actor, overrides: Partial<AsteroidRingConfig>, library: AsteroidImpostorLibrary,
    releaseOnDispose: boolean): RingImpostorRegistration {
    const { source, instanceBytes } = this.describeImpostors(model, overrides), cfg = this.resolveConfig(model, overrides)
    const registration: RingImpostorRegistration = { lease: library.acquire(source, instanceBytes), releaseOnDispose }
    if (!registration.lease.allowsAtlas()) return registration
    library.registerMaterialVariant(source, { ice: cfg.iceVariety !== undefined, cascade: cfg.cascades !== undefined, lightTint: resolveLightTint(model).active })
    const { diff, nor, arm } = this.detailMaps(cfg.profile)
    if (diff && arm && nor) {
      registration.pending = registration.lease.prepareSurfaceAverages(diff, arm).then(averages => {
        registration.averages = averages
      }, () => { registration.appearanceFailed = true }).finally(() => { registration.pending = undefined })
    }
    return registration
  }

  /**
   * Визуальные ручки из модельного слоя (IRingRenderingObject.data) — только
   * ЗАДАННЫЕ поля, отсутствующие не затирают дефолты. Приоритет:
   * DEFAULT_CONFIG < данные модели < configOverrides (код). Машинерия
   * (LOD/пулы/сетка) через модель не настраивается — тюнится в коде.
   */
  private static __modelVisualOverrides(data: Partial<IRingRenderingObject> | undefined): Partial<AsteroidRingConfig> {
    if (!data) return {}

    const overrides: Partial<AsteroidRingConfig> = {}
    if (data.thicknessKm !== undefined) overrides.thicknessKm = data.thicknessKm
    if (data.asteroidSizeKm !== undefined) overrides.asteroidSizeKm = data.asteroidSizeKm
    if (data.ringGapBleedKm !== undefined) overrides.ringGapBleedKm = data.ringGapBleedKm
    if (data.dustBleedKm !== undefined) overrides.dustBleedKm = data.dustBleedKm
    if (data.dustEnabled !== undefined) overrides.dustEnabled = data.dustEnabled
    if (data.dustColor !== undefined) overrides.dustColor = data.dustColor
    if (data.dustTauGrazing !== undefined) overrides.dustTauGrazing = data.dustTauGrazing
    if (data.dustPhaseG !== undefined) overrides.dustPhaseG = data.dustPhaseG
    if (data.dustPhaseStrength !== undefined) overrides.dustPhaseStrength = data.dustPhaseStrength
    if (data.dustExtinction !== undefined) overrides.dustExtinction = data.dustExtinction
    if (data.dustScaleHeightKm !== undefined) overrides.dustScaleHeightKm = data.dustScaleHeightKm
    if (data.planetshineColor !== undefined) overrides.planetshineColor = data.planetshineColor
    if (data.planetshineStrength !== undefined) overrides.planetshineStrength = data.planetshineStrength
    if (data.layerShadowStrength !== undefined) overrides.layerShadowStrength = data.layerShadowStrength
    if (data.bandTintStrength !== undefined) overrides.bandTintStrength = data.bandTintStrength
    if (data.spinPeriodHours !== undefined) overrides.spinPeriodHours = data.spinPeriodHours
    // Имя профиля приходит строкой из JSON — неизвестное тихо становится
    // 'stony' (asteroidProfileNameOf), чтобы опечатка в редакторе данных не
    // роняла рендер; отсутствующее поле оставляет прежний дефолт нетронутым
    if (data.profile !== undefined) {
      overrides.profile = asteroidProfileNameOf(data.profile)
    }

    return overrides
  }

  /**
   * Единственный каскад из сегодняшних полей конфига — путь колец без набора
   * каскадов (cfg.cascades не задан). Сетка/генератор/пороги строятся из этой
   * спецификации побайтно так же, как раньше строились напрямую из cfg.
   */
  private static __singleCascadeSpec(cfg: AsteroidRingConfig): CascadeSpec {
    return {
      sizeRangeKm: [cfg.asteroidSizeKm, cfg.asteroidSizeKm],
      typicalSizeKm: cfg.asteroidSizeKm,
      populationRadiusKm: cfg.lodThresholdsKm.l1,
      spacingKm: 0,
      cellSizeKm: cfg.cellSizeKm,
      cellHeightKm: cfg.cellSizeKm,
      lodThresholdsKm: cfg.lodThresholdsKm,
      densityPerUnit: cfg.densityPerUnit,
      instanceDemand: 0,
      minScale: cfg.minScale,
      maxScale: cfg.maxScale
    }
  }

  public __setup(): void {
    const cfg = this.config
    const specs = cfg.cascades ?? [AsteroidRingSystem.__singleCascadeSpec(cfg)]
    // Проверяем все каскады до создания пула и запросов моделей. Если конструктор
    // прервётся, у отложенных запросов не будет владельца для вызова dispose.
    if (!specs.length) throw new RangeError('AsteroidRingSystem requires at least one cascade')
    for (const spec of specs) assertLodInvariant(spec.cellSizeKm, spec.lodThresholdsKm)

    const largest = specs[specs.length - 1]
    const thickness = toThreeJSUnits(cfg.thicknessKm)
    const asteroidSize = toThreeJSUnits(cfg.asteroidSizeKm)
    this.__setupBoundsAndOrigin(largest)
    const radial = cfg.densityProfileSource && new RadialDensityProfile(cfg.densityProfileSource, this.ringInnerTU, this.ringOuterTU)
    const angular = cfg.angularProfileSource && new AngularDensityProfile(cfg.angularProfileSource)

    this.__setupPool(asteroidSize)
    this.__applySurfaceProfile(asteroidSize, largest)
    this.__setupCascades(specs, thickness)
    this.__applyDensityProfiles(radial, angular)
    this.__setupDust(thickness)
    this.__setupRingLayer(thickness)

    // --- Поворот в экваториальную плоскость планеты ---
    // 'system' (пояс без родителя): орбитальная плоскость движка уже XZ,
    // поворот не нужен (см. докблок AsteroidRingConfig.frame)
    if ((cfg.frame ?? 'equatorial') === 'equatorial') {
      this.rotateX(degToRad(90))
    }
    if (this.impostorRegistration) this.__bindImpostors(this.impostorRegistration, asteroidSize)
    this.name = 'AsteroidRingSystem'
  }

  private __setupBoundsAndOrigin(largest: CascadeSpec): void {
    const cfg = this.config
    const innerRadius = toThreeJSUnits(cfg.innerRadiusKm)
    const outerRadius = toThreeJSUnits(cfg.outerRadiusKm)
    this.ringInnerTU = innerRadius
    this.ringOuterTU = outerRadius

    // Сигмы размытия кромок: доля ширины кольца (масштабно-инвариантно для
    // пояса) при bleedFraction, иначе прежний путь — км из конфига
    this.bleedSigmaTu =
      cfg.bleedFraction !== undefined
        ? {
            rocks: cfg.bleedFraction.rocks * (outerRadius - innerRadius),
            dust: cfg.bleedFraction.dust * (outerRadius - innerRadius)
          }
        : { rocks: toThreeJSUnits(cfg.ringGapBleedKm), dust: toThreeJSUnits(cfg.dustBleedKm) }

    // --- Плавающее начало (только пояс) ---
    // Ячейка начала — ячейка САМОГО КРУПНОГО каскада (largest):
    // офсеты камня от начала ограничены радиусом заселения этого же каскада
    // (самым большим), поэтому его ячейка одинаково безопасна для float32, что
    // и мелкая, но крупнее на порядки — переезд на порядки реже. Путь колец
    // (единственный каскад, см. __singleCascadeSpec) даёт то же самое
    // cfg.cellSizeKm — число не меняется.
    const originCellSize = toThreeJSUnits(largest.cellSizeKm)
    this.floatingOrigin = cfg.relativeOrigin ? new FloatingOrigin(originCellSize) : null
    this.originGroup = cfg.relativeOrigin ? new Group() : null
    if (this.originGroup) {
      this.originGroup.name = 'AsteroidOriginGroup'
      this.add(this.originGroup)
    }
  }

  private __setupPool(asteroidSize: number): void {
    const cfg = this.config
    const l0PoolConfig: PoolLayerConfig = { maxInstances: cfg.maxL0Instances }
    const nearPoolConfig: PoolLayerConfig = {
      maxInstances: cfg.maxL0NearInstances,
      closeupRadius: asteroidSize,
      profile: cfg.cascades ? cfg.profile : undefined
    }
    const l1PoolConfig: PoolLayerConfig = { maxInstances: cfg.maxL1Instances }
    const { l0Geometries, nearGeometries } = AsteroidRingSystem.__prepareArchetypes(cfg, asteroidSize)

    this.pool = new InstancePool(
      l0PoolConfig,
      nearPoolConfig,
      l1PoolConfig,
      l0Geometries,
      nearGeometries,
      asteroidSize * 2.5,
      this.model,
      cfg.cascades !== undefined,
      cfg.iceVariety !== undefined,
      this.impostorRegistration?.lease.allowsAtlas() ?? false
    )

    // Добавить рендер-объекты (L0 + L1). С плавающим началом они дети группы
    // начала — её position вносит начало в modelViewMatrix на CPU, в double.
    const renderParent: Group = this.originGroup ?? this
    for (const obj of this.pool.getRenderObjects()) {
      renderParent.add(obj)
    }

    // Деформация силуэта — только L0 (у billboard-материала этих юниформ нет)
    const l0ShapeMaterial = this.pool.geometryMaterial
    l0ShapeMaterial.uniforms.uShapeAmpMin.value = cfg.shapeAmpMin
    l0ShapeMaterial.uniforms.uShapeAmpMax.value = cfg.shapeAmpMax
    l0ShapeMaterial.uniforms.uShapeFreq.value = cfg.shapeFreq
    // Часы данных → секунды симуляции (единицы uSpinTime, см. updateObject); 0 остаётся 0
    l0ShapeMaterial.uniforms.uSpinPeriod.value = cfg.spinPeriodHours * 3600

    // Реальные модели форм в хвост библиотеки — асинхронно, поверх заглушек
    if (!this.impostorRegistration) this.__requestShapeModels(asteroidSize)
    this.__buildMoonlets(nearGeometries[0], asteroidSize)
  }

  private __applySurfaceProfile(asteroidSize: number, largest: CascadeSpec): void {
    const cfg = this.config
    const l0ShapeMaterial = this.pool.geometryMaterial
    // Макро-облик — профиль, тоже только L0
    const profile = ASTEROID_PROFILES[cfg.profile]
    l0ShapeMaterial.uniforms.uRockColor.value.set(profile.baseColor)
    l0ShapeMaterial.uniforms.uRockComposition.value.set(
      Number(cfg.profile === 'icy'), Number(cfg.profile === 'carbonaceous'), Number(cfg.profile === 'metallic')
    )
    l0ShapeMaterial.uniforms.uColorJitter.value = profile.colorJitter
    l0ShapeMaterial.uniforms.uTintStrength.value = profile.tintStrength
    l0ShapeMaterial.uniforms.uMariaStrength.value = profile.mariaStrength
    l0ShapeMaterial.uniforms.uSurfaceAmbient.value = profile.surfaceAmbient
    l0ShapeMaterial.uniforms.uSpecularStrength.value = profile.specularStrength
    l0ShapeMaterial.uniforms.uSpecularPower.value = profile.specularPower
    l0ShapeMaterial.uniforms.uSpecularTint.value = profile.specularTint
    l0ShapeMaterial.uniforms.uFreshnessBrighten.value = profile.freshnessBrighten
    l0ShapeMaterial.uniforms.uCavityShade.value = profile.cavityShade

    // Модель освещения (чанк AsteroidBrdf) — одна на L0 и L1, иначе виден шов
    // при смене тира: диффуз реголита из профиля, planetshine из данных кольца.
    // Билборд берёт и базовый цвет породы — прежде оставался дефолт материала
    const billboardMaterial = this.pool.billboardMaterial
    billboardMaterial.uniforms.uColor.value.set(profile.baseColor)
    billboardMaterial.uniforms.uColorJitter.value = profile.colorJitter
    for (const uniforms of [l0ShapeMaterial.uniforms, billboardMaterial.uniforms]) {
      uniforms.uLunarMix.value = profile.lunarMix
      uniforms.uOppositionSurge.value = profile.oppositionSurge
      uniforms.uPlanetshineColor.value.set(cfg.planetshineColor)
      uniforms.uPlanetshineStrength.value = cfg.planetshineStrength
      uniforms.uRingshineStrength.value = cfg.ringshineStrength
    }

    // Ледяная примесь: ручки ледяного профиля в оба материала, доля — гейт
    // (без опции остаётся 0 и юниформы нейтральны). Цвет и реголитная модель
    // — в оба тира (см. правило выше), блик и амбиент — только L0; детальные
    // карты у льда остаются базовыми
    if (cfg.iceVariety) {
      const ice = ASTEROID_PROFILES[cfg.iceVariety.profile]
      l0ShapeMaterial.uniforms.uIceSpecularStrength.value = ice.specularStrength
      l0ShapeMaterial.uniforms.uIceSpecularPower.value = ice.specularPower
      l0ShapeMaterial.uniforms.uIceSpecularTint.value = ice.specularTint
      l0ShapeMaterial.uniforms.uIceSurfaceAmbient.value = ice.surfaceAmbient
      for (const uniforms of [l0ShapeMaterial.uniforms, billboardMaterial.uniforms]) {
        uniforms.uIceFraction.value = cfg.iceVariety.fraction
        uniforms.uIceRockColor.value.set(ice.baseColor)
        uniforms.uIceLunarMix.value = ice.lunarMix
      }
    }

    // PBR-микрослой (фотограмметрические текстуры) — поверх макро-профиля
    this.__applyDetailMaps(asteroidSize)

    // Один billboard-материал на все каскады, дальность берём у самого крупного.
    billboardMaterial.uniforms.uMaxDistance.value = toThreeJSUnits(largest.lodThresholdsKm.l1)
  }

  private __setupCascades(specs: readonly CascadeSpec[], thickness: number): void {
    const cfg = this.config
    const innerRadius = this.ringInnerTU
    const outerRadius = this.ringOuterTU
    // --- Каскады: сетка + генератор + менеджер на класс размеров, общий пул ---
    // 32 на каскад: при 524 ячейках/каскад прежний бюджет 4 заселял бы поле
    // сотнями кадров; путь колец бюджет не трогает (дефолт SectorManager — 4)
    const activationBudget = cfg.cascades ? 32 : 4
    // Доля пула на каскад; без набора каскадов (cfg.cascades не задан) — Infinity, путь колец не меняется
    // Доля считается от ВСЕГО пула, а не от буфера билбордов: счётчик занятых у
    // каскада учитывает экземпляры любого тира. Ёмкости берём у пула — после
    // раскладки по архетипам они больше заявленных в конфиге. Свои пределы
    // каждый буфер держит сам: переполнение тира даёт отказ выделения.
    const pressure = this.pool.getPressureInfo()
    const poolCapacity = pressure.l0.capacity + pressure.near.capacity + pressure.l1.capacity
    const capacityShare = cfg.cascades ? Math.floor(poolCapacity / specs.length) : Infinity
    const grids: SectorGrid[] = []
    const generators: AsteroidGenerator[] = []
    const managers = specs.map((spec, index) => {

      const gridConfig: SectorGridConfig = {
        innerRadius,
        outerRadius,
        cellSize: toThreeJSUnits(spec.cellSizeKm),
        // Множитель разводит сиды секторов между каскадами; у одиночного
        // каскада (кольцо) индекс всегда 0 — сид не меняется
        ringId: cfg.cascades ? cfg.ringId * 16 + index : cfg.ringId,
        densityPerUnit: spec.densityPerUnit,
        stochasticCount: cfg.stochasticCount,
        heightExtent: thickness,
        // Каскады берут высоту ячейки из своей спецификации; путь колец —
        // прежнее поведение из cfg.cellHeightKm (не задан — плоская сетка)
        cellHeight: cfg.cascades
          ? toThreeJSUnits(spec.cellHeightKm)
          : cfg.cellHeightKm !== undefined
            ? toThreeJSUnits(cfg.cellHeightKm)
            : undefined
      }
      const grid = new SectorGrid(gridConfig)
      grids.push(grid)

      const genConfig: GeneratorConfig = {
        thickness,
        minScale: spec.minScale,
        maxScale: spec.maxScale,
        sizeExponent: cfg.sizeExponent,
        // Раскладка по архетипам с учётом размера камня (см. AsteroidGenerator.pickArchetype)
        profile: cfg.profile,
        relativeToSector: cfg.relativeOrigin,
        // Объёмность одна на сетку и генератор своего каскада: врозь они дают
        // камни, размазанные по всей толщине вокруг центра ячейки
        volumetric: grid.volumetric
      }
      const generator = new AsteroidGenerator(genConfig)
      generators.push(generator)

      const thresholds: LODThresholds = {
        l0MaxDistance: toThreeJSUnits(spec.lodThresholdsKm.l0),
        l1MaxDistance: toThreeJSUnits(spec.lodThresholdsKm.l1),
        nearEnterDistance: toThreeJSUnits(spec.lodThresholdsKm.l0Near),
        nearExitDistance: toThreeJSUnits(spec.lodThresholdsKm.l0NearExit)
      }

      return new SectorManager(
        grid,
        generator,
        this.pool,
        thresholds,
        this.floatingOrigin?.origin ?? null,
        capacityShare,
        activationBudget,
        cfg.fadeSeconds
      )
    })

    this.sectorGrid = grids[0]
    this.generator = generators[0]
    this.cascadeGrids = grids
    this.cascadeGenerators = generators
    // Выступающие за границу ячейки камни и их билборды сохраняют запас.
    const offscreenMargins = cfg.cascades && (cfg.cullFovScale ?? 1) > 1
      ? specs.map(spec => toThreeJSUnits(spec.sizeRangeKm[1]) * 2.5)
      : undefined
    this.cascades = new CascadeSet(managers, offscreenMargins)
    const l0ShapeMaterial = this.pool.geometryMaterial
    l0ShapeMaterial.uniforms.uLodVolumetric.value = grids[0].volumetric ? 1 : 0
    l0ShapeMaterial.uniforms.uDetailStartFraction.value = appConfig('asteroidImpostor.detailStartFraction')
  }

  private __applyDensityProfiles(radial?: RadialDensityProfile, angular?: AngularDensityProfile): void {
    // Общий профиль для всех каскадов сохраняет щели и сгущения между классами размеров.
    if (radial) {
      for (const grid of this.cascadeGrids) grid.setDensityProfile(radial)
      for (const gen of this.cascadeGenerators) gen.setDensityProfile(radial)
      this.densityProfileReady = true
    }

    // Угол внутри сектора равномерен. Дуги влияют только на плотность секторов.
    if (angular) {
      for (const grid of this.cascadeGrids) grid.setAngularProfile(angular)
    }
  }

  private __setupDust(thickness: number): void {
    const cfg = this.config
    const innerRadius = this.ringInnerTU
    const outerRadius = this.ringOuterTU
    // --- Тень планеты (умбра) — общая для камней/пыли/2D-кольца ---
    // Радиус планеты в ring-local (начало ring-local = центр планеты, тот же
    // источник, что у RingShader). Прокидываем в материалы камней НЕЗАВИСИМО от
    // пыли: тень камней (ringDustPlanetShadow) не должна отключаться вместе с
    // дымкой. 0 при отсутствии планеты → тень выключена. Пояс без родителя
    // передаёт planetRadiusKm явно (обычно 0); кольца читают родителя как раньше.
    const planetRadiusKm = cfg.planetRadiusKm ?? (this.model.parent?.physicalObject?.getAttribute('radius', 0) ?? 0)
    const planetRadius = toThreeJSUnits(planetRadiusKm)
    const l0Mat = this.pool.geometryMaterial
    for (const uniforms of [l0Mat.uniforms, this.pool.billboardMaterial.uniforms]) {
      uniforms.uDustPlanetRadius.value = planetRadius
    }

    // --- RingDustVolume (пылевая дымка) ---
    if (cfg.dustEnabled) {
      const dustScaleHeight = toThreeJSUnits(cfg.dustScaleHeightKm)
      // Калибровка спеки: tau грейзинг-луча через всё кольцо в средней плоскости = dustTauGrazing
      const dustDensity = cfg.dustTauGrazing / (outerRadius - innerRadius)
      const dustNearFade =
        cfg.dustNearFadeFraction !== undefined ? cfg.dustNearFadeFraction * thickness : toThreeJSUnits(cfg.dustNearFadeKm)

      this.dustVolume = new RingDustVolume({
        innerRadius,
        outerRadius,
        dustScaleHeight,
        dustDensity,
        dustColor: new Color(cfg.dustColor),
        phaseG: cfg.dustPhaseG,
        phaseStrength: cfg.dustPhaseStrength,
        extinction: cfg.dustExtinction,
        anglePower: cfg.dustAnglePower,
        nearFade: dustNearFade,
        maxSteps: cfg.dustMaxSteps,
        planetRadius,
        model: this.model,
        // Дуги пояса (у колец не задано — программа прежняя)
        angularProfile: cfg.angularProfileSource,
        registry: this.dustRegistry ?? undefined
      })
      this.add(this.dustVolume)

      // Камера одна для объёма, геометрии и импосторов. Общий вес применяется
      // после интегрирования, чтобы даже оптически плотная полоса уходила плавно.
      const viewWeight = this.dustVolume.dustMaterial.uniforms.uDustViewWeight
      l0Mat.uniforms.uDustViewWeight = viewWeight
      this.pool.billboardMaterial.uniforms.uDustViewWeight = viewWeight

      // DepthVolumePass интегрирует дымку до глубины камня. Второй слой на
      // самом камне удвоил бы гашение и добавил бы свет с другой фазой.
      // Без реестра объём не рисуется, оставляем аналитический туман.
      const volumeOnly = this.dustRegistry !== null && (cfg.dustPhaseStrength > 0 || cfg.dustExtinction > 0)
      this.pool.billboardMaterial.uniforms.uDustDepthCoverage.value = volumeOnly
      this.__applyDustStaticUniforms(
        dustScaleHeight,
        volumeOnly ? 0 : dustDensity,
        dustNearFade,
        innerRadius,
        outerRadius,
        planetRadius
      )

      // Диагностический хендл (dev-only)
      if (import.meta.env.DEV) {
        const rockUniforms = volumeOnly ? [] : [l0Mat.uniforms, this.pool.billboardMaterial.uniforms]
        this.removeDustDebug = installRingDustDebug({
          volume: this.dustVolume,
          rockUniforms: rockUniforms.map(({ uDustDensity, uDustScaleHeight, uDustNearFade, uDustAnglePower }) => ({
            uDustDensity, uDustScaleHeight, uDustNearFade, uDustAnglePower
          }))
        })
      }
    } else if (cfg.rockFog) {
      // Туман на камнях без объёма пыли: тот же закрытый вид тумана
      // (ringDustApplyFog), но объём не создаём — у пояса он свой на узле.
      // scaleHeight = 8·толщина: на кромке ленты вертикальный множитель
      // exp(−1/16) ≈ 0.94, туман работает практически только по дистанции.
      const rockFogRange = toThreeJSUnits(cfg.rockFog.rangeKm)
      const rockFogDensity = 1 / rockFogRange
      const rockFogNearFade = cfg.rockFog.nearFadeFraction * rockFogRange
      this.__applyDustStaticUniforms(
        thickness * ROCK_FOG_SCALE_HEIGHT_FACTOR,
        rockFogDensity,
        rockFogNearFade,
        innerRadius,
        outerRadius,
        planetRadius
      )
    }
  }

  private __setupRingLayer(thickness: number): void {
    const cfg = this.config
    // --- Слой кольца (чанк RingDust): полутолщина слоя для самозатенения и
    // ручки из данных кольца — во все три материала. Текстура полос приходит
    // позже, когда догрузится текстура кольца (см. __applyRingBandProfile)
    for (const uniforms of this.__ringDustUniformSets()) {
      uniforms.uLayerHalfThickness.value = thickness * 0.5
      uniforms.uLayerShadowStrength.value = cfg.layerShadowStrength
      uniforms.uBandTintStrength.value = cfg.bandTintStrength
    }

    // --- Пыль процедурного профиля пояса — тем же путём, что и профиль текстуры
    // (см. __applyDustRadialBins), теперь когда пул и объём дымки уже собраны
    if (cfg.densityProfileSource) {
      this.__applyDustRadialBins(cfg.densityProfileSource)
    }
  }

  private __bindImpostors(registration: RingImpostorRegistration, asteroidSize: number): void {
    this.impostorBinding = new AsteroidImpostorBinding(registration.lease, this.pool, asteroidSize)
    const applyAverages = (): void => {
      if (this.disposed) return
      if (registration.averages) {
        this.pool.geometryMaterial.uniforms.uDetailAverageDiffuse.value.copy(registration.averages.diffuse)
        this.pool.geometryMaterial.uniforms.uDetailAverageArm.value.copy(registration.averages.arm)
      }
      this.impostorBinding?.setAppearanceReady(!registration.appearanceFailed && !registration.pending)
    }
    applyAverages()
    if (registration.pending) void registration.pending.then(applyAverages)
  }

  /**
   * Привязать PBR-микрослой (см. чанк TriplanarDetail). Текстуры — required-
   * ресурсы (загружены до engine.start); нет любой из трёх → слой тихо
   * выключен (uDetailMapsEnabled 0), камни рендерятся прежним процедурным путём.
   */
  private __applyDetailMaps(asteroidSize: number): void {
    const { diff, nor, arm } = AsteroidRingSystem.detailMaps(this.config.profile)
    if (!diff || !nor || !arm) return

    // Текстуры уже залиты на GPU (initTexture при прелоаде) — с Repeat из данных
    // ресурса (resources.ts). Смена wrap после заливки требует needsUpdate, а
    // это полная перезаливка трёх 2K-текстур с мипами в кадре подлёта —
    // поэтому только если данные Repeat не задали: без него трипланар
    // получил бы ClampToEdge
    for (const map of [diff, nor, arm]) {
      if (map.wrapS === RepeatWrapping && map.wrapT === RepeatWrapping) continue

      map.wrapS = map.wrapT = RepeatWrapping
      map.needsUpdate = true
    }

    const cfg = this.config
    const l0Material = this.pool.geometryMaterial
    const u = l0Material.uniforms
    u.uRockDiffMap.value = diff
    u.uRockNorMap.value = nor
    u.uRockArmMap.value = arm
    u.uDetailMapsEnabled.value = 1
    // Тексель-плотность: cfg.detailRepeats повторов тайла на радиус камня
    u.uDetailScale.value = cfg.detailRepeats / asteroidSize
    u.uDetailSaturation.value = cfg.detailSaturation
    u.uDetailBrightness.value = cfg.detailBrightness
    u.uDetailNormalScale.value = cfg.detailNormalScale
    u.uDetailAoInfluence.value = cfg.detailAoInfluence
    u.uDetailRoughInfluence.value = cfg.detailRoughInfluence
  }

  /**
   * Вызывается каждый кадр из render loop.
   */
  public updateObject(ctx: UpdateContext): void {
    this.frameDelta = ctx.delta

    // uSpinTime — время СИМУЛЯЦИИ, не рендер-часы: ускорение времени и паузы
    // обязаны вращать камни так же, как меридиан планет (см.
    // OrientationModel.getMeridianAngleByEpoch). ctx.epoch — юлианские дни;
    // переводим в секунды от J2000 и сворачиваем в double по кратному
    // 12·uSpinPeriod (тот же приём, что BlackHoleImpostor.updateObject) — на
    // этой волне любой per-instance хеш (m/12, см. шейдер) даёт целое число
    // оборотов, свёртка не рвёт фазу. period <= 0 — вращение выключено гейтом
    // в шейдере, время не считаем (деление на 0 не нужно).
    const spinPeriod = this.pool.geometryMaterial.uniforms.uSpinPeriod.value
    if (spinPeriod > 0) {
      const simSeconds = getJ2000SecondsFromJD(ctx.epoch)
      this.pool.geometryMaterial.uniforms.uSpinTime.value = wrapAsteroidSpinTime(simSeconds, spinPeriod)
    }
  }

  /** Camera-dependent work runs after follow/collision and world transforms. */
  public updateView(camera: PerspectiveCamera): void {
    // Include the streamer's own visibility (the belt toggles it directly).
    if (!this.isEffectivelyVisible()) {
      if (!this.wasDeactivated) {
        this.cascades.deactivateAll()
        this.releaseCloseups()
        this.pool.commitUpdates()
        this.wasDeactivated = true
        this.preloadFraction = 1
      }
      return
    }

    if (this.wasDeactivated) {
      this.wasDeactivated = false
    }

    // Профиль плотности строится, когда текстура кольца догрузилась;
    // до того — дешёвая проверка флага
    this.__tryBuildDensityProfile()

    // Позиция камеры в local space системы
    this._localCamPos.copy(camera.getWorldPosition(this._worldPos))
    this.worldToLocal(this._localCamPos)
    if (this.planetFigure) {
      const { uPlanetAxes, uDustPlanetRadius } = this.pool.geometryMaterial.uniforms
      const distance = this._localCamPos.length() / uDustPlanetRadius.value
      const axes = figureAxes(this.planetFigure, distance, uPlanetAxes.value)
      this.pool.billboardMaterial.uniforms.uPlanetAxes.value.copy(axes)
      this.dustVolume?.dustMaterial.uniforms.uPlanetAxes.value.copy(axes)
    }

    // Переезд плавающего начала (только пояс): группа-носитель уезжает за
    // камерой, все живые сектора переписывают своё смещение от нового начала.
    // Сам поиск секторов и отсечение по фрустуму остаются в АБСОЛЮТНЫХ
    // координатах системы — относительны только хранимые матрицы.
    if (this.floatingOrigin && this.originGroup) {
      const shift = this.floatingOrigin.update(this._localCamPos)
      if (shift) {
        const origin = this.floatingOrigin.origin
        this.originGroup.position.copy(origin)
        this.cascades.rebaseOrigins(shift)
        // Ring-local абсолют для пыли/тени/полос собирается в шейдере как
        // «позиция от начала + смещение начала» (см. uOriginOffset)
        this.pool.geometryMaterial.uniforms.uOriginOffset.value.copy(origin)
        this.pool.billboardMaterial.uniforms.uOriginOffset.value.copy(origin)
      }
    }

    // Полярные координаты камеры в local space
    const cameraAngle = Math.atan2(this._localCamPos.z, this._localCamPos.x)
    const cameraRadius = Math.sqrt(
      this._localCamPos.x * this._localCamPos.x + this._localCamPos.z * this._localCamPos.z
    )

    // Направление на звезду в ring-local — нужно для тени планеты на камни
    // (ringDustPlanetShadow), поэтому считаем и прокидываем НЕЗАВИСИМО от пыли.
    // Пояс: звезда в начале ring-local — направление берётся от камеры (см. ringLightDirection)
    this._localLightDir.copy(this._lightWorldPos)
    this.worldToLocal(this._localLightDir)
    ringLightDirection(this._localLightDir, this._localCamPos, this._localLightDir)

    const l0Material = this.pool.geometryMaterial
    l0Material.uniforms.uDustLightDirRing.value.copy(this._localLightDir)
    this.pool.billboardMaterial.uniforms.uDustLightDirRing.value.copy(this._localLightDir)

    // Пер-кадровые юниформы дымки: позиция камеры в ring-local (для аэроперспективы).
    // Туман камней без объёма (rockFog) тоже строит луч от камеры — без
    // обновления луч шёл бы от центра кольца сквозь всю ленту
    if (this.dustVolume) {
      this.dustVolume.updatePerFrame(this._localCamPos, this._localLightDir)
      if (this.config.frame !== 'system') {
        // Расстояние до ближайшей точки слоя, включая отверстие и обе кромки.
        // Внутри сохраняем калибровку, снаружи гасим свет и поглощение за 3H.
        const material = this.dustVolume.dustMaterial
        const u = material.uniforms
        const dr = Math.max(u.uDustRingInner.value - cameraRadius, cameraRadius - u.uDustRingOuter.value, 0)
        const dy = Math.max(Math.abs(this._localCamPos.y) - u.uLayerHalfThickness.value, 0)
        const range = 3 * Math.max(u.uDustScaleHeight.value, 1e-6)
        const weight = 1 - smoothstep(Math.hypot(dr, dy), 0, range)
        u.uDustViewWeight.value = weight
        material.visible = weight > 0 || u.uDustDebugMode.value !== 0
      }
    }
    if (this.dustVolume || this.config.rockFog) {
      l0Material.uniforms.uDustCamRingPos.value.copy(this._localCamPos)
      this.pool.billboardMaterial.uniforms.uDustCamRingPos.value.copy(this._localCamPos)
    }

    // View-projection matrix для frustum culling. cullFovScale не задан или
    // равен 1 — прежний путь БЕЗ пересборки: матрица берётся из
    // camera.projectionMatrix напрямую (кольца остаются бит-в-бит).
    const cullFovScale = this.config.cullFovScale
    if (cullFovScale !== undefined && cullFovScale !== 1) {
      const cull = this._cullCamera
      // В сгущениях уступаем часть запаса за краем кадра, оставляя место
      // для следующих групп. Реальный угол зрения сохраняется. Гистерезис
      // не даёт колебаться на границе одного сектора.
      if (this.config.cascades && cullFovScale > 1) {
        const load = this.pool.billboardLoad
        if (load > 0.75) this.preloadFraction = Math.max(0, this.preloadFraction - 0.2)
        else if (load < 0.6) this.preloadFraction = Math.min(1, this.preloadFraction + 0.05)
      }
      const scale = 1 + (cullFovScale - 1) * this.preloadFraction
      cull.fov = Math.min(camera.fov * scale, 179)
      cull.aspect = camera.aspect
      cull.near = camera.near
      cull.far = camera.far
      // zoom тоже входит в проекцию — иначе конус отсечения разошёлся бы с кадром
      cull.zoom = camera.zoom
      cull.updateProjectionMatrix()
      this._viewProjMatrix.multiplyMatrices(cull.projectionMatrix, camera.matrixWorldInverse)
    } else {
      this._viewProjMatrix.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse)
    }

    // Local-to-world matrix системы
    this.updateWorldMatrix(true, false)
    const localToWorld = this.matrixWorld

    // Обновить менеджер секторов
    this.cascades.update(cameraAngle, cameraRadius, this._localCamPos.y, this._viewProjMatrix, localToWorld, this.frameDelta)

    // Коммит изменений в GPU
    this.pool.commitUpdates()
    this.pool.updateVisibility(camera)
    this.shadows?.update(camera)

    // Диагностика: молчаливые отказы аллокации = сектора пропадают из рендера
    // (дырки в L0 при заполненном пуле). Подсвечиваем в dev, не чаще раза в 5с.
    if (import.meta.env.DEV) this.__warnOnPoolExhaustion()
  }

  private __warnOnPoolExhaustion(): void {
    const pressure = this.pool.getPressureInfo()
    if (pressure.totalFailures <= this.lastPoolFailures) return

    const now = performance.now()
    if (now - this.lastPoolWarnAt >= 5000) {
      this.lastPoolWarnAt = now
      console.warn(
        `[AsteroidRingSystem ${this.config.ringId}] Пул инстансов исчерпан — сектора молча пропадают из рендера. ` +
          `Отказов аллокации: ${pressure.totalFailures}. ` +
          `Занятость: L0 ${pressure.l0.used}/${pressure.l0.capacity}, Near ${pressure.near.used}/${pressure.near.capacity}, ` +
          `L1 ${pressure.l1.used}/${pressure.l1.capacity}. ` +
          'Лечится ростом maxL*Instances или снижением asteroidDensityScale.'
      )
    }
    this.lastPoolFailures = pressure.totalFailures
  }

  /**
   * Один раз построить радиальный профиль плотности из альфы текстуры кольца
   * и отдать его в SectorGrid/генератор (+ профиль пыли в материалы). Пустотные
   * полосы не генерируются вовсе (нет waste на пустотах разреженных колец).
   * До готовности текстуры — равномерная плотность (краткое окно первых кадров).
   * Профиль вбирает семантику alphaTest 2D-кольца (отсечка) и даёт мягкие
   * кромки субколец (ringGapBleedKm). Нечитаемая текстура → кольцо без щелей,
   * но без краша.
   */
  private __tryBuildDensityProfile(): void {
    if (this.densityProfileReady || !this.config.ringGapsFromTexture) return

    const path = this.model.resources?.first()?.getAttribute('path')
    if (!path) {
      this.densityProfileReady = true // нет ресурса → профиля не будет, не ретраим
      return
    }

    // Реальная текстура (не fallback): getTexture вернёт её только после загрузки.
    const texture = resourceStorage.getTexture(path)
    if (!texture) return // ещё грузится (напр. s3) → повторим в следующем кадре

    const ringData = this.model.renderingObject?.getAttribute('data') as IRingRenderingObject | undefined
    const profile = readRingAlphaProfile(texture, this.ringInnerTU, this.ringOuterTU, {
      alphaTest: ringData?.alphaTest ?? 0,
      blurRadius: this.bleedSigmaTu.rocks,
      gaps: this.ringGapsTu
    })
    // Текстура нечитаема (сжатая, tainted), а щели есть — камни всё равно
    // обходят лунки: равномерная альфа × маска щелей
    const fallback =
      profile ??
      (this.ringGapsTu.length > 0
        ? new RadialDensityProfile(
            applyRingGapsToBins(new Float32Array(1024).fill(1), this.ringInnerTU, this.ringOuterTU, this.ringGapsTu),
            this.ringInnerTU,
            this.ringOuterTU
          )
        : null)
    if (fallback) {
      // SectorGrid — верное КОЛИЧЕСТВО (вес по средней альфе), генератор —
      // КОНЦЕНТРАЦИЯ (радиус ∝ альфе). Вместе → плотность колечка = base.
      // ТОТ ЖЕ объект — во все каскады (у колец каскад один, цикл не меняет путь)
      for (const grid of this.cascadeGrids) grid.setDensityProfile(fallback)
      for (const gen of this.cascadeGenerators) gen.setDensityProfile(fallback)
    }

    this.__applyDustRadialProfile(texture)
    this.__applyRingBandProfile(texture)
    this.densityProfileReady = true // строим один раз (успех или нечитаемо)
  }

  /**
   * Согласовать пыль с текстурой кольца: радиальный профиль альфы (свой,
   * более широкий blur и БЕЗ порога — тусклые полосы дают тусклую дымку)
   * уходит 1D-текстурой во все три материала модели RingDust. Модуляция
   * нормирована на среднее 1 → калибровка dustTauGrazing сохраняется,
   * пыль лишь перераспределяется в субкольца. Нечитаемо → равномерная пыль.
   */
  /**
   * Реальные модели форм (см. ArchetypeLibrary.archetypeLayout): для каждого
   * слота хвоста библиотеки тянем оба яруса и по приходу подменяем геометрию
   * стримов пула (заглушка-осколок → настоящая форма). Сбой загрузки любого
   * яруса оставляет заглушку — визуал корректен, ошибок нет. Без хранилища
   * (тесты, автономные сцены) ничего не запрашивается.
   */
  private __requestShapeModels(asteroidSize: number): void {
    const storage = this.shapeModels
    if (!storage) return
    const layout = archetypeLayout(this.config.profile, this.config.archetypeCount)
    const pool = this.pool
    layout.realModels.forEach((name, i) => {
      const k = layout.proceduralCount + i
      void Promise.all([storage.load(name, 'l0'), storage.load(name, 'near')]).then(([l0, near]) => {
        if (this.disposed || !l0 || !near) return
        pool.replaceArchetypeGeometry(k, shapeModelGeometry(l0, asteroidSize), shapeModelGeometry(near, asteroidSize))
      })
    })
  }

  /**
   * Лунки (см. ringMoonlets.ts): по одному инстансу материала ближних камней
   * на лунку, видимы всё время, пока видна система (вне стриминга секторов;
   * камней в щели нет — профиль). Геометрия — near-ярус реальной модели;
   * ставится один раз, по приходу: сбой загрузки — процедурный архетип
   * (placeholder), без хранилища (тесты, автономные сцены) — сразу он же.
   */
  private __buildMoonlets(placeholder: BufferGeometry, asteroidSize: number): void {
    const parent: Group = this.originGroup ?? this
    const material = this.pool.geometryMaterial
    for (const moonlet of this.moonlets) {
      const add = (source: BufferGeometry): void => {
        const mesh = createMoonletMesh(source, material, moonlet, asteroidSize)
        this.moonletMeshes.push(mesh)
        parent.add(mesh)
      }
      if (!this.shapeModels) {
        add(placeholder)
        continue
      }
      void this.shapeModels.load(moonlet.model, 'near').then((data) => {
        if (this.disposed) return
        add(data ? shapeModelGeometry(data, asteroidSize) : placeholder)
      })
    }
  }

  /**
   * Полосы кольца (RGB + альфа по радиусу, см. RingBandTexture) — во все три
   * материала модели RingDust: тинт камней по цвету полосы и самозатенение слоя
   * по его оптической толще. Размытие то же, что у профиля пыли, без порога.
   * Нечитаемо → обе фичи остаются выключенными (uRingBandEnabled = 0).
   */
  private __applyRingBandProfile(texture: Texture): void {
    const bins = readRingBandBins(texture, this.ringInnerTU, this.ringOuterTU, {
      blurRadius: this.bleedSigmaTu.dust,
      gaps: this.ringGapsTu
    })
    if (!bins) return

    const band = createRingBandTexture(bins.color, bins.alpha)
    if (!band) return

    this.bandTexture?.dispose()
    this.bandTexture = band.texture
    for (const uniforms of this.__ringDustUniformSets()) {
      uniforms.uRingBandMap.value = band.texture
      uniforms.uBandMeanColor.value.set(band.meanColor[0], band.meanColor[1], band.meanColor[2])
      uniforms.uRingBandEnabled.value = 1
    }

    // Цвет листа для ring-shine (L0/L1): байты полос — те же, что видит меш
    // кольца; декодировать из sRGB только у sRGB-текстуры, иначе они линейные
    const bandSrgb = texture.colorSpace === SRGBColorSpace ? 1 : 0
    this.pool.geometryMaterial.uniforms.uRingBandSrgb.value = bandSrgb
    this.pool.billboardMaterial.uniforms.uRingBandSrgb.value = bandSrgb
  }

  /**
   * Разборка сценария. Меши пула, лунки и объём пыли — дети системы: их
   * геометрии, материалы и регистрацию объёма освобождает обход графа
   * (disposeSceneTree), он же зовёт этот метод. Здесь — то, до чего обход не
   * доходит: текстуры полос и профиля пыли лежат только в юниформах. Флаг
   * отключает асинхронные приходы (модели форм, лунки) после разборки.
   */
  public dispose(): void {
    if (this.disposed) return
    this.disposed = true
    this.removeDustDebug?.()
    this.removeDustDebug = undefined
    this.renderer?.domElement?.removeEventListener?.('webglcontextlost', this.releaseCloseups)
    this.shadows?.dispose()
    this.impostorBinding?.dispose()
    this.impostorBinding = null
    if (this.impostorRegistration?.releaseOnDispose) this.impostorRegistration.lease.release()

    this.bandTexture?.dispose()
    this.bandTexture = null
    this.dustRadialTexture?.dispose()
    this.dustRadialTexture = null
    for (const uniforms of this.__ringDustUniformSets()) {
      uniforms.uRingBandEnabled.value = 0
      uniforms.uRingBandMap.value = null
      uniforms.uDustRadialMap.value = null
    }
  }

  /** Юниформы всех материалов модели RingDust: камни L0/L1 и, если есть, объём дымки */
  private __ringDustUniformSets(): Array<Record<string, IUniform>> {
    const sets: Array<Record<string, IUniform>> = [
      this.pool.geometryMaterial.uniforms,
      this.pool.billboardMaterial.uniforms
    ]
    if (this.dustVolume) sets.push(this.dustVolume.dustMaterial.uniforms)
    return sets
  }

  private __applyDustRadialProfile(texture: Texture): void {
    const bins = readRingAlphaBins(texture, this.ringInnerTU, this.ringOuterTU, {
      blurRadius: this.bleedSigmaTu.dust,
      gaps: this.ringGapsTu
    })
    if (!bins) return

    this.__applyDustRadialBins(bins)
  }

  /**
   * Общая часть текстурного и процедурного (densityProfileSource) путей: бины
   * альфы → 1D-текстура профиля пыли → юниформы во все три материала модели
   * RingDust (см. DustRadialProfile). Нечитаемо/вырождено — модуляция не трогается.
   */
  private __applyDustRadialBins(bins: Float32Array): void {
    const radial = createDustRadialTexture(bins)
    if (!radial) return

    this.dustRadialTexture?.dispose()
    this.dustRadialTexture = radial.texture
    const l0Material = this.pool.geometryMaterial
    const uniformSets = [l0Material.uniforms, this.pool.billboardMaterial.uniforms]
    if (this.dustVolume) uniformSets.push(this.dustVolume.dustMaterial.uniforms)
    for (const uniforms of uniformSets) {
      uniforms.uDustRadialMap.value = radial.texture
      uniforms.uDustRadialMapScale.value = radial.scale
    }
  }

  /**
   * Записать статические юниформы пыли в материалы камней (L0 + L1).
   * Модель плотности едина для всех трёх материалов — см. GLSL-чанк RingDust.
   */
  private __applyDustStaticUniforms(
    scaleHeight: number,
    density: number,
    nearFade: number,
    inner: number,
    outer: number,
    planetRadius: number
  ): void {
    const l0Material = this.pool.geometryMaterial
    for (const uniforms of [l0Material.uniforms, this.pool.billboardMaterial.uniforms]) {
      uniforms.uDustColor.value.set(this.config.dustColor)
      uniforms.uDustDensity.value = density
      uniforms.uDustScaleHeight.value = scaleHeight
      uniforms.uDustRingInner.value = inner
      uniforms.uDustRingOuter.value = outer
      uniforms.uDustAnglePower.value = this.config.dustAnglePower
      uniforms.uDustNearFade.value = nearFade
      uniforms.uDustPlanetRadius.value = planetRadius
    }
  }

  /**
   * Установить позицию источника света (звезды) в world space.
   * Влияет на освещение billboard-импосторов (L1) и на подсветку пылевой дымки.
   * По умолчанию [0, 0, 0] — центр системы.
   */
  public setLightPosition(x: number, y: number, z: number): void {
    this._lightWorldPos.set(x, y, z)
    this.pool.billboardMaterial.uniforms.uLightPosition.value.set(x, y, z)
  }

  /**
   * Проверка видимости системы и предков (включая LOD-переключения пояса).
   */
  private isEffectivelyVisible(): boolean {
    if (!this.visible) return false
    let obj: Object3D | null = this.parent
    while (obj) {
      if (obj.visible === false) return false
      obj = obj.parent
    }
    return true
  }

  /**
   * Диагностика для debug overlay.
   */
  public getDebugInfo(): {
    totalSectors: number
    activeSectors: number
    sectorsByLod: { l0: number; near: number; l1: number }
    instances: ReturnType<InstancePool['getActiveCount']>
    pendingRemoval: number
    poolPressure: ReturnType<InstancePool['getPressureInfo']>
  } {
    const { perCascade, activeSectors } = this.cascades.getDebugInfo()
    const poolInfo = this.pool.getActiveCount()

    // Кольцо — один каскад, сумма по perCascade численно совпадает с прежним managerInfo
    const sectorsByLod = perCascade.reduce(
      (sum, info) => ({
        l0: sum.l0 + info.byLod.l0,
        near: sum.near + info.byLod.near,
        l1: sum.l1 + info.byLod.l1
      }),
      { l0: 0, near: 0, l1: 0 }
    )
    const pendingRemoval = perCascade.reduce((sum, info) => sum + info.pendingRemoval, 0)

    return {
      totalSectors: this.cascadeGrids.reduce((sum, grid) => sum + grid.totalSectorCount, 0),
      activeSectors,
      sectorsByLod,
      instances: poolInfo,
      pendingRemoval,
      poolPressure: this.pool.getPressureInfo()
    }
  }

  /**
   * Полный сброс (например, при изменении параметров кольца).
   */
  public reset(): void {
    this.cascades.deactivateAll()
    this.pool.reset()
    this.shadows?.dispose()
  }
}

export { AsteroidRingSystem, ROCK_FOG_SCALE_HEIGHT_FACTOR }
export type { AsteroidRingConfig }
