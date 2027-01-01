import { ScenarioConfig } from '@/config/scenarios'
import { AllowedCategories, type IResource } from '@/core/models/types'
import { Resource } from '@/core/models/Resource'
import { Actor } from '@/core/models/Actor'
import { ActorResource } from '@/core/models/ActorResource'
import {
  ASTEROID_PROFILES,
  asteroidDetailPaths,
  asteroidProfileNameOf
} from '@/core/renderables/DetailedRingStreamingSystem/AsteroidProfiles'
import { SceneObserver } from '@/core/services/SceneObserver'
import { TextureProvider } from '@/core/textures/TextureProvider'
import { TransientTextureError } from '@/core/textures/BitmapTransport'
import type { LoadResult, TextureRequest } from '@/core/textures/types'
import { cubeTextureRequest, textureRequestFrom } from '@/core/textures/textureRequest'
import { CubeTexture, Scene, type Object3D } from 'three'
import { LoadingProgressReporter } from '@/core/ports/LoadingProgressReporter'
import { NotificationSink } from '@/core/ports/NotificationSink'
import { resourceStorage } from '@/core/services/ResourceStorage'
import { hasRenderable } from '@/core/services/SceneManager'
import { AbstractShaderMaterial } from '@/core/materials/AbstractShaderMaterial'
import { syncSubscriberMaterials } from '@/core/materials/materialSync'
import { toThreeJSUnits } from '@/core/helpers/scaling'
import { TextureBudget } from '@/core/streaming/TextureBudget'
import { decideStreaming } from '@/core/streaming/decideStreaming'
import type { MapCandidate, StreamDecision } from '@/core/streaming/types'
import { MAP_TYPE_RANK, mapTypeRank, STEEP_TYPE_RANKS } from '@/core/streaming/types'
import { worldSizeForPixels } from '@/core/helpers/apparentSize'
import { steepDetailPathsFor } from '@/core/terrain/steepDetailPaths'
import { terrainDataOf } from '@/core/terrain/terrainClassPresets'
import { talusDetailFor } from '@/core/terrain/talusDetail'
import { heightPathOf } from '@/core/terrain/heightPath'
import { config } from '@/core/framework/config'
import type { BackgroundSource } from '@/config/background'
import { abortError, isAbortError } from '@/core/textures/cancellation'

interface PathLoad {
  controller: AbortController
  promise: Promise<LoadResult | null>
}

function ignoreCancellation(cause: unknown): null {
  if (!isAbortError(cause)) throw cause
  return null
}

/**
 * Сколько миллисекунд путь защищён от вытеснения после загрузки.
 *
 * При рабочем наборе в единицы слотов путь у границы бюджета иначе будет
 * грузиться и вытесняться по кругу. Одна ручка вместо двух порогов, и она не
 * зависит от того, как именно дрожит дистанция.
 */
const MIN_RESIDENCY_MS: number = 10_000

/** Защита от деления на ноль, когда камера внутри тела. */
const MIN_DISTANCE: number = 1e-9

/** Перспектива камеры и физическая высота буфера на момент расчёта спроса. */
export interface StreamingProjection {
  fovDegrees: number
  viewportHeight: number
}

/** Кубмапа сценария нужна только прежнему фону: небо Gaia её не читает */
export function sceneCubeIds(skybox: readonly number[], source: BackgroundSource): readonly number[] {
  return source === 'cubemap' ? skybox : []
}

/**
 * Наблюдатель за ресурсами, отвечающий жизненный цикл ресурсов
 */
class ResourceObserver {
  /**
   * Массив ресурсов кубических карт для фона сцены
   */
  public cube: IResource[] = []
  /**
   * Каталог одиночных резидентных текстур. При старте выбираем карты
   * для текущего сценария. После загрузки стример их не вытесняет.
   *
   * Кубические карты сюда не входят: им нужен запрос формы из шести граней,
   * он собирается отдельно в `setCubeTextures`.
   */
  public resident: IResource[] = []

  /**
   * Текущий сценарий
   */
  private _scenario: ScenarioConfig | null

  /**
   * Загруженная кубическая карта фона текущего сценария
   */
  private _sceneBackground: CubeTexture | null

  /**
   * Карта содержащая все сущности текущего сценария, где ключ - идентификатор актора
   */
  private readonly _map: Map<number, Actor>

