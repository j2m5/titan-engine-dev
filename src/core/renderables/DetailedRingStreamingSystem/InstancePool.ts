import { BufferGeometry, Camera, InstancedBufferAttribute, InstancedMesh, Object3D, PlaneGeometry, Vector3 } from 'three'
import { InstancedAsteroidMaterial } from '@/core/materials/InstancedAsteroidMaterial'
import type { Actor } from '@/core/models/Actor'
import { BillboardAsteroidMaterial } from './BillboardAsteroidMaterial'
import type { PreparedImpostorUpdate } from './impostors/impostorTypes'
import { trackImpostorGeometry } from './impostors/impostorGeometry'
import type { AsteroidProfileName } from './AsteroidProfiles'
import { archetypeWeights } from './AsteroidGenerator'
import { InstanceVisibility } from './InstanceVisibility'

/** Фактические ёмкости, включая запас и округление каждого архетипа. */
export function instancePoolCapacities(l0Max: number, nearMax: number, l1Max: number,
  archetypeCount: number, nearProfile?: AsteroidProfileName): readonly number[] {
  if (!Number.isInteger(archetypeCount) || archetypeCount < 1) throw new RangeError('Нужен хотя бы один архетип')
  const near = new Array<number>(archetypeCount).fill(Math.ceil(nearMax / archetypeCount * 1.5))
  if (nearProfile && nearMax > 0) {
    // Малые обломки встречаются чаще слипшихся тел. Распределяем тот же
    // бюджет по весам генератора. Округление накопленной суммы сохраняет
    // общий объём, минимум один слот остаётся даже у редких форм.
    const extra = (near[0] - 1) * archetypeCount
    const weights = archetypeWeights(nearProfile, archetypeCount)
    const total = weights.reduce((sum, w) => sum + w, 0)
    let sum = 0, used = 0
    for (let k = 0; k < near.length; k++) {
      sum += weights[k]
      const end = Math.round(extra * sum / total)
      near[k] = 1 + end - used
      used = end
    }
  }
  return [
    ...new Array<number>(archetypeCount).fill(Math.ceil(l0Max / archetypeCount * 1.5)),
    ...near,
    l1Max
  ]
}

/**
 * Уровень детализации — используется МЕНЕДЖЕРОМ для решений (какой стрим
 * Geometry/Billboard адресовать), пул больше не хранит состояние по LOD:
 * адресация внутри пула — стримами (см. Allocation.stream).
 */
const enum LODLevel {
  /** Реальная геометрия (запечённый архетип), обычный detail */
  Geometry = 0,
  /** Billboard-импосторы (PlaneGeometry, camera-facing) */
  Billboard = 1,
  /**
   * Ближний тир: реальная геометрия повышенной детализации (запечённый
   * архетип, свой detail). Пул держит для неё отдельные стримы
   * (см. nearStreamBase). Менеджер выбирает этот тир по ближайшей точке
   * сектора (distClosest) с гистерезисом входа/выхода — сектор входит в Near,
   * когда distClosest опустился до nearEnterDistance, и остаётся в нём пока
   * distClosest <= nearExitDistance, что исключает осцилляцию на границе.
   */
  GeometryNear = 2
}

/** Результат аллокации. stream: 0..K-1 = архетипы Geometry, K..2K-1 = Near, 2K = billboard. */
interface Allocation {
  stream: number
  offset: number
  count: number
}

/** Диапазон свободного пространства в буфере */
interface FreeRange {
  offset: number
  count: number
}

/** Конфигурация пула для одного LOD-уровня */
interface PoolLayerConfig {
  maxInstances: number
  closeupRadius?: number
  profile?: AsteroidProfileName
}

/** Внутреннее состояние одного инстанс-стрима (Geometry-архетип или billboard) */
interface Stream {
  mesh: InstancedMesh
  freeList: FreeRange[]
  /** Верхняя граница слотов аллокатора; после отсечения меш рисует меньше. */
  hwm: number
  /** Счётчик отказов allocate() — диагностика исчерпания стрима */
  failures: number
  capacity: number
  visibility?: InstanceVisibility
}

/**
 * InstancePool — управление GPU-ресурсами.
 *
 * Владеет 2K+1 рендер-объектами: K стримов Geometry (по InstancedMesh на
 * архетип), K стримов Near (те же архетипы, выше detail, своя ёмкость) и один
 * Billboard. Geometry и Near делят материал — профильные юниформы у обоих
 * тиров реальной геометрии общие.
 *
 * У каждого стрима преаллоцированный буфер; секторы берут в нём диапазоны
 * через независимый free-list аллокатор. Итого 2K+1 draw call.
 */
