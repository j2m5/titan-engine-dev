import type { CliffMaterial } from '@/core/terrain/steepDetailPaths'
import type { BrownDwarfSpectralType } from './brownDwarfSpectrum'
import type {
  ColorSpace,
  MagnificationTextureFilter,
  Mapping,
  MinificationTextureFilter,
  PixelFormat,
  TextureDataType,
  Wrapping
} from 'three'
import { AtmosphereConfig } from '@/core/renderables/Atmosphere/AtmosphereConfig'
import type { ExosphereProfile } from '@/core/renderables/Atmosphere/exosphereProfiles'
import { NebulaRenderingData } from '@/core/renderables/Nebula/NebulaRenderingData'
import type { Landform } from '@/core/terrain/landformProfiles'
import type { ProceduralSurfaceParams } from '@/core/terrain/proceduralSurfaceParams'
import type { CloudConfig } from '@/core/clouds/CloudConfig'
import type { BeltStructure } from '@/core/renderables/DetailedRingStreamingSystem/beltDensityProfile'

export type ValueOf<T> = T[keyof T]

/** Стабильные ID встроенных типов: совпадают с categories.id и контрактом рендера. */
export enum AllowedCategories {
  barycenter = 1,
  blackHole = 2,
  star = 3,
  planet = 4,
  atmosphere = 5,
  ring = 6,
  nebula = 7,
  brownDwarf = 8,
  whiteDwarf = 9,
  giantStar = 10,
  asteroidBelt = 11,
  pulsar = 12,
  comet = 13,
  galaxy = 14
}

export type AllowedCategory = keyof typeof AllowedCategories

export enum ResourceLifecycles {
  resident,
  streamable
}

export type ResourceLifecycle = keyof typeof ResourceLifecycles

export enum ResourceTypes {
  diffuse,
  cloud,
  night,
  // Маска «океан/суша» блика воды — читает только сфера (USE_SPECULAR); у рельефа блик даёт водная оболочка
  specular,
  cube,
  height,
  slope,
  detailDiffuse,
  detailNormal,
  detailArm,
  detailNormal2,
  // Normal-карта ряби воды (арка water-shader, Task 1) — тайлящийся сет,
  // трипланарный getNoiseWeighted сэмплирует её 3×4 раза (см. WaterShaderTemplate).
  // resident, wrapS+wrapT Repeat (спека Task 1) — как height/slope, не стрим.
  waterNormal
}

export type ResourceType = keyof typeof ResourceTypes

export type ResourceParameters = {
  mapping?: Mapping
  wrapS?: Wrapping
  wrapT?: Wrapping
  magFilter?: MagnificationTextureFilter
  minFilter?: MinificationTextureFilter
  format?: PixelFormat
  type?: TextureDataType
  anisotropy?: number
  colorSpace?: ColorSpace
}

export interface ICategory {
  readonly id: number
  readonly alias: AllowedCategory
  name: string
}

export interface IActor {
  readonly id: number
  /** Внешний ключ categories.id; строковый alias хранится только у категории. */
  readonly categoryId: number
  readonly parentId: number | null
  name: string
  description: string
  color: string
}

export interface IOrbit {
  readonly id: number
  readonly actorId: number
  semiMajorAxis: number
  eccentricity: number
  inclination: number
  argOfPeriapsis: number
  ascendingNode: number
  meanAnomalyAtEpoch: number
  /** Эпоха оскулирующих элементов — юлианская дата (сутки), на которую снята meanAnomalyAtEpoch */
  epoch: number
  /**
   * Явный сидерический период обращения, сутки; 0 = вывести из гравитационного
   * параметра. Обязателен для барицентрических подорбит (масса родителя-барицентра
   * не даёт корректного среднего движения)
   */
  period: number
}

export interface IRotationObject {
  readonly id: number
  readonly actorId: number
  meridianAngle: number
  ascendingNode: number
  inclination: number
  period: number
  direction?: 1 | -1
}

export interface IPhysicalObject {
  readonly id: number
  readonly actorId: number
  readonly parentId: number | null
  mass: number
  radius: number
  axialTilt: number
  rotationPeriod: number
  temperature: number
}

export interface IRenderingObject<T extends string = string, U = unknown> {
  readonly id: number
  readonly actorId: number
  data: Record<T, U>
}

