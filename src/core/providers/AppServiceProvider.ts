import { CloudRegistry } from '@/core/services/CloudRegistry'
import { SceneCloudRuntime } from '@/core/clouds/SceneCloudRuntime'
import { ServiceProvider } from '@/core/framework/container/ServiceProvider'
import { config } from '@/core/framework/config'
import { Container } from '@/core/framework/container/Container'
import { Tokens } from '@/core/providers/tokens'
import { Engine } from '@/core/Engine'
import { Application } from '@/Application'
import { TextureProvider } from '@/core/textures/TextureProvider'
import { SceneManager } from '@/core/services/SceneManager'
import { MarkerManager } from '@/core/services/MarkerManager'
import { ResourceObserver } from '@/core/services/ResourceObserver'
import { SceneObserver } from '@/core/services/SceneObserver'
import { AtmosphereRegistry } from '@/core/services/AtmosphereRegistry'
import { DepthVolumeRegistry } from '@/core/services/DepthVolumeRegistry'
import { NebulaBakeQueue } from '@/core/renderables/Nebula/volume/NebulaBakeQueue'
import { LensRegistry } from '@/core/services/LensRegistry'
import { CameraCollision } from '@/core/services/CameraCollision'
import { HeightFieldGate } from '@/core/services/HeightFieldGate'
import { SimulationClock } from '@/core/time/SimulationClock'
import { CameraController } from '@/core/camera/CameraController'
import { CameraToObjectTransition } from '@/core/transitions/CameraToObjectTransition'
import { TakeScreenshot } from '@/core/commands/TakeScreenshot'
import { Postprocessing } from '@/core/graphic/Postprocessing'
import { RenderableFactory } from '@/core/renderables/RenderableFactory'
import { LeakDetector } from '@/core/lifecycle/LeakDetector'
import { TextureBudget } from '@/core/streaming/TextureBudget'
import { ProceduralSurfaceGenerator } from '@/core/services/ProceduralSurfaceGenerator'
import { BodyInfoService } from '@/core/bodyInfo/BodyInfoService'
import { SyncTerrainPatchBuilder, type TerrainPatchBuilder } from '@/core/terrain/terrainPatchBuilder'
import { WorkerTerrainPatchBuilder } from '@/core/terrain/worker/WorkerTerrainPatchBuilder'
import { GaiaSky } from '@/core/sky/GaiaSky'
import { AsteroidImpostorLibrary } from '@/core/renderables/DetailedRingStreamingSystem/impostors/AsteroidImpostorLibrary'
import { shapeModelStorage } from '@/core/renderables/DetailedRingStreamingSystem/archetypes/ShapeModelStorage'

