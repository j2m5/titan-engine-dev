import { Frustum, Group, Material, Matrix4, Mesh, Vector2, Vector3, type PerspectiveCamera, type WebGLRenderer } from 'three'
import { degToRad } from 'three/src/math/MathUtils'
import { config } from '@/core/framework/config'
import type { UpdateContext } from '@/core/UpdateContext'
import { disposeSceneTree, ownsSceneSubtree } from '@/core/lifecycle/disposeSceneTree'
import type { TerrainHeightField } from '@/core/terrain/TerrainHeightField'
import { cullTerrainPatches, skirtDepthUnits } from '@/core/terrain/terrainPatchCulling'
import { CUBE_FACES, projectToCubeFace, TERRAIN_PATCH_SEGMENTS } from '@/core/terrain/cubeSphere'
import { applyPatchResult } from '@/core/terrain/terrainPatchGeometry'
import {
  SyncTerrainPatchBuilder,
  type PatchBuildResult,
  type TerrainPatchBuilder
} from '@/core/terrain/terrainPatchBuilder'
import { detailWrapFor, type DetailWrap } from '@/core/terrain/detailWrap'
import { setPatchMorph, TerrainPatchPool, type PatchHandle } from '@/core/terrain/TerrainPatchPool'
import { stepMorph } from '@/core/terrain/terrainMorph'
import { registerTerrainGroup, unregisterTerrainGroup } from '@/core/terrain/terrainDebug'
import {
  byBuildPriority,
  coverageReady,
  forEachWantedDescendant,
  liveAncestorKey,
  nodeKeyOf,
  selectTerrainNodes,
  terrainNodeKey,
  TERRAIN_QUADTREE_MIN_LEVEL,
  type TerrainLeaf,
  type TerrainNodeAddress
} from '@/core/terrain/terrainQuadtreeSelect'

/** Сводка пула патчей группы (dev-замер при спуске, см. __titanTerrain). */
export interface TerrainPatchStats {
  /** Занятые слоты пула (живые + запрошенные). */
  live: number
  /** Видимые меши. */
  visible: number
  pending: number
  /** Выделенные, но свободные слоты: видеопамять держат. */
  free: number
  maxLive: number
  valveScale: number
  /** Максимум live с создания или с последнего resetPeak(). */
  peakLive: number
  /** Байт вершинных и инстансных атрибутов слота; общий индекс не считается. */
  bytesPerSlot: number
  /** (live + free) × bytesPerSlot — видеопамять атрибутов пула. */
  liveBytes: number
  /** peakLive × bytesPerSlot: свободные слоты в пике не входят (в отличие от liveBytes). */
  peakBytes: number
  /** Резидентная куча слота: position + инстансные (patchSlotHeapBytes). */
  heapBytesPerSlot: number
  /** (live + free) × heapBytesPerSlot; незалитые массивы прихода (транзиент) не входят. */
  heapBytes: number
}

/** Мёртвая зона клапана: доли пула, в которых держится желаемый набор. */
export const VALVE_HIGH = 0.9
export const VALVE_LOW = 0.75
/** Шаг масштаба порога за кадр: вверх быстро, вниз медленно — оба мельче зоны. */
export const VALVE_RISE = 1.05
export const VALVE_FALL = 1.01
export const VALVE_MAX_SCALE = 8
/** Аварийный пол масштаба при полном пуле — рост от VALVE_LOW линейно до него. */
export const VALVE_EMERGENCY_SCALE = 4

/**
 * Клапан пула — интегральный регулятор масштаба порога сплита. Мерило —
 * размер желаемого набора, а не живые слоты: те включают переходные
 * (родитель и дети до свопа, pending), и мгновенная формула от них
 * замыкала петлю в предельный цикл с вечными пересборками. Без клапана
 * acquire()→null при полном пуле и освобождение по coverageReady
 * замыкались в тупик.
 *
 * Живые слоты дают аварийный пол, пока спрос выше зоны: пул заполняется
 * быстрее, чем масштаб растёт шагами. Пол поднимает масштаб сразу, вниз он
 * уходит лишь шагом VALVE_FALL; в зоне пола нет — мгновенного сброса, а с
 * ним и цикла, нет.
 */