  /**
   * Единица учёта стриминга — путь (карта), не актор: несколько тел могут
   * делить один физический файл, и его резидентность одна на всех.
   *
   * Пути, чьи текстуры в видеопамяти либо в процессе загрузки.
   */
  private readonly loaded: Set<string> = new Set()
  /** Путь → момент загрузки, для минимальной резидентности. */
  private readonly loadedAt: Map<string, number> = new Map()
  /** Пути с загрузкой в полёте: их нельзя ни запрашивать повторно, ни вытеснять. */
  private readonly inFlight: Set<string> = new Set()
  /** Счётчик живёт до успеха или потери спроса, в том числе во время повторной загрузки. */
  private readonly attempted = new Map<string, { failures: number; retryAt: number }>()
  /**
   * Путь → id акторов, которые на него ссылаются в ТЕКУЩЕМ пересчёте.
   * Перестраивается каждым `collectCandidates` с нуля — отвечает на вопрос
   * «кому сейчас показывать» (материалы), а не «кто когда-то владел». Именно
   * поэтому вытеснение одного тела не трогает путь, которым делится другое:
   * оно всё ещё в этой карте.
   */
  private readonly pathActors: Map<string, Set<number>> = new Map()
  /** Material bindings outlive current demand, including direct loadPath callers. */
  private readonly boundOwners: Map<string, Set<number>> = new Map()
  /**
   * Счётчик сбросов сценария. `loadPath` захватывает значение до первого
   * `await`: если к моменту догрузки оно изменилось, сценарий сменился посреди
   * загрузки и результат отбрасывается, а не пишется в разобранный реестр.
   *
   * При расхождении эпох устаревший вызов НЕ трогает состояние по одному
   * пути: под тем же ключом может уже лежать живая запись новой эпохи.
   */
  private epoch: number = 0
  private epochController = new AbortController()
  /**
   * Путь → промис ещё не завершившейся загрузки. Два актора, разделяющие путь
   * и загружаемые одновременно, иначе задваивают запрос: проверка реестра не
   * спасает — в этот момент путь не зарегистрирован никем, первый заявитель
   * его тоже ещё грузит, и второй Texture остаётся недостижимым навсегда.
   */
  private readonly pathLoads: Map<string, PathLoad> = new Map()
  /** Последняя напечатанная dev-сводка решения — гейт спама `logDecision`. */
  private lastDecisionLine: string = ''

  /**
   * @param sceneObserver Наблюдатель за сценой
   * @param textures Единая точка загрузки текстур
   * @param scene Сцена, из которой извлекаются объекты для сброса материалов
   * @param budget Бюджет видеопамяти под стримируемые текстуры
   */
  public constructor(
    private sceneObserver: SceneObserver,
    private textures: TextureProvider,
    private loadingProgress: LoadingProgressReporter,
    private notifications: NotificationSink,
    private scene: Scene,
    private budget: TextureBudget,
    private readonly projection: () => StreamingProjection = () => ({ fovDegrees: 50, viewportHeight: 1080 })
  ) {
    this._scenario = null
    this._sceneBackground = null
    this._map = new Map()
    // EventEmitter.emit дропает возврат хендлера (callbacks — `=> void`), а
    // ClosestChange щёлкает дважды в секунду по тику: без .catch любой бросок
    // из пересчёта — тихий unhandled rejection. Промис возвращается наружу
    // (не void): тесты ждут завершение конвейера через await хендлера.
    this.sceneObserver.subscribe(
      'ClosestChange',
      (): Promise<void> =>
        this.closestChange().catch((cause: unknown): void => {
          console.error('[streaming] пересчёт состава видеопамяти провалился', cause)
        })
    )
    this.setResidentTextures()
  }

  /**
   * Геттер для текущего сценария
   */
  public get scenario(): ScenarioConfig | null {
    return this._scenario
  }

  /**
   * Геттер для кубической карты фона сцены
   */
  public get sceneBackground(): CubeTexture | null {
    return this._sceneBackground
  }

  /**
   * Сеттер для текущего сценария
   * @param scenario Новый сценарий
   *
   * Сброс делается здесь, а не в помощнике: `setMap` при `scenario === null`
   * выходит сразу, и выход в меню не очистил бы ничего.
   *
   * Разборка сценария освобождает все текстуры разом, поэтому состояние
   * стриминга обязано обнуляться — иначе записи выглядят загруженными, повтор
   * не случается, и материалы остаются на заглушке. `epoch` увеличивается,
   * чтобы незавершённая загрузка прошлого сценария опознала смену по выходу из
   * `await`. `pathLoads` очищается, иначе свежая загрузка присоединится к
   * промису устаревшей и зарегистрирует диспоузнутую текстуру. `_map` — потому
   * что `setMap` дописывает в него без очистки.
   */
  public set scenario(scenario: ScenarioConfig | null) {
    this._scenario = scenario
    this._sceneBackground = null
    this.epoch += 1
    this.epochController.abort()
    for (const load of this.pathLoads.values()) load.controller.abort()
    this.epochController = new AbortController()
    this.loaded.clear()
    this.loadedAt.clear()
    this.inFlight.clear()
    this.attempted.clear()
    this.pathLoads.clear()
    this.pathActors.clear()
    this.boundOwners.clear()
    this.lastDecisionLine = ''
    this._map.clear()
    this.setMap()
    this.setCubeTextures()
  }

  /**
   * Геттер для карты сценария
   */
  public get map(): Map<number, Actor> {
    return this._map
  }

  public get isGalaxy(): boolean {
    const root = this.scenario && this.map.get(this.scenario.rootId)
    return root?.getAttribute('categoryId') === AllowedCategories.galaxy
  }