class AppServiceProvider extends ServiceProvider {
  public register(): void {
    this.app.singleton(Tokens.SimulationClock, () => new SimulationClock())
    this.app.singleton(Tokens.CameraController, () => new CameraController())

    this.app.singleton(Tokens.SceneObserver, () => new SceneObserver())

    // Живые величины карточки объекта; опрашивает стор, только пока карточка открыта
    this.app.singleton(
      Tokens.BodyInfoService,
      (c: Container) => new BodyInfoService(c.get(Tokens.Scene), c.get(Tokens.Camera), c.get(Tokens.SimulationClock))
    )

    this.app.singleton(
      Tokens.CameraCollision,
      (c: Container) => new CameraCollision(c.get(Tokens.Camera), c.get(Tokens.SceneObserver))
    )

    this.app.singleton(Tokens.TextureProvider, (c: Container) => new TextureProvider(c.get(Tokens.Renderer)))

    this.app.singleton(
      Tokens.MarkerManager,
      (c: Container) => new MarkerManager(c.get(Tokens.SceneObserver), c.get(Tokens.Settings))
    )

    this.app.singleton(Tokens.CloudRegistry, () => new CloudRegistry())
    this.app.singleton(Tokens.SceneCloudRuntime, (c: Container) => new SceneCloudRuntime(c.get(Tokens.CloudRegistry)))
    this.app.singleton(Tokens.AtmosphereRegistry, () => new AtmosphereRegistry())
    this.app.singleton(Tokens.DepthVolumeRegistry, () => new DepthVolumeRegistry())
    this.app.singleton(Tokens.NebulaBakeQueue, () => new NebulaBakeQueue())
    this.app.singleton(Tokens.LensRegistry, () => new LensRegistry())
    // Небо одно на приложение: грузится при первом сценарии, не перезагружается
    this.app.singleton(Tokens.GaiaSky, (c: Container) => new GaiaSky(c.get(Tokens.Renderer)))
    this.app.singleton(
      Tokens.AsteroidImpostorLibrary,
      (c: Container) =>
        new AsteroidImpostorLibrary(
          c.get(Tokens.Renderer),
          config('asteroidImpostor'),
          shapeModelStorage,
          c.get(Tokens.LoadingProgressReporter)
        )
    )

    // Один генератор на сцену (владение рендерером — по прецеденту
    // BrunetonAtmosphere, см. докблок ProceduralSurfaceGenerator): его
    // ensureDiffuse зовёт RenderableFactory (легаси-сфера и TerrainSphere), а
    // dispose() — до Application.teardown() тем же путём, синглтон общий.
    this.app.singleton(
      Tokens.ProceduralSurfaceGenerator,
      (c: Container) => new ProceduralSurfaceGenerator(c.get(Tokens.Renderer))
    )

    // Строитель — сессионный синглтон; воркер пересоздаётся после освобождения сценария.
    // Application.teardown отменяет очередь и освобождает регистрации. Без Worker или
    // при отказе его конструктора (CSP, file://) — синхронный фолбэк.
    this.app.singleton(Tokens.TerrainPatchBuilder, (): TerrainPatchBuilder => {
      if (typeof Worker === 'undefined') return new SyncTerrainPatchBuilder()

      try {
        return new WorkerTerrainPatchBuilder()
      } catch (error) {
        console.warn('[terrain worker] воркер не создан, постройка патчей идёт на главном потоке:', error)

        return new SyncTerrainPatchBuilder()
      }
    })

    this.app.singleton(
      Tokens.RenderableFactory,
      (c: Container) =>
        new RenderableFactory(
          c.get(Tokens.Renderer),
          c.get(Tokens.ResourceObserver),
          c.get(Tokens.AtmosphereRegistry),
          c.get(Tokens.DepthVolumeRegistry),
          c.get(Tokens.ProceduralSurfaceGenerator),
          c.get(Tokens.TerrainPatchBuilder),
          // свап поверхности по готовности рельефа идёт вне тика HeightFieldGate:
          // снимок наблюдения пересобирать больше некому (см. докблок параметра)
          () => c.get(Tokens.SceneObserver).refreshObservableObjects(),
          c.get(Tokens.LensRegistry),
          c.get(Tokens.AsteroidImpostorLibrary),
          c.get(Tokens.CloudRegistry),
          c.get(Tokens.NebulaBakeQueue)
        )
    )

    this.app.singleton(
      Tokens.SceneManager,
      (c: Container) =>
        new SceneManager(
          c.get(Tokens.MarkerManager),
          c.get(Tokens.Settings),
          c.get(Tokens.Scene),
          c.get(Tokens.RenderableFactory)
        )
    )

    this.app.singleton(
      Tokens.Postprocessing,
      (c: Container) =>
        new Postprocessing(
          c.get(Tokens.Renderer),
          c.get(Tokens.Scene),
          c.get(Tokens.Camera),
          c.get(Tokens.AtmosphereRegistry),
          c.get(Tokens.DepthVolumeRegistry),
          c.get(Tokens.LensRegistry),
          c.get(Tokens.SceneCloudRuntime),
          c.get(Tokens.Settings),
          (camera, height) => c.get(Tokens.SceneManager).prepareOrbitLines(camera, height)
        )
    )

    this.app.singleton(
      Tokens.Engine,
      (c: Container) =>
        new Engine(
          c.get(Tokens.SceneManager),
          c.get(Tokens.SceneObserver),
          c.get(Tokens.SimulationClock),
          c.get(Tokens.CameraController),
          c.get(Tokens.Renderer),
          c.get(Tokens.LabelRenderer),
          c.get(Tokens.Scene),
          c.get(Tokens.Camera),
          c.get(Tokens.AstroControls),
          c.get(Tokens.Clock),
          c.get(Tokens.Postprocessing),
          c.get(Tokens.CameraCollision),
          c.get(Tokens.AsteroidImpostorLibrary),
          c.get(Tokens.NebulaBakeQueue)
        )
    )

    // Значение и обоснование — в ручке config('streaming.textureBudgetMiB').
    this.app.singleton(Tokens.TextureBudget, () => new TextureBudget(config('streaming.textureBudgetMiB') * 1024 ** 2))

    this.app.singleton(
      Tokens.ResourceObserver,
      (c: Container) =>
        new ResourceObserver(
          c.get(Tokens.SceneObserver),
          c.get(Tokens.TextureProvider),
          c.get(Tokens.LoadingProgressReporter),
          c.get(Tokens.NotificationSink),
          c.get(Tokens.Scene),
          c.get(Tokens.TextureBudget),
          () => ({
            fovDegrees: c.get(Tokens.Camera).fov,
            viewportHeight: c.get(Tokens.Renderer).domElement.height
          })
        )
    )

    this.app.singleton(Tokens.LeakDetector, (c: Container) => new LeakDetector(c.get(Tokens.Renderer)))

    this.app.singleton(
      Tokens.HeightFieldGate,
      (c: Container) =>
        new HeightFieldGate(
          c.get(Tokens.SceneObserver),
          c.get(Tokens.Scene),
          c.get(Tokens.RenderableFactory),
          c.get(Tokens.Renderer),
          c.get(Tokens.TerrainPatchBuilder)
        )
    )

    this.app.singleton(
      Tokens.Application,
      (c: Container) =>
        new Application(
          c.get(Tokens.Engine),
          c.get(Tokens.ResourceObserver),
          c.get(Tokens.Scene),
          c.get(Tokens.LeakDetector),
          c.get(Tokens.HeightFieldGate),
          c.get(Tokens.ProceduralSurfaceGenerator),
          c.get(Tokens.RenderableFactory),
          c.get(Tokens.TerrainPatchBuilder),
          c.get(Tokens.CameraCollision),
          c.get(Tokens.BodyInfoService),
          c.get(Tokens.GaiaSky),
          c.get(Tokens.AsteroidImpostorLibrary),
          c.get(Tokens.NebulaBakeQueue),
          c.get(Tokens.LoadingProgressReporter)
        )
    )

    // Команды — transient с конструктором класса в роли ключа:
    // каждый Command.execute() получает свежий экземпляр.
    this.app.bind(
      CameraToObjectTransition,
      (c: Container) =>
        new CameraToObjectTransition(
          c.get(Tokens.SceneObserver),
          c.get(Tokens.CameraController),
          c.get(Tokens.NotificationSink),
          c.get(Tokens.MenuController),
          c.get(Tokens.Camera),
          c.get(Tokens.AstroControls)
        )
    )

    this.app.bind(
      TakeScreenshot,
      (c: Container) => new TakeScreenshot(c.get(Tokens.Engine), c.get(Tokens.NotificationSink))
    )
  }
}

export { AppServiceProvider }