class InstancePool {
  /** Geometry-меши по архетипам (стримы 0..K-1); после отсечения содержат только видимые экземпляры. */
  public readonly geometryMeshes: InstancedMesh[]
  /** Near-меши: после updateVisibility содержат только видимые экземпляры. */
  public readonly nearMeshes: InstancedMesh[]
  /** Материал, общий для ВСЕХ Geometry- и Near-мешей (один инстанс на 2K геометрий) */
  public readonly geometryMaterial: InstancedAsteroidMaterial
  /** Рендер-объект для billboard-стрима (индекс 2K) */
  public billboardMesh: InstancedMesh
  /** Материал billboard (хранится для доступа к uniforms) */
  public billboardMaterial: BillboardAsteroidMaterial

  /** Матрица нулевого масштаба для "скрытия" освобождённых экземпляров */
  private static readonly ZERO_MATRIX = new Float32Array([0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, -99999, 1])

  /**
   * Стримы: индексы 0..K-1 — Geometry-архетипы, K..2K-1 — Near-архетипы,
   * индекс 2K (== billboardStream) — billboard. Единая адресация вместо
   * Map<LODLevel,...>.
   */
  private readonly streams: Stream[]
  private readonly closeupRadius: number

  /** Dirty-флаги для отложенного commit матриц, по стримам */
  private dirtyStreams: Set<number> = new Set()

  /** Dirty-флаги для отложенного commit fade-атрибута, по стримам */
  private dirtyFadeStreams: Set<number> = new Set()

  /** Dirty-флаги для отложенного commit origin-атрибута, по стримам */
  private dirtyOriginStreams: Set<number> = new Set()

  /** Dirty-флаги для отложенного commit атрибута порога fade билборда, по стримам */
  private dirtyMaxDistanceStreams: Set<number> = new Set()
  private readonly dirtyImpostorAttributes = new Set<InstancedBufferAttribute>()