  /**
   * Загружает основные текстуры, необходимые для работы сценария.
   *
   * Регистрацию в реестре делает наблюдатель, а не загрузчик: провайдер только
   * отдаёт текстуру, размещение — здесь.
   */
  public async loadPrimaryTextures(): Promise<void> {
    const epoch: number = this.epoch
    const signal = this.epochController.signal
    const cube: IResource[] = [...this.cube]
    const resident = this.scenarioResidents()

    // Прогресс экрана загрузки считается здесь, а не счётчиком three:
    // DefaultLoadingManager копит файлы за всю сессию, и полоса шла назад
    // (6/6 → 6/7 → 7/23), а при повторной загрузке держалась у 100%.
    // Шаг — файл: кубмапа весит числом граней. Провал — тоже шаг, иначе
    // полоса не дошла бы до конца.
    let loaded: number = 0
    const advance = (name: string, files: number): void => {
      if (this.epoch !== epoch) return
      loaded += files
      this.loadingProgress.setAsset(name)
      this.loadingProgress.setProgress(loaded)
    }

    this.loadingProgress.setAsset('')
    this.loadingProgress.setTotal(cube.length + resident.length)
    this.loadingProgress.setProgress(0)

    if (cube.length) {
      const request: TextureRequest = cubeTextureRequest(cube)
      const background = await this.tryLoad(request, epoch, signal).catch(ignoreCancellation)

      if (this.epoch !== epoch) {
        if (background?.ok) background.texture.dispose()
        return
      }

      advance(request.name, cube.length)

      if (background?.ok) {
        this._sceneBackground = background.texture as CubeTexture
        resourceStorage.addTexture(background.texture)
      } else {
        this._sceneBackground = null
      }
    } else {
      this._sceneBackground = null
    }

    await this.loadInto(resident, (name: string): void => advance(name, 1), epoch, signal)

    if (this.epoch === epoch) this.loadingProgress.setAsset('')
  }

  /**
   * Загружает пачку ресурсов и размещает удавшиеся в реестре. Провалившиеся
   * пропускаются: провайдер уже вернул заглушку, а сообщение
   * пользователю шлёт tryLoad для актуальной эпохи запроса. onSettled зовётся по
   * завершении каждого ресурса — и удачного, и провалившегося.
   */
  private async loadInto(
    resources: IResource[],
    onSettled: (name: string) => void,
    epoch: number,
    signal: AbortSignal
  ): Promise<void> {
    await Promise.all(
      resources.map(async (resource: IResource): Promise<void> => {
        const request: TextureRequest = textureRequestFrom(resource)
        const result = await this.tryLoad(request, epoch, signal).catch(ignoreCancellation)

        if (this.epoch !== epoch) {
          if (result?.ok) result.texture.dispose()
          return
        }

        onSettled(request.name)

        if (!result || !result.ok || !result.texture) return

        resourceStorage.addTexture(result.texture)
      })
    )
  }

  /**
   * Оборачивает `TextureProvider.load`, превращая брошенную ошибку конфигурации
   * в уведомление и пропуск ресурса вместо необработанного отказа промиса.
   *
   * Провайдер бросает нарочно, когда ни одна стратегия не подходит форме
   * запроса (опечатка в расширении, кубмапа не из шести граней). Выше по цепочке
   * обработчика нет ни в одном звене, так что без перехвата здесь приложение
   * зависает на экране загрузки без сообщения.
   */
  private async tryLoad(
    request: TextureRequest,
    epoch: number = this.epoch,
    signal: AbortSignal = this.epochController.signal
  ): Promise<LoadResult | null> {
    try {
      const result = await this.textures.load(request, signal)
      if (!result.ok && !signal.aborted) this.reportLoadError(request, result.error, epoch)
      return result
    } catch (cause) {
      if (signal.aborted || isAbortError(cause)) throw abortError()
      this.reportLoadError(request, cause, epoch)
      return null
    }
  }

  /**
   * Устанавливает текстуры кубических карт для текущего сценария
   */
  private setCubeTextures(): void {
    if (this.scenario) {
      this.cube = Resource.query()
        .where({ resourceType: 'cube' })
        .get()
        .whereIn('id', [...sceneCubeIds(this.scenario.skybox, config('background.source'))])
        .toJSON() as IResource[]
    }
  }

  /**
   * Кольца и пояса используют карты основного профиля даже при ледяной примеси.
   * Пояс строит стример при подлёте, поэтому смотрим на акторов до создания сцены.
   * Прямая связь с актором сохраняет карту независимо от выбранных профилей.
   */
  private scenarioResidents(): IResource[] {
    if (!this.map.size) return this.resident.slice()
    const unused = new Set(
      Object.values(ASTEROID_PROFILES).flatMap(profile => Object.values(asteroidDetailPaths(profile)))
    )
    for (const actor of this.map.values()) {
      const category = actor.getAttribute('categoryId')
      if (category !== AllowedCategories.ring && category !== AllowedCategories.asteroidBelt) continue
      const profile = asteroidProfileNameOf(actor.renderingObject?.getAttribute('data')?.profile)
      for (const path of Object.values(asteroidDetailPaths(ASTEROID_PROFILES[profile]))) unused.delete(path)
    }

    if (!unused.size) return this.resident.slice()
    const links = new ActorResource().source()
    return this.resident.filter(resource =>
      !unused.has(resource.path) || links.some(link => link.resourceId === resource.id && this.map.has(link.actorId))
    )
  }

