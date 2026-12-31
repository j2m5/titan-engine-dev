import process from 'node:process'
import path from 'node:path'
import { Buffer } from 'node:buffer'
import { access, mkdir, readFile, writeFile } from 'node:fs/promises'
import { gunzipSync } from 'node:zlib'
import sharp from 'sharp'
import { Actor } from '@/core/models/Actor'
import { heightPathOf } from '@/core/terrain/heightPath'
import { buildTerrainAux } from '@/core/terrain/terrainAuxBuilder'
import { terrainAuxPathFor } from '@/core/terrain/terrainAuxFormat'
import { encodeTerrainAux } from './lib/terrainAuxEncode'
import type { HeightMapData } from '@/core/terrain/heightMapFormat'
import { encodeHeightMap } from './lib/heightMapEncode'
import { buildSlopeMap } from './lib/slopeMapEncode'
import { assembleSlope, synthesizeHeightAndSlope } from './lib/synthesizeSlope'
import { buildElevationHeightField, rangeOf } from './lib/synthHeightMap'
import { combinePlutoHeights, decodePlutoStereo, PLUTO_DEM_NAME } from './lib/plutoTerrain'
import { loadDownsampledGreyscale } from './lib/greyscaleRaster'
import { calibrateRelativeTerrain, reliefProfiles } from './lib/relativeTerrain'
import { taperPolarRows } from './lib/sphericalBandFilter'
import { autoCalibrateAmplitude, type CalibrationSample } from './lib/autoCalibrate'
import { heightmapBatchArguments } from './lib/cliArguments'
import {
  bandLowKmFor,
  elevationHighPassSigmaTexels,
  elevationPeakMeters,
  elevationPeakPercentile,
  elevationSmoothSigmaTexels,
  resolutionCeiling
} from './lib/batchBodyRules'
import { slopeRangeForPath } from './lib/slopeRangeFromDb'
import { dbPathFor } from './lib/dbPathFor'
import { buildProceduralRelief } from './lib/proceduralRelief'
import { assertProceduralBodyKnobs, proceduralLuminance } from './lib/proceduralHeightInput'
import { RenderingObjects, Resources } from '@storage/database'

/**
 * Пакетный синтез карт рельефа. Файловые источники перечислены в BODIES,
 * процедурные обрабатываются по данным самого движка. Для них один запуск
 * строит готовый комплект height.raw, slope.webp и height.aux.
 *
 * Автокалибровка амплитуды (`autoCalibrateAmplitude`) подгоняет
 * `bumpAmplitudeMeters` под целевой RMS(tan) итоговой slope-карты вместо
 * фиксированного значения на тело — референс 3000 м, цель 0.07 (см. докблок
 * `autoCalibrate.ts`). Кламп 0.7% радиуса — ДВУХэтапный (фикс-раунд 1,
 * находка 1): `autoCalibrateAmplitude` сама клампит только ПАРАМЕТР
 * bump-амплитуды, а не итоговый пик поля (подложка ей не подконтрольна);
 * после калибровки `generateBody` меряет фактический max(|min|,|max|)
 * последнего прогона и, если он всё же над бюджетом, делает ОДНУ
 * повторную генерацию с пропорционально рескейленными bump- И base-
 * амплитудами (see `generateBody`).
 *
 * Вход `elevation` хранит относительные высоты. Фоновый шум и калибровка
 * по RMS ему не нужны. Масштаб задаёт `peakMeters` или доля радиуса тела.
 * `smoothSigmaTexels` смягчает ступени яркости на сетке результата,
 * `highPassKm` убирает широкую подложку до нормировки. При `peakPercentile`
 * меньше 1 превышения обрезаются до заданного пика.
 *
 * У Ио, Ганимеда, Каллисто, Мимаса, Тритона, Макемаке и Седны профили
 * вынесены в `reliefProfiles`. Они используют весь диапазон без отсечения,
 * затем `calibrateRelativeTerrain` уточняет локальную форму и привязку.
 * На Плутоне относительные высоты дополняют стереосъёмку New Horizons.
 * Для файловых источников `height.aux` строится отдельным запуском `build:terrain-aux`.
 *
 * Для `procedural` берём непрерывное поле материала и профиль из proceduralRelief.
 * После моделирования рельефа калибруем подложку крупных кратеров и сглаживаем
 * полярные строки. Все три карты строятся по одной итоговой сетке высот.
 *
 * Даунсемпл входа — до потолка по радиусу тела (или явного `ceilingWidth`), area-average (box) для
 * 8-бит растра (`boxDownsampleGreyscale`, тонкая самостоятельная реализация:
 * установленный sharp box-кернел не экспонирует, а `resampleDem.ts` заточен
 * под float DEM-числа другого конвейера — переиспользовать нечего).
 *
 * Пути вывода — `<живой каталог входа>/<имя>_height.raw` и `<имя>_slope.webp`
 * (имя — колонка «Генерация» списка ниже; вход из `storage/local` пишет в тот
 * же относительный каталог под `storage/images`, см. `liveDirFor`).
 * Только процедурные миры, без входных изображений:
 *   npm run build:moon-heightmaps -- --only procedural
 * Запуск (все генерации списка):
 *   npm run build:moon-heightmaps
 * Перегенерировать одно тело:
 *   npm run build:moon-heightmaps -- --only rhea
 * Для Плутона нужен также GeoTIFF New Horizons (путь по умолчанию в plutoDemPath).
 *   npm run build:moon-heightmaps -- --only pluto --pluto-dem <файл .tif или .tif.gz>
 * В сторонний каталог (сверка, живые карты не трогаются):
 *   npm run build:moon-heightmaps -- --only rhea --out-dir <каталог>
 *
 * Энцелад в списке НЕ значится — он DEM-тело, как Церера (DEM Cassini,
 * Schenk 2024; см. `docs/terrain-handoff.md`).
 */

