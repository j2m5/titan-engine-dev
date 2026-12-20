import { waterRegion } from './waterRegions'
import { Vector2, Vector3 } from 'three'
import { TerrainCollisionBounds } from './terrainCollisionBounds'
import { toThreeJSUnits } from '@/core/helpers/scaling'
import { type HeightMapData, rowMeanRaw } from './heightMapFormat'
import type { TerrainAuxPayload } from './terrainAuxFormat'
import { CUBE_FACES, TERRAIN_PATCH_SEGMENTS, cubeFaceDirection } from './cubeSphere'
import {
  landformDetailLevel,
  TERRAIN_MODEL_LEVEL,
  TERRAIN_QUADTREE_MAX_LEVEL,
  TERRAIN_QUADTREE_MIN_LEVEL,
  TERRAIN_RELIEF_MODEL_LEVEL
} from './terrainQuadtreeSelect'
import { MidbandEnvelopeGrid } from './midbandEnvelopeGrid'
import { MidbandField, type MidbandEnvelope, type MidbandSample } from './midbandField'
import { BedrockField } from './bedrockField'
import { BedrockSlope } from './bedrockSlope'
import { MIDBAND_DEFAULTS, midbandCacheKey, midbandWavelengthMeters, type MidbandParams } from './midbandParams'

/**
 * Экваториальный пояс кубосферы всегда пересекает ровно 4 из 6 граней (два
 * полюсных остаются целиком в полушариях) — геометрический факт куба, не
 * тюнинг.
 */
const CUBE_EQUATOR_FACES = 4

/**
 * Вершинный шаг мешевой сетки, на который калибрована модель провиса/
 * клиренса, в текселях карты высот: `TERRAIN_MODEL_LEVEL`, там `2^level`
 * патчей на ребро грани, каждый — `TERRAIN_PATCH_SEGMENTS` сегментов (отбор
 * узлов может спускаться глубже, до `TERRAIN_QUADTREE_MAX_LEVEL`, — модель
 * ниже намеренно НЕ следует за ним, см. докблок `TERRAIN_MODEL_LEVEL`).
 * Отсюда берётся вершинный пролёт на любой широте (`шаг/cos(широты)`), а он
 * задаёт и ширину окна кривизнной суммы, и её множитель — см.
 * `sagWindow`/`ewCurvatureRaw`. Для Луны (карта 8192 текселя) экваториальный
 * шаг = 8192/16384 = 0.5 текселя, то есть на экваторе хорда не выходит за
 * пределы одного излома, а к полюсу окно раскрывается непрерывно.
 */
export const TERRAIN_MAX_LEVEL_EQUATOR_SEGMENTS = terrainEquatorSegmentsAtLevel(TERRAIN_MODEL_LEVEL)

/**
 * Сегментов вершинной сетки по экватору на уровне `level`: `2^level` патчей
 * на ребро грани, по `TERRAIN_PATCH_SEGMENTS` сегментов в каждом, четыре
 * грани на пояс. Одна формула на все уровни — и на максимальный (константа
 * выше), и на промежуточные (ε-пирамида, `buildGeometricErrors`). Раньше
 * промежуточные считались своим выражением с зашитыми `4` и `64`: две записи
 * одного и того же, расходящиеся при первой же правке размера патча.
 */
function terrainEquatorSegmentsAtLevel(level: number): number {
  return CUBE_EQUATOR_FACES * 2 ** level * TERRAIN_PATCH_SEGMENTS
}

/**
 * Множитель перехода от шероховатости, замеренной на БЛОЧНОМ масштабе, к
 * ошибке на вершинном шаге уровня. Два режима, граница — тексель: выше него
 * рельеф самоподобен (шаг^H), ниже работает билинейка карты, а она линейна.
 * Общий для по-уровневой ε (`buildGeometricErrors`) и пер-узловой
 * (`buildNodeErrorPyramid`) — две записи этого закона разошлись бы, и SSE
 * поехала бы относительно юбок.
 */
export function terrainLevelScale(width: number, level: number, block: number, hurst: number): number {
  const stepTexels = width / terrainEquatorSegmentsAtLevel(level)

  return Math.min(1, Math.max(stepTexels, 1) / block) ** hurst * Math.min(1, stepTexels)
}

/** Базовый запас клиренса поверх провиса — амортизатор под шум карты и погрешность сетки. */
export const CLEARANCE_MARGIN_METERS = 5

/**
 * Блок сетки провиса, texels: чисто плотность/память вывода и калибровка
 * ℓ1/ℓ2 ε-пирамиды (`buildGeometricErrors`) — НЕ окно, по которому меряется
 * провис (это поточечная оценка вторых разностей, см. `buildClearanceGrid`),
 * а размер ячейки, в которую поточечные оценки сворачиваются через MAX.
 * Крупная ячейка здесь безопасна (в отличие от range-агрегации по группе
 * блоков, которая берёт max−min всего окна и может потерять локальный пик
 * провиса при усреднении): чем больше ячейка, тем дальше локальный максимум
 * размазывается дилатацией на соседей — консервативно вверх, никогда не
 * занижает провис внутри ячейки. Для Луны даёт блок = 8 текселей, сетка
 * 1024×512 ≈ 2 МБ.
 */
export const CLEARANCE_GRID_BASE_SEGMENTS = 1024

/**
 * Версия МОДЕЛИ провиса и пирамид — не формата и не файла: поднимается при
 * любой правке формул `buildClearanceGrid`/`texelSagRaw`/`buildGeometricErrors`,
 * а также правил пирамид узлов (`BLOCK_PAD`, 9-точечный bbox листа, «второй
 * по величине» размах в `nodeErrorMetersPyramid`, подъём максимумом), из-за
 * которой прежде посчитанные числа перестают означать то же самое.
 *
 * Смысл ровно один: запечённый компаньон (`terrainAuxFormat`) хранит это число
 * и на расхождении отбрасывается — поле считает блоки сама. Забыть поднять
 * версию значит оставить в ассетах числа старой модели под видом новой, и
 * единственный признак этого — тихо неверный пол камеры. Раскладка файла при
 * такой правке не меняется, поэтому версия формата здесь не помощник.
 */
export const TERRAIN_SAG_MODEL_VERSION = 3

/**
 * Границы показателя самоподобия (Хёрста), в которых ε экстраполируется
 * вглубь дерева. Замеряется он по данным тела (`buildGeometricErrors`), но
 * доверять замеру безоглядно нельзя — карта может оказаться битой или
 * вырожденной, а показатель входит в СТЕПЕНЬ.
 *
 * Верхняя 1 — линейное убывание: смысла в «глаже линейного» нет, и она же
 * держит важное свойство — новая ε НИКОГДА не ниже прежней (при x ≤ 1 и
 * H ≤ 1 всегда x^H ≥ x), то есть смена модели могла только добавить дробления,
 * но не отнять его. Нижняя 0.5 — броуновский рельеф, предел физически
 * осмысленной шероховатости; ниже — не рельеф, а артефакт данных, и без
 * клампа он раздул бы ε на глубоких уровнях в разы.
 */
const MIN_TERRAIN_HURST = 0.5
const MAX_TERRAIN_HURST = 1

/** Блок сетки провиса/ε-пирамиды в текселях — детерминирован от ширины карты (общий с компаньоном). */
export function terrainBlockTexels(width: number): number {
  return Math.max(1, Math.round(width / CLEARANCE_GRID_BASE_SEGMENTS))
}

/** Resident auxiliary payload, including the fallback before it is computed. No DEM scan or allocation. */
export function terrainAuxByteLength(map: Pick<HeightMapData, 'width' | 'height' | 'minMeters' | 'maxMeters' | 'aux'>): number {
  const aux = map.aux
  if (aux) {
    return aux.clearanceGrid.byteLength + aux.levelErrorMeters.byteLength +
      (aux.nodeMaxHeightMetersPyramid?.byteLength ?? 0) + (aux.nodeErrorMetersPyramid?.byteLength ?? 0)
  }
  const block = terrainBlockTexels(map.width)
  const gridCells = Math.ceil(map.width / block) * Math.ceil(map.height / block)
  const pyramidCells = map.minMeters === map.maxMeters ? 0 : CUBE_FACES * FACE_NODE_COUNT
  return gridCells * Float32Array.BYTES_PER_ELEMENT +
    (TERRAIN_MODEL_LEVEL + 1) * Float64Array.BYTES_PER_ELEMENT +
    2 * pyramidCells * Float32Array.BYTES_PER_ELEMENT
}

// The fallback has the same map-only ownership as a baked companion. Field
// variants retain their own radius/relief state, but share these large arrays.
const computedAuxByMap = new WeakMap<HeightMapData, TerrainAuxPayload>()

/**
 * Показатель самоподобия по двум окнам ε-пирамиды (2×2 и 1×1 блока): их
 * отношение = 2^H. Кламп [MIN, MAX]; вырожденные окна (плоская карта) → MAX.
 * Одна функция на билдер и на чтение из компаньона — иначе разошлись бы.
 */
export function terrainHurst(p99Wide: number, p99Narrow: number): number {
  return p99Wide > 0 && p99Narrow > 0
    ? Math.min(MAX_TERRAIN_HURST, Math.max(MIN_TERRAIN_HURST, Math.log2(p99Wide / p99Narrow)))
    : MAX_TERRAIN_HURST
}

const TWO_PI = 2 * Math.PI

/** Среднее raw строки карты — общая высота кольца у полюса. */
/**
 * Шаг разности огибающей, метры. Карта и сетка билинейны — внутри ячейки
 * разность точна при любом малом шаге; крупный шаг размывал бы водное
 * затухание (сотни метров по горизонтали у крутого берега).
 */
const ENVELOPE_GRAD_STEP_METERS = 1

/**
 * Канонический владелец высот тела: единственный ответ на вопрос «какова
 * высота поверхности в направлении dir̂». Мешер (buildTerrainPatchGeometry) и
 * коллизия (CameraCollision) зовут одну и ту же функцию — требование
 * роадмапа «честный CPU-мешер». Сюда же этап 4 добавит процедурные октавы
 * (слагаемое в heightMeters), сигнатуры не изменятся.
 *
 * Конвенции канонические: тексель i центрован на (i+0.5)/N (как texture2D и
 * slope-энкодер), dirToUv побайтно совпадает с развёрткой SphereGeometry —
 * закреплено паритетным тестом, не выводом.
 *
 * Карта провиса (clearance): треугольник визуальной сетки — линейная хорда
 * между соседними ВЕРШИНАМИ максимального уровня квадродерева — отклоняется
 * от честной (билинейной) поверхности только там, где хорда пересекает излом
 * билинейки (границу текселя, где вторая разность высот ненулевая): на
 * гладком (линейном) участке карты провис ≈ 0, растёт только на изломах
 * рельефа (кромки кратеров). Поточечная оценка на тексель — максимум трёх
 * компонент: север-южной (половина |второй разности| по широте — вершинный
 * шаг по ней от широты не зависит), перекрёстного члена билинейной ячейки
 * (h00−h10−h01+h11, ограничивает провис внутри треугольника квада) и
 * восток-западной. Последняя считается по КРИВИЗНЕ: `ewCurvatureRaw` —
 * сумма |вторых разностей| в окне вершинного пролёта (`sagWindow`), которое
 * к полюсу раскрывается непрерывно, потому что пролёт по долготе растёт как
 * 1/cos(широты). Размах по окну остался только ПОТОЛКОМ этой оценки: у самого
 * полюса пролёт доходит до сотен текселей и кривизнная сумма перерастает
 * любую реальную амплитуду. До ревью 2026-08-20 (находка №2) на размах
 * переключались целиком при первом же превышении текселя — оценка
 * подскакивала в разы на одной параллели (для карты 8192 — на 60°: 25.7 м →
 * 139.2 м), и пол камеры дёргался вверх на сотню метров при перелёте через
 * широту. Поточечные оценки сворачиваются
 * через MAX в ячейки `CLEARANCE_GRID_BASE_SEGMENTS` (плотность/память, не
 * окно — см. докблок константы), затем дилатация 3×3 страхует границы ячеек,
 * чтобы клиренс не обрывался скачком на стыке. Выборка клиренса — билинейная
 * по этой же сетке (см. `clearanceMeters`), а не ближайшая ячейка: иначе пол
 * камеры ступенчатый на границах ячеек.
 *
 * Оговорка, принятая владельцем: при быстром снижении локальная сетка
 * TerrainSphere может на секунды остаться грубее максимального уровня
 * (временной бюджет построек `terrain.lod.patchBuildBudgetMs`, гейт
 * `coverageReady` держит старый уровень, пока покрытие детьми не готово) —
 * в этом окне карта провиса уже посчитана под максимальный уровень, а
 * видимая сетка ещё грубее него, и холм теоретически может на глаз
 * транзиентно пройти сквозь камеру. Не лечится здесь: SSE у самой
 * поверхности требует немедленного дробления, окно грубости — доли секунды
 * построек в рамках бюджета.
 *
 * Двухслойная модель клиренса: `clearanceMeters`/`maxClearanceMeters`
 * (сетка выше) — СТРАЖ широкой фазы коллизии: намеренно
 * консервативен (MAX-агрегация поточечных оценок по ячейке
 * `CLEARANCE_GRID_BASE_SEGMENTS` + дилатация 3×3 размазывают пиковый провис
 * на площадь ~блока — честная медиана по Луне ~28 м, после сетки ~236 м,
 * см. хендофф), но НЕ годится для
 * итоговой позиции камеры «на полу». `sagMeters` ниже — честный поточечный
 * пол в конкретном направлении, без сеточного размазывания: коллизия
 * (`CameraCollision`) проверяет диапазон этого пола на каждом интервале свипа.
 */