  /** Отбирает резидентные ресурсы по флагу в данных, а не по списку в коде */
  private setResidentTextures(): void {
    this.resident = Resource.all()
      .filter(
        (resource: Resource): boolean =>
          resource.getAttribute('lifecycle') === 'resident' &&
          resource.getAttribute('resourceType') !== 'cube' &&
          // Карты высот — CPU-данные, их грузит HeightFieldStorage: текстурный
          // путь бросил бы на неизвестном расширении .raw
          resource.getAttribute('resourceType') !== 'height'
      )
      .map((resource: Resource): IResource => resource.toJSON() as IResource)
      .toArray()
  }

  /**
   * Устанавливает карту для текущего сценария
   */
  private setMap(): void {
    if (!this.scenario) return

    const root: Actor | null = Actor.find(this.scenario.rootId)

    if (!root) return

    this.map.set(root.getAttribute('id')!, root)

    root.children.eachRecursive((actor: Actor): void => {
      this.map.set(actor.getAttribute('id')!, actor)
    })
  }

  /**
   * Уведомление принадлежит запросу, а не глобальному LoadingManager:
   * его onError мог быть заменён новым сценарием до ошибки старого запроса.
   * Повторные запросы одного пути дают одно уведомление до восстановления
   * загрузки или потери спроса на этот путь.
   */
  private reportLoadError(request: TextureRequest, cause: unknown, epoch: number): void {
    if (this.epoch !== epoch || this.attempted.has(request.name)) return
    const error: Error = cause instanceof Error ? cause : new Error(String(cause))
    this.notifications.dispatch({
      type: 'error',
      message: `The error occurred while loading: ${request.name} (${error.message})`
    })
  }

  /**
   * Пересчитывает состав видеопамяти. Вызывается на каждом ClosestChange —
   * то есть при изменении камеры, когда дистанции уже пересчитаны.
   */
  private closestChange = async (): Promise<void> => {
    const { candidates, cutoffCount } = this.collectCandidates()

    // Повтор снова проходит через бюджет. Ожидание не резервирует память.
    const now: number = Date.now()
    const excluded: Set<string> = new Set()

    for (const [path, { retryAt }] of this.attempted) {
      if (now < retryAt) excluded.add(path)
    }

    const decision: StreamDecision = decideStreaming(
      candidates,
      this.loaded,
      // Условия защищают разные моменты жизни пути и не дублируют друг друга:
      // `inFlight` пинит путь, который грузится впервые (до первого успеха
      // `loadedAt` не выставлен), а порог по `loadedAt` — уже загруженный.
      // Без `inFlight` путь, потерявший приоритет прямо во время первой
      // загрузки, попал бы в вытеснение, а загрузка дописала бы результат в
      // снесённое состояние
      (path: string): boolean =>
        this.inFlight.has(path) || Date.now() - (this.loadedAt.get(path) ?? 0) < MIN_RESIDENCY_MS,
      excluded,
      (path: string): number | undefined => this.budget.sizeOf(path),
      this.budget.limit()
    )

    // Провал снимается по `wantedPaths`, а не по `load`: исключённый путь в
    // `load` не появится никогда, и битый путь ретраился бы бесконечно.
    for (const path of this.attempted.keys()) {
      if (!decision.wantedPaths.has(path)) this.attempted.delete(path)
    }

    if (import.meta.env.DEV) this.logDecision(candidates, decision, cutoffCount)

    for (const candidate of decision.evict) this.evictPath(candidate)
    await Promise.all(decision.load.map((candidate: MapCandidate): Promise<void> => this.loadPath(candidate)))
  }

  /**
   * Компактная dev-сводка решения по слоям — раз на пересчёт, за
   * `import.meta.env.DEV`, Vite вырезает вызов из прод-сборки. Дедуп по пути
   * повторяет тот, что `decideStreaming` делает внутри себя — иначе один
   * шаренный путь посчитался бы дважды на каждого владельца. `cutoffCount` —
   * сколько тел `collectCandidates` не развернул в кандидатов вовсе из-за
   * угловой отсечки — они в `candidates` не видны,
   * поэтому считаются отдельно и добавляются последней строкой.
   */
  private logDecision(candidates: MapCandidate[], decision: StreamDecision, cutoffCount: number): void {
    const byRank: Map<number, { paths: number; bytes: number; skipped: number }> = new Map()
    const seen: Set<string> = new Set()

    for (const candidate of candidates) {
      if (seen.has(candidate.path)) continue
      seen.add(candidate.path)

      const bucket = byRank.get(candidate.typeRank) ?? { paths: 0, bytes: 0, skipped: 0 }

      if (decision.wantedPaths.has(candidate.path)) {
        bucket.paths += 1
        bucket.bytes += this.budget.sizeOf(candidate.path) ?? 0
      } else {
        bucket.skipped += 1
      }

      byRank.set(candidate.typeRank, bucket)
    }

    const summary: string = [...byRank.entries()]
      .sort(([a]: [number, unknown], [b]: [number, unknown]): number => a - b)
      .map(
        ([rank, stats]: [number, { paths: number; bytes: number; skipped: number }]): string =>
          `rank ${rank}: ${stats.paths} путей, ${(stats.bytes / 1024 / 1024).toFixed(1)} МиБ, не влезло ${stats.skipped}`
      )
      .join(' | ')

    // Гейт по строке сводки: тик зовёт пересчёт каждые 500 мс и при
    // неподвижной камере — без дедупа сводка превращается в постоянный спам.
    // Сравнивается готовая строка, а не решение: actorPriority — непрерывный
    // float (тела движутся по орбитам) и менялся бы каждый тик без видимой
    // разницы в том, что печатается.
    const line = `[streaming] ${summary} | отсечено ${cutoffCount} тел ниже порога`
    if (line === this.lastDecisionLine) return
    this.lastDecisionLine = line

    console.debug(line)
  }