/** Дефолт подложки — тот же пресет cratered-icy, что и у одиночного build:synth-heightmap (докблок там же). */
const BASE_AMPLITUDE_METERS = 800
const REF_AMPLITUDE_METERS = 3000
const TARGET_RMS_TAN = 0.07
/** Кламп амплитуды — доля радиуса тела (0.7%). */
const HEIGHT_BUDGET_FRACTION = 0.007
/** band-high = N текселей экватора карты ВЫХОДНОГО разрешения тела. */
const BAND_HIGH_TEXELS = 2
/** σ сглаживания входа `elevation`, тексели выхода: срез 8-битных ступенек, не дорисовка рельефа. */
const ELEVATION_SMOOTH_SIGMA_TEXELS = 0.7

interface BodyGeneration {
  /** Колонка «Генерация» — имя выходных файлов и ключ `--only`. */
  name: string
  relativeTerrain?: keyof typeof reliefProfiles
  /** Обязателен для входов bump/diffuse/elevation (файл читается); `procedural` физического источника не имеет — см. `outputDir`. */
  inputPath?: string
  inputKind: BodyInputKind
  radiusMeters: number
  /** seed синтеза — actorId тела. */
  seedActorId: number
  /** Объекты, использующие эту карту. Список для отчёта, на синтез влияет только seedActorId. */
  actorIds: readonly number[]
  /** Явный потолок разрешения вместо правила по радиусу (честный вход тянет больше текселей). */
  ceilingWidth?: number
  /** Пик высоты для входа `elevation` — ручка владельца на тело; без неё бюджет 0.7% радиуса (см. `elevationPeakMeters`). */
  peakMeters?: number
  /** σ сглаживания входа `elevation`, тексели выхода — ручка владельца на тело; без неё `ELEVATION_SMOOTH_SIGMA_TEXELS` (см. `elevationSmoothSigmaTexels`). */
  smoothSigmaTexels?: number
  /** Высокочастотный фильтр входа `elevation`, км волны — ручка владельца на тело; без неё фильтр не применяется (см. `elevationHighPassSigmaTexels`). */
  highPassKm?: number
  /** Квантиль |h| нормировки пика входа `elevation` (0.9..1) — ручка владельца на тело; без неё 1 (максимум, см. `elevationPeakPercentile`). */
  peakPercentile?: number
  /** Для процедурных миров каталог берётся из базы. Для прочих его определяет inputPath. */
  outputDir?: string
}

/** bump/diffuse даёт основу для синтеза, elevation хранит высоты, procedural строит растр по seed и профилю тела. */
type BodyInputKind = 'bump' | 'diffuse' | 'elevation' | 'procedural'

const options = heightmapBatchArguments()
const TEXTURES_ROOT = 'storage/images/textures/planets'
/** Входы конвейера вне манифеста бакета; вывод — в тот же относительный каталог под `TEXTURES_ROOT`. */
const LOCAL_TEXTURES_ROOT = 'storage/local/textures/planets'

function relativeBody(name: keyof typeof reliefProfiles, actor: number, file: string): BodyGeneration {
  return {
    name,
    relativeTerrain: name,
    inputPath: `${LOCAL_TEXTURES_ROOT}/${name}/${name}_${file}`,
    inputKind: 'elevation',
    seedActorId: actor,
    actorIds: [actor],
    ...reliefProfiles[name]
  }
}

/** У процедурной карты нет файла-источника. Имя, каталог и радиус берём
 * из тех же записей, которые использует движок при загрузке поверхности. */
function proceduralBodies(): BodyGeneration[] {
  const names = new Set<string>()
  return RenderingObjects.filter(row => row.data?.proceduralSurface).map(({ actorId }) => {
    const actor = Actor.find(actorId)
    const radiusKm = actor?.physicalObject?.getAttribute('radius')
    const file = actor && heightPathOf(actor)
    const match = file?.match(/^planets\/([\w/-]+)\/([\w-]+)_height\.raw$/)
    if (!match || !radiusKm || radiusKm <= 0) throw new Error(`actorId ${actorId}: проверьте карту высот и радиус`)
    const [, directory, name] = match
    if (names.has(name)) throw new Error(`Повтор имени процедурной карты: ${name}`)
    names.add(name)
    return {
      name,
      outputDir: `${TEXTURES_ROOT}/${directory}`,
      inputKind: 'procedural',
      seedActorId: actorId,
      actorIds: [actorId],
      radiusMeters: radiusKm * 1000,
      // Мелкие разломы и крутые стенки этих трёх лун требуют исходных 4k.
      ceilingWidth: [153, 160, 161].includes(actorId) ? 4096 : undefined
    }
  })
}