class TerrainHeightField {
  private readonly uvScratch = new Vector2()
  private readonly eastScratch = new Vector3()
  private readonly northScratch = new Vector3()
  private static readonly UP = new Vector3(0, 1, 0)
  // скретчи полосы (Task 4): heightMeters/midbandTilt — горячий путь мешера
  // и коллизии, аллокаций там быть не должно
  private readonly midbandEnvScratch: MidbandEnvelope = { slopeTan: 0, curvature: 0, downE: 1, downN: 0 }
  private readonly envGradScratch: MidbandEnvelope = { slopeTan: 0, curvature: 0, downE: 1, downN: 0 }
  private readonly midbandSampleScratch: MidbandSample = {
    heightMeters: 0,
    tiltE: 0,
    tiltN: 0,
    octaveWeightSum: 0,
    envelope: 0
  }
  private readonly clearanceGrid: Float32Array
  private readonly clearanceGridWidth: number
  private readonly clearanceGridHeight: number
  public readonly maxClearanceMeters: number
  private readonly mapMaxClearanceMeters: number
  private readonly levelErrorMeters: Float64Array
  /** Блок ε-пирамиды в текселях (`terrainBlockTexels`) — тот же закон в билдере и в экстраполяции глубже модели. */
  private readonly block: number
  /** Показатель самоподобия карты (`terrainHurst`), из ℓ1/ℓ2 компаньона — общий якорь для экстраполяции ниже `TERRAIN_MODEL_LEVEL`. */
  private readonly hurst: number
  private readonly metersPerRaw: number
  /** Среднее raw крайних строк — высота в самой точке полюса (см. sampleMeters). */
  private readonly poleNorthRaw: number
  private readonly poleSouthRaw: number
  private readonly equatorStepTexels: number
  private readonly spanCap: number
  /** Дорогие полярные строки sag: ленивый кеш, не более восьми строк. */
  private readonly sagRows = new Map<number, Float64Array>()
  /**
   * Максимум поточечного sag по всей карте, метры — запасная верхняя
   * граница для интервалов, охватывающих много текселей.
   */
  public readonly maxSagMeters: number
  private readonly mapMaxSagMeters: number
  /**
   * Длина экваториального текселя в метрах; масштаб исходной DEM.
   */
  public readonly equatorTexelMeters: number
  /**
   * Экваториальная дуга ячейки клиренс-сетки, метры. Производная от радиуса
   * и ширины сетки; метаданные разрешения, а не граница уклона поверхности.
   */
  public readonly clearanceCellEquatorArcMeters: number
  /**
   * Честный (не статистический) пер-узловой максимум высоты квадродерева,
   * метры — уровни `TERRAIN_QUADTREE_MIN_LEVEL..TERRAIN_MODEL_LEVEL`
   * (глубже — честный максимум предка, см. `nodeMaxHeightMeters`), 6 граней.
   * Питается ЖИВОЙ (не удалён из живых полей) `blockMax` из
   * `buildClearanceGrid` — честный MAX по текселям блока, не p99 (см.
   * докблок `buildNodeMaxHeightPyramid`). Замена статистической оценки
   * «центр+k·ε» (ревью Task 5, фикс-раунд 1, находка №1 — недооценка до 7.4
   * км на смешанном узле с Гавайями, 211 замороженных узлов с видимой сушей
   * на реальной карте): SSE-потолок воды (`terrainQuadtreeSelect`) обязан
   * видеть НАСТОЯЩИЙ пик узла, включая смешанные узлы (центр в океане, край
   * — остров) — только так остров у края узла честно продолжает делиться.
   *
   * Строится безусловно в конструкторе, СИНХРОННО с остальными полями (не
   * лениво) — рулинг владельца, фикс-раунд 2 финального ревью water-foundation:
   * ленивая версия (находка №3 фикс-раунда 1) кешировала не ту структуру —
   * снимок blockMax/blocksX/blocksY переживал конструктор НАВСЕГДА (поле
   * кешируется в `terrainHeightFieldFor` на весь сеанс), это ~1 МиБ на тело
   * против 128 КиБ готовой пирамиды — 46 тел дали бы ~46 МБ вместо 6 МБ.
   * +1.8 с суммарного времени старта на 46 тел приняты рулингом владельца
   * («рост времени загрузки — норма, критерий — рантайм»); память здесь —
   * только сама пирамида, не сырые блоки. Единственное исключение —
   * `null` у КОНСТАНТНОГО поля (`map.minMeters === map.maxMeters`,
   * `constantHeightField` воды): максимум узла тождественно уровню на всей
   * карте, пирамида ему структурно не нужна вовсе (см. `nodeMaxHeightMeters`).
   *
   * СТРОИТСЯ ВСЕМ, читают её двое — и это осознанно (ревью 2026-08-20,
   * находка №5, закрыта решением «не чиним»). Единственный потребитель —
   * потолок подводных патчей суши в `terrainQuadtreeSelect`, а воду в БД
   * имеют 2 тела из 50. Аргументы против условной постройки:
   *
   * (а) после выноса блоков в запечённый компаньон (`terrainAuxFormat`) в
   * рантайме она не стоит НИЧЕГО — читается вью на буфере файла; остаётся
   * 128 КиБ из 2.13 МиБ компаньона, то есть ~6% его размера;
   * (б) поле делится по паре (карта, радиус), а вода — ручка ТЕЛА: карту,
   * шаренную телом с водой и телом без, пришлось бы либо строить дважды,
   * либо всё равно с пирамидой — условие протекло бы в ключ кеша;
   * (в) безусловная пирамида переживает добавление воды телу без пересборки
   * ассета, условная потребовала бы вспомнить про неё и перезалить файл.
   */
  private readonly nodeMaxHeightMetersPyramid: Float32Array | null

  /**
   * Пер-узловая ε — шероховатость МЕСТА вместо одного p99 на всё тело;
   * см. докблок `buildNodeErrorPyramid`. `null` у константного поля (вода):
   * там ε задаётся кривизной сферы и от узла не зависит.
   */
  private readonly nodeErrorMetersPyramid: Float32Array | null

  /**
   * Блоки пришли запечёнными (`map.aux`), а не посчитаны здесь. Честный
   * наблюдаемый признак вместо замера времени: тест «блоки взяты из
   * компаньона, а не пересчитаны» иначе опирался бы на плавающий тайминг.
   * Заодно — то, что видно в дев-предупреждении, когда компаньон потерялся.
   */
  public readonly usedBakedAux: boolean

  /**
   * Геометрия средней полосы (арка B, Task 4): `null` при `midbandStrength`
   * 0 — тогда `heightMeters` бит-в-бит равен карте (см. докблок класса и
   * инвариант ниже про computeAux). Полоса читает карту ТОЛЬКО через
   * `sampleMeters`/`envelopeGrid` (сама карта высот) — её вклад никогда не
   * участвует в ПОСТРОЕНИИ пирамид (`computeAux`/`buildClearanceGrid`/
   * `buildGeometricErrors` считают блоки ТОЛЬКО по карте, компаньон не
   * зависит от ручек полосы), это отдельный аналитический бонд
   * (`maxHeightWithMidbandMeters`/`midbandErrorMeters`,
   * Task 5) для консьюмеров вне этого класса и для ε-геометрии
   * (`geometricErrorMeters`/`nodeGeometricErrorMeters` домешивают его поверх
   * готовой по-карте пирамиды при ЧТЕНИИ, см. `midbandErrorTable` ниже).
   */
  public readonly midband: MidbandField | null
  public readonly bedrock: BedrockField | null
  public readonly maxDetailLevel: number
  private readonly bedrockSlope: BedrockSlope | null
  private readonly envelopeGrid: MidbandEnvelopeGrid | null
  private readonly collisionBounds: TerrainCollisionBounds
  /** maxMeters карты + честная верхняя оценка амплитуды полосы (0 без полосы). */
  public readonly maxHeightWithMidbandMeters: number
  /**
   * ε-добавка полосы по уровням: `midbandErrorMeters(level)` — остаток
   * амплитуды полосы по весам вершинного шага уровня
   * (`2π·R/terrainEquatorSegmentsAtLevel(level)`), то есть та её часть,
   * которую сетка этого уровня не несёт (мешер её на вершину не кладёт).
   * Считается
   * АНАЛИТИЧЕСКИ здесь, в конструкторе, ПОСЛЕ постройки `midband` — отдельно
   * от `computeAux`/aux-пирамид (карта их не знает, см. докблок поля
   * `midband`), поэтому запечённый компаньон не зависит от ручек полосы и
   * переживает их смену без пересборки ассета.
   */
  private readonly midbandErrorTable: Float64Array
  private readonly selectionErrorTable: Float64Array