  /**
   * Собирает кандидатов: по одному `MapCandidate` на каждый streamable-ресурс
   * каждого наблюдаемого тела. Приоритет тела (радиус/дистанция) считается
   * один раз на актора, а не на карту.
   *
   * Угловая отсечка: тело ниже порога видимого размера (диаметр на
   * экране меньше `config/streaming.minBodyPixels`) НЕ разворачивается в
   * кандидатов вовсе — его текстуры неразличимы, плейсхолдер эквивалентен
   * честной карте. Без отсечки диффузы ВСЕХ наблюдаемых тел (в том числе
   * дальних субпиксельных) конкурируют за бюджет наравне с рельефом
   * ближнего — послойная жадная политика тогда голодает: слой диффузов всей
   * сцены съедает бюджет раньше, чем очередь доходит до slope/detail того,
   * что реально видно (см. `config/streaming.minBodyPixels`, регрессия
   * «тайлы на поверхностях планет пропали»). `cutoffCount` — счётчик
   * отсечённых тел для dev-сводки (`logDecision`).
   *
   * Параллельно перестраивает `pathActors` с нуля — актуальный список
   * владельцев каждого пути в этом пересчёте.
   *
   * Актор может впервые сослаться на путь, который уже резидентен (второе
   * тело общего комплекта карт вошло в зону позже первого) — такой путь
   * никогда не попадёт в `decision.load` повторно (он уже в `loaded`), и без
   * догона материал нового актора остался бы на исходной заглушке навсегда.
   * `catchUp` собирает такие акторы и обновляет их материалы сразу здесь.
   *
   * Путь может лишиться ВСЕХ владельцев разом — тело единственного
   * владельца ушло из наблюдения или упало под угловой порог. Такой путь
   * невидим для `decideStreaming` (тот работает только с текущими
   * `candidates`) и никогда не попал бы в `decision.evict` сам по себе —
   * без явной чистки он завис бы в `loaded` без единого кандидата навсегда.
   * `evictOrphanedPaths` находит такие пути (загружены, но нет записи в
   * свежем `pathActors`) и вытесняет их напрямую. `boundOwners` хранит
   * материальные привязки до фактического вытеснения, независимо от спроса.
   */
  private collectCandidates(): { candidates: MapCandidate[]; cutoffCount: number } {
    const { fovDegrees, viewportHeight } = this.projection()
    // Как в ApparentSizeLod, размер задан в физических пикселях. Приоритет
    // равен радиусу на единичной дистанции, а порог задаёт диаметр.
    const minActorPriority = worldSizeForPixels(config('streaming.minBodyPixels'), 1, fovDegrees, viewportHeight) / 2
    const candidates: MapCandidate[] = []
    const previousOwners: Map<string, Set<number>> = new Map(this.pathActors)
    const catchUp: Set<number> = new Set()
    let cutoffCount: number = 0

    this.pathActors.clear()

    for (const record of this.sceneObserver.data.values()) {
      const actor: Actor | undefined = this._map.get(record.actorId)

      if (!actor) continue

      // Stream authored cloud resources along with the other streamable maps.
      // RenderableFactory registers declared sources and material receivers;
      // CloudSources tracks residency and SceneCloudRuntime binds ready maps.
      const streamableResources: Resource[] = actor.resources
        .filter((resource: Resource): boolean => resource.getAttribute('lifecycle') === 'streamable')
        .toArray()

      if (!streamableResources.length) continue

      const actorId: number = actor.getAttribute('id')!
      const radiusKm: number = actor.physicalObject?.getAttribute('radius', 0) ?? 0
      const actorPriority: number = toThreeJSUnits(radiusKm) / Math.max(record.distance, MIN_DISTANCE)

      if (actorPriority < minActorPriority) {
        cutoffCount += 1
        continue
      }

      // Регистрирует один кандидата: пуш в `candidates`, владение в
      // `pathActors`, догон материала для актора, впервые заставшего путь
      // уже резидентным — общий код для родных ресурсов актора и синтетики
      // steep-набора ниже (см. докблок гейта steep).
      const pushCandidate = (path: string, typeRank: number): void => {
        candidates.push({ actorId, name: record.name, path, typeRank, actorPriority })

        let owners: Set<number> | undefined = this.pathActors.get(path)

        if (!owners) {
          owners = new Set()
          this.pathActors.set(path, owners)
        }

        owners.add(actorId)

        if (this.loaded.has(path)) this.rememberOwners(path, actorId)
        if (this.loaded.has(path) && !previousOwners.get(path)?.has(actorId)) catchUp.add(actorId)
      }

      const hasHeight: boolean = heightPathOf(actor) !== undefined
      const terrain = hasHeight ? terrainDataOf(actor) : null
      const talus = terrain ? talusDetailFor(actor) : null
      for (const resource of streamableResources) {
        if (talus && resource.getAttribute('resourceType') === 'detailNormal2') continue
        pushCandidate(resource.getAttribute('path', ''), mapTypeRank(resource.getAttribute('resourceType') ?? ''))
      }

      // Слоты скал запрашивают только набор своего класса. Один путь может
      // обслуживать грунт одного тела и склоны другого.
      const nativeDetailDiffusePath: string | undefined = streamableResources
        .find((resource: Resource): boolean => resource.getAttribute('resourceType') === 'detailDiffuse')
        ?.getAttribute('path', '')

      const steep = terrain ? steepDetailPathsFor(terrain.cliffMaterial) : null
      if (steep && nativeDetailDiffusePath !== steep.diffuse) {
        pushCandidate(steep.normal, STEEP_TYPE_RANKS.normal)
        pushCandidate(steep.arm, STEEP_TYPE_RANKS.arm)
        pushCandidate(steep.diffuse, STEEP_TYPE_RANKS.diffuse)
      }
      if (talus) {
        pushCandidate(talus.normal, mapTypeRank('detailNormal2'))
        if (nativeDetailDiffusePath !== talus.diffuse) pushCandidate(talus.diffuse, STEEP_TYPE_RANKS.diffuse)
      }
    }

    for (const actorId of catchUp) {
      try {
        this.withActorMaterial(actorId, (material: AbstractShaderMaterial): void => material.updateMaterial())
      } catch {
        // Сломанный материал одного догоняющего актора не должен сорвать сам
        // пересчёт — `closestChange` продолжает работать с candidates дальше.
      }
    }

    this.evictOrphanedPaths()

    return { candidates, cutoffCount }
  }