export function nextValveScale(scale: number, wantedCount: number, maxLive: number, liveCount = 0): number {
  const overDemand = wantedCount > VALVE_HIGH * maxLive
  let next = scale
  if (overDemand) next = scale * VALVE_RISE
  else if (wantedCount < VALVE_LOW * maxLive) next = scale / VALVE_FALL

  const overfill = overDemand && maxLive > 0 ? (liveCount / maxLive - VALVE_LOW) / (1 - VALVE_LOW) : 0
  const floor = 1 + (VALVE_EMERGENCY_SCALE - 1) * Math.min(Math.max(overfill, 0), 1)

  return Math.min(Math.max(next, floor, 1), VALVE_MAX_SCALE)
}

/** Запрошенный, но не пришедший патч: слот уже захвачен, меша в сцене ещё нет. */
interface PendingEntry {
  handle: PatchHandle
  address: TerrainNodeAddress
  requestId: number
  initial: boolean
}

/** Живой патч в сцене: m — прогресс геоморфа (0 своя форма, 1 родительская), target — куда идёт. */
export interface TerrainSurfacePatch {
  readonly handle: PatchHandle
  readonly address: TerrainNodeAddress
  readonly morph: number
  readonly target: 0 | 1
}

interface LiveEntry extends TerrainSurfacePatch {
  shortEdges: number
  handle: PatchHandle
  address: TerrainNodeAddress
  morph: number
  target: 0 | 1
}

/**
 * Общая машинерия квадродерева патчей кубосферы: пул, отбор по SSE
 * (selectTerrainNodes), гистерезис split/merge без дыр, юбки, dispose.
 * Владелец — TerrainSphere (рельеф) и WaterSphere (водная оболочка,
 * константное поле «уровень») — оба тела кубосферы, различаются только
 * ПОЛЕМ высот и МАТЕРИАЛОМ патчей; сам отбор/пул/дыры одинаковы для обоих,
 * поэтому здесь, а не продублированы.
 *
 * Каждый кадр selectTerrainNodes отбирает желаемый набор листьев по
 * экранной ошибке, updateObject доводит фактические патчи (пул, split/merge
 * без аллокаций геометрий) до этого набора, ЗАПРАШИВАЯ постройки у строителя
 * (TerrainPatchBuilder): синхронный строит внутри запроса (минимум одна
 * постройка за кадр, дальше — пока не исчерпан terrain.lod.patchBuildBudgetMs),
 * воркерный отвечает позже, и очередь правит потолок terrain.lod.buildInFlight.
 *
 * pending — запрошенные, но не пришедшие патчи: слот пула захвачен сразу (его
 * видит клапан давления, и повторного запроса того же узла не будет), но меш
 * НЕ в сцене и НЕ в live — покрытием такой узел не считается, заменяемый
 * родитель живёт до прихода. Приход пишет результат в слот, добавляет меш
 * скрытым (своп его покажет) и переводит узел в live; узел, успевший выйти из
 * желаемого набора, возвращает слот в пул.
 *
 * Инвариант «без дыр»: показанный узел, переставший быть желаемым,
 * освобождается ТОЛЬКО когда его замена готова — либо все желаемые листья
 * внутри него построены (дробится мельче), либо построен желаемый предок
 * (схлопывается крупнее), см. coverageReady. Своп атомарен: новые патчи
 * входят в сцену скрытыми и показываются РОВНО в кадр освобождения заменяемого
 * узла — перекрытия старого и нового больше нет, z-fight между двумя уровнями
 * не возникает.
 *
 * Геоморф (флаг morph, terrain.lod.morphSeconds) поверх свопа: дети сплита
 * видимого узла ровно на уровень входят с m = 1 и спадают к своей форме;
 * дети мержа ровно на уровень растут к родительской до m = 1, лишь затем
 * своп. Патч в морфе не заменяется; через уровень — своп мгновенный, m = 0.
 *
 * patches делят один материал (аргумент конструктора) — контракт
 * ResourceObserver (.material на TerrainSphere) остаётся за наследником, эта
 * база сама его наружу не выставляет. RTC: вершины патча относительны его
 * центру, центр — в position меша.
 *
 * dispose() возвращает в пул слоты живых и запрошенных патчей (после него
 * приход результата ничего не пишет), освобождает пул (свободные слоты +
 * общий индекс) и единственный материал. Вложенные объекты и соседние
 * группы (вода) разбираются отдельно от мешей пула.
 *
 * Геометрия патча несёт также инстансные detailOrigin/detailOrigin2 —
 * смещения домена детальных слоёв (см. detailWrap.ts), периоды которого
 * приходят сюда параметром detailWrap.
 */