  public constructor(
    private readonly map: HeightMapData,
    public readonly radiusKm: number,
    /** Ссылка на переданные параметры — воркер строит по ним копию поля. */
    public readonly midbandParams: MidbandParams = MIDBAND_DEFAULTS
  ) {
    // block/metersPerRaw — общий по-блочный базис клиренса и ε-пирамиды,
    // считается один раз здесь, а не дублируется в обоих билдерах.
    // equatorStepTexels/spanCap — общая калибровка поточечной формулы,
    // делится сеткой (buildClearanceGrid) и поточечным sagMeters ниже
    const block = terrainBlockTexels(map.width)
    this.metersPerRaw = (map.maxMeters - map.minMeters) / 65535
    this.poleNorthRaw = rowMeanRaw(map, 0)
    this.poleSouthRaw = rowMeanRaw(map, map.height - 1)
    this.equatorStepTexels = map.width / TERRAIN_MAX_LEVEL_EQUATOR_SEGMENTS
    this.spanCap = Math.max(1, Math.floor(map.width / 4))
    // единственное, что зависит от РАДИУСА, а не от карты — потому и весь
    // остальной блок ниже запекается пер-карту, а не пер-тело
    this.equatorTexelMeters = (TWO_PI * radiusKm * 1000) / map.width

    // Запечённый компаньон, если он приехал с картой и сошёлся с ней
    // (`HeightFieldStorage` сверяет отпечаток и калибровку ДО прикрепления —
    // сюда payload приходит уже доверенным), иначе — тот же счёт, что и
    // раньше. Это единственная развилка: дальше обе ветки неотличимы.
    // ВАЖНО: computeAux читает карту через sampleMeters/raw, не через
    // heightMeters — полоса ниже не должна задваиваться в ε/клиренсе.
    let aux = map.aux ?? computedAuxByMap.get(map)
    if (!aux) {
      aux = this.computeAux(block)
      computedAuxByMap.set(map, aux)
    }

    this.usedBakedAux = map.aux !== undefined
    this.clearanceGrid = aux.clearanceGrid
    this.clearanceGridWidth = aux.blocksX
    this.clearanceGridHeight = aux.blocksY
    this.clearanceCellEquatorArcMeters = (TWO_PI * radiusKm * 1000) / aux.blocksX
    this.maxClearanceMeters = aux.maxClearanceMeters
    this.maxSagMeters = aux.maxSagMeters
    this.mapMaxClearanceMeters = aux.maxClearanceMeters
    this.mapMaxSagMeters = aux.maxSagMeters
    this.levelErrorMeters = aux.levelErrorMeters
    this.block = block
    this.hurst = terrainHurst(
      aux.levelErrorMeters[TERRAIN_QUADTREE_MIN_LEVEL],
      aux.levelErrorMeters[TERRAIN_QUADTREE_MIN_LEVEL + 1]
    )
    this.nodeMaxHeightMetersPyramid = aux.nodeMaxHeightMetersPyramid
    this.nodeErrorMetersPyramid = aux.nodeErrorMetersPyramid

    this.bedrock = midbandParams.bedrockStrength > 0 ? new BedrockField(midbandParams, radiusKm * 1000) : null
    this.maxDetailLevel = this.bedrock?.landforms
      ? landformDetailLevel(this.bedrock.canonicalStepMeters)
      : TERRAIN_QUADTREE_MAX_LEVEL
    this.bedrockSlope =
      this.bedrock === null
        ? null
        : new BedrockSlope((u, v) => this.sampleMeters(u, v), map.width, map.height, radiusKm * 1000, {
            min: map.minMeters,
            max: map.maxMeters
          })
    const reliefRange = 2 * ((this.bedrock?.maxAmplitudeMeters ?? 0) + (this.bedrock?.landforms?.maxAmplitudeMeters ?? 0))
    this.maxClearanceMeters += reliefRange
    this.maxSagMeters += reliefRange
    if (midbandParams.midbandStrength > 0) {
      // Спектр прежней L8-поверхности фиксирован: более плотная сетка не
      // добавляет новые октавы и сохраняет канон высоты/коллизий/теней.
      this.midband = new MidbandField(
        midbandParams,
        midbandWavelengthMeters(this.equatorTexelMeters, midbandParams),
        radiusKm * 1000,
        (2 * (TWO_PI * radiusKm * 1000)) / terrainEquatorSegmentsAtLevel(TERRAIN_RELIEF_MODEL_LEVEL)
      )
    } else {
      this.midband = null
    }
    this.envelopeGrid =
      this.midband !== null
        ? new MidbandEnvelopeGrid((u, v) => this.sampleMeters(u, v), map.width, map.height, radiusKm * 1000)
        : null
    this.maxHeightWithMidbandMeters = map.maxMeters + this.midbandMaxAmplitudeMeters
    this.collisionBounds = new TerrainCollisionBounds({
      map,
      maxDetailLevel: this.maxDetailLevel,
      radiusMeters: radiusKm * 1000,
      maxSagMeters: aux.maxSagMeters,
      marginMeters: CLEARANCE_MARGIN_METERS,
      sampleMap: (u, v) => this.sampleMeters(u, v),
      sampleSag: (u, v) => this.sampleSag(u, v),
      midband: this.midband,
      bedrock: this.bedrock,
      bedrockSlope: this.bedrockSlope,
      envelope: this.envelopeGrid,
      params: midbandParams
    })

    // ε-добавка полосы по уровням — см. докблок поля midbandErrorTable.
    // Считается ПОСЛЕ midband: без полосы (null) добавка тождественно 0 на
    // всех уровнях, ветка residualAmplitudeMeters не звана вовсе
    const midbandErrorTable = new Float64Array(this.maxDetailLevel + 1)
    this.selectionErrorTable = new Float64Array(midbandErrorTable.length)
    const forms = this.bedrock?.landforms
    for (let level = TERRAIN_QUADTREE_MIN_LEVEL; level <= this.maxDetailLevel; level++) {
      const stepMeters = (TWO_PI * radiusKm * 1000) / terrainEquatorSegmentsAtLevel(level)
      const baseError =
        (this.midband?.residualAmplitudeMeters(stepMeters) ?? 0) +
        (this.bedrock?.residualAmplitudeMeters(stepMeters) ?? 0)
      const residual = forms?.residualAmplitudeMeters(stepMeters) ?? 0
      // Балансируем плотность сетки по характерному отклонению, а юбки
      // сохраняют полный запас на редкое наложение двух глубоких чаш.
      midbandErrorTable[level] = baseError + residual
      this.selectionErrorTable[level] = baseError + (forms?.selectionErrorMeters(stepMeters) ?? 0)
    }
    this.midbandErrorTable = midbandErrorTable
  }

  /**
   * Тот самый проход по карте, ради выноса которого заведён компаньон: сетка
   * провиса, ε-пирамида уровней, пирамида честных максимумов узлов. Порядка
   * секунды на карте 8192×4096 — в рантайме это кадр-фриз в момент доезда
   * карты, поэтому штатно результат приходит запечённым
   * (`scripts/build-terrain-aux.ts`), а эта ветка остаётся фолбэком на случай
   * отсутствующего или протухшего компаньона.
   *
   * blockMin/blockMax/blocksX/blocksY служат только ε-пирамиде и билдеру
   * пирамиды максимумов — не хранятся полями тела (2 МБ на карту Луны),
   * передаются аргументами и умирают локалами этого метода.
   */
  private computeAux(block: number): TerrainAuxPayload {
    const built = this.buildClearanceGrid(block, this.metersPerRaw)
    const errors = this.buildGeometricErrors(
      block,
      this.metersPerRaw,
      built.blockMin,
      built.blockMax,
      built.blocksX,
      built.blocksY
    )
    // константное поле (вода): шероховатости нет ни у одного узла, обе
    // пирамиды ему структурно не нужны — ε берётся по-уровневая (кривизна сферы)
    const constantField = this.map.minMeters === this.map.maxMeters

    return {
      blocksX: built.blocksX,
      blocksY: built.blocksY,
      maxClearanceMeters: built.maxClearance,
      maxSagMeters: built.maxSag,
      clearanceGrid: built.grid,
      levelErrorMeters: errors.levelErrorMeters,
      nodeMaxHeightMetersPyramid: constantField
        ? null
        : this.buildNodeMaxHeightPyramid(block, built.blockMax, built.blocksX, built.blocksY),
      nodeErrorMetersPyramid: constantField
        ? null
        : this.buildNodeErrorPyramid(
            block,
            built.blockMin,
            built.blockMax,
            built.blocksX,
            built.blocksY,
            errors.levelErrorMeters,
            errors.anchorMeters,
            errors.wideAnchor
          )
    }
  }

  /**
   * Производное состояние поля для запечки в компаньон. Отдаёт ЖИВЫЕ массивы
   * (не копии): единственный вызывающий — офлайн-скрипт сборки ассета, он их
   * только сериализует, а лишняя копия сетки провиса на 50 тел — лишние
   * 100 МБ пикового heap'а на прогон.
   *
   * Метод существует ровно затем, чтобы второй реализации формул НЕ БЫЛО:
   * скрипт строит настоящее поле и забирает у него посчитанное, поэтому
   * запечённое равно вычисленному по построению, а не по сверке двух кодов
   * (болезнь slope-карт, где энкодер и GLSL-декод держатся ручным контрактом
   * SLOPE_RANGE).
   */
  public exportAux(): TerrainAuxPayload {
    return {
      blocksX: this.clearanceGridWidth,
      blocksY: this.clearanceGridHeight,
      maxClearanceMeters: this.mapMaxClearanceMeters,
      maxSagMeters: this.mapMaxSagMeters,
      clearanceGrid: this.clearanceGrid,
      levelErrorMeters: this.levelErrorMeters,
      nodeMaxHeightMetersPyramid: this.nodeMaxHeightMetersPyramid,
      nodeErrorMetersPyramid: this.nodeErrorMetersPyramid
    }
  }

  /** Ссылка на переданную карту — воркер получает её копию. */
  public get heightMap(): HeightMapData {
    return this.map
  }

  public get minMeters(): number {
    return this.map.minMeters
  }

  public get maxMeters(): number {
    return this.map.maxMeters
  }

  /**
   * Развёртка SphereGeometry: x = −cos(φ)·sinθ, y = cosθ, z = sin(φ)·sinθ,
   * u = φ/2π, v карты = θ/π (0 = север; у самой геометрии uv.y = 1 − v).
   * dir должен быть нормализован.
   */
  public dirToUv(dir: Vector3, out: Vector2): Vector2 {
    let phi = Math.atan2(dir.z, -dir.x)
    if (phi < 0) phi += TWO_PI

    out.x = phi / TWO_PI
    out.y = Math.acos(Math.min(Math.max(dir.y, -1), 1)) / Math.PI

    return out
  }

  /**
   * Билинейка на полутекселях: wrap долготы (шов меридиана), кламп широты (полюса).
   * Ближе полутекселя к полюсу крайняя строка сводится к её среднему линейно по
   * расстоянию до полюса: высота в точке полюса одна, наклонная плоскость через
   * полюс (h ∝ r·cos φ на кольце) воспроизводится точно.
   */
  public sampleMeters(u: number, v: number): number {
    const { width, height, minMeters, maxMeters, data } = this.map

    let x = (u - Math.floor(u)) * width - 0.5
    if (x < 0) x += width
    // f64-округление x+width может дать ровно width — кламп в последний тексель, fx=1 доносит вес до текселя 0
    const x0 = Math.min(Math.floor(x), width - 1)
    const x1 = (x0 + 1) % width
    const fx = x - x0

    const texelsFromNorth = Math.min(Math.max(v, 0), 1) * height
    const y = Math.min(Math.max(texelsFromNorth - 0.5, 0), height - 1)
    const y0 = Math.floor(y)
    const y1 = Math.min(y0 + 1, height - 1)
    const fy = y - y0

    const h00 = data[y0 * width + x0]
    const h10 = data[y0 * width + x1]
    const h01 = data[y1 * width + x0]
    const h11 = data[y1 * width + x1]

    let raw = (h00 * (1 - fx) + h10 * fx) * (1 - fy) + (h01 * (1 - fx) + h11 * fx) * fy

    const texelsFromSouth = height - texelsFromNorth
    if (texelsFromNorth < 0.5) raw = this.poleNorthRaw + (raw - this.poleNorthRaw) * 2 * texelsFromNorth
    else if (texelsFromSouth < 0.5) raw = this.poleSouthRaw + (raw - this.poleSouthRaw) * 2 * texelsFromSouth

    return minMeters + (raw / 65535) * (maxMeters - minMeters)
  }

  /** Шаг вершинной сетки уровня по экватору, метры: 2πR / (4·2^L·segments); segments — сетка патча (тесты строят на 8). */
  public vertexStepMeters(level: number, segments: number = TERRAIN_PATCH_SEGMENTS): number {
    return (TWO_PI * this.radiusKm * 1000) / (CUBE_EQUATOR_FACES * 2 ** level * segments)
  }

  /** Полная амплитуда полосы, метры (0 без полосы). */
  public get midbandMaxAmplitudeMeters(): number {
    return (
      (this.midband?.maxAmplitudeMeters ?? 0) +
      (this.bedrock?.maxAmplitudeMeters ?? 0) +
      (this.bedrock?.landforms?.maxAmplitudeMeters ?? 0)
    )
  }

  /** Для цвета локальных выходов и осыпей исключаем орбитальный масштаб. */
  public get midbandShadeAmplitudeMeters(): number {
    return this.midbandMaxAmplitudeMeters - (this.bedrock?.landforms?.basinAmplitudeMeters ?? 0)
  }