  /**
   * Вытесняет пути, у которых в свежепостроенном `pathActors` не осталось ни
   * одного владельца, но которые всё ещё числятся `loaded`. Причина не
   * важна для самого вытеснения (актор мог упасть под угловой порог, уйти
   * из наблюдения или сменить набор ресурсов) — важен только факт: путь
   * больше НИКЕМ не запрошен, а `decideStreaming` о нём не узнает, потому
   * что видит только текущих `candidates`.
   *
   * Владельцев материалов хранит `boundOwners`: их привязки переживают
   * несколько пересчётов без спроса и защитный интервал резидентности.
   * `evictPath` обрабатывает всех владельцев один раз на путь.
   *
   * Незавершённая загрузка без спроса отменяется сразу. Её бронь снимается
   * синхронно, а поздний ответ проверяет идентичность брони и освобождается.
   * Поэтому повторный спрос на тот же путь может начать новую загрузку,
   * не дожидаясь завершения старого декодирования.
   *
   * `MIN_RESIDENCY_MS` — та же защита от дребезга, что и у бюджетного
   * вытеснения (`isPinned` в `closestChange`): тело, приоритет которого
   * дрожит у порога отсечки, иначе грузилось бы и вытеснялось по кругу
   * каждый такт. Свежий орфан просто пропускается — вытеснится, когда
   * (если) останется орфаном дольше резидентности.
   *
   * Синтетические steep-пути зон материала ранжируются здесь их СОБСТВЕННЫМ
   * resourceType (2.0–2.2), а не STEEP_TYPE_RANKS (2.31–2.33) — допущение
   * безвредно, пока единственный потребитель ранга — бинарный isDiffuse-гейт.
   */
  private evictOrphanedPaths(): void {
    for (const [path, load] of this.pathLoads) {
      if (this.pathActors.has(path)) continue
      // Release this reservation synchronously: renewed demand can start in this epoch.
      this.pathLoads.delete(path)
      this.inFlight.delete(path)
      this.loaded.delete(path)
      this.boundOwners.delete(path)
      load.controller.abort()
    }
    for (const path of [...this.loaded]) {
      if (this.pathActors.has(path)) continue
      if (this.inFlight.has(path)) continue
      if (Date.now() - (this.loadedAt.get(path) ?? 0) < MIN_RESIDENCY_MS) continue

      const typeRank: number = mapTypeRank(Resource.where({ path }).first()?.getAttribute('resourceType') ?? '')
      this.evictPath({ actorId: -1, name: '', path, typeRank, actorPriority: 0 })
    }
  }

