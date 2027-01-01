import { Engine } from '@/core/Engine'
import { ResourceObserver } from '@/core/services/ResourceObserver'
import { ScenarioConfig } from '@/config/scenarios'
import { resourceStorage } from '@/core/services/ResourceStorage'
import { heightFieldStorage } from '@/core/services/HeightFieldStorage'
import { Scene } from 'three'
import type { LeakDetector } from '@/core/lifecycle/LeakDetector'
import type { HeightFieldGate } from '@/core/services/HeightFieldGate'
import type { ProceduralSurfaceGenerator } from '@/core/services/ProceduralSurfaceGenerator'
import type { RenderableFactory } from '@/core/renderables/RenderableFactory'
import type { TerrainPatchBuilder } from '@/core/terrain/terrainPatchBuilder'
import type { CameraCollision } from '@/core/services/CameraCollision'
import type { BodyInfoService } from '@/core/bodyInfo/BodyInfoService'
import type { GaiaSky } from '@/core/sky/GaiaSky'
import { config } from '@/core/framework/config'
import { SkyboxBackground } from '@/core/renderables/SkyboxBackground'
import { CameraToObjectTransition } from '@/core/transitions/CameraToObjectTransition'
import type { AsteroidImpostorLibrary } from '@/core/renderables/DetailedRingStreamingSystem/impostors/AsteroidImpostorLibrary'
import type { NebulaBakeQueue } from '@/core/renderables/Nebula/volume/NebulaBakeQueue'
import type { LoadingProgressReporter } from '@/core/ports/LoadingProgressReporter'

class Application {
  private everLoaded: boolean = false
  private runGeneration = 0

  public constructor(
    private engine: Engine,
    private resourceObserver: ResourceObserver,
    private scene: Scene,
    private leakDetector: LeakDetector,
    private heightFieldGate: HeightFieldGate,
    // Опционален: существующие тесты Application строят его без генератора —
    // тот же приём, что у остальных сценарных сервисов (AtmosphereRegistry
    // и т.п. приходят опциональными параметром там, где нет DI-контейнера).
    private proceduralSurfaceGenerator?: ProceduralSurfaceGenerator,
    /** Ждущие апгрейды поверхности живут вне графа сцены — engine.dispose() их не видит. */
    private renderableFactory?: Pick<RenderableFactory, 'clearPendingUpgrades'>,
    /** Сессионный синглтон: при смене сценария отменяет задания и пересоздаёт воркер при следующем обращении. */
    private terrainPatchBuilder?: TerrainPatchBuilder,
    /** Сессионный синглтон: кэш коллайдеров держит разобранные тела до первого кадра нового сценария. */
    private cameraCollision?: Pick<CameraCollision, 'clear'>,
    /** Сессионный синглтон: кэш узлов карточки объекта держит граф прошлого сценария через .parent. */
    private bodyInfoService?: Pick<BodyInfoService, 'clear'>,
    /**
     * Небо Gaia (режим gaia): сессионный синглтон вне графа сцены. dispose()
     * приложения — это «назад к сценариям», небо при этом не освобождается
     */
    private gaiaSky?: Pick<GaiaSky, 'start'>,
    private asteroidImpostors?: Pick<AsteroidImpostorLibrary, 'prepareInitial' | 'clear'>,
    private nebulaBakes?: Pick<NebulaBakeQueue, 'prepareInitial'>,
    private loadingProgress?: LoadingProgressReporter
  ) {}