/**
 * Статическая позиция актора — смещение от родителя в АСТРОНОМИЧЕСКИХ ЕДИНИЦАХ.
 *
 * Применима только к категориям с режимом позиционирования `placed`
 * (см. CATEGORY_RULES в validateDatabase). У акторов, чья позиция считается
 * по кеплеровой модели, строка здесь была бы ложью: DynamicNode перетирает
 * position на первом же кадре. Валидатор такую пару считает ошибкой.
 */
export interface IPlacement {
  readonly id: number
  readonly actorId: number
  x: number
  y: number
  z: number
  /** Точка Лагранжа орбиты родителя (L4 — впереди планеты, L5 — позади); координаты тогда не читаются */
  lagrange?: 4 | 5
}

export interface IResource extends ResourceParameters {
  readonly id: number
  readonly resourceType: ResourceType
  readonly lifecycle: ResourceLifecycle
  readonly path: string
  /** Предел кодировки уклона slope-карты (tan): байт 1/255 = ∓slopeRange, значения из SLOPE_RANGE_GRID. Только у resourceType "slope"; отсутствует — SLOPE_RANGE. */
  readonly slopeRange?: number
}

export interface IActorResource {
  readonly id: number
  readonly actorId: number
  readonly resourceId: number
}

/**
 * Ресурс, обогащённый привязкой к актору в точке сбора (actor.resources).
 * Сама таблица resources связана с акторами через пивот actorResource
 * (many-to-many), поэтому actorId у ресурса появляется только в контексте
 * конкретного актора — например, для группировки отложенных текстур.
 */
export interface IActorBoundResource extends IResource {
  readonly actorId?: number | null
}

export interface IPlanetRenderingObject {
  clouds?: CloudConfig
  /** Профиль оптически тонкого свечения разреженной атмосферы. */
  exosphere?: ExosphereProfile
  emission: number
  /** Множитель наклона нормали из slope-карты (чанк SlopeNormal, USE_SLOPE): 1 = физически честно. Отсутствие поля = 0 → плоско. */
  bumpScale?: number
  /** Сила красной подсветки умбры тела с атмосферой; дефолт 0.02 */
  umbraGlow?: number

  // --- Ручки терраформного детального слоя (задача 4, TerrainDetail). ---
  // Все опциональны: отсутствие → нейтральные дефолты движка (TerrainShader).
  // Периоды — в МЕТРАХ, пересчёт в юниты (1/период) — на CPU в TerrainShader.
  detailScaleMeters?: number
  detailScale2Meters?: number
  detailNormalScale?: number
  detailSaturation?: number
  detailBrightness?: number
  detailAoInfluence?: number

  // Дальность fade — метры дистанции камеры до конца fade каждой шкалы.
  // Начало fade = 0.4 × конца, зашито в TerrainShader (не отдельная ручка).
  detailFadeMeters?: number
  detailFade2Meters?: number

  // Cavity-затемнение альбедо из канала B slope-карты (арка slope-cavity,
  // Task 2/3). Отсутствие поля = 0 — путь бит-в-бит прежним (TerrainMaterial).
  cavityStrength?: number

  // --- Средняя полоса детали рельефа (TerrainMacroDetail): километровый
  // fbm под текселем диффуза. macroStrength 0/отсутствует — полоса выключена,
  // дефайн не ставится, путь бит-в-бит прежний. Период — в КИЛОМЕТРАХ поверхности.
  macroStrength?: number
  macroScaleKm?: number
  /** Множитель отношения «амплитуда/период» рельефа полосы (база 0.03) — им задаётся наклон нормали. */
  macroNormalScale?: number
  /** 0..1: насколько равнина тише крутого склона. */
  macroSlopeInfluence?: number
  /** Уклон (tan), при котором полоса достигает полной амплитуды; дефолт 0.15. */
  macroSlopeRef?: number
  macroCavityInfluence?: number
  macroTextureWarp?: number
  /** Конец fade (метры дистанции камеры); отсутствует — расчёт от радиуса и ширины диффуза. */
  macroFadeMeters?: number

  // --- Направленные формы склона средней полосы (арка A): струи вниз по
  // склону и террасы вдоль горизонталей; живут под тем же гейтом, что fbm.
  /** Сила струй; дефолт 0.6, 0 — выключено. */
  macroStreakStrength?: number
  /** Период струй поперёк потока, км; дефолт 0.8. */
  macroStreakScaleKm?: number
  /** Сила террас (модуляция уклона); дефолт 0.5, 0 — выключено. */
  macroTerraceStrength?: number
  /** Вертикальный шаг террас, метры; дефолт 150. */
  macroTerraceStepMeters?: number
  /** Уклон (tan) начала форм; дефолт 0.2 (≈11°). Ниже — формы выключены. */
  macroStructureSlopeStart?: number
  /** Уклон (tan) полной силы форм; дефолт 0.45 (≈24°). */
  macroStructureSlopeFull?: number
  /** Чарт струй: 1 — фиксированные ориентации, 0 — прежний вращающийся; дефолт 1. */
  macroStreakChart?: number