  /**
   * @param l0Config Ёмкость L0 (Geometry, обычный detail).
   * @param nearConfig Ёмкость Near (Geometry, повышенный detail) — своя,
   *   независимая от l0Config конфигурация.
   * @param l1Config Ёмкость billboard-стрима.
   * @param l0Geometries K геометрий Geometry-архетипов. Пул не строит форму
   *   сам, она приходит извне. K = l0Geometries.length.
   * @param nearGeometries K геометрий Near-архетипов. Длина ОБЯЗАНА совпадать с
   *   l0Geometries, иначе адресация архетипа в двух тирах разъедется.
   * @param billboardSize Сторона PlaneGeometry для billboard-стрима.
   * @param model Актор кольца — вход подписки на цвет света звезды (lightTint,
   *   см. resolveLightTint); резолвер сам поднимается к корню дерева.
   *   undefined — тинт выключен (тесты пула без реального кольца).
   * @param useCascadeFade Билборд считает fade по инстансному порогу вместо
   *   общего uMaxDistance (см. BillboardAsteroidMaterial); дефолт false —
   *   путь колец и одиночного каскада не меняется.
   * @param useIceVariety Ледяная примесь (см. чанк AsteroidIce) в обоих
   *   материалах — доля тел берёт ручки ледяного профиля; дефолт false —
   *   тексты программ колец не меняются.
   */
  public constructor(
    l0Config: PoolLayerConfig,
    nearConfig: PoolLayerConfig,
    l1Config: PoolLayerConfig,
    l0Geometries: BufferGeometry[],
    nearGeometries: BufferGeometry[],
    billboardSize: number,
    model?: Actor,
    useCascadeFade: boolean = false,
    useIceVariety: boolean = false,
    private atlasAttributes: boolean = false
  ) {
    if (l0Geometries.length !== nearGeometries.length) {
      throw new Error(
        `InstancePool: l0Geometries.length (${l0Geometries.length}) !== nearGeometries.length ` +
          `(${nearGeometries.length}) — оба массива обязаны описывать одну и ту же библиотеку из K архетипов.`
      )
    }

    const streamCount = l0Geometries.length
    this.closeupRadius = nearConfig.closeupRadius ?? 0
    // Ёмкость КАЖДОГО Geometry-стрима больше "справедливой" доли maxInstances/K:
    // страховка от локальной фрагментации (сектор с архетипом-меньшинством не
    // должен упираться в потолок раньше, чем исчерпан суммарный бюджет).
    const capacities = instancePoolCapacities(l0Config.maxInstances, nearConfig.maxInstances, l1Config.maxInstances, streamCount, nearConfig.profile)
    const streamCapacity = capacities[0]

    this.geometryMaterial = new InstancedAsteroidMaterial(model, undefined, useIceVariety)
    this.geometryMeshes = []
    this.nearMeshes = []
    this.streams = []

    for (let k = 0; k < streamCount; k++) {
      const { mesh, stream } = this.__buildArchetypeStream(
        l0Geometries[k],
        streamCapacity,
        this.geometryMaterial,
        `AsteroidPool_L0_${k}`
      )
      this.geometryMeshes.push(mesh)
      this.streams.push(stream)
    }

    for (let k = 0; k < streamCount; k++) {
      const { mesh, stream } = this.__buildArchetypeStream(
        nearGeometries[k],
        capacities[streamCount + k],
        this.geometryMaterial,
        `AsteroidPool_Near_${k}`
      )
      this.nearMeshes.push(mesh)
      this.streams.push(stream)
    }

    // --- Billboard-стрим (индекс 2·streamCount) ---
    const l1Geometry = new PlaneGeometry(billboardSize, billboardSize)
    this.billboardMaterial = new BillboardAsteroidMaterial(model, useCascadeFade, useIceVariety, atlasAttributes)
    this.billboardMesh = new InstancedMesh(l1Geometry, this.billboardMaterial, l1Config.maxInstances)
    this.billboardMesh.count = 0
    this.billboardMesh.frustumCulled = false
    this.billboardMesh.name = 'AsteroidPool_L1'

    l1Geometry.setAttribute('instanceFade', new InstancedBufferAttribute(new Float32Array(l1Config.maxInstances), 1))
    l1Geometry.setAttribute(
      'instanceOrigin',
      new InstancedBufferAttribute(new Float32Array(l1Config.maxInstances * 3), 3)
    )
    l1Geometry.setAttribute(
      'instanceMaxDistance',
      new InstancedBufferAttribute(new Float32Array(l1Config.maxInstances), 1)
    )
    if (atlasAttributes) {
      l1Geometry.setAttribute('instanceArchetype', new InstancedBufferAttribute(new Float32Array(l1Config.maxInstances), 1))
      l1Geometry.setAttribute('instanceDetailEnd', new InstancedBufferAttribute(new Float32Array(l1Config.maxInstances), 1))
    }

    this.streams.push({
      mesh: this.billboardMesh,
      freeList: [{ offset: 0, count: l1Config.maxInstances }],
      hwm: 0,
      failures: 0,
      capacity: l1Config.maxInstances
    })
  }

  /**
   * Обёртка над разделяемой геометрией архетипа: кэш ArchetypeLibrary отдаёт
   * ОДНИ И ТЕ ЖЕ BufferGeometry всем системам одного профиля (для ЛЮБОГО
   * detail — L0 и Near используют один и тот же паттерн), а instanceFade —
   * пер-инстансное состояние ЭТОГО пула. ВСЕ read-only атрибуты источника
   * (position/normal/surfaceData/…) разделяются по ссылке безопасно — GPU-буфер
   * один и они не мутируются; instanceFade и instanceOrigin — МУТИРУЕМЫЕ,
   * пер-пульные атрибуты, поэтому создаются отдельно, ПОСЛЕ копирования (имена
   * не пересекаются).
   */
  private __buildArchetypeStream(
    source: BufferGeometry,
    capacity: number,
    material: InstancedAsteroidMaterial,
    name: string
  ): { mesh: InstancedMesh; stream: Stream } {
    const streamGeometry = new BufferGeometry()
    for (const attrName of Object.keys(source.attributes)) {
      streamGeometry.setAttribute(attrName, source.getAttribute(attrName))
    }
    if (source.getIndex() !== null) {
      streamGeometry.setIndex(source.getIndex())
    }
    streamGeometry.setAttribute('instanceFade', new InstancedBufferAttribute(new Float32Array(capacity), 1))
    streamGeometry.setAttribute('instanceOrigin', new InstancedBufferAttribute(new Float32Array(capacity * 3), 3))
    // Пишется тем же кодом, что и instanceOrigin (см. SectorManager.writeSectorOrigins),
    // хотя читает его только материал билборда — держим адресацию единой для всех тиров.
    streamGeometry.setAttribute('instanceMaxDistance', new InstancedBufferAttribute(new Float32Array(capacity), 1))
    if (this.impostorAttributes) {
      streamGeometry.setAttribute('instanceDetailEnd', new InstancedBufferAttribute(new Float32Array(capacity), 1))
      streamGeometry.setAttribute('instanceDetailMix', new InstancedBufferAttribute(new Float32Array(capacity), 1))
    }

    trackImpostorGeometry(streamGeometry)
    const mesh = new InstancedMesh(streamGeometry, material, capacity)
    mesh.count = 0
    mesh.frustumCulled = false
    mesh.name = name

    return {
      mesh,
      stream: {
        mesh,
        freeList: [{ offset: 0, count: capacity }],
        hwm: 0,
        failures: 0,
        capacity
      }
    }
  }