  /**
   * Разборка сценария. Граф разбирается до текстур: обратный порядок оставляет
   * окно, в котором материал ссылается на освобождённую текстуру, и отрисовка
   * в этом окне даёт предупреждения WebGL.
   *
   * Фон снимать отдельно не нужно: его рисует `SkyboxBackground`, обычный
   * потомок сцены, и ссылку на кубмапу освобождает обход графа в
   * `engine.dispose()`.
   *
   * Проверка утечек пропускается, пока в сессии ничего не построено: первая
   * разборка происходит в начале `run()`, и её снимок не содержит законных
   * долгоживущих ресурсов — как эталон он объявил бы утечкой всё подряд.
   */
  public teardown(): void {
    this.runGeneration++
    // Полёт к объекту — до всего остального: anime пишет позицию камеры
    // каждый кадр и иначе утащил бы её в новом сценарии к цели старого
    CameraToObjectTransition.cancelActive()
    this.engine.dispose()
    this.asteroidImpostors?.clear()
    // Коллайдеры ссылаются на только что разобранные узлы и карты высот
    this.cameraCollision?.clear()
    // Карточка объекта — тоже: её кэш узлов держит разобранный граф
    this.bodyInfoService?.clear()
    // Отсоединённые сферы — тоже граф: разбираются до текстур, и их dispose
    // отпускает поля у строителя раньше releaseAll.
    this.renderableFactory?.clearPendingUpgrades()
    resourceStorage.deleteAllTextures()
    heightFieldStorage.clear()
    // Иначе выброшенные узлы (и их пулы патчей TerrainPatchPool) живут в
    // куче до следующего поиска того же имени — гейт синглтон-сессии, а
    // не пересоздаётся при смене сценария.
    this.heightFieldGate.clearNodeCache()
    // Отменяем оставшиеся задания и регистрации; новый воркер появится при следующем обращении.
    this.terrainPatchBuilder?.releaseAll()
    // Инвариант владения: генератор рантайм-диффуза процедурных тел — общий
    // синглтон сцены (см. AppServiceProvider), а не собственность акторов —
    // его render target'ы разбирает владелец, здесь же, а не сами тела.
    this.proceduralSurfaceGenerator?.dispose()

    if (import.meta.env.DEV && this.everLoaded) {
      const leak = this.leakDetector.record()

      if (leak) {
        console.warn(
          `[LeakDetector] прирост с прошлой разборки: геометрий +${leak.geometries}, текстур +${leak.textures}`
        )
      }
    }
  }

  public async run(scenario: ScenarioConfig): Promise<void> {
    this.teardown()
    const generation = this.runGeneration

    this.resourceObserver.scenario = scenario

    // The galaxy synthesizes its own sky and has no system textures or bodies.
    if (this.resourceObserver.isGalaxy) {
      this.everLoaded = true
      this.engine.initialize()
      await this.engine.prepareGalaxy(this.loadingProgress)
      if (generation === this.runGeneration) this.engine.start()
      return
    }
    this.proceduralSurfaceGenerator?.prepare(this.resourceObserver.map.values())
    await this.resourceObserver.loadPrimaryTextures()
    if (generation !== this.runGeneration) return

    if (config('background.source') === 'gaia') {
      // Небо общее для всех сценариев. Если остались пропуски, пробуем их дозагрузить.
      void this.gaiaSky?.start()
      this.scene.add(new SkyboxBackground(null))
    } else if (!this.resourceObserver.sceneBackground) {
      console.warn('[Application] Кубическая карта фона сценария не загружена, сцена останется без фона')
    } else {
      // Собственный проход вместо scene.background: только так расширение
      // хайлайтов применяется и к прямому фону (см. SkyboxBackground)
      this.scene.add(new SkyboxBackground(this.resourceObserver.sceneBackground))
    }

    this.everLoaded = true
    this.engine.initialize()
    await this.asteroidImpostors?.prepareInitial()
    if (generation !== this.runGeneration) return
    // Density is queued by initialize(). Preparing it while loading avoids
    // dozens of procedural raymarch frames competing with their own bake work.
    await this.nebulaBakes?.prepareInitial(() => generation === this.runGeneration)
    if (generation !== this.runGeneration) return
    this.engine.start()

    // Подписка HeightFieldGate на ClosestChange уже стоит — она встаёт в его
    // конструкторе, а гейт строится контейнером ДО Application (он его
    // ctor-аргумент), не здесь. Этот вызов НИЧЕГО не грузит на первом кадре:
    // recompute() читает sceneObserver.data, а тот наполняется только по
    // событию change контролов или по периодическому тику — ни то, ни другое
    // не успевает сработать до этой строки. Вызов оставлен дешёвым и
    // безвредным холостым проходом; реальный первый запрос карты приходит с
    // первым ClosestChange (в пределах streaming.recomputeIntervalMs = 500 мс
    // даже при неподвижной камере).
    this.heightFieldGate.recompute()
  }

  public dispose(): void {
    this.teardown()
    this.resourceObserver.scenario = null
  }
}

export { Application }