abstract class TerrainPatchGroup extends Group {
  public readonly [ownsSceneSubtree] = true
  private readonly field: TerrainHeightField
  private readonly pool: TerrainPatchPool
  private readonly morphEnabled: boolean
  private readonly live = new Map<number, LiveEntry>()
  private readonly patchOwner = Symbol('TerrainPatchGroup')
  private readonly pending = new Map<number, PendingEntry>()
  /** Узлы, чья постройка упала: больше не запрашиваются (см. onPatchFailed). */
  private readonly failed = new Set<number>()
  // номер запроса — страховка от чужого прихода: сегодня запись из pending
  // снимают только приход и dispose
  private nextRequestId = 1
  private lastWanted: ReadonlyMap<number, TerrainLeaf> = new Map()
  private initialRemaining: number
  private readonly readyCallbacks: Array<() => void> = []
  protected disposed = false
  private persistedSplit: ReadonlySet<number> = new Set()
  /** Масштаб порога сплита от клапана пула, см. nextValveScale. */
  private valveScale = 1
  private poolExhaustedWarned = false
  private peakLive = 0
  // замыкание переиспользуется между кадрами — coverageReady зовётся на каждый
  // освобождаемый узел, аллокация лямбды на вызов была бы мусором в горячем пути
  private readonly isLive = (key: number): boolean => this.live.has(key)
  private readonly isWanted = (key: number): boolean => this.lastWanted.has(key)
  private readonly isVisible = (key: number): boolean => this.live.get(key)?.handle.mesh.visible === true
  /** Начальная форма при показе листьев взамен их видимого предка. */
  private revealMorph = 0
  private readonly showLive = (key: number): void => {
    const entry = this.live.get(key)
    if (!entry || entry.handle.mesh.visible) return
    entry.handle.mesh.visible = true
    this.resetMorph(entry, this.revealMorph)
  }

  private frameContext: UpdateContext | null = null

  // скретчи кадра: updateView зовётся каждый кадр, аллокаций быть не должно
  private readonly cameraWorldScratch = new Vector3()
  private readonly cameraUv = Array.from({ length: CUBE_FACES }, () => new Vector2())
  private readonly viewProjScratch = new Matrix4()
  private readonly frustumScratch = new Frustum()

  protected constructor(
    field: TerrainHeightField,
    private readonly patchMaterial: Material,
    protected readonly renderer: WebGLRenderer,
    maxLivePatches?: number,
    /**
     * Уровень воды тела, метры (Task 5, water-foundation) — ручка актора, не
     * поля (см. докблок `TerrainHeightField.waterSurfaceRadiusUnits`).
     * TerrainSphere передаёт свою (гейт SSE-потолка подводных патчей суши,
     * см. `terrainQuadtreeSelect`); WaterSphere не передаёт вовсе — её
     * собственное константное поле уже РАВНО уровню везде (h≡level), потолок
     * там условие `h < level − margin` не пробивает никогда, поэтому лишний
     * параметр ей не нужен.
     */
    private readonly waterLevelMeters?: number,
    private readonly detailWrap: DetailWrap = detailWrapFor(undefined),
    /**
     * Часы бюджета построек (terrain.lod.patchBuildBudgetMs), инъекция для
     * теста — детерминированная последовательность вместо реальных мс.
     * Дефолт performance.now() не спорит с запретом брать время в обход
     * UpdateContext (см. докблок onVisibleUpdate ниже): там речь про
     * СОСТОЯНИЕ анимации (uTime), здесь — внутрикадровая длительность уже
     * прошедших построек ЭТОГО кадра, к симуляционному ctx.elapsed отношения
     * не имеющая.
     */
    private readonly nowMs: () => number = () => performance.now(),
    /**
     * Строитель патчей: дефолт синхронный (постройка внутри запроса),
     * воркерный приходит от владельца.
     */
    protected readonly builder: TerrainPatchBuilder = new SyncTerrainPatchBuilder(),
    /**
     * Геоморф патчей (terrain.lod.morphSeconds): рельеф — да, вода — нет
     * (её пул — раскладка water: только position, без полосы и морфа;
     * задания с morph: null).
     */
    morph: boolean = false
  ) {
    super()
    this.field = field
    this.morphEnabled = morph
    this.pool = new TerrainPatchPool(patchMaterial, TERRAIN_PATCH_SEGMENTS, morph ? 'terrain' : 'water', maxLivePatches)
    this.builder.acquire(field)
    registerTerrainGroup(this)

    // минимальный набор всегда есть (быстрый старт) — MIN_LEVEL всегда
    // спускается безусловно, split пуст (история гистерезиса ещё не набрана)
    const patches = 2 ** TERRAIN_QUADTREE_MIN_LEVEL
    this.initialRemaining = CUBE_FACES * patches * patches
    for (let face = 0; face < CUBE_FACES; face++) {
      for (let j = 0; j < patches; j++) {
        for (let i = 0; i < patches; i++) {
          // слота не нашлось (пул меньше минимального набора — не должно
          // случаться): готовности ждать больше не от кого, счётчик закрываем
          if (!this.requestPatch({ face, level: TERRAIN_QUADTREE_MIN_LEVEL, i, j }, true)) this.initialRemaining--
        }
      }
    }
  }