  /**
   * Подменить геометрию архетипа k в L0- и Near-стримах — приход реальной
   * модели формы (см. ShapeModelStorage) на место процедурной заглушки.
   * Меш, его матрицы инстансов и буфер instanceFade остаются теми же: меняется
   * только источник вершин. Старая геометрия стрима освобождается; исходные
   * геометрии библиотеки (кэш) не трогаются.
   */
  public replaceArchetypeGeometry(k: number, l0Geometry: BufferGeometry, nearGeometry: BufferGeometry): void {
    const update = this.prepareArchetypeGeometry(k, l0Geometry, nearGeometry)
    update.commit()
    update.dispose()
  }

  public prepareArchetypeGeometry(k: number, l0Geometry: BufferGeometry, nearGeometry: BufferGeometry): PreparedImpostorUpdate {
    const pairs = [[this.geometryMeshes[k], l0Geometry], [this.nearMeshes[k], nearGeometry]] as const
    const swaps = pairs.filter(([mesh]) => mesh !== undefined).map(([mesh, source]) => ({
      mesh, old: mesh.geometry, next: this.__wrapStreamGeometry(mesh.geometry, source)
    }))
    let committed = false, disposed = false
    return {
      commit: () => {
        if (committed || disposed) return
        for (const { mesh, next } of swaps) mesh.geometry = next
        committed = true
      },
      dispose: () => {
        if (disposed) return
        disposed = true
        for (const swap of swaps) {
          const wrapper = committed ? swap.old : swap.next
          wrapper.dispose()
        }
      }
    }
  }

  private __wrapStreamGeometry(old: BufferGeometry, source: BufferGeometry): BufferGeometry {
    const streamGeometry = new BufferGeometry()
    for (const attrName of Object.keys(source.attributes)) {
      streamGeometry.setAttribute(attrName, source.getAttribute(attrName))
    }
    if (source.getIndex() !== null) streamGeometry.setIndex(source.getIndex())
    for (const name of Object.keys(old.attributes)) {
      const attribute = old.getAttribute(name)
      if (attribute instanceof InstancedBufferAttribute) streamGeometry.setAttribute(name, attribute)
    }
    trackImpostorGeometry(streamGeometry)
    return streamGeometry
  }

  /** Количество Geometry-стримов (K архетипов). */
  public get geometryStreamCount(): number {
    return this.geometryMeshes.length
  }

  public get impostorAttributes(): boolean { return this.atlasAttributes }

  /** Только после потери контекста, пока новые VBO ещё не созданы. */
  public dropImpostorAttributes(): void {
    this.atlasAttributes = false
    this.releaseCloseups()
    for (const stream of this.streams) for (const name of ['instanceArchetype', 'instanceDetailEnd', 'instanceDetailMix']) {
      stream.mesh.geometry.deleteAttribute(name)
      stream.visibility?.attributes.delete(name)
    }
    this.dirtyImpostorAttributes.clear()
    this.geometryMaterial.uniforms.uImpostorReady.value = 0
  }

  /** Индекс первого Near-стрима (== K). Near-стримы занимают K..2K-1. */
  public get nearStreamBase(): number {
    return this.geometryMeshes.length
  }

  /** Индекс billboard-стрима (== 2K). */
  public get billboardStream(): number {
    return this.geometryMeshes.length + this.nearMeshes.length
  }

  /** InstancedBufferAttribute fade для заданного стрима. */
  private fadeAttribute(stream: number): InstancedBufferAttribute {
    return this.instanceAttribute(stream, 'instanceFade')!
  }