  /**
   * Высота И наклон полосы одним вызовом по УЖЕ посчитанному uv — единственная
   * точка входа (heightMeters/midbandTilt и мешер зовут её, второй dirToUv не
   * нужен нигде). Нули, когда отключены и шум, и геометрические уступы.
   * `stepMeters` — шаг вершин уровня, по нему взвешены октавы; 0 — вся полоса.
   * `withTilt` — нужен ли наклон: производная огибающей стоит четырёх выборок
   * сетки и карты, высоте (коллизия) она не нужна.
   * `parentOut` (при `parentStepMeters >= 0`) — та же полоса на шаге родителя, что дал бы
   * отдельный вызов, но тем же проходом шума.
   * `splitMapSlope` — мешер передаёт DEM-отклик уступов отдельно, чтобы
   * шейдер применил его к своему фильтрованному уклону карты.
   */
  public midbandSample(
    dir: Vector3,
    u: number,
    v: number,
    mapMeters: number,
    out: MidbandSample,
    stepMeters: number = 0,
    withTilt: boolean = true,
    parentStepMeters: number = -1,
    parentOut: MidbandSample | null = null,
    splitMapSlope = false
  ): MidbandSample {
    if (out.basinHeightMeters !== undefined) out.basinHeightMeters = 0
    if (parentOut?.basinHeightMeters !== undefined) parentOut.basinHeightMeters = 0
    if (splitMapSlope) {
      out.mapSlopeScale = 0
      if (parentOut !== null) parentOut.mapSlopeScale = 0
    }
    if (this.midband === null || this.envelopeGrid === null) {
      if (parentOut !== null) {
        parentOut.heightMeters = 0
        parentOut.tiltE = 0
        parentOut.tiltN = 0
        parentOut.octaveWeightSum = 0
        parentOut.envelope = 0
      }

      out.heightMeters = 0
      out.tiltE = 0
      out.tiltN = 0
      out.octaveWeightSum = 0
      out.envelope = 0

      if (this.bedrock !== null)
        this.addBedrockSample(
          dir,
          u,
          v,
          mapMeters,
          out,
          stepMeters,
          withTilt,
          parentStepMeters,
          parentOut,
          splitMapSlope
        )
      return out
    }

    const wet = waterRegion(this.midbandParams.waterCaps, dir) > 0
    const coastHeight = wet ? mapMeters : null
    const env = this.envelopeGrid.sample(u, v, this.midbandEnvScratch)
    let gradE = 0
    let gradN = 0

    if (withTilt) {
      const cosLat = Math.hypot(dir.z, dir.x) // |UP × dir| — у полюса базиса нет
      if (cosLat > 1e-4) {
        // разность вперёд по u (восток) и −v (север) от огибающей точки: карта и
        // сетка билинейны, внутри ячейки шаг 1 м даёт точную производную
        const radiusMeters = this.radiusKm * 1000
        const env0 = this.midband.envelope(env, coastHeight)
        const du = ENVELOPE_GRAD_STEP_METERS / (2 * Math.PI * radiusMeters * cosLat)
        const dv = ENVELOPE_GRAD_STEP_METERS / (Math.PI * radiusMeters)
        gradE = (this.envelopeAt(u + du, v, wet) - env0) / ENVELOPE_GRAD_STEP_METERS
        gradN = (this.envelopeAt(u, v - dv, wet) - env0) / ENVELOPE_GRAD_STEP_METERS
      }
    }

    // Уровни, уточняющие одну и ту же форму, сохраняют общий наклон
    // на совпадающих вершинах. Высота и нормаль для коллизий не фильтруются.
    const filter = splitMapSlope && this.bedrock?.landforms ? this.bedrock.canonicalStepMeters : 0
    this.midband.sample(dir.x, dir.y, dir.z, env, coastHeight, out, stepMeters, gradE, gradN, parentStepMeters, parentOut, filter)
    if (this.bedrock !== null)
      this.addBedrockSample(dir, u, v, mapMeters, out, stepMeters, withTilt, parentStepMeters, parentOut, splitMapSlope)
    return out
  }

  private addBedrockSample(
    dir: Vector3,
    u: number,
    v: number,
    mapMeters: number,
    out: MidbandSample,
    stepMeters: number,
    withTilt: boolean,
    parentStepMeters = -1,
    parentOut: MidbandSample | null = null,
    splitMapSlope = false
  ): void {
    const layer = this.bedrock!
    const cosLat = Math.hypot(dir.x, dir.z)
    const wet = waterRegion(this.midbandParams.waterCaps, dir) > 0
    const slope = this.bedrockSlope!.sample(u, v, cosLat)
    let mapE = 0,
      mapN = 0,
      heightE = mapMeters,
      heightN = mapMeters,
      slopeE = slope,
      slopeN = slope,
      cosN = cosLat
    if (withTilt && cosLat > 1e-8) {
      const radius = this.radiusKm * 1000
      const du = ENVELOPE_GRAD_STEP_METERS / (2 * Math.PI * radius * cosLat)
      const dv = ENVELOPE_GRAD_STEP_METERS / (Math.PI * radius)
      heightE = this.sampleMeters(u + du, v)
      heightN = this.sampleMeters(u, v - dv)
      mapE = (heightE - mapMeters) / ENVELOPE_GRAD_STEP_METERS
      mapN = (heightN - mapMeters) / ENVELOPE_GRAD_STEP_METERS
      cosN = Math.max(
        0,
        cosLat * Math.cos(ENVELOPE_GRAD_STEP_METERS / radius) - dir.y * Math.sin(ENVELOPE_GRAD_STEP_METERS / radius)
      )
      slopeE = this.bedrockSlope!.sample(u + du, v, cosLat)
      slopeN = this.bedrockSlope!.sample(u, v - dv, cosN)
    }
    const count = parentOut !== null && parentStepMeters >= 0 ? 2 : 1
    for (let sampleIndex = 0; sampleIndex < count; sampleIndex++) {
      const target = sampleIndex === 0 ? out : parentOut!
      const step = sampleIndex === 0 ? stepMeters : parentStepMeters
      const envelope = layer.envelope(slope, mapMeters, cosLat, step, wet)
      const gradE = withTilt
        ? (layer.envelope(slopeE, heightE, cosLat, step, wet) - envelope) / ENVELOPE_GRAD_STEP_METERS
        : 0
      const gradN = withTilt ? (layer.envelope(slopeN, heightN, cosN, step, wet) - envelope) / ENVELOPE_GRAD_STEP_METERS : 0
      layer.addSample(dir, mapMeters, envelope, mapE, mapN, gradE, gradN, target, withTilt, splitMapSlope)
      layer.landforms?.addSample(
        dir, mapMeters, slope, step, target, withTilt, mapE, mapN,
        (slopeE - slope) / ENVELOPE_GRAD_STEP_METERS,
        (slopeN - slope) / ENVELOPE_GRAD_STEP_METERS
      )
      if (envelope > 0) {
        target.envelope = Math.max(target.envelope, envelope)
        target.octaveWeightSum = Math.max(target.octaveWeightSum, 1)
      }
    }
  }

  private envelopeAt(u: number, v: number, wet: boolean): number {
    return this.midband!.envelope(this.envelopeGrid!.sample(u, v, this.envGradScratch), wet ? this.sampleMeters(u, v) : null)
  }

  /** Канон высоты: карта + средняя полоса + уступы; при обоих выключенных слоях — бит-в-бит карта. */
  public heightMeters(dir: Vector3): number {
    const uv = this.dirToUv(dir, this.uvScratch)
    const base = this.sampleMeters(uv.x, uv.y)
    const sample = this.midbandSample(dir, uv.x, uv.y, base, this.midbandSampleScratch, 0, false)

    return base + sample.heightMeters
  }

  /**
   * Высота ТОЛЬКО карты, без полосы — для мест,
   * где полоса уже учтена отдельно (глобальным падом/аналитической ε), и
   * повторная попиксельная оценка полосы избыточна. Пример — центр
   * ограничивающей сферы узла квадродерева (`terrainQuadtreeSelect`):
   * `nodeBoundingSphereRadiusUnits` уже несёт `2·maxAmplitude` полосы в паде,
   * попиксельный `heightMeters` в центре узла был лишним обращением к
   * `MidbandField.sample` (3 октавы `snoiseGrad3`) на КАЖДЫЙ посещённый узел
   * каждый кадр — 0.8–1.4 мс/кадр/тело по замеру, при том что итог всё равно
   * тонет в паде.
   */
  public mapHeightMeters(dir: Vector3): number {
    const uv = this.dirToUv(dir, this.uvScratch)

    return this.sampleMeters(uv.x, uv.y)
  }

  public bedrockTalusCoverage(dir: Vector3): number {
    return this.bedrockCoverage(dir, 'talusCoverage')
  }

  public bedrockLedgeCoverage(dir: Vector3): number {
    return this.bedrockCoverage(dir, 'ledgeCoverage')
  }

  private bedrockCoverage(dir: Vector3, kind: 'talusCoverage' | 'ledgeCoverage'): number {
    if (!this.bedrock || !this.bedrockSlope) return 0
    const uv = this.dirToUv(dir, this.uvScratch)
    return this.bedrock[kind](dir, this.sampleMeters(uv.x, uv.y),
      this.bedrockSlope.sample(uv.x, uv.y, Math.hypot(dir.x, dir.z)))
  }

  public debrisCoverage(dir: Vector3, slope: number): number {
    const forms = this.bedrock?.landforms
    if (!forms) return 0
    const map = this.midbandParams.waterLevelMeters === null ? 0 : this.mapHeightMeters(dir)
    return forms.debrisCoverage(dir, map, slope)
  }

  /** Наклон полосы (tan) в местном базисе E/N точки; `(0, 0)` без полосы. `stepMeters` — шаг вершин уровня, 0 — вся полоса. */
  public midbandTilt(dir: Vector3, out: Vector2, stepMeters: number = 0): Vector2 {
    const uv = this.dirToUv(dir, this.uvScratch)
    const mapMeters = this.sampleMeters(uv.x, uv.y)
    const sample = this.midbandSample(dir, uv.x, uv.y, mapMeters, this.midbandSampleScratch, stepMeters)

    return out.set(sample.tiltE, sample.tiltN)
  }

  public surfaceRadiusUnits(dir: Vector3): number {
    return toThreeJSUnits(this.radiusKm + this.heightMeters(dir) / 1000)
  }

  /**
   * Радиус водной оболочки в юнитах three.js: R + уровень, БЕЗ рельефа —
   * та же геометрия, что и константное поле воды (`constantHeightField`), но
   * вычисляется на лету по параметру, а не хранится: поле высот делится по
   * (карта, радиус) в `terrainHeightFieldFor` и не знает уровня воды тела —
   * несколько тел с одной картой могут иметь разные уровни (или не иметь его
   * вовсе). Потребитель (`CameraCollision`) берёт max(surfaceRadiusUnits,
   * этот радиус) там, где пол контакта обязан подниматься до воды.
   */
  public waterSurfaceRadiusUnits(waterLevelMeters: number): number {
    return toThreeJSUnits(this.radiusKm + waterLevelMeters / 1000)
  }

  /** Локальный запас на провис визуальной сетки в направлении dir̂, всегда ≥ CLEARANCE_MARGIN_METERS. */
  public clearanceMeters(dir: Vector3): number {
    const uv = this.dirToUv(dir, this.uvScratch)

    return this.sampleClearance(uv.x, uv.y) + this.collisionBounds.bedrockSagMeters(dir)
  }

  /**
   * Билинейка по сетке провиса — те же полутекселные конвенции, что и
   * `sampleMeters` (wrap по u, кламп по v). Индексы gridW/gridH — это
   * blocksX/blocksY (`buildClearanceGrid`), равномерны только при ширине
   * карты, кратной block — иначе последняя ячейка по каждой оси у́же
   * остальных (Math.ceil), сама интерполяция это не ломает.
   */
  private sampleClearance(u: number, v: number): number {
    const w = this.clearanceGridWidth
    const h = this.clearanceGridHeight
    const grid = this.clearanceGrid

    let x = (u - Math.floor(u)) * w - 0.5
    if (x < 0) x += w
    // f64-округление x+w может дать ровно w — тот же кламп, что в sampleMeters/sampleSag
    const x0 = Math.min(Math.floor(x), w - 1)
    const x1 = (x0 + 1) % w
    const fx = x - x0

    const y = Math.min(Math.max(Math.min(Math.max(v, 0), 1) * h - 0.5, 0), h - 1)
    const y0 = Math.floor(y)
    const y1 = Math.min(y0 + 1, h - 1)
    const fy = y - y0

    const c00 = grid[y0 * w + x0]
    const c10 = grid[y0 * w + x1]
    const c01 = grid[y1 * w + x0]
    const c11 = grid[y1 * w + x1]

    return (c00 * (1 - fx) + c10 * fx) * (1 - fy) + (c01 * (1 - fx) + c11 * fx) * fy
  }

  /** Радиус коллизии: поверхность плюс клиренс, оба в юнитах three.js. */
  public collisionRadiusUnits(dir: Vector3): number {
    return this.surfaceRadiusUnits(dir) + toThreeJSUnits(this.clearanceMeters(dir) / 1000)
  }

  /** Верхняя граница поточечного пола на всей малой дуге, без воды. */
  public collisionRadiusUpperBoundUnits(fromDir: Vector3, toDir: Vector3): number {
    return toThreeJSUnits(this.radiusKm + this.collisionBounds.heightUpperMeters(fromDir, toDir) / 1000)
  }

  /**
   * Честный ПОТОЧЕЧНЫЙ провис в направлении dir̂, метры — без сеточного
   * MAX-размазывания (см. докблок класса, двухслойная модель). Формула та
   * же, что и в `buildClearanceGrid` (max из север-южной второй разности,
   * перекрёстного члена билинейной ячейки и кривизнной восток-западной
   * оценки по окну вершинного пролёта, `sagWindow`/`ewCurvatureRaw`) —
   * вычисляется на лету для четырёх текселей вокруг dir̂ и билинейно
   * блендится теми же полутекселными конвенциями, что `sampleMeters`.
   * Блендинг НАМЕРЕННО кусочно-непрерывный, а не кусочно-константный по
   * текселям — иначе пол камеры ступенчатый на границах текселей (тот же
   * урок этапа 2, что и у сетки клиренса). Побочный эффект: бленд формально
   * может НЕДООЦЕНИТЬ пиковый провис где-то между четырьмя текселями (сама
   * функция провиса не билинейна) — осознанно принято: это честный ПОЛ под
   * камеру (визуальный стражи от протыкания рельефа), не физика, а margin в
   * CameraCollision остаётся сверху; последствие недооценки — не туннель, а
   * не более чем транзиентный клип кромки у самой границы текселя.
   */
  public sagMeters(dir: Vector3): number {
    const uv = this.dirToUv(dir, this.uvScratch)

    return this.sampleSag(uv.x, uv.y) + this.collisionBounds.bedrockSagMeters(dir)
  }

