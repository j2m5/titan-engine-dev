import { SceneManager, type InitialCameraView } from '@/core/services/SceneManager'
import { SceneObserver } from '@/core/services/SceneObserver'
import { CameraCollision } from '@/core/services/CameraCollision'
import { Postprocessing } from '@/core/graphic/Postprocessing'
import { bendDirection, type ObserverRefraction } from '@/core/graphic/effects/atmosphere/observerRefraction'
import { config } from '@/core/framework/config'
import { toThreeJSUnits } from '@/core/helpers/scaling'
import { SimulationClock } from '@/core/time/SimulationClock'
import { CameraController } from '@/core/camera/CameraController'
import { UpdateContext } from '@/core/UpdateContext'
import { Clock, Matrix4, PerspectiveCamera, Raycaster, Scene, Vector2, Vector3, WebGLRenderer } from 'three'
import { BLACK_HOLE_LAYER } from '@/core/graphic/passes/DepthVolume'
import { CSS2DRenderer } from 'three/examples/jsm/renderers/CSS2DRenderer'
import { AstroControls } from '@/core/libs/AstroControls'
import Stats from 'three/examples/jsm/libs/stats.module'
import { clampPixelRatio } from '@/core/graphic/renderingFactories'
import { resolveCrosshairAnchor } from '@/core/helpers/resolveCrosshairAnchor'
import type { AsteroidImpostorLibrary } from '@/core/renderables/DetailedRingStreamingSystem/impostors/AsteroidImpostorLibrary'
import { bindResourceStorageContext } from '@/core/services/ResourceStorage'
import { releaseSceneGeometryGpuHandles } from '@/core/lifecycle/retainedSceneGeometry'
import type { NebulaBakeQueue } from '@/core/renderables/Nebula/volume/NebulaBakeQueue'
import type { Galaxy } from '@/core/renderables/Galaxy'
import type { LoadingProgressReporter } from '@/core/ports/LoadingProgressReporter'

class Engine {
  private previousControlsEnabled = true
  private initialView?: InitialCameraView
  private readonly canvas: HTMLCanvasElement
  private readonly overlay: HTMLElement
  private readonly releaseResourceContext: () => void

  private initialized: boolean = false
  private running: boolean = false

  private readonly boundOnResize: () => void
  private readonly boundOnFrameRendered: () => void
  private readonly boundOnClick: (event: MouseEvent) => void
  private readonly boundOnWheel: (event: WheelEvent) => void
  private readonly onSceneContextLost = (): void => releaseSceneGeometryGpuHandles(this.scene)

  private readonly raycaster: Raycaster = Engine.createRaycaster()
  private refraction?: ObserverRefraction

  private static createRaycaster(): Raycaster {
    const raycaster = new Raycaster()
    // Меш чёрной дыры живёт на своём слое (рисует BlackHolePass), а кликается по-прежнему
    raycaster.layers.enable(BLACK_HOLE_LAYER)
    return raycaster
  }
  /**
   * Панель статистики создаётся только когда её показывают: её конструктор
   * строит канвас и берёт 2D-контекст, чего в среде без канваса нет.
   */
  private readonly stats: Stats | null = config('showStats') ? new Stats() : null

  /** Уже выведенные ошибки кадра: постоянный сбой пишет в консоль один раз, а не каждый кадр */
  private readonly reportedFrameErrors: Set<string> = new Set()

  public constructor(
    private sceneManager: SceneManager,
    private sceneObserver: SceneObserver,
    private clock: SimulationClock,
    private camera: CameraController,
    private renderer: WebGLRenderer,
    private labelRenderer: CSS2DRenderer,
    private scene: Scene,
    private renderCamera: PerspectiveCamera,
    private astroControls: AstroControls,
    private renderClock: Clock,
    private postprocessing: Postprocessing,
    private cameraCollision: CameraCollision,
    private readonly asteroidImpostors?: Pick<AsteroidImpostorLibrary, 'pumpFrame'>,
    private readonly nebulaBakes?: Pick<NebulaBakeQueue, 'pumpFrame'>
  ) {
    this.canvas = this.renderer.domElement
    this.releaseResourceContext = bindResourceStorageContext(this.renderer)
    this.overlay = this.labelRenderer.domElement

    if (this.stats) {
      this.stats.showPanel(0)
      this.stats.showPanel(1)
      this.stats.showPanel(2)
    }

    this.boundOnResize = this.onResize.bind(this)
    this.boundOnFrameRendered = this.onFrameRendered.bind(this)
    this.boundOnClick = this.onClick.bind(this)
    this.boundOnWheel = this.onWheel.bind(this)

    addEventListener('resize', this.boundOnResize)
    this.canvas.addEventListener('click', this.boundOnClick)
  }