/**
 * Земля и Явин IV собирают глобальную глубину в канале A через build:slopemaps-all.
 * У Титана локальные озёра. Им достаточно исходной карты высот и обычных RGB-уклонов.
 */
const BODIES: readonly BodyGeneration[] = [
  relativeBody('io', 20, 'elevation_16k.png'),
  relativeBody('ganymede', 22, 'elevation_11k.png'),
  relativeBody('callisto', 23, 'bump.jpg'),
  {
    name: 'rhea',
    inputPath: `${LOCAL_TEXTURES_ROOT}/rhea/rhea_bump.jpg`,
    inputKind: 'elevation',
    radiusMeters: 764_500,
    seedActorId: 28,
    actorIds: [28],
    smoothSigmaTexels: 2.0,
    highPassKm: 300,
    peakPercentile: 0.999
  },
  {
    name: 'titan',
    inputPath: `${LOCAL_TEXTURES_ROOT}/titan/titan_bump.jpg`,
    inputKind: 'bump',
    radiusMeters: 2_575_000,
    seedActorId: 29,
    actorIds: [29]
  },
  {
    name: 'iapetus',
    inputPath: `${LOCAL_TEXTURES_ROOT}/iapetus/iapetus_bump.jpg`,
    inputKind: 'elevation',
    radiusMeters: 734_500,
    seedActorId: 30,
    actorIds: [30],
    smoothSigmaTexels: 1.5,
    highPassKm: 300,
    peakPercentile: 0.999,
    // экваториальный хребет до 13 км (~1.5 % R) — дефолт 0.7 % занижает вдвое (решение владельца)
    peakMeters: 11_000
  },
  relativeBody('triton', 36, 'elevation_16k.png'),
  {
    // Настоящая карта высот (= charon_bump_16k, корреляция 1.0) — путь elevation вместо синтеза; 111 уровней яркости, ступени вдвое грубее обычного.
    name: 'charon',
    inputPath: `${LOCAL_TEXTURES_ROOT}/charon/charon_elevation_16k.png`,
    inputKind: 'elevation',
    radiusMeters: 606_000,
    seedActorId: 37,
    actorIds: [37],
    ceilingWidth: 4096,
    smoothSigmaTexels: 1.0
  },
  {
    // Та же карта, что была bump-входом, — путь elevation вместо синтеза; вход зернистый (44% энергии мельче 8 px).
    name: 'dysnomia',
    inputPath: `${LOCAL_TEXTURES_ROOT}/dysnomia/dysnomia_elevation_16k.png`,
    inputKind: 'elevation',
    radiusMeters: 320_000,
    seedActorId: 38,
    actorIds: [38],
    ceilingWidth: 4096,
    smoothSigmaTexels: 2.0
  },
  {
    name: 'adriana3',
    inputPath: `${LOCAL_TEXTURES_ROOT}/StarWars/adriana3/adriana3_bump.jpg`,
    inputKind: 'bump',
    radiusMeters: 2_256_760,
    seedActorId: 73,
    actorIds: [73]
  },
  // Карликовые планеты пояса Койпера и рассеянного диска.
  {
    // Вне стереосъёмки сохраняем привязку к мозаике. Пик 4.9 км калибрует
    // только эту подложку. Измеренные высоты в метрах не нормируются.
    name: 'pluto',
    inputPath: `${LOCAL_TEXTURES_ROOT}/pluto/pluto_elevation_16k.png`,
    inputKind: 'elevation',
    radiusMeters: 1_188_300,
    seedActorId: 14,
    actorIds: [14],
    peakMeters: 4900,
    smoothSigmaTexels: 1.2,
    ceilingWidth: 8192
  },
  {
    // Вход — обработанная мозаика 20k владельца (яркость = высота); пик занижен
    // относительно бюджета осознанно (рельеф Европы — сотни метров).
    name: 'europa',
    inputPath: `${LOCAL_TEXTURES_ROOT}/europa/europa_elevation_20k.png`,
    inputKind: 'elevation',
    radiusMeters: 1_561_000,
    seedActorId: 21,
    actorIds: [21],
    ceilingWidth: 8192,
    peakMeters: 1800
  },
  {
    name: 'haumea',
    inputPath: `${TEXTURES_ROOT}/haumea/haumea.jpg`,
    inputKind: 'diffuse',
    radiusMeters: 816_000,
    seedActorId: 15,
    actorIds: [15]
  },
  relativeBody('makemake', 16, 'elevation_16k.png'),
  {
    // У Эриды художественная адаптация Плутона. Сохраняем крупные формы
    // и привязку к цвету, сдерживаем высоту и резкость ледяных выступов.
    name: 'eris',
    inputPath: `${LOCAL_TEXTURES_ROOT}/eris/eris_elevation_16k.png`,
    inputKind: 'elevation',
    radiusMeters: 1_163_000,
    seedActorId: 17,
    actorIds: [17],
    ceilingWidth: 8192,
    peakMeters: 4300,
    smoothSigmaTexels: 1.65
  },
  relativeBody('sedna', 18, 'elevation_16k.png'),
  // Арка terrain-standardization (Task 1) — финальные 19 твёрдых тел без DEM:
  // луны Сатурна/Урана, оставшиеся тела Звёздных Войн и безымянные планеты.
  // Радиусы/входы/потолки — таблица плана арки; потолок у всех, кроме
  // Adriana IV и Коррибана, совпадает с автовычисленным `resolutionCeiling`
  // (не форсируется отдельно). Мимас/Тефия/Гуермесса/Ченини — источники не
  // делятся нацело на потолок, тянут нецелый скейл в `boxDownsampleGreyscale`
  // (обобщён под area-average с дробным перекрытием, см. `batchBodyRules.ts`).
  relativeBody('mimas', 24, 'bump.jpg'),
  {
    name: 'tethys',
    inputPath: `${LOCAL_TEXTURES_ROOT}/tethys/tethys_bump.jpg`,
    inputKind: 'elevation',
    radiusMeters: 536_300,
    seedActorId: 26,
    actorIds: [26],
    smoothSigmaTexels: 2.0,
    highPassKm: 200,
    peakPercentile: 0.999
  },
  {
    // Настоящая карта высот владельца (18928×9464, яркость = высота) — путь elevation вместо синтеза из диффуза.
    name: 'dione',
    inputPath: `${LOCAL_TEXTURES_ROOT}/dione/dione_elevation_18k.png`,
    inputKind: 'elevation',
    radiusMeters: 562_500,
    seedActorId: 27,
    actorIds: [27],
    ceilingWidth: 4096
  },
  {
    name: 'miranda',
    inputPath: `${LOCAL_TEXTURES_ROOT}/miranda/miranda_bump.jpg`,
    inputKind: 'elevation',
    radiusMeters: 240_000,
    seedActorId: 31,
    actorIds: [31],
    ceilingWidth: 4096,
    smoothSigmaTexels: 1.5,
    highPassKm: 100,
    peakPercentile: 0.999
  },
  {
    name: 'ariel',
    inputPath: `${LOCAL_TEXTURES_ROOT}/ariel/ariel_bump.jpg`,
    inputKind: 'elevation',
    radiusMeters: 577_900,
    seedActorId: 32,
    actorIds: [32],
    smoothSigmaTexels: 1.5,
    highPassKm: 250,
    peakPercentile: 0.999
  },
  {
    name: 'umbriel',
    inputPath: `${LOCAL_TEXTURES_ROOT}/umbriel/umbriel_bump.jpg`,
    inputKind: 'elevation',
    radiusMeters: 585_000,
    seedActorId: 33,
    actorIds: [33],
    smoothSigmaTexels: 1.5,
    highPassKm: 250,
    peakPercentile: 0.999
  },
  {
    name: 'titania',
    inputPath: `${LOCAL_TEXTURES_ROOT}/titania/titania_bump.jpg`,
    inputKind: 'elevation',
    radiusMeters: 788_900,
    seedActorId: 34,
    actorIds: [34],
    smoothSigmaTexels: 1.5,
    highPassKm: 300,
    peakPercentile: 0.999
  },
  {
    name: 'oberon',
    inputPath: `${LOCAL_TEXTURES_ROOT}/oberon/oberon_bump.jpg`,
    inputKind: 'elevation',
    radiusMeters: 761_500,
    seedActorId: 35,
    actorIds: [35],
    smoothSigmaTexels: 1.5,
    highPassKm: 300,
    peakPercentile: 0.999
  },
  {
    name: 'tatooine',
    inputPath: `${TEXTURES_ROOT}/StarWars/tatooine/tatooine.png`,
    inputKind: 'diffuse',
    radiusMeters: 5_232_000,
    seedActorId: 62,
    actorIds: [62]
  },
  {
    // Источник 4096×2048 меньше потолка 8192 — разрешение ограничится
    // исходным (штатно, потолок не форсируется).
    name: 'korriban',
    inputPath: `${LOCAL_TEXTURES_ROOT}/StarWars/korriban/korriban_bump.png`,
    inputKind: 'bump',
    radiusMeters: 5_950_000,
    seedActorId: 88,
    actorIds: [88]
  },
  ...proceduralBodies()
]