  private sampleSag(u: number, v: number): number {
    const { width, height } = this.map

    let x = (u - Math.floor(u)) * width - 0.5
    if (x < 0) x += width
    const x0 = Math.min(Math.floor(x), width - 1)
    const x1 = (x0 + 1) % width
    const fx = x - x0

    const y = Math.min(Math.max(Math.min(Math.max(v, 0), 1) * height - 0.5, 0), height - 1)
    const y0 = Math.floor(y)
    const y1 = Math.min(y0 + 1, height - 1)
    const fy = y - y0

    const s00 = this.texelSagRaw(x0, y0)
    const s10 = this.texelSagRaw(x1, y0)
    const s01 = this.texelSagRaw(x0, y1)
    const s11 = this.texelSagRaw(x1, y1)

    const raw = (s00 * (1 - fx) + s10 * fx) * (1 - fy) + (s01 * (1 - fx) + s11 * fx) * fy

    return raw * this.metersPerRaw
  }

  /**
   * Поточечная оценка провиса на целочисленном текселе (x,y), raw-единицы —
   * та же формула, что в `buildClearanceGrid` (общие `sagWindow`/
   * `ewCurvatureRaw`), но БЕЗ пакетной оптимизации: там кривизнная сумма и
   * размах строятся для целой строки разом (префиксы и монотонные деки),
   * здесь — разовый запрос, честный O(окно) проход. У экватора окно сжато в
   * тексель — O(1); у самого полюса пролёт капается на `spanCap` (четверть
   * ширины карты) — дорогой, но редкий случай (камера у полюса).
   */
  private texelSagRaw(x: number, y: number): number {
    const { width, height, data } = this.map
    const v = (y + 0.5) / height
    const stepTexels = Math.min(this.spanCap, this.equatorStepTexels / Math.sin(Math.PI * v))
    if (stepTexels > 8) return this.sagRow(y, stepTexels)[x]
    const xHi = x === width - 1 ? 0 : x + 1
    const yLo = y === 0 ? 0 : y - 1
    const yHi = y === height - 1 ? height - 1 : y + 1
    const row = y * width
    const rowLo = yLo * width
    const rowHi = yHi * width
    const raw = data[row + x]

    const d2y = data[rowLo + x] - 2 * raw + data[rowHi + x]
    const cross = raw - data[row + xHi] - data[rowHi + x] + data[rowHi + xHi]
    const nsComponent = 0.5 * Math.abs(d2y)
    const crossComponent = 0.5 * Math.abs(cross)

    const window = sagWindow(stepTexels, this.spanCap)

    let absD2Sum = absD2At(data, row, width, x)
    for (let i = 1; i <= window.whole; i++) {
      absD2Sum += absD2At(data, row, width, x - i) + absD2At(data, row, width, x + i)
    }
    if (window.fraction > 0) {
      const edge = window.whole + 1
      absD2Sum += window.fraction * (absD2At(data, row, width, x - edge) + absD2At(data, row, width, x + edge))
    }

    let ewComponent = ewCurvatureRaw(stepTexels, absD2Sum)

    if (stepTexels > 1) {
      // потолок-размах: у полюса кривизнная сумма растёт быстрее любой
      // реальной амплитуды (см. докблок ewCurvatureRaw). Окно ±ceil(пролёт) —
      // объединение обеих хорд, примыкающих к текселю
      const span = Math.max(1, Math.min(this.spanCap, Math.ceil(stepTexels)))
      let lo = 65535
      let hi = 0
      for (let dx = -span; dx <= span; dx++) {
        const xi = (((x + dx) % width) + width) % width
        const value = data[row + xi]
        if (value < lo) lo = value
        if (value > hi) hi = value
      }
      ewComponent = Math.min(ewComponent, hi - lo)
    }

    return Math.max(ewComponent, nsComponent, crossComponent)
  }

  /** Та же формула texelSagRaw, но вся строка за O(width), как у билдера aux. */
  private sagRow(y: number, stepTexels: number): Float64Array {
    const cached = this.sagRows.get(y)
    if (cached !== undefined) {
      this.sagRows.delete(y)
      this.sagRows.set(y, cached)
      return cached
    }
    const { width, height, data } = this.map
    const row = y * width,
      rowLo = Math.max(0, y - 1) * width,
      rowHi = Math.min(height - 1, y + 1) * width
    const prefix = new Float64Array(width + 1)
    // Все слагаемые целые Uint16-разности: сумма/вычитание префиксов точны.
    for (let x = 0; x < width; x++) prefix[x + 1] = prefix[x] + absD2At(data, row, width, x)
    const span = Math.max(1, Math.min(this.spanCap, Math.ceil(stepTexels)))
    const bufLen = width + 2 * span
    const ranges = new Float32Array(width)
    slidingRangeWrap(
      data,
      row,
      width,
      span,
      new Uint16Array(bufLen),
      new Int32Array(bufLen),
      new Int32Array(bufLen),
      ranges
    )
    const window = sagWindow(stepTexels, this.spanCap)
    const values = new Float64Array(width)
    for (let x = 0; x < width; x++) {
      let sum = circularSum(prefix, prefix[width], width, x - window.whole, 2 * window.whole + 1)
      if (window.fraction > 0) {
        const edge = window.whole + 1
        sum += window.fraction * (absD2At(data, row, width, x - edge) + absD2At(data, row, width, x + edge))
      }
      const xHi = (x + 1) % width,
        raw = data[row + x]
      const ns = 0.5 * Math.abs(data[rowLo + x] - 2 * raw + data[rowHi + x])
      const cross = 0.5 * Math.abs(raw - data[row + xHi] - data[rowHi + x] + data[rowHi + xHi])
      values[x] = Math.max(Math.min(ewCurvatureRaw(stepTexels, sum), ranges[x]), ns, cross)
    }
    if (this.sagRows.size >= 8) this.sagRows.delete(this.sagRows.keys().next().value!)
    this.sagRows.set(y, values)
    return values
  }

  /**
   * Нормаль карты с геометрическими уступами — для скольжения камеры. Метрический
   * базис по-восточному расширяется как в slope-энкодере: у полюсов ±1 тексель
   * усиливал бы квантование высот в 1/cos раз.
   */
  public surfaceNormalLocal(dir: Vector3, out: Vector3): Vector3 {
    const east = this.eastScratch.copy(TerrainHeightField.UP).cross(dir)
    const cosLat = east.length()

    if (cosLat < 1e-4) return out.copy(dir) // полюс: тангенс вырожден

    east.divideScalar(cosLat)
    const north = this.northScratch.copy(dir).cross(east)

    const { width, height } = this.map
    const uv = this.dirToUv(dir, this.uvScratch)
    const radiusMeters = this.radiusKm * 1000

    const span = Math.max(1, Math.min(Math.floor(width / 4), Math.round(1 / cosLat)))
    const texelArc = (2 * Math.PI * radiusMeters * cosLat) / width
    const northArc = (Math.PI * radiusMeters) / height

    let gradEast =
      (this.sampleMeters(uv.x + span / width, uv.y) - this.sampleMeters(uv.x - span / width, uv.y)) /
      (2 * span * texelArc)
    let gradNorth =
      (this.sampleMeters(uv.x, uv.y - 1 / height) - this.sampleMeters(uv.x, uv.y + 1 / height)) / (2 * northArc)

    if (this.bedrock !== null) {
      // Bedrock deforms the local DEM gradient. Combining it with a texel-smoothed
      // base can reverse the normal at a flat-to-steep DEM kink.
      const map = this.sampleMeters(uv.x, uv.y)
      const du = ENVELOPE_GRAD_STEP_METERS / (2 * Math.PI * radiusMeters * cosLat)
      const dv = ENVELOPE_GRAD_STEP_METERS / (Math.PI * radiusMeters)
      gradEast = (this.sampleMeters(uv.x + du, uv.y) - map) / ENVELOPE_GRAD_STEP_METERS
      gradNorth = (this.sampleMeters(uv.x, uv.y - dv) - map) / ENVELOPE_GRAD_STEP_METERS
      const bed = this.midbandSampleScratch
      bed.heightMeters = bed.tiltE = bed.tiltN = bed.envelope = bed.octaveWeightSum = 0
      this.addBedrockSample(dir, uv.x, uv.y, map, bed, 0, true)
      gradEast += bed.tiltE
      gradNorth += bed.tiltN
    }
    return out.copy(dir).addScaledVector(east, -gradEast).addScaledVector(north, -gradNorth).normalize()
  }

  /**
   * Строит сетку провиса за один текселный проход: на каждый тексель —
   * поточечная оценка провиса хорды между соседними вершинами максимального
   * уровня (max из север-южной второй разности, перекрёстного члена
   * билинейной ячейки и кривизнной восток-западной оценки — см. докблок
   * класса). Восток-западная сумма |вторых разностей| берётся по окну
   * вершинного пролёта через ПРЕФИКСЫ строки (O(1) на окно любой ширины —
   * к полюсу оно растёт до четверти карты, и наивный проход был бы
   * квадратичным); её потолок-размах — по тому же окну через монотонные
   * деки (`slidingRangeWrap`, тоже O(width)). Оценки MAX-сворачиваются в ячейки
   * block, затем дилатация 3×3 с запасом. Долгота заворачивается, широта
   * клампится — как всюду в этом классе. Заодно строит blockMin/blockMax
   * (для ε-пирамиды) — тот же по-текселный проход, без лишнего обхода карты.
   */
  private buildClearanceGrid(
    block: number,
    metersPerRaw: number
  ): {
    grid: Float32Array
    width: number
    height: number
    maxClearance: number
    maxSag: number
    blockMin: Uint16Array
    blockMax: Uint16Array
    blocksX: number
    blocksY: number
  } {
    const { width, height, data } = this.map
    const blocksX = Math.ceil(width / block)
    const blocksY = Math.ceil(height / block)

    const blockMin = new Uint16Array(blocksX * blocksY).fill(65535)
    const blockMax = new Uint16Array(blocksX * blocksY)
    const pointSag = new Float32Array(blocksX * blocksY) // raw-единицы, MAX по текселям блока

    const equatorStepTexels = this.equatorStepTexels
    const spanCap = this.spanCap

    // буферы скользящего окна восток-запад для приполярных строк —
    // переиспользуются между строками, без аллокаций в горячем цикле
    const bufLen = width + 2 * spanCap
    const padded = new Uint16Array(bufLen)
    const maxDequeIdx = new Int32Array(bufLen)
    const minDequeIdx = new Int32Array(bufLen)
    const ewRange = new Float32Array(width)
    // кривизнная сумма строки: |вторые разности| и их префиксы — сумма по
    // окну любой ширины за O(1), так что растущее к полюсу окно не делает
    // проход по строке квадратичным
    const absD2Row = new Float64Array(width)
    const absD2Prefix = new Float64Array(width + 1)

    for (let y = 0; y < height; y++) {
      const by = Math.min(Math.floor(y / block), blocksY - 1)
      const yLo = y === 0 ? 0 : y - 1
      const yHi = y === height - 1 ? height - 1 : y + 1
      const rowLo = yLo * width
      const row = y * width
      const rowHi = yHi * width

      const v = (y + 0.5) / height
      const cosLat = Math.sin(Math.PI * v)
      // Вершинный пролёт максимального уровня в текселях. Округления НЕТ —
      // ни ceil, ни round: окно кривизнной суммы растёт непрерывно (дробный
      // вес крайней пары, см. sagWindow), и порог округления, который прежде
      // и создавал ступеньку оценки на широте, здесь просто не нужен
      const stepTexels = Math.min(spanCap, equatorStepTexels / cosLat)
      const window = sagWindow(stepTexels, spanCap)
      // потолок-размах нужен только там, где пролёт шире текселя: ниже
      // половина второй разности размах не пробивает никогда (см. ewCurvatureRaw)
      const capped = stepTexels > 1

      if (capped) {
        const span = Math.max(1, Math.min(spanCap, Math.ceil(stepTexels)))
        slidingRangeWrap(data, row, width, span, padded, maxDequeIdx, minDequeIdx, ewRange)
      }

      for (let x = 0; x < width; x++) absD2Row[x] = absD2At(data, row, width, x)
      for (let x = 0; x < width; x++) absD2Prefix[x + 1] = absD2Prefix[x] + absD2Row[x]
      const absD2Total = absD2Prefix[width]

      for (let x = 0; x < width; x++) {
        const xHi = x === width - 1 ? 0 : x + 1

        const raw = data[row + x]
        const b = by * blocksX + Math.min(Math.floor(x / block), blocksX - 1)
        if (raw < blockMin[b]) blockMin[b] = raw
        if (raw > blockMax[b]) blockMax[b] = raw

        const d2y = data[rowLo + x] - 2 * raw + data[rowHi + x]
        const cross = raw - data[row + xHi] - data[rowHi + x] + data[rowHi + xHi]
        const nsComponent = 0.5 * Math.abs(d2y)
        const crossComponent = 0.5 * Math.abs(cross)

        let absD2Sum = circularSum(absD2Prefix, absD2Total, width, x - window.whole, 2 * window.whole + 1)
        if (window.fraction > 0) {
          const edge = window.whole + 1
          absD2Sum +=
            window.fraction * (absD2Row[(((x - edge) % width) + width) % width] + absD2Row[(x + edge) % width])
        }

        let ewComponent = ewCurvatureRaw(stepTexels, absD2Sum)
        if (capped) ewComponent = Math.min(ewComponent, ewRange[x])

        const sag = Math.max(ewComponent, nsComponent, crossComponent)
        if (sag > pointSag[b]) pointSag[b] = sag
      }
    }

    // максимум ПОТОЧЕЧНОГО (недилатированного) sag по всей карте — max по
    // ячейкам here уже равен max по текселям (каждая ячейка сама max по
    // своим текселям, ассоциативность max) — калибрует maxSagMeters, лишнего
    // прохода по карте не требует
    let maxPointSagRaw = 0
    for (let i = 0; i < pointSag.length; i++) {
      if (pointSag[i] > maxPointSagRaw) maxPointSagRaw = pointSag[i]
    }
    const maxSag = maxPointSagRaw * metersPerRaw

    // дилатация 3×3 + запас: у границ ячеек нет обрывов клиренса
    const grid = new Float32Array(blocksX * blocksY)
    let maxClearance = 0
    for (let cy = 0; cy < blocksY; cy++) {
      for (let cx = 0; cx < blocksX; cx++) {
        let value = 0
        for (let dy = -1; dy <= 1; dy++) {
          const ny = Math.min(Math.max(cy + dy, 0), blocksY - 1)
          for (let dx = -1; dx <= 1; dx++) {
            const s = pointSag[ny * blocksX + ((cx + dx + blocksX) % blocksX)]
            if (s > value) value = s
          }
        }
        const c = cy * blocksX + cx
        grid[c] = value * metersPerRaw + CLEARANCE_MARGIN_METERS
        if (grid[c] > maxClearance) maxClearance = grid[c]
      }
    }

    return { grid, width: blocksX, height: blocksY, maxClearance, maxSag, blockMin, blockMax, blocksX, blocksY }
  }