  /**
   * Освобождает путь БЕЗУСЛОВНО — вызывающий (обычно `closestChange`, по
   * `decision.evict`) уже решил, что путь не нужен НИКОМУ. `decideStreaming`
   * дедуплицирует кандидатов ПО ПУТИ до принятия решения: совместный спрос
   * нескольких тел на общий файл слит в одну запись с максимальным
   * приоритетом среди совладельцев ещё до того, как решается судьба пути.
   * Значит попадание пути в `decision.evict` означает, что дедуплицированный
   * спрос — то есть спрос ВСЕХ текущих совладельцев вместе — не наскрёб
   * места в бюджете, а не то, что один конкретный владелец его разлюбил.
   * Рефкаунт по отдельным владельцам здесь в принципе не нужен: `evictPath`
   * доверяет решению целиком. Ловушка: пересчёт по `pathActors` на месте
   * считал бы НАБЛЮДАЕМЫХ, а не оставшихся в бюджете — шаренный путь тогда
   * не вытесняется никогда.
   *
   * Порядок обязателен, и он ОБРАТНЫЙ интуитивному: сначала путь покидает
   * реестр, и только потом переключаются материалы. Причина — `updateMaterial`
   * перечитывает тот же `resourceStorage`: пока текстура в нём, материал
   * находит её снова, «переключение» проходит вхолостую, ссылка остаётся
   * (видеопамять не освобождается, хотя бюджет считает путь вытесненным), а
   * дефайн карты остаётся включённым. Прежнее обоснование обратного порядка —
   * «кадр между шагами рисуется освобождённой текстурой» — было ложным: метод
   * синхронный, кадра между его шагами не бывает. Диффузу порядок безразличен:
   * `resetMaterial` реестр по вытесняемому пути не спрашивает, он садится на
   * заглушку.
   *
   * Материал сбрасывается на заглушку (`resetMaterial`) только если путь —
   * диффуз (ранг 0): потеря второстепенной карты не убивает тело, оно
   * обязано пережить частичный набор (`updateMaterial`). Трогаются материалы
   * ВСЕХ владельцев привязок пути (`boundOwners`) и текущих заявителей
   * (`pathActors`): бывший заявитель тоже может ещё держать текстуру.
   *
   * Материал каждого совладельца трогается в своём `try/catch`: сломанный
   * материал ОДНОГО тела не должен ни оборвать откат остальных совладельцев,
   * ни (что хуже) сорвать бухгалтерию ниже — путь иначе завис бы в `loaded`
   * без текстуры навсегда.
   */
  public evictPath(candidate: MapCandidate): void {
    const owners: ReadonlySet<number> = this.materialOwners(candidate.path, candidate.actorId)
    const isDiffuse: boolean = candidate.typeRank === MAP_TYPE_RANK.diffuse

    this.loaded.delete(candidate.path)
    this.loadedAt.delete(candidate.path)
    resourceStorage.deleteTexture(candidate.path)

    for (const actorId of owners) {
      try {
        this.withActorMaterial(actorId, (material: AbstractShaderMaterial): void =>
          isDiffuse ? material.resetMaterial() : material.updateMaterial()
        )
      } catch {
        // см. докблок выше
      }
    }
    this.boundOwners.delete(candidate.path)
  }

  /** Remember bindings until storage removal and material reset have both completed. */
  private rememberOwners(path: string, actorId: number): void {
    const owners = this.boundOwners.get(path) ?? new Set<number>()
    for (const id of this.pathActors.get(path) ?? []) {
      owners.add(id)
    }
    owners.add(actorId)
    this.boundOwners.set(path, owners)
  }

  /** Current demand plus all materials that may still hold the texture. */
  private materialOwners(path: string, fallbackActorId: number): ReadonlySet<number> {
    return new Set([fallbackActorId, ...(this.pathActors.get(path) ?? []), ...(this.boundOwners.get(path) ?? [])])
  }

  /**
   * Находит рендерабл актора по id и, если он есть в графе сцены с материалом,
   * применяет к нему `fn`. Двойная проверка узла обязательна: актора может не
   * быть в графе сцены, а `hasRenderable` пропускает и `renderable: null`.
   *
   * Идентичность берётся из модели узла, включая прямые вызовы загрузки и
   * вытеснения без `_map`: переименование и совпадающие имена не меняют владельца.
   *
   * Помимо самого `renderable.material`, синхронизирует и дочерние
   * материалы-подписчики (см. `syncSubscriberMaterials` в `materialSync`) — находка №2
   * финального ревью water-foundation: вода на теле висит ребёнком
   * `TerrainSphere`, а не самим `.renderable` узла (см. докблок
   * `WaterSphere.material`), и раньше не входила в этот фан-аут вовсе.
   */
  private withActorMaterial(actorId: number, fn: (material: AbstractShaderMaterial) => void): void {
    let node: Object3D | undefined
    this.scene.traverse((object) => {
      if (!node && object.model?.getAttribute('id') === actorId && hasRenderable(object)) node = object
    })

    if (!node || !hasRenderable(node) || node.renderable === null) return

    const primary = node.renderable.material as AbstractShaderMaterial
    fn(primary)
    syncSubscriberMaterials(node.renderable, primary)
  }