  /** Начальный набор построен целиком — тело можно показывать без дыр. */
  public get ready(): boolean {
    return this.initialRemaining === 0
  }

  /** Запрошено и не пришло — давление на строителя, а не число патчей в сцене. */
  public get pendingCount(): number {
    return this.pending.size
  }

  /** Все листы последнего отбора видны и приняли собственную форму. */
  public get settled(): boolean {
    if (!this.ready || this.disposed || this.pending.size || this.live.size !== this.lastWanted.size) return false
    for (const [key, entry] of this.live) {
      if (!this.lastWanted.has(key) || !entry.handle.mesh.visible || entry.morph || entry.target) return false
    }
    return this.live.size > 0
  }

  /** Тип группы для dev-хендла — раскладка слота её пула: рельеф несёт полосу и морф, вода — только position. */
  public get debugKind(): 'terrain' | 'water' {
    return this.pool.layout
  }

  /** Сводка пула; зовётся редко (консоль), аллоцирует результат. */
  public stats(): TerrainPatchStats {
    let visible = 0
    for (const { handle } of this.live.values()) if (handle.mesh.visible) visible++

    const live = this.pool.liveCount
    const free = this.pool.freeCount
    const bytesPerSlot = this.pool.bytesPerSlot
    const heapBytesPerSlot = this.pool.heapBytesPerSlot
    const peakLive = Math.max(this.peakLive, live)
    return {
      live,
      visible,
      pending: this.pending.size,
      free,
      maxLive: this.pool.maxLivePatches,
      valveScale: this.valveScale,
      peakLive,
      bytesPerSlot,
      liveBytes: (live + free) * bytesPerSlot,
      peakBytes: peakLive * bytesPerSlot,
      heapBytesPerSlot,
      heapBytes: (live + free) * heapBytesPerSlot
    }
  }

  public resetPeak(): void {
    this.peakLive = this.pool.liveCount
  }

  public whenReady(cb: () => void): void {
    if (this.disposed) return
    if (this.ready) cb()
    else this.readyCallbacks.push(cb)
  }

  public updateObject(ctx: UpdateContext): void {
    // Свой снимок: updateView подставляет итоговую камеру, не меняя общий ctx.
    if (this.frameContext) Object.assign(this.frameContext, ctx)
    else this.frameContext = { ...ctx }
  }

  public updateView(camera: PerspectiveCamera): void {
    const ctx = this.frameContext
    if (!ctx) return
    ctx.camera = camera

    // невидимый уровень LOD — квадродерево заморожено. Проверка родителя
    // нужна отдельно от своего visible: LOD.update() переключает .visible
    // ТОЛЬКО у объектов, добавленных через addLevel (сама группа уровня —
    // TerrainSphere), а не рекурсивно у их детей; WaterSphere висит ребёнком
    // TerrainSphere (не отдельным уровнем LOD, см. RenderableFactory), её
    // собственный visible остаётся true всегда — сцена traverse зовёт
    // updateObject независимо от видимости предков. Один уровень вверх
    // достаточен (родитель WaterSphere — ровно тот объект, чей visible LOD
    // переключает); общего обхода до корня сцены здесь не требуется.
    if (!this.visible || this.parent?.visible === false) {
      this.onHiddenUpdate()

      return
    }

    this.onVisibleUpdate(ctx)

    ctx.camera.updateMatrixWorld() // matrixWorld И matrixWorldInverse (Camera override)
    this.updateWorldMatrix(true, false)

    const cameraLocal = this.worldToLocal(ctx.camera.getWorldPosition(this.cameraWorldScratch))
    this.updatePatchTree(ctx, cameraLocal)
  }