  // --- Геометрия средней полосы (арка B): слагаемое высоты под текселем карты,
  // направленное её уклоном/кривизной. midbandStrength 0 — поле = карта.
  /** Множитель амплитуды полосы; дефолт 1, 0 — выключено. */
  midbandStrength?: number
  /** Базовая длина волны, км; отсутствует — авто от текселя (clamp 0.8..3). */
  midbandWavelengthKm?: number
  /** Доля амплитуды на равнине; дефолт 0.15. */
  midbandFlat?: number
  /** Уклон карты (tan) полной амплитуды склона; дефолт 0.15. */
  midbandSlopeRef?: number
  /** Вес выпуклой кривизны (кромки); дефолт 1. */
  midbandRidge?: number
  /** Варп домена вдоль стока, доли λ₀; дефолт 0.35. */
  midbandWarp?: number
  /** Сила альбедо полосы от её геометрии (гребни светлее, лощины темнее); дефолт 0.5, 0 — прежний вид. */
  midbandShade?: number

  /** Геометрические уступы на крутых склонах, [0,1]; дефолт 0. */
  bedrockStrength?: number
  /** Вертикальный шаг пластов, метры; дефолт 800. */
  bedrockStepMeters?: number
  /** Сколы кромок и осыпь у подножия уступов, [0,1]. */
  bedrockWeathering?: number
  /** Выветривание скальных стенок. От острых уступов (0) до округлых склонов (1). */
  scarpWeathering?: number
  /** Амплитуда мелких форм берега в метрах. Одна для рельефа и глубины воды. */
  shoreReliefMeters?: number
  /** Density of instanced talus boulders: 0 disables the layer, range 0..2. */
  boulderDensity?: number

  /**
   * Ламберт суши (терраформный путь): 0 — выключен (дневной цвет не зависит
   * от N·L, как у легаси-текстур с запечённым освещением), 1 — полный
   * max(N·L, 0) с полом terrainAmbient. Дефолт 0.
   */
  terrainLambert?: number
  /** Видимость второго солнца. 1 — отношение потоков по R²T⁴/d², 0 или отсутствие — один источник. */
  secondarySunExposure?: number
  /** Пол ламберта (0..1): рассеянный свет в тени рельефа. Дефолт 0.15. */
  terrainAmbient?: number
  /** Геометрический N·L, при котором пол ламберта полный; ниже пол ∝ солнцу над горизонтом (0 на терминаторе). Дефолт 0.3. */
  terrainAmbientSunRef?: number

  /**
   * Уровень воды, метры (арка water-foundation, Task 3+). Гейт водной
   * оболочки в RenderableFactory: WaterSphere строится, когда у актора ЕСТЬ
   * height-карта И это поле — число (может быть отрицательным, уровень ниже
   * номинального радиуса тела — например, Явин IV −667.2 м). Отсутствие поля
   * = воды нет вовсе, ноль расходов.
   */
  waterLevelMeters?: number

  /** Профиль жидкости. Для тела с уровнем воды по умолчанию используется ocean. */
  waterProfile?: 'ocean' | 'tropical' | 'methane'

  /**
   * Необязательные бассейны [широта, долгота карты от левого края, угловой радиус] в градусах.
   * Внутри границу жидкости задаёт рельеф. Границу области проводят по сухой земле.
   * Если поле опущено, уровень применяется ко всей карте.
   */
  waterRegions?: readonly (readonly [latitude: number, mapLongitude: number, radius: number])[]
  /** Множитель амплитуды зыби от 0 до 3, независимо от мелкой ряби. */
  waterSwell?: number

  // --- Ручки WaterMaterial (арка water-foundation, Task 4). Все опциональны:
  // явное значение имеет приоритет над профилем. Цвета — число
  // 0xRRGGBB или строка '#rrggbb', та же конвенция, что dustColor кольца.