  /**
   * Грузит один путь и обновляет материалы всех акторов, которые на него
   * ссылаются (`pathActors` — общий файл может показывать несколько тел).
   *
   * Путь из реестра повторно не запрашивается (проверка `resourceStorage`), а
   * гонка конкурентных заявителей закрыта бронью `pathLoads`: один путь —
   * одна бронь на всех совладельцев сразу, кто бы её ни держал.
   *
   * Провал делится по значимости пути: диффуз (ранг 0) без него тело нечего
   * показывать — материал уходит на заглушку (`resetMaterial`). Любая другая
   * карта необязательна: тело переживает её отсутствие, материал просто
   * пересобирается без неё (`updateMaterial`, дефайны молчат).
   *
   * Смена сценария посреди загрузки: `epoch` захватывается до первого `await`,
   * при расхождении результат диспоузится, а `loaded`/`pathActors`/`inFlight`
   * не трогаются вовсе (см. докблок `epoch`).
   *
   * Внешний `try/catch` покрывает весь метод, а не только загрузку: бросок из
   * ORM, из сборки запроса или из `updateMaterial()` оставил бы путь в
   * `loaded` без текстуры и без шанса на повтор.
   */
  private async loadPath(candidate: MapCandidate): Promise<void> {
    const path = candidate.path
    const epoch = this.epoch
    let reservation = this.pathLoads.get(path)
    let owner = false
    const current = (): boolean =>
      this.epoch === epoch &&
      (!reservation || (this.pathLoads.get(path) === reservation && !reservation.controller.signal.aborted))

    this.rememberOwners(path, candidate.actorId)
    this.inFlight.add(path)
    this.loaded.add(path)
    try {
      if (!resourceStorage.getTexture(path)) {
        if (!reservation) {
          const resource = Resource.where({ path }).first()
          if (resource) {
            const controller = new AbortController()
            reservation = {
              controller,
              promise: this.tryLoad(textureRequestFrom(resource.toJSON() as IResource), epoch, controller.signal)
            }
            this.pathLoads.set(path, reservation)
            owner = true
          }
        }
        if (reservation) {
          const result = await reservation.promise
          if (!current()) {
            if (owner && result?.ok) result.texture.dispose()
            return
          }
          if (!result?.ok) {
            this.handleLoadFailure(candidate, result?.error)
            return
          }
          if (!resourceStorage.getTexture(path)) {
            this.budget.measure(path, result.texture)
            resourceStorage.addTexture(result.texture)
          }
        }
      }
      if (!current()) return
      this.attempted.delete(path)
      this.loadedAt.set(path, Date.now())
      for (const actorId of this.materialOwners(path, candidate.actorId)) {
        this.withActorMaterial(actorId, (material: AbstractShaderMaterial): void => material.updateMaterial())
      }
    } catch (cause) {
      if (current()) {
        if (isAbortError(cause)) {
          this.attempted.delete(path)
          this.loaded.delete(path)
          this.loadedAt.delete(path)
          this.boundOwners.delete(path)
        } else this.handleLoadFailure(candidate)
      }
    } finally {
      // Every continuation owns both its epoch and its exact path reservation.
      if (current()) {
        this.inFlight.delete(path)
        if (owner) this.pathLoads.delete(path)
      }
    }
  }

  /**
   * Откатывает путь после провала загрузки — полного (провайдер вернул
   * `!ok`) или брошенного (см. `loadPath`): путь уходит в `attempted` и
   * покидает `loaded`. Бухгалтерия применяется БЕЗУСЛОВНО, до касания
   * материалов — путь обязан числиться проваленным, даже если материал у
   * одного из совладельцев сам сломан.
   *
   * Диффуз (ранг 0) без текстуры нечего показывать — материалы владельцев
   * уходят на заглушку. Любая другая карта необязательна — тело переживает
   * её отсутствие, материал только пересобирается без неё.
   *
   * Вызов сюда может прийти уже ИЗ `catch` вокруг брошенного `updateMaterial()`
   * успешного пути (см. `loadPath`) — сломанный материал того же актора
   * бросит и здесь. `try/catch` на актора не даёт этому улететь необработанным
   * из `loadPath` и не даёт одному сломанному материалу оборвать откат
   * остальных совладельцев пути.
   */
  private handleLoadFailure(candidate: MapCandidate, error?: Error): void {
    const failures = this.attempted.get(candidate.path)?.failures ?? 0
    const backoff = config('streaming.retryBackoffMs')
    const delay = error instanceof TransientTextureError
      ? Math.max(config('streaming.textureRetryDelaysMs')[failures] ?? backoff, error.retryAfterMs)
      : backoff
    this.attempted.set(candidate.path, { failures: failures + 1, retryAt: Date.now() + delay })
    this.loaded.delete(candidate.path)
    // Провал МОГ случиться уже после регистрации текстуры (updateMaterial
    // бросил): без симметричного с `evictPath` отката байты остались бы в
    // реестре и в памяти, но вне бухгалтерии — `evictOrphanedPaths` итерирует
    // `loaded` и такой путь не увидел бы никогда. Для незарегистрированного
    // пути deleteTexture — no-op.
    this.loadedAt.delete(candidate.path)
    resourceStorage.deleteTexture(candidate.path)

    const isDiffuse: boolean = candidate.typeRank === MAP_TYPE_RANK.diffuse

    for (const actorId of this.materialOwners(candidate.path, candidate.actorId)) {
      try {
        this.withActorMaterial(actorId, (material: AbstractShaderMaterial): void =>
          isDiffuse ? material.resetMaterial() : material.updateMaterial()
        )
      } catch {
        // см. докблок выше
      }
    }
    this.boundOwners.delete(candidate.path)
  }
}

export { ResourceObserver }