  /** InstancedBufferAttribute origin (смещение сектора) для заданного стрима. */
  private originAttribute(stream: number): InstancedBufferAttribute {
    return this.instanceAttribute(stream, 'instanceOrigin')!
  }

  /** InstancedBufferAttribute порога fade билборда СВОЕГО каскада для заданного стрима. */
  private maxDistanceAttribute(stream: number): InstancedBufferAttribute {
    return this.instanceAttribute(stream, 'instanceMaxDistance')!
  }

  private matrixAttribute(stream: number): InstancedBufferAttribute {
    const s = this.streams[stream]
    return s.visibility?.matrix ?? s.mesh.instanceMatrix
  }

  private instanceAttribute(stream: number, name: string): InstancedBufferAttribute | undefined {
    const s = this.streams[stream]
    return s.visibility ? s.visibility.attributes.get(name) : s.mesh.geometry.getAttribute(name) as InstancedBufferAttribute | undefined
  }

  /**
   * Аллоцировать диапазон в буфере стрима для сектора.
   * @returns Allocation или null если нет свободного места.
   */
  public allocate(stream: number, count: number): Allocation | null {
    const s = this.streams[stream]
    for (let i = 0; i < s.freeList.length; i++) {
      if (s.freeList[i].count >= count) return this.takeRange(stream, i, count)
    }
    s.failures++
    return null
  }

  /**
   * Предпочитаем один диапазон. При фрагментации размещаем всю группу
   * частями, сохраняя порядок матриц и не перемещая остальные сектора.
   * Отказ не меняет ни список свободных мест, ни результат вызывающего.
   */
  public allocateGroup(stream: number, count: number, result: Allocation[]): boolean {
    const s = this.streams[stream]
    let available = 0
    for (let i = 0; i < s.freeList.length; i++) {
      const size = s.freeList[i].count
      if (size >= count) {
        result.push(this.takeRange(stream, i, count))
        return true
      }
      available += size
    }
    if (available < count) {
      s.failures++
      return false
    }

    while (count > 0) {
      const part = Math.min(count, s.freeList[0].count)
      result.push(this.takeRange(stream, 0, part))
      count -= part
    }
    return true
  }

  private takeRange(stream: number, index: number, count: number): Allocation {
    const s = this.streams[stream]
    const range = s.freeList[index]
    const offset = range.offset
    if (range.count === count) {
      s.freeList.splice(index, 1)
    } else {
      range.offset += count
      range.count -= count
    }
    s.hwm = Math.max(s.hwm, offset + count)
    return { stream, offset, count }
  }

  /**
   * Освободить ранее аллоцированный диапазон.
   */
  public release(allocation: Allocation): void {
    const { stream, offset, count } = allocation

    this.clearInstances(stream, offset, count)

    const s = this.streams[stream]
    s.freeList.push({ offset, count })
    this.defragFreeList(s.freeList)
    this.recalcHighWaterMark(stream)
    this.dirtyStreams.add(stream)
  }

  /**
   * Записать матрицы экземпляров в буфер стрима.
   */
  public writeMatrices(stream: number, offset: number, matrices: Float32Array): void {
    const attr = this.matrixAttribute(stream)
    const dst = attr.array as Float32Array
    dst.set(matrices, offset * 16)
    attr.addUpdateRange(offset * 16, matrices.length)
    this.dirtyStreams.add(stream)
  }

  /**
   * Записать per-instance fade [0..1] в диапазон [offset, offset+count) стрима.
   * Значение общее для всего сектора; меняется покадрово во время перехода.
   */
  public writeFade(stream: number, offset: number, count: number, fade: number): void {
    const attr = this.fadeAttribute(stream)
    const dst = attr.array as Float32Array
    dst.fill(fade, offset, offset + count)
    attr.addUpdateRange(offset, count)
    this.dirtyFadeStreams.add(stream)
  }