  /** Цвет глубокой воды при полном поглощении света в толще жидкости. */
  waterColor?: number | string
  /** Цвет мелководья, смешивается с цветом глубокой воды по глубине и прозрачности. */
  waterShallowColor?: number | string
  /** Цвет наносов в полосе прибоя и на мелководье. null оставляет исходную карту грунта. */
  waterSedimentColor?: number | string | null
  /** Необязательная поправка для берегов, на которых в диффузной карте остались море или облака. */
  waterBankColor?: number | string
  /** Постоянная непрозрачность оболочки без данных о глубине, от 0 до 1. */
  waterAlphaDeep?: number
  /** Цвет отражённого неба на телах без атмосферного рассеяния. */
  waterFresnelTint?: number | string
  /** Пол яркости ночной стороны воды, 0..1 (терминатор, см. WaterShaderTemplate). Без ручки — дефолт движка 0.08. */
  waterNightFloor?: number

  // На теле с картой высот волны процедурные. Необязательная waterNormal
  // добавляет текстурную рябь. На старых оболочках без карты высот
  // волны, как и прежде, требуют waterNormal.

  /**
   * Множитель домена getNoiseWeighted (см. WaterShaderTemplate) — 1 = периоды ряда
   * как есть, без искусственного зума. Безопасный диапазон: ≤1 для тел
   * радиусом ≤8192 км (тот же потолок, что у CPU-стража кванта,
   * WATER_WAVE_SMALLEST_PERIOD_METERS в WaterShader.ts) — scale>1 сжимает
   * ЭФФЕКТИВНЫЙ мельчайший период (period/scale) точно так же, как рост
   * радиуса тела растягивает quant(R): страж кванта считает по TS-константе
   * периода БЕЗ этой ручки и не заметит превышение на рантайме (финальное
   * whole-branch ревью, №4); веса октав по футпринту считают номинальные
   * периоды и scale не учитывают.
   */
  waterWaveScale?: number
  /** Множитель скорости прокрутки uTime в getNoiseWeighted. 1 = как есть. */
  waterWaveSpeed?: number

  /**
   * Дисторсия выборки отражения фоновой кубмапы (арка water-shader, Task 2,
   * см. WaterShaderTemplate) — масштаб добавки world-space нормали волн к
   * направлению отражения, аналог `distortionScale` Water.js
   * (`surfaceNormal.xy * (0.001 + 1.0 / distance) * distortionScale`). Без
   * ручки — дефолт движка 20. Инертна без USE_WATER_REFLECTION (гейт по
   * факту доставки кубмапы фона, см. WaterMaterial) — отложена в Task 1
   * явной записью (фикс-раунд 1, находка №7), реализована здесь.
   */
  waterDistortion?: number

  // --- Ручки поверхности воды (арка «Вода 2»). Дефолты — waterSurfaceParams.ts.

  /** Базовая шероховатость блика, (0, 1]. Дефолт 0.02. */
  waterRoughness?: number
  /** Поглощение толщи по RGB, 1/м, каждый > 0. Дефолт [0.45, 0.07, 0.03]. */
  waterAbsorption?: [number, number, number]
  /** Сила мелких октав ряби 2560–10 м; 0 — только крупные. Дефолт 1. */
  waterRippleStrength?: number
  /** Множитель блика воды; дефолт 1 (см. waterSurfaceParams) */
  waterGlintGain?: number

  // --- Ручки пены прибоя и мокрой кромки берега (арка surf-foam). Все
  // опциональны: профиль переопределяет дефолты waterFoamParams.ts. Активны только у
  // тел с waterLevelMeters (гейты ставят WaterMaterial/TerrainMaterial).

  /** Сила пены; 0 — выключено. Дефолт 1. */
  waterFoamStrength?: number
  /** Ширина каймы уреза, метры от уреза. Дефолт 1000. */
  waterFoamShoreMeters?: number
  /** Сила накатов (гребни за каймой); 0 — только кайма. Дефолт 0. */
  waterFoamSurfStrength?: number
  /** Дальняя граница зоны накатов, метры от уреза; > waterFoamShoreMeters. Дефолт 3000. */
  waterFoamSurfMeters?: number
  /** Шаг накатов, метры. Дефолт 800. */
  waterFoamWavelengthMeters?: number
  /** Период наката и пульса каймы, секунды. Дефолт 8. */
  waterFoamPeriodSeconds?: number
  /** Масштаб рваности относительно ширины каймы. Дефолт 1. */
  waterFoamNoiseScale?: number
  /** Цвет пены, 0xRRGGBB или '#rrggbb'. Дефолт 0xe6e9ec. */
  waterFoamColor?: number | string
  /** Ширина мокрой кромки суши над уровнем воды, метры. Дефолт 3. */
  terrainWetBandMeters?: number
  /** Потемнение альбедо под кромкой, 0..1. Дефолт 0.35. */
  terrainWetDarken?: number