  /**
   * ε-пирамида уровней (числитель SSE, глубина юбки): p99 размаха высот в
   * окне шага вершинной сетки уровня. Замеряется она РОВНО НА ДВУХ окнах —
   * ℓ1 (2×2 блока) и ℓ2 (1×1 блок, оно же разрешение карты провиса), — а
   * глубже экстраполируется, и закон экстраполяции здесь несущий.
   *
   * Он был линейным: «шаг вдвое мельче — ε вдвое меньше». Рельеф же
   * САМОПОДОБЕН: размах падает как шаг^H, где H (показатель Хёрста) у
   * планетных DEM 0.6–0.9, то есть заметно медленнее линейного. Занижение
   * от этого не постоянное, а НАКАПЛИВАЮЩЕЕСЯ с глубиной — замер на fBm с
   * энергией до Найквиста (карта 8192×4096, H=0.74): ε/честный p99 держался
   * 0.89 на измеренном ℓ2 и падал до 0.58 на ℓ6. Видимое следствие —
   * рельеф грубее, чем обещает ручка sseSplitPixels, и тем сильнее, чем
   * глубже уровень: полная детализация приходила на 50 км вместо 90.
   *
   * H не ручка и не константа — он замеряется по ТЕМ ЖЕ двум окнам, что уже
   * посчитаны: окно ℓ1 ровно вдвое шире окна ℓ2, значит их отношение и есть
   * 2^H. Проверено на синтетике с заданным показателем: замер по паре давал
   * 0.65 / 0.78 / 0.90 против заложенных 0.6 / 0.75 / 0.9.
   *
   * Ниже ТЕКСЕЛЯ самоподобие кончается: там уже не рельеф, а билинейка
   * карты, и она линейна — поэтому фрактальный закон работает до текселя,
   * а дальше ε падает ровно как шаг.
   *
   * Вычисляется один раз в конструкторе (и запекается в компаньон —
   * `TERRAIN_SAG_MODEL_VERSION` поднят, старые файлы отбраковываются).
   */
  private buildGeometricErrors(
    block: number,
    metersPerRaw: number,
    blockMin: Uint16Array,
    blockMax: Uint16Array,
    blocksX: number,
    blocksY: number
  ): { levelErrorMeters: Float64Array; anchorMeters: number; wideAnchor: boolean } {
    const { width } = this.map

    // окно 1×1 блок: размах внутри блока (та же по-блочная сетка, что и провис)
    const ranges1x1 = new Float64Array(blocksX * blocksY)
    for (let i = 0; i < ranges1x1.length; i++) {
      ranges1x1[i] = (blockMax[i] - blockMin[i]) * metersPerRaw
    }
    const p99_1x1 = percentile99(ranges1x1)

    // окно 2×2 блока: скользящее по всем позициям, долгота wrap, широта кламп
    const ranges2x2 = new Float64Array(blocksX * blocksY)
    for (let by = 0; by < blocksY; by++) {
      for (let bx = 0; bx < blocksX; bx++) {
        let lo = 65535
        let hi = 0
        for (let dy = 0; dy <= 1; dy++) {
          const ny = Math.min(by + dy, blocksY - 1)
          for (let dx = 0; dx <= 1; dx++) {
            const b = ny * blocksX + ((bx + dx) % blocksX)
            if (blockMin[b] < lo) lo = blockMin[b]
            if (blockMax[b] > hi) hi = blockMax[b]
          }
        }
        ranges2x2[by * blocksX + bx] = (hi - lo) * metersPerRaw
      }
    }
    const p99_2x2 = percentile99(ranges2x2)

    // окно 1×1 при block=1 тексель вырождено (размах одиночного отсчёта
    // всегда 0) — тогда p99(2×2) как консервативная база, юбка не проседает
    const p99_1x1_eff = p99_1x1 > 0 ? p99_1x1 : p99_2x2

    // Уровни 1 и 2 названы поимённо не по глубине дерева, а по БЛОЧНОМУ
    // базису: вершинный шаг ℓ2 равен ровно блоку, шаг ℓ1 — двум блокам
    // (`width / 2^(level+8)` против `block = width / CLEARANCE_GRID_BASE_SEGMENTS`
    // при TERRAIN_PATCH_SEGMENTS = 64 и CUBE_EQUATOR_FACES = 4). От
    // TERRAIN_MODEL_LEVEL эта пара не зависит вовсе — сдвинуть её может
    // только смена размера патча или базиса сетки провиса. Массив по
    // TERRAIN_MODEL_LEVEL (не MAX_LEVEL квадродерева) — уровни глубже
    // экстраполируются при чтении, см. `extrapolatedLevelErrorMeters`.
    const levelErrorMeters = new Float64Array(TERRAIN_MODEL_LEVEL + 1)
    levelErrorMeters[TERRAIN_QUADTREE_MIN_LEVEL] = p99_2x2
    levelErrorMeters[TERRAIN_QUADTREE_MIN_LEVEL + 1] = p99_1x1_eff

    // Показатель самоподобия рельефа, замеренный по ТЕМ ЖЕ двум окнам, что
    // уже посчитаны: окно ℓ1 ровно вдвое шире окна ℓ2, значит отношение их
    // p99 и есть 2^H. Своей ручки не заводится — H берётся из данных тела.
    // Плоская карта (обе p99 нулевые) отношения не имеет: log2(0/0) — NaN, и
    // он ушёл бы в СТЕПЕНЬ, отравив ε всех экстраполированных уровней. Ловится
    // только явной проверкой: `toBe(NaN)` в тестах проходит (Object.is(NaN,
    // NaN) — true), а ноль на NaN даёт снова NaN, не ноль.
    const hurst = terrainHurst(p99_2x2, p99_1x1_eff)

    for (let level = TERRAIN_QUADTREE_MIN_LEVEL + 2; level <= TERRAIN_MODEL_LEVEL; level++) {
      levelErrorMeters[level] = p99_1x1_eff * terrainLevelScale(width, level, block, hurst)
    }

    return { levelErrorMeters, anchorMeters: p99_1x1_eff, wideAnchor: !(p99_1x1 > 0) }
  }

  /**
   * Пер-узловой пирамидальный максимум высоты, метры — честный (не p99),
   * заменяет статистическую оценку «центр+k·ε» (ревью Task 5, фикс-раунд 1,
   * находка №1). Два прохода:
   *
   * (1) Лист `TERRAIN_MODEL_LEVEL` (глубина пирамиды — уровень калибровки
   * модели, не потолок отбора узлов, см. её докблок): bbox узла в UV карты (9 сэмплов —
   * 4 угла + 4 середины рёбер + центр параметрического квада узла на грани
   * кубосферы, через ту же `cubeFaceDirection`/`dirToUv`, что и мешер/SSE) →
   * диапазон блочных индексов сетки клиренса (±1 блок запаса с каждой
   * стороны) → MAX по `blockMax` в этом диапазоне (сам `blockMax` — честный
   * MAX по текселям блока, не p99). Переоценка bbox 9 сэмплами КОНСЕРВАТИВНА
   * в нужную сторону: равноугольная развёртка нелинейна, но на уровне 6
   * (мелкий угловой охват) кривизна между сэмплами ничтожна относительно
   * запаса в 1 блок — недооценка невозможна, блок только шире охваченного;
   * долгота — циклический анврап относительно центрального сэмпла (узел
   * компактен, ни один сэмпл не может уйти на честные пол-оборота).
   * Полюсный флоат-артефакт: у листьев, упирающихся точно в полюс,
   * atan2(±0, ∓0) отдаёт произвольные 180° (знак нуля IEEE754) — bbox от
   * этого только РАСШИРЯЕТСЯ (замерено ре-ревью: недооценки нет нигде),
   * поэтому не чинится, а документируется.
   *
   * (2) Уровни `TERRAIN_MODEL_LEVEL-1..MIN_LEVEL`: родитель = MAX четырёх детей —
   * дети точно партиционируют область родителя (квадродерево кубосферы, без
   * пропусков/перекрытий), потому подъём не теряет консервативность и не
   * требует повторного bbox-скана.
   *
   * Память: `6·Σ_{L=1}^{6}4^L` = 32760 записей Float32 ≈ 131 КБ на карту —
   * посчитано один раз в конструкторе (кроме константного поля, см. докблок
   * поля `nodeMaxHeightMetersPyramid`), не за кадр.
   */
  /**
   * Обход листьев квадродерева с bbox каждого в блоках сетки — общая
   * механика двух пирамид (максимумов высоты и пер-узловой ε). Раскладка
   * bbox, анврап долготы и запас в блоках описаны в докблоке
   * `buildNodeMaxHeightPyramid`; держать это в двух копиях значит уронить
   * одну из них при первой же правке развёртки.
   */
  private forEachLeafBlockBounds(
    block: number,
    blocksX: number,
    blocksY: number,
    visit: (leafIndex: number, colLo: number, colHi: number, rowLo: number, rowHi: number) => void
  ): void {
    const { width, height } = this.map

    // запас в блоках по каждой стороне bbox — покрывает нелинейность
    // равноугольной развёртки между 9 сэмплами узла (см. докблок метода)
    const BLOCK_PAD = 1

    const dirScratch = new Vector3()
    const uvScratch = new Vector2()
    const sampleU = new Float64Array(9)
    const sampleV = new Float64Array(9)

    const leafPatches = 2 ** TERRAIN_MODEL_LEVEL
    const leafSpan = 2 / leafPatches
    const leafOffset = pyramidLevelOffset(TERRAIN_MODEL_LEVEL)

    for (let face = 0; face < CUBE_FACES; face++) {
      for (let i = 0; i < leafPatches; i++) {
        const sLo = -1 + i * leafSpan
        const sHi = sLo + leafSpan
        const sMid = sLo + leafSpan / 2

        for (let j = 0; j < leafPatches; j++) {
          const tLo = -1 + j * leafSpan
          const tHi = tLo + leafSpan
          const tMid = tLo + leafSpan / 2

          // 4 угла + 4 середины рёбер + центр — индекс 8 центр (опорная точка анврапа)
          const sSamples = [sLo, sHi, sLo, sHi, sMid, sMid, sLo, sHi, sMid]
          const tSamples = [tLo, tLo, tHi, tHi, tLo, tHi, tMid, tMid, tMid]

          for (let k = 0; k < 9; k++) {
            cubeFaceDirection(face, sSamples[k], tSamples[k], dirScratch)
            this.dirToUv(dirScratch, uvScratch)
            sampleU[k] = uvScratch.x
            sampleV[k] = uvScratch.y
          }

          const centerU = sampleU[8]
          let uLo = Infinity
          let uHi = -Infinity
          let vLo = Infinity
          let vHi = -Infinity
          for (let k = 0; k < 9; k++) {
            let u = sampleU[k]
            const delta = u - centerU
            if (delta > 0.5) u -= 1
            else if (delta < -0.5) u += 1
            if (u < uLo) uLo = u
            if (u > uHi) uHi = u
            if (sampleV[k] < vLo) vLo = sampleV[k]
            if (sampleV[k] > vHi) vHi = sampleV[k]
          }

          visit(
            face * FACE_NODE_COUNT + leafOffset + i * leafPatches + j,
            Math.floor((uLo * width) / block) - BLOCK_PAD,
            Math.floor((uHi * width) / block) + BLOCK_PAD,
            Math.max(0, Math.floor((vLo * height) / block) - BLOCK_PAD),
            Math.min(blocksY - 1, Math.floor((vHi * height) / block) + BLOCK_PAD)
          )
        }
      }
    }
  }