interface ReportRow {
  name: string
  actorIds: readonly number[]
  inputPath: string
  inputKind: BodyInputKind
  width: number
  height: number
  amplitudeMeters: number
  rmsTan: number
  peakMeters: number
  /** Только для входов с автоматической калибровкой по RMS. */
  budgetMeters: number | null
  minMeters: number
  maxMeters: number
  /** Отчётный флаг: пик-рескейл (peakClamped) ИЛИ подгонка амплитуды упёрлась в потолок бюджета (amplitudeClamped) — любой из двух означает, что число в колонке «RMS(tan)» не свободная подгонка к цели. */
  clamped: boolean
  /** Пост-коррекция сработала: фактический пик поля после калибровки превышал бюджет высоты, bump+подложка рескейлены одной повторной генерацией. */
  peakClamped: boolean
  /** `autoCalibrateAmplitude` сама упёрлась в потолок 0.7% радиуса ещё на подгонке параметра — RMS цели 0.05–0.09 не достигнут (спековый случай «RMS недостигнут, потолок амплитуды»), независимо от peakClamped. */
  amplitudeClamped: boolean
  iterations: number
  heightPath: string
  slopePath: string
  heightBytes: number
  slopeVramMiB: number
}

/** Фактический пик поля высот — max(|min|,|max|), честная величина для сверки с бюджетом (не амплитуда-параметр). */
function peakMetersOf(map: HeightMapData): number {
  return Math.max(Math.abs(map.minMeters), Math.abs(map.maxMeters))
}