  /**
   * Сила закатного тинта 0..1 (LUT пропускания атмосферы) — ОДНА ручка на
   * палубу и водную оболочку тела: разъехавшись, они дали бы тональный шов на
   * берегу у терминатора. 0 восстанавливает прежний вид по картинке, но
   * выборки LUT остаются — эффект целиком выключает только отсутствие
   * атмосферы у тела.
   */
  sunTintStrength?: number

  // --- Ручки процедурной детали облаков гиганта (чанк GiantDetail). Все
  // опциональны: отсутствие → дефолты движка (SphereSurfaceShader). Гейт
  // USE_GIANT_DETAIL — по одной giantDetail: дефайн ставит только материал сферы.

  /** Процедурная деталь облаков гиганта под текселем (только сфера). */
  giantDetail?: boolean
  /** Сила детали 0..1 (дефолт 0.35). */
  giantDetailStrength?: number
  /** Клетка шума, км поверхности (дефолт 300). */
  giantDetailScaleKm?: number
  /** Вытяжка клетки вдоль полосы (дефолт 6). */
  giantDetailStretch?: number
  /** Варп домена низкочастотным шумом — вихри (дефолт 0.6). */
  giantDetailWarp?: number
  /** Варп по производной яркости текстуры по широте — складки у краёв полос (дефолт 2). */
  giantDetailTextureWarp?: number
  /** Конец дистанционного fade, км (дефолт 1.5·R — деталь проявляется с ~0.6 R над палубой). */
  giantDetailFadeKm?: number

  /** Процедурная поверхность (сид-поле → рантайм-диффуз + офлайн-высоты); валидация — validateProceduralSurface. */
  proceduralSurface?: ProceduralSurfaceParams

  /**
   * Зоны материала по уклону (tan-единицы): маска камня smoothstep(steepStart, steepFull, tan + steepBreakup·шум);
   * дефолты 0.35/0.55/0.15 — resolveSteepZoneParams.
   */
  steepStart?: number
  steepFull?: number
  steepBreakup?: number

  /** Цвет каменной зоны на крутом (hex sRGB, множитель в линейном); дефолт 0xe7e7e7 ≈ ×0.8. */
  steepTint?: number | string
  /** Matched diffuse, OpenGL normal and ARM maps for exposed rock and its boulders. */
  cliffMaterial?: CliffMaterial
  /** Композиция света суши (арка «Свет»): резолвер terrainLightParams.ts, дефолты глобальные. */
  terrainOcclusionDirect?: number
  skyAmbientStrength?: number
  /** Доля закона реголита (Lommel–Seeliger) против ламберта, [0, 1]; дефолт — 1 без атмосферы, 0 с ней */
  regolithMix?: number
  /** Сила оппозиционного всплеска реголита; дефолт 0.3; при regolithMix = 0 не действует */
  oppositionSurge?: number

  /** Класс облика (terrainClass.ts): переопределяет вывод из данных; 'none' — без пресета. */
  terrainClass?: string
  /** Характер мелкого рельефа под разрешением исходной карты. */
  landform?: Landform
  /** Сила блеска льда по шероховатости слоя детали, [0, 1]; дефолт 0. */
  iceGlintStrength?: number
  /** Сила ближнего слоя тени рельефа (плитка у камеры), [0, 1]; дефолт 1. */
  nearShadowStrength?: number
  /** Иней (frostParams.ts): сила [0, 1], линия и ширина перехода в метрах карты, понижение к полюсу и на склонах к полюсу, предельный tan уклона, цвет (hex sRGB). */
  frostStrength?: number
  frostLineMeters?: number
  frostLineWidthMeters?: number
  frostPolarDropMeters?: number
  frostAspectMeters?: number
  frostSlopeMax?: number
  frostColor?: number | string
}

export type IAtmosphereRenderingObject = AtmosphereConfig

export type INebulaRenderingObject = NebulaRenderingData