  /** A surface with a local mesh can suspend LOD without pausing its material or frame transforms. */
  protected updatePatchTree(ctx: UpdateContext, cameraLocal: Vector3): void {
    this.viewProjScratch.multiplyMatrices(ctx.camera.projectionMatrix, ctx.camera.matrixWorldInverse)
    this.viewProjScratch.multiply(this.matrixWorld)
    this.frustumScratch.setFromProjectionMatrix(this.viewProjScratch)

    const { leaves, split } = selectTerrainNodes({
      field: this.field,
      cameraLocal,
      frustumLocal: this.frustumScratch,
      screenHeight: this.renderer.domElement.height,
      fovYRadians: degToRad(ctx.camera.fov),
      splitPixels: config('terrain.sseSplitPixels') * this.valveScale,
      mergeFactor: config('terrain.sseMergeFactor'),
      currentlySplit: this.persistedSplit,
      isPatchVisible: this.field.bedrock?.landforms ? this.isVisible : undefined,
      waterLevelMeters: this.waterLevelMeters
    })
    this.persistedSplit = split
    this.valveScale = nextValveScale(this.valveScale, leaves.length, this.pool.maxLivePatches, this.pool.liveCount)

    const wanted = new Map<number, TerrainLeaf>()
    for (const address of leaves) wanted.set(terrainNodeKey(address), address)
    // та же Map, без копии: синхронный приход внутри requestPatch ниже уже
    // должен видеть желаемый набор ЭТОГО кадра
    this.lastWanted = wanted

    // очередь пересобирается каждый кадр: при бюджете в одну постройку
    // (ниже) порядок и решает, что появится первым — см. byBuildPriority
    const buildQueue = this.buildQueue(leaves, cameraLocal)

    // Две ветки одного цикла запросов. Синхронный строитель: запрос и есть
    // постройка, pending после него снова пуст — правит временной бюджет,
    // минимум одна постройка гарантирована (builtHere===0 пропускает
    // проверку), гейт СТАРТА следующей, сама постройка атомарна. Воркерный:
    // запрос дёшев и кадра не тратит, pending растёт — правит потолок
    // запросов в полёте. builtHere — постройки, ЗАВЕРШЁННЫЕ на этом потоке в
    // этом кадре (запрошено минус висящее): только они стоили миллисекунд.
    // Часы читаются ПОСЛЕ пропуска уже живых/запрошенных узлов — их пропуск
    // дешёвый lookup, не постройка, и не должен тратить бюджет впустую.
    const inFlightMax = config('terrain.lod.buildInFlight')
    const budgetMs = config('terrain.lod.patchBuildBudgetMs')
    const frameStart = this.nowMs()
    let requested = 0
    for (const address of buildQueue) {
      if (this.pending.size >= inFlightMax) break

      const elapsedMs = this.nowMs() - frameStart
      const builtHere = requested - this.pending.size
      if (builtHere > 0 && elapsedMs >= budgetMs) break

      if (!this.requestPatch(address, false)) break
      requested++
    }

    // геоморф: шаг к цели прошлого кадра (желаемому — сразу к 0, иначе отмена
    // мержа лишний кадр росла бы); цели остальных ставит цикл освобождения
    const seconds = this.morphEnabled ? config('terrain.lod.morphSeconds') : 0
    for (const [key, entry] of this.live) {
      if (wanted.has(key)) entry.target = 0
      entry.morph = stepMorph(entry.morph, entry.target, ctx.delta, seconds)
      setPatchMorph(entry.handle, entry.morph)
    }

    // Разбиение меняют только видимые узлы. Скрытый патч мог устареть,
    // пока его соседи ещё строились. Его удаление не открывает потомков
    // поверх их общего видимого предка и не прерывает морф у соседей.
    for (const [key, entry] of this.live) {
      if (wanted.has(key)) continue
      entry.target = 0
      if (entry.handle.mesh.visible) {
        if (!coverageReady(entry.address, wanted, this.isLive)) continue

        const ancestor = liveAncestorKey(entry.address, this.isWanted)
        if (ancestor === -1) {
          // Все требуемые потомки готовы. Прямые дети входят с формы родителя.
          const morphSplit = seconds > 0 && this.allChildren(entry.address, this.isWanted)
          if (morphSplit && entry.morph > 0) continue
          this.revealMorph = morphSplit ? 1 : 0
          forEachWantedDescendant(entry.address, wanted, this.showLive)
        } else {
          // Готов именно желаемый предок. Между ним и этим узлом могут
          // оставаться скрытые патчи оборванного перехода.
          if (seconds > 0 && this.mergeWaits(entry, ancestor)) continue
          this.revealMorph = 0
          this.showLive(ancestor)
        }
      }

      for (const child of [...entry.handle.mesh.children]) disposeSceneTree(child)
      this.remove(entry.handle.mesh)
      this.pool.release(entry.handle)
      this.live.delete(key)
    }

    if (this.pool.liveCount > this.peakLive) this.peakLive = this.pool.liveCount
    this.pool.trimFree(Math.ceil(this.pool.liveCount / 4) + 16)
    if (this.ready && this.field.bedrock?.landforms) cullTerrainPatches(this.field, cameraLocal, this.live)
    this.onSurfaceUpdated(ctx, cameraLocal)
  }