  /**
   * Записать смещение сектора от плавающего начала в диапазон
   * [offset, offset+count) стрима. Значение общее для всего сектора: матрицы
   * инстансов хранят позицию ОТНОСИТЕЛЬНО центра сектора, абсолютная позиция
   * собирается в вершиннике как instanceOrigin + instanceMatrix[3].xyz.
   *
   * Кольца этот метод не зовут вовсе — их буфер остаётся нулевым, и сложение
   * в шейдере тождественно прежнему выражению.
   */
  public writeOrigins(stream: number, offset: number, count: number, origin: Vector3): void {
    const attr = this.originAttribute(stream)
    const dst = attr.array as Float32Array
    for (let i = offset; i < offset + count; i++) {
      dst[i * 3] = origin.x
      dst[i * 3 + 1] = origin.y
      dst[i * 3 + 2] = origin.z
    }
    attr.addUpdateRange(offset * 3, count * 3)
    this.dirtyOriginStreams.add(stream)
  }

  /**
   * Записать порог полного затухания билборда СВОЕГО каскада (см.
   * BillboardAsteroidMaterial, instanceMaxDistance) в диапазон
   * [offset, offset+count) стрима. Значение общее для всего сектора — то же
   * устройство записи, что и у writeOrigins.
   */
  public writeMaxDistance(stream: number, offset: number, count: number, value: number): void {
    const attr = this.maxDistanceAttribute(stream)
    const dst = attr.array as Float32Array
    dst.fill(value, offset, offset + count)
    attr.addUpdateRange(offset, count)
    this.dirtyMaxDistanceStreams.add(stream)
  }

  public writeArchetypes(allocation: Allocation, ids: Int32Array): void {
    if (!this.impostorAttributes) return
    if (ids.length !== allocation.count) throw new RangeError('Число ID не совпадает с аллокацией')
    const attr = this.instanceAttribute(allocation.stream, 'instanceArchetype')
    if (!attr) return
    ;(attr.array as Float32Array).set(ids, allocation.offset)
    attr.addUpdateRange(allocation.offset, allocation.count)
    this.dirtyImpostorAttributes.add(attr)
  }

  public writeDetailEnd(allocation: Allocation, value: number): void {
    this.writeImpostorScalar(allocation, 'instanceDetailEnd', value)
  }

  public writeDetailMix(allocation: Allocation, value: number): void {
    this.writeImpostorScalar(allocation, 'instanceDetailMix', value)
  }

  private writeImpostorScalar({ stream, offset, count }: Allocation, name: string, value: number): void {
    if (!this.impostorAttributes) return
    const attr = this.instanceAttribute(stream, name)
    if (!attr) return
    ;(attr.array as Float32Array).fill(value, offset, offset + count)
    attr.addUpdateRange(offset, count)
    this.dirtyImpostorAttributes.add(attr)
  }

  /**
   * Применить все накопленные изменения к GPU-буферам.
   *
   * Каждая запись в массив атрибута регистрирует свой диапазон
   * (addUpdateRange): рендерер заливает только их, сливая соседние, и сам
   * очищает список после заливки. Без диапазонов флаг обновления лил бы
   * атрибут целиком — при каскадах за кадр грязнятся все потоки, это порядка
   * 16 МБ на кадр. Инвариант: любой путь записи в массив обязан добавить
   * диапазон, иначе при непустом списке слот на GPU останется прежним.
   */
  public commitUpdates(): void {
    for (const stream of this.dirtyStreams) {
      const s = this.streams[stream]
      const matrix = this.matrixAttribute(stream)
      InstancePool.coalesceRanges(matrix)
      matrix.needsUpdate = true
      s.mesh.count = s.hwm
    }

    for (const stream of this.dirtyFadeStreams) {
      const attr = this.fadeAttribute(stream)
      InstancePool.coalesceRanges(attr)
      attr.needsUpdate = true
    }

    for (const stream of this.dirtyOriginStreams) {
      const attr = this.originAttribute(stream)
      InstancePool.coalesceRanges(attr)
      attr.needsUpdate = true
    }

    for (const stream of this.dirtyMaxDistanceStreams) {
      const attr = this.maxDistanceAttribute(stream)
      InstancePool.coalesceRanges(attr)
      attr.needsUpdate = true
    }
    for (const attr of this.dirtyImpostorAttributes) {
      InstancePool.coalesceRanges(attr)
      attr.needsUpdate = true
    }
    this.dirtyImpostorAttributes.clear()

    this.dirtyStreams.clear()
    this.dirtyFadeStreams.clear()
    this.dirtyOriginStreams.clear()
    this.dirtyMaxDistanceStreams.clear()
    // CPU-only source versions drive compact uploads. Their pending ranges
    // cannot be consumed by WebGLAttributes, so clear them here.
    for (const stream of this.streams) if (stream.visibility) {
      stream.visibility.matrix.clearUpdateRanges()
      for (const attribute of stream.visibility.attributes.values()) attribute.clearUpdateRanges()
    }
  }