/** Лунка: малое тело в плоскости кольца с расчищенной вокруг орбиты щелью (см. ringMoonlets.ts). */
export interface RingMoonlet {
  /** Радиус орбиты от центра планеты, км; внутри [innerRadius, outerRadius]. */
  radiusKm: number
  /** Положение по азимуту в плоскости кольца, градусы. */
  azimuthDeg: number
  /** Диаметр тела, км. */
  sizeKm: number
  /** Полная ширина щели по радиусу, км. */
  gapKm: number
  /** Имя реальной модели формы (RING_MOONLET_MODELS). */
  model: string
}

export interface IRingRenderingObject {
  innerRadius: number
  outerRadius: number
  alphaTest: number
  /**
   * Множитель базовой плотности астероидного поля (стример AsteroidRingSystem).
   * 1 → базовая плотность; >1 плотнее (напр. чтобы уплотнить тонкие колечки
   * разреженных колец). Стример при отсутствии значения берёт 1.
   */
  asteroidDensityScale: number

  // --- Визуальные ручки стримера AsteroidRingSystem (пер-кольцевой тюнинг). ---
  // Все опциональны: отсутствие → дефолт движка (AsteroidRingSystem.DEFAULT_CONFIG).
  // Машинерия (LOD-пороги, пулы, сетка, бюджеты) в модельный слой сознательно
  // не выносится — см. __modelVisualOverrides.

  /** Толщина кольца в км (вертикальный разброс камней) */
  thicknessKm?: number
  /** Размер геометрии отдельного астероида в км */
  asteroidSizeKm?: number
  /** Профиль облика камней: 'stony' | 'carbonaceous' | 'metallic' | 'icy' */
  profile?: string
  /** Мягкость кромок субколец для КАМНЕЙ: сигма размытия профиля плотности, км */
  ringGapBleedKm?: number
  /** Мягкость согласования ПЫЛИ с текстурой: сигма размытия профиля пыли, км */
  dustBleedKm?: number
  /** Включена ли пылевая дымка */
  dustEnabled?: boolean
  /** Цвет дымки: число 0xRRGGBB или строка '#rrggbb' */
  dustColor?: number | string
  /** Целевая оптическая толща грейзинг-луча (плотность дымки) */
  dustTauGrazing?: number
  /** Асимметрия рассеяния в сторону звезды (0..0.95, по умолчанию 0.55) */
  dustPhaseG?: number
  /** Доля фазового освещения пыли (0..1, по умолчанию 0) */
  dustPhaseStrength?: number
  /** Доля оптической толщи, гасящая фон (0..1, по умолчанию 0) */
  dustExtinction?: number
  /** Масштабная полутолщина пылевого слоя в км */
  dustScaleHeightKm?: number
  /** Planetshine на камнях: цвет отражённого света планеты-хозяина, 0xRRGGBB или '#rrggbb' */
  planetshineColor?: number | string
  /** Сила planetshine (дефолт 1.5) */
  planetshineStrength?: number
  /** Лунки со щелями, не больше RING_MOONLETS_MAX; нет — кольцо без лунок. */
  moonlets?: RingMoonlet[]
  /** Сила подсветки камней светом листа кольца, ≥ 0; дефолт 1. */
  ringshineStrength?: number
  /**
   * Сила самозатенения слоя кольца на камнях и пыли 0..1: смесь с физической
   * экспонентой по толще слоя, худший случай (1 − сила). Дефолт 0.25
   */
  layerShadowStrength?: number
  /** Сила тинта камней по цвету полос кольца 0..1 (дефолт 1) */
  bandTintStrength?: number

  /**
   * Порог ВИДИМОЙ альфы кольца (альфа текстуры после затуханий по дистанции и
   * по углу взгляда) глубинного пре-пасса: тексели плотнее порога считаются
   * поверхностью для эффектов по глубине (полноэкранная атмосфера), тонкие
   * остаются «прозрачными» и набирают дымку того, что за ними. Обязан быть
   * выше `ringEdgeOpacity` (0.1) — значение из данных клампится при чтении.
   * Отсутствие → `RING_DEPTH_ALPHA_TEST_DEFAULT` (0.12). Не путать с
   * `alphaTest` — тот решает по сырой альфе текстуры, рисовать ли пиксель в
   * цветовом проходе вообще.
   */
  depthAlphaTest?: number
  /** Средний период вращения камней вокруг своей оси, часы; 0 (дефолт) — вращение выключено, вид как прежде */
  spinPeriodHours?: number
}