  /**
   * При резком переносе камеры каждый набор может помещаться отдельно,
   * но оба одновременно — нет. Пока не освободили старые квадранты,
   * первым достраиваем их родителя. Иначе видимые дети новой области
   * занимают последний слот и оба атомарных свопа ждут друг друга.
   */
  private buildQueue(leaves: readonly TerrainLeaf[], cameraLocal: Vector3): TerrainLeaf[] {
    let queue = leaves.filter((leaf) => {
      const key = terrainNodeKey(leaf)
      return !this.live.has(key) && !this.pending.has(key) && !this.failed.has(key)
    })
    if (queue.length + this.pool.liveCount > this.pool.maxLivePatches) {
      const merges = new Set<number>()
      for (const [key, entry] of this.live) {
        if (this.lastWanted.has(key)) continue
        const ancestor = liveAncestorKey(entry.address, this.isWanted)
        if (ancestor !== -1 && !this.failed.has(ancestor)) merges.add(ancestor)
      }
      if (merges.size > 0) queue = queue.filter((leaf) => merges.has(terrainNodeKey(leaf)))
    }
    if (queue.length < 2) return queue
    if (!this.field.bedrock?.landforms) return queue.sort(byBuildPriority)

    // Подготавливаем соседнюю область, пока камера ещё подходит к краю.
    // Меряем расстояние до видимого родителя, поскольку его дети должны
    // появиться одновременно. В пределах трети ширины патча один уровень
    // детализации равноценен 1/8 ширины. Затем снова решает экранная ошибка.
    // Проекция на каждую грань учитывает и соседей через ребро куба.
    // Иначе узкая полоса в поле зрения могла оставаться на L1 вплоть
    // до завершения L12 прямо под камерой.
    for (let face = 0; face < CUBE_FACES; face++) {
      projectToCubeFace(face, cameraLocal, this.cameraUv[face])
      this.cameraUv[face].addScalar(1).multiplyScalar(0.5)
    }
    const priority = new Map<TerrainLeaf, number>()
    for (const leaf of queue) {
      const parent = this.live.get(liveAncestorKey(leaf, this.isVisible))?.address
      if (!parent) continue
      const uv = this.cameraUv[leaf.face]
      const n = 2 ** parent.level
      const dx = Math.abs(uv.x * n - parent.i - 0.5)
      const dy = Math.abs(uv.y * n - parent.j - 0.5)
      const distance = Math.max(0, Math.max(dx, dy) - 0.5)
      if (distance <= 1 / 3)
        priority.set(leaf, Math.max(0, 1 + this.field.maxDetailLevel - parent.level - distance * 8))
    }
    return queue.sort((a, b) => (priority.get(b) ?? 0) - (priority.get(a) ?? 0) || byBuildPriority(a, b))
  }