function plutoDemPath(): string {
  return options['pluto-dem'] ?? `${LOCAL_TEXTURES_ROOT}/pluto/${PLUTO_DEM_NAME}.gz`
}

/** Источники растра или ключ процедурного генератора для отчёта. */
function inputLabel(body: BodyGeneration): string {
  if (body.name === 'pluto') return `${body.inputPath} + ${plutoDemPath()}`
  return body.inputPath ?? `procedural://${body.seedActorId}`
}

// measureRmsTan и synthesizeHeightAndSlope (синтез поля высот → нормировка →
// slope-карта → замер RMS(tan), { cavity } пробрасывается в buildSlopeMap) —
// вынесены в scripts/lib/synthesizeSlope.ts: без файлового ввода-вывода,
// тестируемы напрямую (tests/scripts/synthesizeSlope.spec.ts), докблоки там.

/**
 * Поле высот тела до записи файлов — общий результат обоих видов входа.
 * slope-карта прогонов сюда не попадает: финальная всё равно пересобирается
 * с cavity и slopeRange своей строки БД (см. `generateBody`).
 */
interface BodyField {
  map: HeightMapData
  amplitudeMeters: number
  rmsTan: number
  peakMeters: number
  peakClamped: boolean
  amplitudeClamped: boolean
  iterations: number
}

/**
 * Для входа `elevation` нормируем относительные высоты растра по `peakMeters`.
 * На Плутоне поверх него добавляем измеренные высоты в метрах, на Мимасе
 * уточняем глубину Гершеля. Амплитуда относится к исходному растру,
 * пик и RMS(tan) в отчёте — к готовой карте.
 *
 * `body.highPassKm` (км волны) переводится в тексели экватора той же
 * формулой, что и края band-фильтра bump-входа (`equatorTexelMeters` —
 * длина экваториальной дуги на тексель ВЫХОДНОГО разрешения), см.
 * `elevationHighPassSigmaTexels`. `body.peakPercentile` (0.9..1, дефолт 1) —
 * квантиль нормировки пика вместо абсолютного максимума; при p<1
 * `buildElevationHeightField` сама клампит превышение в ±`peakMeters`
 * (внутренний кламп функции, НЕ `peakClamped` этой генерации).
 */
async function elevationField(
  body: BodyGeneration,
  luminance: Float64Array,
  width: number,
  height: number,
  peakMeters: number
): Promise<BodyField> {
  const smoothSigmaTexels = elevationSmoothSigmaTexels(ELEVATION_SMOOTH_SIGMA_TEXELS, body.smoothSigmaTexels)
  const equatorTexelMeters = (2 * Math.PI * body.radiusMeters) / width
  const highPassSigmaTexels = elevationHighPassSigmaTexels(equatorTexelMeters, body.highPassKm)
  const peakPercentile = elevationPeakPercentile(body.peakPercentile)

  const field = buildElevationHeightField(luminance, {
    widthTexels: width,
    heightTexels: height,
    peakMeters,
    smoothSigmaTexels,
    highPassSigmaTexels,
    peakPercentile
  })
  let heights = field.heights
  if (body.name === 'pluto') {
    const file = plutoDemPath()
    const source = await readFile(file)
    const stereo = decodePlutoStereo(file.endsWith('.gz') ? gunzipSync(source) : source, width, height)
    heights = combinePlutoHeights(heights, stereo, width, height)
  } else if (body.relativeTerrain) {
    heights = calibrateRelativeTerrain(body.relativeTerrain, heights, width, height, equatorTexelMeters)
  } else if (body.name === 'eris') {
    taperPolarRows(heights, width, height, 9000 / equatorTexelMeters)
  }
  const { minMeters, maxMeters } = body.relativeTerrain || body.name === 'pluto' || body.name === 'eris'
    ? rangeOf(heights)
    : field
  // Полость пересчитывается единственным финальным проходом в generateBody.
  const result = assembleSlope(heights, minMeters, maxMeters, width, height, body.radiusMeters, { cavity: false })

  return {
    map: result.map,
    amplitudeMeters: peakMeters,
    rmsTan: result.rmsTan,
    peakMeters: peakMetersOf(result.map),
    peakClamped: false,
    amplitudeClamped: false,
    iterations: 0
  }
}