  /** Подъём пирамиды узлов: родитель — максимум четверых детей, партиция точная. */
  private raiseNodePyramid(pyramid: Float32Array): void {
    for (let level = TERRAIN_MODEL_LEVEL - 1; level >= TERRAIN_QUADTREE_MIN_LEVEL; level--) {
      const patches = 2 ** level
      const childPatches = patches * 2
      const offset = pyramidLevelOffset(level)
      const childOffset = pyramidLevelOffset(level + 1)

      for (let face = 0; face < CUBE_FACES; face++) {
        for (let i = 0; i < patches; i++) {
          for (let j = 0; j < patches; j++) {
            let m = -Infinity

            for (let di = 0; di < 2; di++) {
              for (let dj = 0; dj < 2; dj++) {
                const value = pyramid[face * FACE_NODE_COUNT + childOffset + (i * 2 + di) * childPatches + (j * 2 + dj)]
                if (value > m) m = value
              }
            }

            pyramid[face * FACE_NODE_COUNT + offset + i * patches + j] = m
          }
        }
      }
    }
  }

  /**
   * Пер-узловая ε (числитель SSE): шероховатость МЕСТА вместо одного p99 на
   * всё тело. Глобальная ε обслуживает поверхность одинаково — замер на карте
   * с переменной шероховатостью: половина узлов вдвое глаже её (равнины
   * тесселируются подробнее нужного), 9% грубее, самый грубый в 2.2 раза
   * (то есть обещание ручки sseSplitPixels на нём не выполняется).
   *
   * Лист берёт ВТОРОЙ ПО ВЕЛИЧИНЕ размах среди блоков своего bbox, а не
   * максимум (решение владельца): одиночный битый блок — артефакт DEM, шов,
   * NODATA — при свёртке максимумом поднял бы ε своего листа и всей цепочки
   * предков до корня грани. Второй по величине его не видит, пока соседние
   * блоки плоские; это тот же мотив, что у глобального p99 («одиночный обрыв
   * не задирает ε»), только локальный.
   *
   * Узел МОДУЛИРУЕТ готовый по-уровневый профиль, а не пересчитывает его:
   * ε(узел, L) = ε(L) × шероховатость_узла / глобальный_анкер. Своей копии
   * закона убывания здесь нет намеренно — по-уровневая ε меряет ℓ1/ℓ2 прямо
   * по окнам, а не выводит их законом, и копия разошлась бы с ней на картах,
   * где вершинный шаг далёк от блока (на игрушечной карте 8×4 расхождение
   * доходило до 64 раз). При шероховатости, равной анкеру, пер-узловая ε
   * тождественна по-уровневой — это и есть точка отсчёта.
   *
   * Монотонность вниз по дереву выходит по построению: шероховатость
   * родителя ≥ детской (максимум при подъёме), профиль с глубиной убывает.
   *
   * Юбки НА ЭТУ ε НЕ ПЕРЕВОДЯТСЯ: юбка закрывает недобор ГРУБОГО СОСЕДА, а
   * не свой собственный, и своя (меньшая) ε сузила бы стенку там, где сосед
   * как раз шероховатее — им остаётся глобальная `geometricErrorMeters`.
   */
  private buildNodeErrorPyramid(
    block: number,
    blockMin: Uint16Array,
    blockMax: Uint16Array,
    blocksX: number,
    blocksY: number,
    levelErrorMeters: Float64Array,
    anchorMeters: number,
    wideAnchor: boolean
  ): Float32Array {
    const pyramid = new Float32Array(CUBE_FACES * FACE_NODE_COUNT)

    /**
     * Размах окна 2×2 блока — фолбэк ровно того же случая, что у по-уровневой
     * ε: при блоке в один тексель размах ОДИНОЧНОГО блока тождественно нулевой
     * (один отсчёт), и вся пирамида выродилась бы в нули, а дерево перестало
     * бы делиться вовсе. Долгота заворачивается, широта клампится — как всюду.
     */
    const wideRange = (row: number, col: number): number => {
      let lo = 65535
      let hi = 0

      for (let dy = 0; dy <= 1; dy++) {
        const ny = Math.min(row + dy, blocksY - 1)

        for (let dx = 0; dx <= 1; dx++) {
          const b = ny * blocksX + ((col + dx) % blocksX)
          if (blockMin[b] < lo) lo = blockMin[b]
          if (blockMax[b] > hi) hi = blockMax[b]
        }
      }

      return hi - lo
    }

    this.forEachLeafBlockBounds(block, blocksX, blocksY, (leafIndex, colLo, colHi, rowLo, rowHi) => {
      let first = 0
      let second = 0

      for (let row = rowLo; row <= rowHi; row++) {
        for (let colRaw = colLo; colRaw <= colHi; colRaw++) {
          const col = ((colRaw % blocksX) + blocksX) % blocksX
          const range = wideAnchor ? wideRange(row, col) : blockMax[row * blocksX + col] - blockMin[row * blocksX + col]

          if (range > first) {
            second = first
            first = range
          } else if (range > second) {
            second = range
          }
        }
      }

      pyramid[leafIndex] = second * this.metersPerRaw
    })

    this.raiseNodePyramid(pyramid)

    // По-уровневый профиль берётся ГОТОВЫМ, узел лишь модулирует его своей
    // шероховатостью относительно глобального анкера. Пересчитывать профиль
    // заново нельзя: по-уровневая ε меряет ℓ1/ℓ2 напрямую по окнам, а не
    // выводит их законом, и своя копия закона разошлась бы с ней на картах,
    // где вершинный шаг далёк от блока. При шероховатости, равной анкеру,
    // пер-узловая ε тождественна по-уровневой — это и есть точка отсчёта.
    for (let level = TERRAIN_QUADTREE_MIN_LEVEL; level <= TERRAIN_MODEL_LEVEL; level++) {
      const scale = anchorMeters > 0 ? levelErrorMeters[level] / anchorMeters : 0
      const offset = pyramidLevelOffset(level)
      const patches = 2 ** level

      for (let face = 0; face < CUBE_FACES; face++) {
        const base = face * FACE_NODE_COUNT + offset

        for (let n = 0; n < patches * patches; n++) pyramid[base + n] *= scale
      }
    }

    return pyramid
  }

  private buildNodeMaxHeightPyramid(
    block: number,
    blockMax: Uint16Array,
    blocksX: number,
    blocksY: number
  ): Float32Array {
    const { minMeters, maxMeters } = this.map
    const pyramid = new Float32Array(CUBE_FACES * FACE_NODE_COUNT)
    const rawToMeters = (raw: number): number => minMeters + (raw / 65535) * (maxMeters - minMeters)

    this.forEachLeafBlockBounds(block, blocksX, blocksY, (leafIndex, colLo, colHi, rowLo, rowHi) => {
      let maxRaw = 0

      for (let row = rowLo; row <= rowHi; row++) {
        for (let colRaw = colLo; colRaw <= colHi; colRaw++) {
          const col = ((colRaw % blocksX) + blocksX) % blocksX
          const value = blockMax[row * blocksX + col]
          if (value > maxRaw) maxRaw = value
        }
      }

      pyramid[leafIndex] = rawToMeters(maxRaw)
    })

    this.raiseNodePyramid(pyramid)

    return pyramid
  }

  /**
   * ε КОНКРЕТНОГО узла, метры — числитель SSE (`terrainQuadtreeSelect`).
   * Шероховатость места, а не тела целиком: см. докблок
   * `buildNodeErrorPyramid`, там же почему юбки остались на по-уровневой.
   *
   * Константное поле (пирамида `null`, вода) падает на по-уровневую: её ε
   * задаётся кривизной сферы и от узла не зависит по определению.
   *
   * Глубже `TERRAIN_MODEL_LEVEL` пирамиды нет (см. её докблок): берётся
   * ЧЕСТНЫЙ предок на `TERRAIN_MODEL_LEVEL` (`i, j` сдвинуты на разницу
   * уровней — квадродерево кубосферы партиционирует без пропусков и
   * перекрытий, сдвиг однозначен) и модулируется отношением экстраполированной
   * по-уровневой ε к ε(`TERRAIN_MODEL_LEVEL`) — тот же приём, которым узел
   * модулирует готовый профиль в `buildNodeErrorPyramid`, продолженный за
   * калибровку модели; монотонность родитель≥ребёнок через границу
   * `TERRAIN_MODEL_LEVEL` сохраняется (общий множитель = предка, экстраполяция
   * убывает по level).
   *
   * Кламп уровня — как у `geometricErrorMeters`; `i, j` ПОД клампнутый
   * уровень не пересчитываются (кламп корректен только при согласованных
   * (level, i, j) — все вызывающие держат level в диапазоне рекурсией отбора).
   */
  public nodeGeometricErrorMeters(face: number, level: number, i: number, j: number): number {
    const clampedLevel = Math.min(Math.max(level, TERRAIN_QUADTREE_MIN_LEVEL), this.maxDetailLevel)
    const error = this.selectionErrorTable[clampedLevel]
    // У воды — собственная ошибка кривизны сферы в geometricErrorMeters.
    if (this.nodeErrorMetersPyramid === null) return this.geometricErrorMeters(level) - this.midbandErrorMeters(level) + error

    if (clampedLevel <= TERRAIN_MODEL_LEVEL) {
      const patches = 2 ** clampedLevel

      return (
        this.nodeErrorMetersPyramid[face * FACE_NODE_COUNT + pyramidLevelOffset(clampedLevel) + i * patches + j] +
        error
      )
    }

    const delta = clampedLevel - TERRAIN_MODEL_LEVEL
    const ancestorPatches = 2 ** TERRAIN_MODEL_LEVEL
    const ancestorValue =
      this.nodeErrorMetersPyramid[
        face * FACE_NODE_COUNT + pyramidLevelOffset(TERRAIN_MODEL_LEVEL) + (i >> delta) * ancestorPatches + (j >> delta)
      ]
    const atModel = this.levelErrorMeters[TERRAIN_MODEL_LEVEL]
    const scale = atModel > 0 ? this.extrapolatedLevelErrorMeters(clampedLevel) / atModel : 0

    return ancestorValue * scale + error
  }

  /** ε уровня дерева, метры: p99 размаха высот в окне шага вершинной сетки уровня (карта, экстраполяция глубже `TERRAIN_MODEL_LEVEL`, см. `extrapolatedLevelErrorMeters`) + добавка полосы (`midbandErrorMeters`); ниже блочного разрешения — линейное масштабирование шага. Глубина юбки; для SSE — `nodeGeometricErrorMeters`. */
  public geometricErrorMeters(level: number): number {
    const clampedLevel = Math.min(Math.max(level, TERRAIN_QUADTREE_MIN_LEVEL), this.maxDetailLevel)
    const mapEpsilon =
      clampedLevel <= TERRAIN_MODEL_LEVEL
        ? this.levelErrorMeters[clampedLevel]
        : this.extrapolatedLevelErrorMeters(clampedLevel)

    return mapEpsilon + this.midbandErrorMeters(clampedLevel)
  }