  public releaseCloseups(): void {
    for (const stream of this.streams) stream.visibility?.closeups?.clear()
  }

  /** Use the render camera, independently of the wider sector-prewarm frustum. */
  public updateVisibility(camera: Camera): void {
    const uniforms = this.geometryMaterial.uniforms
    const amplitude = Math.max(Math.abs(uniforms.uShapeAmpMin.value), Math.abs(uniforms.uShapeAmpMax.value))
    for (let i = 0; i < this.billboardStream; i++) {
      const stream = this.streams[i]
      if (!stream.visibility && stream.hwm === 0) continue
      stream.visibility ??= new InstanceVisibility(stream.mesh, i >= this.nearStreamBase ? this.closeupRadius : 0)
      stream.visibility.update(camera, stream.hwm, amplitude)
    }
    const billboard = this.streams[this.billboardStream], atlas = this.billboardMaterial.uniforms
    if (this.atlasAttributes && atlas.uImpostorReady.value > 0.5) {
      if (!billboard.visibility && billboard.hwm === 0) return
      billboard.visibility ??= new InstanceVisibility(billboard.mesh)
      billboard.visibility.updateImpostors(camera, billboard.hwm, atlas.uImpostorHalfExtents.value, atlas.uImpostorPhysicalSize.value)
    } else {
      billboard.visibility?.restore(billboard.hwm)
    }
  }

  /**
   * Получить все рендер-объекты для добавления в сцену (2K+1: K Geometry + K Near + 1 billboard).
   */
  public getRenderObjects(): Object3D[] {
    return [...this.geometryMeshes, ...this.nearMeshes, this.billboardMesh]
  }

  /**
   * Получить общее количество active instances по всем уровням.
   * l0/near — сумма high-water mark по соответствующим K стримам.
   */
  public getActiveCount(): { l0: number; near: number; l1: number; total: number } {
    let l0 = 0
    for (let i = 0; i < this.geometryStreamCount; i++) {
      l0 += this.streams[i].hwm
    }
    let near = 0
    for (let i = 0; i < this.nearMeshes.length; i++) {
      near += this.streams[this.nearStreamBase + i].hwm
    }
    const l1 = this.streams[this.billboardStream].hwm
    return { l0, near, l1, total: l0 + near + l1 }
  }

  public get billboardLoad(): number {
    const { used, capacity } = this.streamPressure(this.billboardStream)
    return capacity > 0 ? used / capacity : 0
  }

  /** Частые формы могут заполнить свой буфер, пока в остальных ещё много места. */
  public hasBusyStream(): boolean {
    for (let i = 0; i < this.streams.length; i++) {
      const s = this.streams[i]
      const threshold = s.capacity * (i === this.billboardStream ? 0.7 : 0.9)
      if (threshold > 0 && s.hwm >= threshold && this.streamPressure(i).used >= threshold) return true
    }
    return false
  }

  /** Занятость и отказы одного стрима (диагностика переполнения) */
  private streamPressure(stream: number): { used: number; capacity: number; failures: number } {
    const s = this.streams[stream]
    const free = s.freeList.reduce((sum, range) => sum + range.count, 0)
    return { used: s.capacity - free, capacity: s.capacity, failures: s.failures }
  }

  /** Просуммировать pressure по диапазону [base, base+count) стримов. */
  private sumStreamPressure(base: number, count: number): { used: number; capacity: number; failures: number } {
    let used = 0
    let capacity = 0
    let failures = 0
    for (let i = base; i < base + count; i++) {
      const p = this.streamPressure(i)
      used += p.used
      capacity += p.capacity
      failures += p.failures
    }
    return { used, capacity, failures }
  }

  /**
   * Диагностика давления на пулы: фактическая занятость (не high-water mark)
   * и накопленные отказы allocate(). Ненулевые failures = сектора молча
   * пропадали из рендера — пора поднимать maxInstances или снижать density.
   *
   * l0 — СУММА used/capacity/failures по всем K Geometry-стримам, near — по
   * всем K Near-стримам (независимая от l0 корзина).
   */
  public getPressureInfo(): {
    l0: { used: number; capacity: number; failures: number }
    near: { used: number; capacity: number; failures: number }
    l1: { used: number; capacity: number; failures: number }
    totalFailures: number
  } {
    const l0 = this.sumStreamPressure(0, this.geometryStreamCount)
    const near = this.sumStreamPressure(this.nearStreamBase, this.nearMeshes.length)
    const l1 = this.streamPressure(this.billboardStream)
    return { l0, near, l1, totalFailures: l0.failures + near.failures + l1.failures }
  }