/** Собственное поле тела без фильтров растрового входа. Амплитуда здесь
 * относится к подложке до скульпта, а пик измеряем по готовой карте. */
function proceduralHeightField(
  body: BodyGeneration,
  luminance: Float64Array,
  width: number,
  height: number,
  peakMeters: number
): BodyField {
  assertProceduralBodyKnobs(body)

  // { cavity: false }: полость B пересчитывается единственным финальным
  // проходом ниже, здесь она была бы чистой потерей времени (как и в калибровке).
  const { heights, minMeters, maxMeters } = buildProceduralRelief(luminance, {
    actorId: body.seedActorId, width, height, radiusMeters: body.radiusMeters, peakMeters
  })
  const result = assembleSlope(heights, minMeters, maxMeters, width, height, body.radiusMeters, { cavity: false })

  return {
    map: result.map,
    amplitudeMeters: peakMeters,
    rmsTan: result.rmsTan,
    peakMeters: peakMetersOf(result.map),
    peakClamped: false,
    amplitudeClamped: false,
    iterations: 0
  }
}

/** Входы `bump`/`diffuse`: синтез рельефа с автокалибровкой амплитуды и пост-коррекцией по пику. */
function calibratedField(
  body: BodyGeneration,
  luminance: Float64Array,
  width: number,
  height: number,
  maxHeightBudgetMeters: number
): BodyField {
  const bandLowKm = bandLowKmFor(body.radiusMeters)
  const equatorTexelKm = (2 * Math.PI * body.radiusMeters) / width / 1000
  const bandHighKm = BAND_HIGH_TEXELS * equatorTexelKm

  let last: HeightMapData | undefined

  // { cavity: false }: калибровка меряет только RMS(tan) (R/G), полость
  // канала B тут не читается и была бы чистой потерей времени на каждой из
  // до 3 итераций (см. докблок synthesizeHeightAndSlope).
  const generate = (bumpAmplitudeMeters: number): CalibrationSample => {
    const result = synthesizeHeightAndSlope(
      luminance,
      width,
      height,
      body.radiusMeters,
      body.seedActorId,
      bandLowKm,
      bandHighKm,
      BASE_AMPLITUDE_METERS,
      bumpAmplitudeMeters,
      { cavity: false }
    )
    last = result.map

    return { rmsTan: result.rmsTan, peakMeters: peakMetersOf(result.map) }
  }

  const calibration = autoCalibrateAmplitude(generate, REF_AMPLITUDE_METERS, TARGET_RMS_TAN, maxHeightBudgetMeters)

  // autoCalibrateAmplitude всегда зовёт generate минимум раз — last заполнен гарантированно
  if (!last) throw new Error(`Автокалибровка ${body.name}: колбэк ни разу не вызван`)

  let finalAmplitudeMeters = calibration.amplitudeMeters
  let finalRmsTan = calibration.rmsTan
  let finalPeakMeters = calibration.peakMeters
  let peakClamped = false

  // Пост-коррекция по фактическому пику поля (фикс-раунд 1, находка 1):
  // autoCalibrateAmplitude клампит только ПАРАМЕТР bump-амплитуды, подложка
  // (BASE_AMPLITUDE_METERS) в неё не входит — реальный max(|min|,|max|) может
  // превысить бюджет даже когда bump-амплитуда в рамках (типично для малых
  // тел: константная подложка — заметная доля их крошечного бюджета).
  // buildSynthHeightField однородна по паре амплитуд: heights[i] =
  // base·baseAmplitude + band[i]·bumpAmplitude — оба слагаемых линейны по
  // СВОЕЙ амплитуде без свободного члена, поэтому синхронный рескейл ОБЕИХ
  // на один и тот же коэффициент масштабирует min/max РОВНО на этот
  // коэффициент: одна повторная генерация точно возвращает пик на бюджет,
  // без итерационного поиска.
  if (finalPeakMeters > maxHeightBudgetMeters) {
    const rescale = maxHeightBudgetMeters / finalPeakMeters
    finalAmplitudeMeters = calibration.amplitudeMeters * rescale
    const rescaledBaseAmplitudeMeters = BASE_AMPLITUDE_METERS * rescale

    // { cavity: false }: этот прогон тоже только меряет rmsTan/peakMeters
    // рескейленного поля — записываемый B ниже строится отдельным проходом.
    const result = synthesizeHeightAndSlope(
      luminance,
      width,
      height,
      body.radiusMeters,
      body.seedActorId,
      bandLowKm,
      bandHighKm,
      rescaledBaseAmplitudeMeters,
      finalAmplitudeMeters,
      { cavity: false }
    )
    last = result.map
    finalRmsTan = result.rmsTan
    finalPeakMeters = peakMetersOf(result.map)
    peakClamped = true
  }

  return {
    map: last,
    amplitudeMeters: finalAmplitudeMeters,
    rmsTan: finalRmsTan,
    peakMeters: finalPeakMeters,
    peakClamped,
    // фикс-раунд 2, находка 5: тело могло упереться в потолок ещё на подгонке
    // амплитуды (RMS цели не достигнут) без единого следа в отчёте, если пик
    // поля после этого бюджет повторно не превысил.
    amplitudeClamped: calibration.clamped,
    iterations: calibration.iterations
  }
}