  /**
   * ε карты глубже `TERRAIN_MODEL_LEVEL`, метры — тот же закон, что построил
   * таблицу уровней 3..6 (`p99(1×1) · terrainLevelScale`), продолженный
   * глубже: выше текселя — самоподобие шаг^H, ниже — линейная билинейка.
   */
  private extrapolatedLevelErrorMeters(level: number): number {
    return (
      this.levelErrorMeters[TERRAIN_QUADTREE_MIN_LEVEL + 1] *
      terrainLevelScale(this.map.width, level, this.block, this.hurst)
    )
  }

  /**
   * ε-добавка полосы уровня, метры — см. докблок поля
   * `midbandErrorTable`. 0 без полосы (`midband === null`). Кламп уровня тот
   * же, что у `geometricErrorMeters`, до `TERRAIN_QUADTREE_MAX_LEVEL` включая
   * уровни глубже `TERRAIN_MODEL_LEVEL` — полоса не привязана к модели
   * провиса/клиренса и считается аналитически на каждом уровне отбора.
   *
   * Конвенция карты (`levelErrorMeters`) — РАЗМАХ (max−min по окну шага
   * уровня), полоса же добавляет ОДНОСТОРОННИЙ бонд `Σ(1−wᵢ)·Aᵢ·P99` (половину
   * размаха полосы, не полный). Несогласованность осознанная, не забытый
   * ×2: полосный вклад тонет на фоне ε карты (юбка ≫ амплитуды полосы) почти
   * везде, а место, где это неверно (глубокие уровни с малым ε карты),
   * консервативно уже перекрыто запасом клиренса. Если полоса когда-нибудь
   * станет доминирующим членом ε — здесь нужно удвоить.
   */
  public midbandErrorMeters(level: number): number {
    return this.midbandErrorTable[Math.min(Math.max(level, TERRAIN_QUADTREE_MIN_LEVEL), this.maxDetailLevel)]
  }

  /**
   * Честный максимум высоты узла квадродерева (face, level, i, j), метры —
   * см. докблок поля `nodeMaxHeightMetersPyramid` и билдера.
   *
   * КОНСТАНТНОЕ поле (пирамида `null`, см. докблок поля) — максимум узла
   * тождественно уровню на всей карте (`min === max === levelMeters`),
   * читать пирамиду незачем: любой честный MAX по константе равен самой
   * константе.
   *
   * Глубже `TERRAIN_MODEL_LEVEL` честного максимума узла нет — отдаётся
   * максимум ПРЕДКА на `TERRAIN_MODEL_LEVEL` (`i, j` сдвинуты на разницу
   * уровней): он консервативен по построению (родитель = MAX всех потомков),
   * просто грубее, чем мог бы быть честный максимум более глубокого узла.
   *
   * ЛОВУШКА клампа: `level` вне `[MIN_LEVEL, MAX_LEVEL]` клампится, но `i, j`
   * под клампнутый уровень НЕ пересчитываются — кламп корректен только при
   * согласованных (level, i, j). Все вызывающие держат level в диапазоне
   * через рекурсию отбора; звать с level вне диапазона и чужими i/j нельзя.
   */
  public nodeMaxHeightMeters(face: number, level: number, i: number, j: number): number {
    if (this.nodeMaxHeightMetersPyramid === null) return this.map.minMeters

    const clampedLevel = Math.min(Math.max(level, TERRAIN_QUADTREE_MIN_LEVEL), this.maxDetailLevel)

    if (clampedLevel <= TERRAIN_MODEL_LEVEL) {
      const patches = 2 ** clampedLevel

      return this.nodeMaxHeightMetersPyramid[
        face * FACE_NODE_COUNT + pyramidLevelOffset(clampedLevel) + i * patches + j
      ]
    }

    const delta = clampedLevel - TERRAIN_MODEL_LEVEL
    const ancestorPatches = 2 ** TERRAIN_MODEL_LEVEL

    return this.nodeMaxHeightMetersPyramid[
      face * FACE_NODE_COUNT + pyramidLevelOffset(TERRAIN_MODEL_LEVEL) + (i >> delta) * ancestorPatches + (j >> delta)
    ]
  }
}

/**
 * Смещение уровня L (1..TERRAIN_MODEL_LEVEL) в поддереве ОДНОЙ грани пирамиды
 * максимумов: Σ_{k=1}^{L-1} 4^k = (4^L − 4) / 3 — индексы уровней 1..L−1 уже заняты.
 */
function pyramidLevelOffset(level: number): number {
  return (4 ** level - 4) / 3
}

/** Записей на одну грань в пирамиде максимумов: Σ_{L=1}^{TERRAIN_MODEL_LEVEL} 4^L = pyramidLevelOffset(TERRAIN_MODEL_LEVEL+1). */
const FACE_NODE_COUNT = pyramidLevelOffset(TERRAIN_MODEL_LEVEL + 1)

/** 99-й процентиль по копии массива (не мутирует вход): сортировка, индекс floor(0.99·(n−1)). */
function percentile99(values: Float64Array): number {
  const sorted = Float64Array.from(values).sort()
  const idx = Math.floor(0.99 * (sorted.length - 1))

  return sorted[idx]
}

/**
 * Полуокно кривизнной суммы вокруг текселя, в текселях: целая часть плюс
 * дробный вес крайней пары. Хорда пролёта `s` опирается на изломы в полосе
 * ±(s−1) вокруг текселя (при s ≤ 1 — только на излом самого текселя), и
 * дробный вес нужен, чтобы окно РОСЛО НЕПРЕРЫВНО с широтой: скачок на целый
 * тексель дал бы ступеньку в оценке провиса ровно там, где её убирает вся
 * эта модель.
 */
function sagWindow(stepTexels: number, spanCap: number): { whole: number; fraction: number } {
  const half = Math.min(spanCap, Math.max(0, stepTexels - 1))
  const whole = Math.floor(half)

  return { whole, fraction: half - whole }
}

/**
 * Восток-западная компонента провиса, raw-единицы: кривизнная мажоранта
 * хорды вершинного пролёта `stepTexels` по сумме |вторых разностей| в её
 * окне (`sagWindow`).
 *
 * Вывод. Кусочно-линейная (вдоль строки) поверхность отклоняется от хорды на
 * `e(u) = Σᵢ G(u, i)·d2ᵢ`, где G — функция Грина отрезка, `G ≤ s/4`. Отсюда
 * мажоранта `(s/4)·Σ|d2ᵢ|`; множитель здесь ВДВОЕ больше — тот самый запас,
 * который узкая ветка держала под видом `0.5·|d2|`, и на пролёте ≤ 1 тексель
 * формула в неё и вырождается: окно сжато в один тексель, `max(s,1) = 1`,
 * результат — ровно `0.5·|d2ₓ|`, единица в единицу как раньше.
 *
 * Чего здесь НЕТ намеренно: размаха (max−min). Хорда следует линейному
 * тренду поверхности ТОЧНО и отклоняется только от кривизны — размах же
 * считает и наклон, который на рельефе кривизну подавляет. Прежняя модель
 * переключалась на размах при первом же превышении текселя, и оценка
 * подскакивала в разы на одной параллели (для карты 8192 — на 60°): замер
 * 25.7 м → 139.2 м, то есть пол камеры дёргался вверх на сотню метров при
 * перелёте через широту. Размах остался ПОТОЛКОМ у вызывающих: у полюса
 * пролёт доходит до сотен текселей, кривизнная сумма растёт быстрее любой
 * реальной амплитуды, и грубая мажоранта честно её страхует.
 *
 * Потолок при `stepTexels ≤ 1` не нужен и не считается: `|d2| ≤ 2·range`
 * для любых трёх отсчётов (|a−2b+c| ≤ |a−b| + |c−b|), поэтому половина
 * второй разности размах не пробивает НИКОГДА.
 */
function ewCurvatureRaw(stepTexels: number, absD2Sum: number): number {
  return 0.5 * Math.max(stepTexels, 1) * absD2Sum
}

/**
 * Сумма `length` подряд идущих элементов кольцевой строки, начиная с `from`
 * (индекс может быть отрицательным), через префиксы — O(1) на окно любой
 * ширины. Окно уже ширины строки по построению (полуокно капается на
 * `spanCap` = четверть ширины), поэтому заворот случается не более одного
 * раза и разбивается ровно на два отрезка.
 */
function circularSum(prefix: Float64Array, total: number, width: number, from: number, length: number): number {
  const start = ((from % width) + width) % width
  const end = start + length

  return end <= width ? prefix[end] - prefix[start] : total - prefix[start] + prefix[end - width]
}

/** |вторая разность| по долготе на текселе i строки row, с заворотом шва. */
function absD2At(data: Uint16Array, row: number, width: number, i: number): number {
  const x = ((i % width) + width) % width
  const lo = x === 0 ? width - 1 : x - 1
  const hi = x === width - 1 ? 0 : x + 1

  return Math.abs(data[row + lo] - 2 * data[row + x] + data[row + hi])
}

/**
 * Диапазон (max−min) по скользящему кольцевому окну ±span текселей вокруг
 * каждого x в строке row — ПОТОЛОК восток-западной оценки провиса на
 * широтах, где вершинный пролёт шире текселя (сама оценка считается по
 * кривизне, см. `ewCurvatureRaw`; хорда не может отклониться от поверхности
 * больше, чем поверхность гуляет в её окне, и у полюса этот грубый бонд
 * оказывается ниже кривизнного). O(width) через
 * монотонные деки, а не O(width·span): у самого полюса span растёт до
 * четверти ширины карты, наивный проход был бы на порядки дороже. Буферы —
 * аргументы, переиспользуются вызывающим между строками без аллокаций;
 * должны быть длиной ≥ width+2·span (гарантируется вызывающим через spanCap).
 */
function slidingRangeWrap(
  data: Uint16Array,
  row: number,
  width: number,
  span: number,
  padded: Uint16Array,
  maxDequeIdx: Int32Array,
  minDequeIdx: Int32Array,
  out: Float32Array
): void {
  const len = width + 2 * span
  for (let j = 0; j < len; j++) {
    const wrapped = (((j - span) % width) + width) % width
    padded[j] = data[row + wrapped]
  }

  const windowSize = 2 * span + 1
  let maxHead = 0
  let maxTail = 0
  let minHead = 0
  let minTail = 0

  for (let j = 0; j < len; j++) {
    const value = padded[j]

    while (maxTail > maxHead && padded[maxDequeIdx[maxTail - 1]] <= value) maxTail--
    maxDequeIdx[maxTail++] = j
    while (maxDequeIdx[maxHead] <= j - windowSize) maxHead++

    while (minTail > minHead && padded[minDequeIdx[minTail - 1]] >= value) minTail--
    minDequeIdx[minTail++] = j
    while (minDequeIdx[minHead] <= j - windowSize) minHead++

    if (j >= windowSize - 1) {
      const outX = j - windowSize + 1
      out[outX] = padded[maxDequeIdx[maxHead]] - padded[minDequeIdx[minHead]]
    }
  }
}

/**
 * Экземпляр на тройку (карта, радиус, параметры полосы): мешер и коллизия
 * делят его, пересборка сцены не пересканирует данные — шаренная карта высот
 * у нескольких вымышленных лун разных радиусов легальна, у каждой свой
 * инстанс. Ключ параметров полосы — `midbandCacheKey` (строка, не объект):
 * два разных объекта `MidbandParams` с одинаковыми значениями обязаны попасть
 * в ОДИН и тот же инстанс, иначе мешер и коллизия одного тела получат разные
 * поля (см. `midbandParamsOf` — единая точка чтения именно поэтому).
 */
const cache = new WeakMap<HeightMapData, Map<string, TerrainHeightField>>()

/** Shared identity for field caching and worker residency accounting. */
function terrainHeightFieldKey(radiusKm: number, midbandParams: MidbandParams = MIDBAND_DEFAULTS): string {
  return `${radiusKm}|${midbandCacheKey(midbandParams)}`
}

function terrainHeightFieldFor(
  map: HeightMapData,
  radiusKm: number,
  midbandParams: MidbandParams = MIDBAND_DEFAULTS
): TerrainHeightField {
  let byKey = cache.get(map)
  if (!byKey) {
    byKey = new Map()
    cache.set(map, byKey)
  }

  const key = terrainHeightFieldKey(radiusKm, midbandParams)
  let field = byKey.get(key)
  if (!field) {
    field = new TerrainHeightField(map, radiusKm, midbandParams)
    byKey.set(key, field)
  }

  return field
}

export { TerrainHeightField, terrainHeightFieldFor, terrainHeightFieldKey }