/**
 * Пояс астероидов масштаба системы (`asteroidBelt`, id 11). Радиусы и
 * толщина — в АСТРОНОМИЧЕСКИХ ЕДИНИЦАХ (в отличие от кольца, где км), потому
 * что пояс живёт на десятках а.е.; остальное — как у кольца, в км.
 * planetRadius в данных нет: у пояса он всегда 0 (см. AsteroidBeltParameters).
 */
export interface IAsteroidBeltRenderingObject {
  /** Внутренняя граница тора, а.е. */
  innerRadiusAu: number
  /** Внешняя граница тора, а.е. */
  outerRadiusAu: number
  /** Полная толщина тора, а.е. */
  thicknessAu: number
  /** Границы размеров тел, км: [мелочь, глыбы]. Верх диапазона — габарит архетипа на весь пул */
  sizeRangeKm: [number, number]
  /** Показатель степенного закона розыгрыша масштаба внутри класса; не задан — 1 (прежнее квадратичное смещение к мелким) */
  sizeExponent?: number
  /** Среднее расстояние между телами САМОГО МЕЛКОГО класса, км — источник плотности/ячеек/порогов LOD (см. deriveCascades) */
  spacingKm: number
  /** Профиль облика камней: 'stony' | 'carbonaceous' | 'metallic' | 'icy' (дефолт 'stony') */
  profile?: string
  seed?: number
  /** Щели и сгущения радиального профиля (доли ширины) и дуги по азимуту (доли оборота); отсутствие — единица всюду */
  structure?: BeltStructure
  /** Включена ли пылевая дымка дальнего слоя (дефолт true) */
  dustEnabled?: boolean
  /** Цвет дымки: число 0xRRGGBB или строка '#rrggbb' */
  dustColor?: number | string
  /**
   * Оптическая толща дымки ПО ВЕРТИКАЛИ сквозь слой в средней плоскости
   * (дефолт 0.06: сверху лента непрозрачна на ~6%, в сгустках до ~14% —
   * едва заметна). У колец толща задаётся на просвет через ширину; у пояса
   * шириной в десятки а.е. такая калибровка делала бы дымку невидимой сверху.
   */
  dustTauVertical?: number
  /** Масштабная полутолщина пылевого слоя как доля полутолщины тора; не задана — 1/3 */
  dustScaleHeightFraction?: number
  /** Сила клочьев дымки 0..1: просветы до (1 − сила), сгустки до (1 + сила); 0 — ровная лента (дефолт 0.7) */
  dustClumpStrength?: number
  /** Масштаб клочьев дымки, а.е. (дефолт 0.6) */
  dustClumpScaleAu?: number
  /** Асимметрия фазовой функции Хеньи-Гринштейна дымки, 0..0.95: 0 — изотропно, больше — ярче на просвет к звезде (дефолт 0.55) */
  dustPhaseG?: number
  /** Сила фазового света 0..1: 0 — ровная яркость с любого угла, 1 — полная фазовая функция (дефолт 1) */
  dustPhaseStrength?: number
  /** Цвет дымки на просвет к звезде — смешивается с dustColor по силе прямого рассеяния (дефолт тёплый '#c8a98a') */
  dustColorForward?: number | string
  /**
   * Поглощение света за дымкой 0..1: доля оптической толщи τ вдоль луча, гасящая
   * звезду, её гало и фон (через них — блик и блум). 1 — честное пропускание e^−τ
   * (от середины пояса к звезде τ ≈ 12.7 — звезда гаснет), 0 — дымка только
   * добавляет свет, как прежде (дефолт 1).
   */
  dustExtinction?: number
  /** Художественный туман на камнях по дистанции (независим от dustTauVertical): км, на которых он набирает 63% в средней плоскости ленты; 0 — выключен (дефолт 40000) */
  rockFogRangeKm?: number
  /** Доля ледяных тел среди камней стримера, 0..1; 0 — все тела базового профиля (дефолт 0.15) */
  iceFraction?: number
  /** Профиль облика ледяных тел: имя из AsteroidProfiles (дефолт 'icy') */
  iceProfile?: string
  /** Средний период вращения камней, часы; 0 гасит вращение (дефолт 0) */
  spinPeriodHours?: number
  /** Число точек дальнего слоя, штук (дефолт 60000) */
  pointCount?: number
  /** Множитель размера точки дальнего слоя поверх физического (типичное тело крупнейшего класса на пиксель); дефолт 1 */
  pointScale?: number
  /** Запас отсечения секторов вокруг кадра — множитель fov камеры отсечения (см. AsteroidRingConfig.cullFovScale); дефолт 1.35 */
  cullFovScale?: number
  /** Длительность проявления сектора, секунды (см. AsteroidRingConfig.fadeSeconds); дефолт 0.8 */
  fadeSeconds?: number
}