  public dispose(): void {
    if (this.disposed) return
    this.frameContext = null
    this.disposed = true
    this.readyCallbacks.length = 0
    unregisterTerrainGroup(this)
    // слоты запрошенных патчей — назад в пул: их меши в сцену не входили,
    // разбирать (disposeSceneTree) нечего, геометрию снимет pool.dispose()
    for (const { handle } of this.pending.values()) this.pool.release(handle)
    this.pending.clear()
    for (const { handle } of this.live.values()) {
      for (const child of [...handle.mesh.children]) disposeSceneTree(child)
      this.remove(handle.mesh)
      this.pool.release(handle)
    }
    this.live.clear()
    for (const child of [...this.children]) disposeSceneTree(child)
    this.pool.dispose()
    this.patchMaterial.dispose()
    this.builder.release(this.field, this.patchOwner)
  }

  /**
   * Запрос постройки узла. Слот захватывается СРАЗУ (давление клапана его уже
   * считает, повторного запроса того же узла не будет), меш входит в сцену и
   * в live только при приходе — см. onPatchBuilt.
   *
   * `initial` — минимальный набор конструктора: входит видимым (заменять
   * нечего, скрытый старт был бы дырой) и нужен всегда, даже если к приходу
   * его уже нет в желаемом наборе.
   */
  private requestPatch(address: TerrainNodeAddress, initial: boolean): boolean {
    const handle = this.pool.acquire()
    if (!handle) {
      this.warnPoolExhausted()
      return false
    }

    const key = terrainNodeKey(address)
    const requestId = this.nextRequestId++
    this.pending.set(key, { handle, address, requestId, initial })

    this.builder.request(
      {
        owner: this.patchOwner,
        field: this.field,
        face: address.face,
        i: address.i,
        j: address.j,
        level: address.level,
        segments: TERRAIN_PATCH_SEGMENTS,
        skirtDepthUnits: skirtDepthUnits(this.field, address.level),
        wrap: this.detailWrap,
        // корень без родителя: нулевые дельты
        morph: this.morphEnabled ? address.level > TERRAIN_QUADTREE_MIN_LEVEL : null
      },
      (result) => this.onPatchBuilt(key, requestId, result),
      (error) => this.onPatchFailed(key, requestId, error)
    )

    return true
  }

  /**
   * Сбой постройки: слот назад в пул, узел больше не запрашивается — ядро мешера
   * детерминировано, повтор упал бы так же. Регион остаётся под живым родителем
   * (дыры нет, только грубее); сбой начального узла оставляет группу неготовой.
   */
  private onPatchFailed(key: number, requestId: number, error: unknown): void {
    if (this.disposed) return

    const entry = this.pending.get(key)
    if (!entry || entry.requestId !== requestId) return
    this.pending.delete(key)
    this.pool.release(entry.handle)
    this.failed.add(key)
    console.error(`[terrain] постройка патча упала, узел ${key} больше не запрашивается:`, error)
  }

  /**
   * Приход результата. Сверка requestId — страховка от чужого прихода: сегодня
   * запись pending снимают только приход и dispose. Узел, успевший выйти из
   * желаемого набора, отдаёт слот назад в пул. Постройка кадра входит
   * скрытой — до кадра освобождения заменяемого узла (атомарный своп, см.
   * докблок класса).
   */
  private onPatchBuilt(key: number, requestId: number, result: PatchBuildResult): void {
    if (this.disposed) return

    const entry = this.pending.get(key)
    if (!entry || entry.requestId !== requestId) return
    this.pending.delete(key)

    if (!entry.initial && !this.lastWanted.has(key)) {
      this.pool.release(entry.handle)
      return
    }

    applyPatchResult(entry.handle, result)
    entry.handle.mesh.userData.terrainAddress = entry.address
    this.configurePatchMesh(entry.handle.mesh)
    this.add(entry.handle.mesh)
    entry.handle.mesh.visible = entry.initial
    const live: LiveEntry = { handle: entry.handle, address: entry.address, morph: 0, target: 0, shortEdges: 0 }
    // слот из пула несёт m прошлого владельца
    this.resetMorph(live, 0)
    this.live.set(key, live)

    if (entry.initial && --this.initialRemaining === 0) {
      for (const cb of this.readyCallbacks.splice(0)) cb()
    }
  }