/**
 * Растр входа `procedural` — нет исходного файла (`proceduralLuminance`
 * генерит сразу целевое разрешение, даунсемплить нечего), потолок разрешения
 * тот же `resolutionCeiling`. `outputDir` обязателен (ручка тела) — каталог,
 * куда пишутся height/slope этой генерации.
 */
function proceduralGreyscale(
  body: BodyGeneration,
  ceilingWidth: number
): { width: number; height: number; luminance: Float64Array; dir: string } {
  if (!body.outputDir) throw new Error(`${body.name}: inputKind 'procedural' требует outputDir`)

  const width = ceilingWidth
  const height = width / 2

  return { width, height, luminance: proceduralLuminance(body.seedActorId, width, height), dir: body.outputDir }
}

/** Живой каталог карт для входа: `LOCAL_TEXTURES_ROOT/x` → `TEXTURES_ROOT/x`, иначе директория входа. */
function liveDirFor(inputPath: string): string {
  const dir = path.posix.dirname(inputPath)

  return dir.startsWith(`${LOCAL_TEXTURES_ROOT}/`) ? `${TEXTURES_ROOT}/${dir.slice(LOCAL_TEXTURES_ROOT.length + 1)}` : dir
}

/** Растр входов `bump`/`diffuse`/`elevation` — читает и даунсемплит файл `body.inputPath`, каталог вывода — `liveDirFor`. */
async function fileGreyscale(
  body: BodyGeneration,
  ceilingWidth: number
): Promise<{ width: number; height: number; luminance: Float64Array; dir: string }> {
  if (!body.inputPath) throw new Error(`${body.name}: inputKind '${body.inputKind}' требует inputPath`)

  const loaded = await loadDownsampledGreyscale(body.inputPath, ceilingWidth)

  return { ...loaded, dir: liveDirFor(body.inputPath) }
}

/** Полная генерация одного тела: вход → поле высот → запись height+slope → строка отчёта. */
async function generateBody(body: BodyGeneration, outDir: string | undefined): Promise<ReportRow> {
  const ceilingWidth = resolutionCeiling(body.radiusMeters, body.ceilingWidth)
  const { width, height, luminance, dir } =
    body.inputKind === 'procedural' ? proceduralGreyscale(body, ceilingWidth) : await fileGreyscale(body, ceilingWidth)
  const maxHeightBudgetMeters = HEIGHT_BUDGET_FRACTION * body.radiusMeters

  const field =
    body.inputKind === 'elevation'
      ? await elevationField(body, luminance, width, height, elevationPeakMeters(body.radiusMeters, body.peakMeters))
      : body.inputKind === 'procedural'
        ? proceduralHeightField(body, luminance, width, height, elevationPeakMeters(body.radiusMeters, body.peakMeters))
        : calibratedField(body, luminance, width, height, maxHeightBudgetMeters)

  // Единственный проход с полостью (находка фикс-волны 3): прогоны выше
  // сознательно считали R/G без cavity — здесь собираем финальную slope-карту
  // ОДИН раз с cavity: true, на уже готовой карте высот field.map — без
  // повторного синтеза поля.
  // --out-dir: запись в сторонний каталог (сверка без замены живых карт), slopeRange — по живому пути
  const heightPath = path.join(outDir ?? dir, `${body.name}_height.raw`)
  const slopePath = path.join(outDir ?? dir, `${body.name}_slope.webp`)
  if (outDir !== undefined || body.inputKind === 'procedural') await mkdir(outDir ?? dir, { recursive: true })

  // финальная карта кодируется диапазоном своей строки ресурса — иначе байты
  // на диске разойдутся с uSlopeRange шейдера; прогоны выше намеренно
  // остаются на дефолте (measureRmsTan декодирует им же).
  const dbSlopePath = dbPathFor(path.join(dir, `${body.name}_slope.webp`), path.dirname(TEXTURES_ROOT))
  const slopeRgb = buildSlopeMap(field.map, body.radiusMeters, {
    slopeRange: slopeRangeForPath(dbSlopePath, Resources)
  })

  await writeFile(heightPath, encodeHeightMap(field.map))
  await sharp(Buffer.from(slopeRgb.buffer), { raw: { width, height, channels: 3 } })
    .webp({ lossless: true, effort: 6, exact: true })
    .toFile(slopePath)
  if (body.inputKind === 'procedural') {
    await writeFile(terrainAuxPathFor(heightPath), encodeTerrainAux(buildTerrainAux(field.map), field.map))
  }

  return {
    name: body.name,
    actorIds: body.actorIds,
    inputPath: inputLabel(body),
    inputKind: body.inputKind,
    width,
    height,
    amplitudeMeters: field.amplitudeMeters,
    rmsTan: field.rmsTan,
    peakMeters: field.peakMeters,
    budgetMeters: body.inputKind === 'bump' || body.inputKind === 'diffuse' ? maxHeightBudgetMeters : null,
    minMeters: field.map.minMeters,
    maxMeters: field.map.maxMeters,
    clamped: field.peakClamped || field.amplitudeClamped,
    peakClamped: field.peakClamped,
    amplitudeClamped: field.amplitudeClamped,
    iterations: field.iterations,
    heightPath,
    slopePath,
    heightBytes: 24 + width * height * 2, // заголовок TEHM + uint16 тело
    slopeVramMiB: (width * height * 4 * (4 / 3)) / (1024 * 1024) // RGBA8 + мип-цепочка ×4/3
  }
}