export interface IBrownDwarfRenderingObject {
  spectralType?: BrownDwarfSpectralType
  seed?: number
  bandCount?: number
  turbulence?: number
  opticalDepth?: number
  gapGlow?: number
  limbDarkening?: number
  gapThreshold?: number
  deckSoftness?: number
  deckTint?: number
  parallax?: number
  breathAmplitude?: number
  bandWarp?: number
  zonalShear?: number
  fineDetail?: number
  polarChaos?: number
  vortexStrength?: number
  stormDepth?: number
  /** Число основных циклонов и широтная полуось крупнейшего в радианах. */
  stormCount?: number
  stormRadius?: number
  /** Доля крупномасштабных разрывов поясов. */
  breakup?: number
  /** Оптическая плотность дымки над облаками. */
  haze?: number
  /** Период погоды в часах симуляции. Ноль фиксирует рисунок. */
  weatherPeriodHours?: number
}

/**
 * Пульсар: тепловая поверхность и два луча-маяка. Углы в градусах,
 * длина в а.е.; период — секунды симуляционного времени (художественный, не
 * реальные миллисекунды).
 */
export interface IPulsarRenderingObject {
  /** Множитель яркости точки и гало (как у белого карлика) */
  exposureBias?: number
  /** Период оборота маяка, с (дефолт 4) */
  beamPeriodSeconds?: number
  /** Угол магнитной оси к оси вращения, ° (0 — луч вдоль оси, маяка нет) */
  beamTiltDeg?: number
  /** Полуугол конуса луча по уровню e⁻¹, ° */
  beamHalfAngleDeg?: number
  /** Длина луча, а.е.; за ней плотность 0 */
  beamLengthAu?: number
  beamColor?: number | string
  /** Яркость на оси у основания (HDR); 0 — лучей нет */
  beamIntensity?: number
  /** Фаза маяка на эпоху J2000, ° */
  beamPhaseDeg?: number
  /** Геометрия нагретых областей у магнитных полюсов. */
  surfaceProfile?: 'polar' | 'crescent'
}

/** Параметры фотосферы белого карлика и освещения его системы. */
export interface IWhiteDwarfRenderingObject {
  /** Преобладающий газ влияет на масштаб и температурную границу конвекции. */
  atmosphere?: 'hydrogen' | 'helium'
  /** Доля цвета белого карлика в освещении спутника, от 0 до 1. */
  lightTint?: number
  /**
   * Множитель поверх откалиброванного уровня яркости
   * (WHITE_DWARF_DISPLAY_SCALE). Единица — нейтральное значение.
   */
  exposureBias?: number
}

/**
 * Строка rendering звезды главной последовательности (категория 3) — по
 * желанию: без строки всё выводится из температуры физики.
 */
export interface IStarRenderingObject {
  /** Доля цвета звезды в прямом свете тел системы, [0, 1]; 0 — свет белый */
  lightTint?: number
  /** Конвективная активность 0..1 (грануляция и протуберанцы); не задана — по температуре. Лимб — всегда по температуре */
  activity?: number
}

/**
 * Звезда-гигант (красный гигант, сверхгигант, гипергигант — различие в данных).
 * Цвет, яркость и лимбовое потемнение выводятся из температуры физического
 * объекта — см. GiantStarParameters.
 */
export interface IGiantStarRenderingObject {
  seed?: number
  /** Масштаб домена ячеек: ячейка около R/3 при 5 */
  cellCount?: number
  /** Множитель температурного спреда ячеек */
  cellContrast?: number
  /** Полная протяжённость оболочки, доли радиуса */
  atmosphereHeight?: number
  /** Оптическая толща касательного луча; 0 гасит оболочку */
  atmosphereDensity?: number
  /** Множитель поверх откалиброванной яркости */
  exposureBias?: number
  /** Доля цвета звезды в прямом свете тел системы, [0, 1]; 0 — свет белый */
  lightTint?: number
}

export type Colorable = {
  r: number
  g: number
  b: number
}

export type TKeplerianModel = Omit<IOrbit, 'id' | 'actorId'>

export type TOrientationModel = Omit<IRotationObject, 'id' | 'actorId'>
