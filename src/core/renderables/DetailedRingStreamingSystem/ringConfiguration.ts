import type { Actor } from '@/core/models/Actor'
import type { IRingRenderingObject } from '@/core/models/types'
import { asteroidProfileNameOf, type AsteroidProfileName } from './AsteroidProfiles'
import type { CascadeSpec } from './cascadeScale'
import { resolveRingshineStrength } from './ringMoonlets'

/**
 * Конфигурация системы астероидного кольца
 */
export interface AsteroidRingConfig {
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
const DEFAULT_CONFIG: Omit<AsteroidRingConfig, 'innerRadiusKm' | 'outerRadiusKm' | 'ringId'> = {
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

export function resolveRingConfig(model: Actor, configOverrides: Partial<AsteroidRingConfig> = {}): AsteroidRingConfig {
  // `IRenderingObject.data` — это `Record<string, unknown>`, форма утверждается локально
  const renderData = model.renderingObject?.getAttribute('data') as IRingRenderingObject | undefined

  const config: AsteroidRingConfig = {
    ...DEFAULT_CONFIG,
    innerRadiusKm: renderData?.innerRadius ?? 70000,
    outerRadiusKm: renderData?.outerRadius ?? 140000,
    ringId: model.getAttribute('id') ?? 1,
    ringshineStrength: resolveRingshineStrength(renderData, model.getAttribute('name', '') as string),
    // Пер-кольцевая плотность: базовая × множитель из модели (1 при отсутствии).
    // Явный override в configOverrides имеет приоритет (спред ниже).
    densityPerUnit: DEFAULT_CONFIG.densityPerUnit * (renderData?.asteroidDensityScale ?? 1),
    ...modelVisualOverrides(renderData),
    ...configOverrides
  }
  // У g = 1 фазовая функция вырождается при взгляде прямо на звезду.
  const bounded = (value: number, max: number, fallback = 0) =>
    Number.isFinite(value) ? Math.min(max, Math.max(0, value)) : fallback
  config.dustPhaseG = bounded(config.dustPhaseG, 0.95, 0.55)
  config.dustPhaseStrength = bounded(config.dustPhaseStrength, 1)
  config.dustExtinction = bounded(config.dustExtinction, 1)
  return config
}

/**
 * Визуальные ручки из модельного слоя (IRingRenderingObject.data) — только
 * ЗАДАННЫЕ поля, отсутствующие не затирают дефолты. Приоритет:
 * DEFAULT_CONFIG < данные модели < configOverrides (код). Машинерия
 * (LOD/пулы/сетка) через модель не настраивается — тюнится в коде.
 */
function modelVisualOverrides(data: Partial<IRingRenderingObject> | undefined): Partial<AsteroidRingConfig> {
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
export function singleRingCascadeSpec(cfg: AsteroidRingConfig): CascadeSpec {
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