  public initialize(): void {
    if (this.initialized) return
    this.initialized = true
    this.canvas.addEventListener('webglcontextlost', this.onSceneContextLost)
    this.canvas.id = 'canvas'
    this.canvas.style.position = 'absolute'
    this.canvas.style.zIndex = '99'

    this.overlay.id = 'overlay'

    document.body.appendChild(this.canvas)
    document.body.appendChild(this.overlay)

    if (this.stats) {
      this.stats.dom.id = 'titan-stats'
      this.stats.dom.style.zIndex = '9999999999999'
      document.body.appendChild(this.stats.dom)
    }

    this.initialView = this.sceneManager.initialize()
    if (this.galaxy) {
      this.previousControlsEnabled = this.astroControls.enabled
      this.astroControls.enabled = false
      this.astroControls.resetInput()
      return
    }
    this.postprocessing.initialize()

    this.sceneObserver.observable = this.astroControls
    this.sceneObserver.scene = this.scene

    this.onStart()
  }

  public get galaxy(): Galaxy | null {
    return this.sceneManager.galaxy
  }

  public async prepareGalaxy(progress?: LoadingProgressReporter): Promise<void> {
    if (!this.galaxy) throw new Error('Missing galaxy root')
    await this.galaxy.prepare(this.renderer, progress)
  }

  public captureScreenshot(): Promise<Blob | null> {
    return this.galaxy ? this.galaxy.captureScreenshot() : this.postprocessing.captureScreenshot()
  }

  public start(): void {
    if (!this.running) {
      const elapsed = this.renderClock.elapsedTime
      this.renderClock.start()
      this.renderClock.elapsedTime = elapsed
      this.running = true
      if (!this.initialized) this.initialize()
      this.galaxy?.setRunning(true)

      this.update()
    }
  }

  public stop(): void {
    this.galaxy?.setRunning(false)
    this.renderer.setAnimationLoop(null)

    if (this.running) {
      const elapsed = this.renderClock.elapsedTime
      this.renderClock.stop()
      // Clock.stop() samples a partial frame. Keep elapsed aligned with deltas
      // already delivered to the simulation.
      this.renderClock.elapsedTime = elapsed
    }

    this.running = false
  }

  public update(): void {
    if (this.running) {
      this.onFrameRendered()
    }
  }

  /**
   * Разборка сценария. Гарда на `running` здесь нет намеренно: метод должен
   * работать и на остановленном движке, иначе выход в меню с последующим
   * входом оставляет предыдущую сцену в графе.
   *
   * Порядок важен: луп останавливается последним — сначала перестаём быть
   * в сцене, потом перестаём её рисовать.
   *
   * Слушатели колеса и потери контекста геометрии принадлежат сценарию.
   * Слушатели `resize` и `click` регистрируются в
   * конструкторе и живут всё время жизни движка-контейнера — их снятие здесь
   * означало бы, что после разборки сценария навсегда пропадают обработка
   * ресайза окна и клик-по-объекту-в-прицел.
   */
  public dispose(): void {
    // Цель принадлежит сценарию: освобождаем ссылку до разборки его графа.
    this.initialView = undefined
    this.refraction = undefined
    this.camera.stopFollowing()
    if (this.galaxy) this.astroControls.enabled = this.previousControlsEnabled
    this.sceneManager.dispose()
    this.postprocessing.dispose()
    this.sceneObserver.dispose()
    // The session renderer outlives the scene. Without another frame, its
    // render lists retain the unloaded objects and their CPU-side buffers.
    this.renderer.renderLists.dispose()

    this.canvas.removeEventListener('wheel', this.boundOnWheel)
    this.canvas.removeEventListener('webglcontextlost', this.onSceneContextLost)

    this.initialized = false

    this.stop()
  }

  /** Final renderer/test owner only. Scenario dispose intentionally retains this application binding. */
  public releaseRendererContextBinding(): void {
    this.releaseResourceContext()
  }

  private onStart(): void {
    this.canvas.addEventListener('wheel', this.boundOnWheel)
  }

  private onWheel(event: WheelEvent): void {
    this.camera.adjust(event.deltaY)
  }

  /**
   * Цикл three без защиты: исключение из колбэка обрывает цепочку
   * requestAnimationFrame, а флаг isAnimating остаётся поднят — повторный
   * setAnimationLoop цикл уже не запускает, рендер стоит до выхода в меню.
   * Сбой кадра теряет только этот кадр.
   */
  private onFrameRendered(): void {
    try {
      this.renderFrame()
    } catch (error) {
      this.reportFrameError(error)
    }

    this.renderer.setAnimationLoop(this.boundOnFrameRendered)
  }

  private reportFrameError(error: unknown): void {
    const key = error instanceof Error ? `${error.name}: ${error.message}` : String(error)

    if (this.reportedFrameErrors.has(key)) return

    this.reportedFrameErrors.add(key)
    console.error('[Engine] сбой кадра, кадр пропущен:', error)
  }