async function run(): Promise<void> {
  const { only: onlyName, 'out-dir': outDir } = options
  const selected = BODIES.filter(body =>
    onlyName === 'procedural' ? body.inputKind === 'procedural' : !onlyName || body.name === onlyName
  )

  if (onlyName && selected.length === 0) {
    console.error(`--only ${onlyName}: генерация не найдена. Доступные: procedural, ${BODIES.map((body) => body.name).join(', ')}`)
    process.exit(1)
  }

  // Проверяем новый обязательный вход до перезаписи карт остальных тел.
  if (selected.some(body => body.name === 'pluto')) await access(plutoDemPath())
  const rows: ReportRow[] = []

  for (const body of selected) {
    console.log(`Генерация ${body.name} (${body.inputKind}: ${inputLabel(body)})…`)
    const row = await generateBody(body, outDir)
    rows.push(row)

    console.log(
      `  ${row.width}×${row.height} (вход ${row.inputKind}), амплитуда ${row.amplitudeMeters.toFixed(0)} м (${row.iterations} прогонов калибровки` +
        `${row.peakClamped ? ' + рескейл под пик' : ''}), RMS(tan) ${row.rmsTan.toFixed(4)}, ` +
        `пик ${row.peakMeters.toFixed(0)} м` +
        (row.budgetMeters === null ? '' : ` / бюджет ${row.budgetMeters.toFixed(0)} м`) +
        `${row.peakClamped ? ' [КЛАМП: пик поля превышал бюджет — bump и подложка рескейлены]' : ''}` +
        `${row.amplitudeClamped ? ' [АМПЛИТУДА НА ПОТОЛКЕ: RMS цель недостигнута, подгонка упёрлась в бюджет]' : ''}, ` +
        `высоты ${row.minMeters.toFixed(0)}..${row.maxMeters.toFixed(0)} м`
    )
  }

  console.log('\nСводная таблица:')
  console.table(
    rows.map((row) => ({
      генерация: row.name,
      тело: row.actorIds.join(','),
      вход: row.inputKind,
      разрешение: `${row.width}×${row.height}`,
      'амплитуда, м': Math.round(row.amplitudeMeters),
      'RMS(tan)': row.rmsTan.toFixed(4),
      'пик, м': Math.round(row.peakMeters),
      'бюджет, м': row.budgetMeters === null ? '—' : Math.round(row.budgetMeters),
      'высоты, м': `${row.minMeters.toFixed(0)}..${row.maxMeters.toFixed(0)}`,
      'height, МиБ': (row.heightBytes / (1024 * 1024)).toFixed(2),
      'slope VRAM, МиБ': row.slopeVramMiB.toFixed(2),
      кламп: row.clamped ? 'да' : ''
    }))
  )

  // Каждая генерация теперь пишет СВОЙ физический файл (Корribан I-VII —
  // тоже, фикс-раунд 1, находка 2) — дедуп не нужен, прямая сумма по строкам.
  const totalSlopeVramMiB = rows.reduce((sum, row) => sum + row.slopeVramMiB, 0)
  const totalHeightMiB = rows.reduce((sum, row) => sum + row.heightBytes, 0) / (1024 * 1024)
  console.log(`\nИтого: slope VRAM ${totalSlopeVramMiB.toFixed(2)} МиБ, height CPU ${totalHeightMiB.toFixed(2)} МиБ`)

  console.log('\nСобранные файлы:')
  for (const row of rows) {
    console.log(`  ${row.heightPath}`)
    console.log(`  ${row.slopePath}`)
    if (row.inputKind === 'procedural') console.log(`  ${terrainAuxPathFor(row.heightPath)}`)
  }
}

await run()