  /**
   * Хук наследника: доводка меша патча сверх дефолтов пула (renderOrder,
   * userData.clickable и т.п.) — TerrainSphere дефолтов пула не трогает,
   * WaterSphere здесь ставит renderOrder и снимает clickable.
   */
  protected configurePatchMesh(_mesh: Mesh): void {}

  /** Новое начало морфа: m и спад к своей форме. */
  private resetMorph(entry: LiveEntry, m: number): void {
    entry.morph = m
    entry.target = 0
    setPatchMorph(entry.handle, m)
  }

  /**
   * Мерж ровно на уровень в скрытого готового предка: все четыре его ребёнка
   * живы и видимы — растут к родительской форме (цель 1), своп ждёт, пока
   * хоть один не дорос. Иначе (предок видим, через уровень, ребёнок скрыт
   * или раздроблен) — мгновенный своп, как без морфа.
   */
  private mergeWaits(entry: LiveEntry, ancestorKey: number): boolean {
    const ancestor = this.live.get(ancestorKey)
    if (!ancestor || ancestor.handle.mesh.visible || ancestor.address.level !== entry.address.level - 1) return false
    if (!this.allChildren(ancestor.address, this.isVisible)) return false

    entry.target = 1
    const { face, level, i, j } = ancestor.address
    for (let di = 0; di < 2; di++) {
      for (let dj = 0; dj < 2; dj++) {
        if (this.live.get(nodeKeyOf(face, level + 1, 2 * i + di, 2 * j + dj))!.morph < 1) return true
      }
    }
    return false
  }

  /** Все четыре прямых ребёнка удовлетворяют условию свопа на один уровень. */
  private allChildren(address: TerrainNodeAddress, test: (key: number) => boolean): boolean {
    const { face, level, i, j } = address
    if (level >= this.field.maxDetailLevel) return false
    for (let di = 0; di < 2; di++) {
      for (let dj = 0; dj < 2; dj++) {
        if (!test(nodeKeyOf(face, level + 1, 2 * i + di, 2 * j + dj))) return false
      }
    }
    return true
  }

  /**
   * Хук наследника: вызывается РОВНО когда дерево фактически проснётся в
   * этом кадре (после гварда видимости, до самого отбора/построек) — не
   * реже, не чаще. WaterSphere здесь освежает гейт USE_WATER_DEPTH своего
   * материала (slope-текстура актора стримится асинхронно и приходит уже
   * ПОСЛЕ конструктора — см. WaterMaterial.updateMaterial): без хука либо
   * пришлось бы дублировать здесь же гвард видимости (дрейф двух копий
   * условия), либо материал никогда не узнал бы о догрузившейся текстуре
   * (ResourceObserver видит только node.renderable — TerrainSphere, не её
   * ребёнка). TerrainSphere хук не переопределяет — поведение не меняется.
   *
   * Принимает `ctx` (арка water-shader, фикс-раунд 1, №3): WaterSphere читает
   * `ctx.elapsed` для `uTime` волн — «звёздное» глобальное время
   * (`performance.now()`) было дрейфом мимо `UpdateContext`, чей докблок прямо
   * запрещает материалам брать время откуда-то ещё. `_ctx` здесь не читается
   * (TerrainSphere хук не переопределяет), но параметр обязан присутствовать
   * в базовой сигнатуре — иначе `updateObject` не смог бы передать `ctx`
   * переопределяющим потомкам типобезопасно.
   */
  protected onVisibleUpdate(_ctx: UpdateContext): void {}

  /** Consumers read the final visible mesh state, after atomic LOD swaps and morph steps. */
  protected onSurfaceUpdated(_ctx: UpdateContext, _cameraLocal: Vector3): void {}

  protected get surfacePatches(): Iterable<TerrainSurfacePatch> { return this.live.values() }

  /** Зовётся каждый кадр, пока группа или её родитель скрыты: потомок освобождает то, что нужно только видимому телу. Без аллокаций. */
  protected onHiddenUpdate(): void {}

  private warnPoolExhausted(): void {
    if (this.poolExhaustedWarned) return
    console.warn('[TerrainPatchGroup] пул патчей исчерпан — деталь ограничена')
    this.poolExhaustedWarned = true
  }

}

export { TerrainPatchGroup }