  /** Положение обоих тел известно только после расчёта орбит на эпоху первого кадра. */
  private applyInitialView({ target, light, offset }: InitialCameraView): void {
    const center = target.getWorldPosition(new Vector3())
    const position = this.renderCamera.position.fromArray(offset)
    if (light) {
      const source = light.getWorldPosition(new Vector3())
      position.applyMatrix4(new Matrix4().lookAt(source, center, this.renderCamera.up))
    }
    position.add(center)
    this.renderCamera.lookAt(center)
    this.cameraCollision.reset()
    this.camera.setFollowTarget(target)
  }

  private renderFrame(): void {
    const delta: number = this.renderClock.getDelta()

    this.stats?.update()
    if (this.galaxy) {
      this.galaxy.frame(delta)
      return
    }
    this.clock.advance(delta)
    this.astroControls.movementSpeed = toThreeJSUnits(this.camera.speed)
    this.astroControls.update(delta)

    const ctx: UpdateContext = {
      delta,
      epoch: this.clock.epoch,
      // getElapsedTime() снова вызывает getDelta() и отнимает время работы
      // выше у следующего кадра. Нужен снимок, уже обновлённый в начале кадра.
      elapsed: this.renderClock.elapsedTime,
      camera: this.renderCamera
    }

    this.sceneManager.update(ctx)
    if (this.initialView) {
      this.applyInitialView(this.initialView)
      this.initialView = undefined
    }
    const followUpdate = this.camera.updateFollow(this.renderCamera.position)

    if (followUpdate) {
      // Орбитальная дельта — смена сопутствующей системы отсчёта, а не ручной
      // прямолинейный полёт камеры. Коллизии всё ещё проверят ручной остаток.
      this.cameraCollision.translateReferenceFrame(followUpdate.displacement)
    }

    this.cameraCollision.resolve()
    // Высота по итоговой позиции, до тика: гейт может заменить поверхность,
    // на которую ещё ссылается снимок коллайдеров этого кадра.
    this.astroControls.setSurface(this.cameraCollision.nearestSurface())
    // Стриминг сравнивает тела и камеру из одного кадра, после follow и коллизий.
    this.sceneObserver.tick(delta)
    // Тик выбирает ближайшее тело для свободного полёта. В Follow сохраняем
    // явно выбранную цель даже при более близком соседнем теле.
    if (followUpdate) this.astroControls.setTarget(followUpdate.targetPosition)
    // Импосторы и свечение должны видеть камеру после follow и коллизий.
    const frame = this.postprocessing.captureFrame(delta)
    this.sceneManager.updateView(this.renderCamera, frame.refraction)
    this.scene.updateMatrixWorld(true)
    this.renderCamera.updateMatrixWorld(true)
    this.labelRenderer.render(this.scene, this.renderCamera)
    this.sceneManager.updateMarkers()
    this.asteroidImpostors?.pumpFrame()
    this.nebulaBakes?.pumpFrame()
    this.postprocessing.render(delta, 'temporal', frame)
    this.refraction = frame.refraction
  }

  private onResize(): void {
    const { innerHeight, innerWidth } = window

    // Порядок несущий: pixelRatio ДО setSize композера — composer.setSize
    // меряет таргеты в drawing-buffer-пикселях (size × ratio).
    // Кламп 2 — тот же, что в createRenderer (см. renderingFactories).
    this.renderer.setPixelRatio(clampPixelRatio(window.devicePixelRatio, 2))
    this.renderer.setSize(innerWidth, innerHeight)
    this.labelRenderer.setSize(innerWidth, innerHeight)
    if (this.galaxy) this.galaxy.requestFrame()
    else this.postprocessing.setSize(innerWidth, innerHeight)
    this.renderCamera.aspect = innerWidth / innerHeight
    this.renderCamera.updateProjectionMatrix()
  }

  private onClick(event: MouseEvent): void {
    if (this.galaxy) return
    const mouse = new Vector2()

    event.preventDefault()

    mouse.x = (event.clientX / window.innerWidth) * 2 - 1
    mouse.y = -(event.clientY / window.innerHeight) * 2 + 1

    this.raycaster.setFromCamera(mouse, this.renderCamera)

    // Список от getObjectsByUserDataProperty уже плоский — рекурсивный
    // пересечь задвоил бы каждый патч кубосферы (сам патч + повторно через
    // траверс его группы, тоже входящей в список)
    const objects = this.scene.getObjectsByUserDataProperty('clickable', true)
    let target = this.raycaster.intersectObjects(objects, false).at(0)
    if (this.refraction) {
      // Передний план проверяется прямым лучом. За ним нужен обратный
      // ход луча, иначе поднятая звезда промахнётся мимо своей геометрии.
      const local = toThreeJSUnits(this.refraction.topKm)
      if (!target || target.distance > local) {
        bendDirection(this.raycaster.ray.direction, this.refraction, false)
        target = this.raycaster.intersectObjects(objects, false).find((hit) => hit.distance > local)
      }
    }

    if (target) {
      resolveCrosshairAnchor(target.object).parent?.add(this.sceneManager.crosshair)
    } else {
      this.sceneManager.crosshair.parent?.remove(this.sceneManager.crosshair)
    }
  }
}

export { Engine }