  // === Private ===

  /**
   * Зазор между диапазонами (в инстансах), внутри которого их выгоднее слить в
   * один вызов заливки, чем звать драйвер дважды: слак в 512 инстансов —
   * 32 КБ матриц, а вызовов за кадр вместо полутора тысяч остаются десятки.
   * Верхняя граница лишних байт — зазор на каждое слияние, но сектора кладутся
   * первым свободным местом и лежат плотно: замер даёт объём без слака.
   */
  private static readonly COALESCE_GAP_INSTANCES = 512

  /**
   * Слить диапазоны заливки атрибута, отстоящие не дальше зазора. Рендерер
   * сливает только соприкасающиеся, а сектора лежат в буфере вразброс.
   * Список правится на месте — это тот же массив, который читает рендерер.
   */
  private static coalesceRanges(attr: InstancedBufferAttribute): void {
    const ranges = attr.updateRanges
    if (ranges.length < 2) return

    ranges.sort((a, b) => a.start - b.start)
    const gap = InstancePool.COALESCE_GAP_INSTANCES * attr.itemSize
    let write = 0
    for (let read = 1; read < ranges.length; read++) {
      const kept = ranges[write]
      const next = ranges[read]
      const keptEnd = kept.start + kept.count
      if (next.start <= keptEnd + gap) {
        kept.count = Math.max(keptEnd, next.start + next.count) - kept.start
      } else {
        write++
        ranges[write] = next
      }
    }
    ranges.length = write + 1
  }

  private clearInstances(stream: number, offset: number, count: number): void {
    const matrix = this.matrixAttribute(stream)
    const dst = matrix.array as Float32Array
    for (let i = 0; i < count; i++) {
      dst.set(InstancePool.ZERO_MATRIX, (offset + i) * 16)
    }
    matrix.addUpdateRange(offset * 16, count * 16)

    // Обнулить fade освобождённого диапазона — чтобы переиспользуемый слот не
    // унаследовал остаточную видимость до первой записи менеджером.
    const fadeAttr = this.fadeAttribute(stream)
    const fade = fadeAttr.array as Float32Array
    fade.fill(0, offset, offset + count)
    fadeAttr.addUpdateRange(offset, count)
    this.dirtyFadeStreams.add(stream)
    for (const name of ['instanceArchetype', 'instanceDetailEnd', 'instanceDetailMix']) {
      this.writeImpostorScalar({ stream, offset, count }, name, 0)
    }
  }

  private defragFreeList(freeList: FreeRange[]): void {
    freeList.sort((a, b) => a.offset - b.offset)

    let i = 0
    while (i < freeList.length - 1) {
      const current = freeList[i]
      const next = freeList[i + 1]
      if (current.offset + current.count === next.offset) {
        current.count += next.count
        freeList.splice(i + 1, 1)
      } else {
        i++
      }
    }
  }

  private recalcHighWaterMark(stream: number): void {
    const s = this.streams[stream]
    const freeList = s.freeList

    if (freeList.length === 0) {
      s.hwm = s.capacity
      return
    }

    const lastFree = freeList[freeList.length - 1]
    if (lastFree.offset + lastFree.count === s.capacity) {
      s.hwm = lastFree.offset
    } else {
      s.hwm = s.capacity
    }
  }

  /**
   * Полный сброс всех буферов и free-lists (всех стримов, включая billboard).
   */
  public reset(): void {
    this.releaseCloseups()
    for (const [stream, s] of this.streams.entries()) {
      for (const name of ['instanceArchetype', 'instanceDetailEnd', 'instanceDetailMix']) {
        this.writeImpostorScalar({ stream, offset: 0, count: s.capacity }, name, 0)
      }
      s.freeList = [{ offset: 0, count: s.capacity }]
      s.hwm = 0
      s.failures = 0
      s.mesh.count = 0
    }

    this.dirtyStreams.clear()
    this.dirtyFadeStreams.clear()
    this.dirtyOriginStreams.clear()
    this.dirtyMaxDistanceStreams.clear()
  }
}

export { InstancePool, LODLevel }
export type { Allocation, PoolLayerConfig }
