import { Matrix3, Object3D, PerspectiveCamera, Scene, Vector3 } from 'three'
import { bendDirection, type ObserverRefraction } from '@/core/graphic/effects/atmosphere/observerRefraction'
import { smoothstep } from 'three/src/math/MathUtils'
import { toThreeJSUnits } from '@/core/helpers/scaling'
import { CSS2DObject } from 'three/examples/jsm/renderers/CSS2DRenderer'
import { disposeSceneTree } from '@/core/lifecycle/disposeSceneTree'
import { MarkerManager } from '@/core/services/MarkerManager'
import { Acceptable } from '@/core/services/visitors/Acceptable'
import { IObject3DVisitor } from '@/core/services/visitors/IObject3DVisitor'
import { Object3DVisitor } from '@/core/services/visitors/Object3DVisitor'
import { Actor } from '@/core/models/Actor'
import { Galaxy } from '@/core/renderables/Galaxy'
import { resolveLightSource } from '@/core/helpers/lightSource'
import { BrownDwarf } from '@/core/renderables/BrownDwarf/BrownDwarf'
import { Crosshair } from '@/core/renderables/utils/Crosshair'
import { DistanceBasedCSS2DObject } from '@/core/renderables/utils/DistanceBasedCSS2DObject'
import { DynamicNode } from '@/core/renderables/utils/DynamicNode'
import type { RenderableFactory } from '@/core/renderables/RenderableFactory'
import { RenderableObject3D, ShouldRenderOrbitLine } from '@/core/renderables/types'
import { scenarioContext } from '@/core/scenario/ScenarioContext'
import { Settings } from '@/core/ports/Settings'
import { UpdateContext } from '@/core/UpdateContext'

export function isAcceptable(object: unknown): object is Acceptable<IObject3DVisitor> {
  return (object as Acceptable<IObject3DVisitor>).accept !== undefined
}

export function hasRenderable(object: unknown): object is { renderable: RenderableObject3D | null } {
  return (object as { renderable: RenderableObject3D | null }).renderable !== undefined
}

export function hasOrbit(object: unknown): object is ShouldRenderOrbitLine {
  return object !== null && typeof object === 'object' && 'orbit' in object
}

export interface InitialCameraView {
  target: Object3D
  light?: Object3D
  offset: [number, number, number]
}

class SceneManager {
  public galaxy: Galaxy | null = null
  public crosshair: CSS2DObject = new Crosshair()
  private buffer: Map<number, Object3D> = new Map()
  private orbitNodes: DynamicNode[] = []
  private orbitDisplayEnabled: boolean | null = null
  private readonly eye = new Vector3()
  private readonly center = new Vector3()
  private readonly toLocal = new Matrix3()

  public constructor(
    private markerManager: MarkerManager,
    private settings: Settings,
    private scene: Scene,
    private factory: RenderableFactory
  ) {}

  public initialize(): InitialCameraView | undefined {
    this.orbitNodes = []
    this.orbitDisplayEnabled = null
    const scenario = scenarioContext.current
    if (!scenario) return

    const root = Actor.find(scenarioContext.rootId!)

    if (!root) return

    const visitor = new Object3DVisitor(this.scene)

    const rootObject3D = this.factory.make(root)

    if (isAcceptable(rootObject3D)) rootObject3D.accept(visitor)
    if (rootObject3D instanceof Galaxy) {
      this.galaxy = rootObject3D
      return
    }

    root.children.eachRecursive((child: Actor, depth: number): void => {
      const object3D = this.factory.make(child)

      this.buffer.set(child.getAttribute('id')!, object3D)

      if (child.parent) object3D.parent = this.buffer.get(child.parent.getAttribute('id')!) ?? rootObject3D

      if (isAcceptable(object3D)) object3D.accept(visitor)

      if (object3D instanceof DynamicNode) this.orbitNodes.push(object3D)

      if (object3D instanceof DynamicNode && hasRenderable(object3D) && object3D.renderable !== null) {
        this.markerManager.add({
          model: child,
          object: object3D,
          shape: 'hex',
          depth,
          onClick: (): void => {
            object3D.renderable?.parent?.add(this.crosshair)
          }
        })
      }
    })

    // Оба узла уже созданы, порядок звезды и спутника в каталоге не важен.
    this.buffer.set(scenario.rootId, rootObject3D)
    for (const node of this.orbitNodes) {
      if (!(node.renderable instanceof BrownDwarf)) continue
      const lightId = resolveLightSource(node.model)?.getAttribute('id')
      const star = lightId === undefined ? undefined : this.buffer.get(lightId)
      if (star instanceof DynamicNode) node.renderable.setIlluminator(star, scenario.reflectedLightExposure ?? 1)
    }

    const target = scenario.initialTargetId === undefined ? undefined : this.buffer.get(scenario.initialTargetId)
    const light = this.buffer.get(scenario.lightSources[0])
    if (scenario.lightSources.length === 2) {
      const companion = this.buffer.get(scenario.lightSources[1])
      if (light instanceof DynamicNode && companion instanceof DynamicNode) {
        this.factory.eclipses.setBinaryStars(light, companion)
      }
    }
    this.buffer.clear()
    this.syncOrbitVisibility()

    if (target) return { target, light, offset: scenario.defaultCameraPosition }
  }

  /**
   * Зеркало initialize(). Снимает со сцены всё, что построено под сценарий,
   * и освобождает ресурсы через обход дерева владения.
   *
   * Прицел — исключение: он создан инициализатором поля, то есть принадлежит
   * этому менеджеру (синглтону контейнера), а не сценарию. Его надо отцепить,
   * но не освобождать — иначе клики по объектам сломаются после первого
   * переключения сценария.
   */
  public dispose(): void {
    this.galaxy = null
    this.crosshair.removeFromParent()
    this.factory.cloudRegistry?.clear()

    for (const child of [...this.scene.children]) {
      disposeSceneTree(child)
    }

    this.factory.eclipses.clear()

    this.orbitNodes = []
    this.orbitDisplayEnabled = null
    this.buffer.clear()
    this.markerManager.dispose()
  }

  public update(ctx: UpdateContext): void {
    this.syncOrbitVisibility()
    this.scene.traverse((object: Object3D): void => object.updateObject(ctx))
    this.factory.eclipses.update()
    this.factory.syncCloudRegistrations?.()
  }

  private syncOrbitVisibility(): void {
    const enabled = this.settings.showOrbitLines
    if (enabled === this.orbitDisplayEnabled) return
    this.orbitDisplayEnabled = enabled
    if (!enabled) {
      for (const node of this.orbitNodes) {
        if (node.allocatedOrbit) node.allocatedOrbit.visible = false
      }
    }
  }

  /** Synchronize active data immediately before either endpoint, including screenshots. */
  public prepareOrbitLines(camera: PerspectiveCamera, viewportHeight: number): boolean {
    this.syncOrbitVisibility()
    if (!this.settings.showOrbitLines) return false

    const fadeRadii = scenarioContext.current?.orbitFadeRadii ?? 8
    camera.getWorldPosition(this.eye)
    let drawable = false
    for (const node of this.orbitNodes) {
      let line = node.allocatedOrbit
      // The path belongs to the body's parent frame. Check that frame before
      // reading the ORM or allocating, including when a focus was detached.
      let owner = node.parent
      while (owner?.visible && owner !== this.scene) owner = owner.parent
      if (owner !== this.scene || !this.scene.visible) {
        // A reparented body's existing path may still live in its old frame.
        if (line) line.visible = false
        continue
      }

      const orbit = node.model.orbit
      const axis = orbit?.getAttribute('semiMajorAxis', 0) ?? 0
      if (!Number.isFinite(axis) || axis === 0) {
        if (line) line.visible = false
        continue
      }
      // Свой путь плавно скрываем при подлёте. Дальние траектории
      // остаются видимы за пределами силуэта тела.
      const radius = fadeRadii > 0 ? toThreeJSUnits(node.model.physicalObject?.getAttribute('radius', 0) ?? 0) : 0
      const start = Math.max(radius * fadeRadii, node.renderable?.annotationFadeDistance ?? 0)
      let opacity = 1
      if (start > 0) {
        opacity = smoothstep(node.getWorldPosition(this.center).distanceTo(this.eye), start, 2 * start)
        if (!opacity) {
          if (line) line.visible = false
          continue
        }
      }
      line = node.ensureOrbit(orbit)
      if (start > 0 || line.material.transparent) {
        line.material.transparent = true
        line.material.opacity = opacity
      }
      line.visible = line.geometry.drawRange.count > 1
      if (!line.visible || !line.material.visible) continue
      line.prepareView(camera, viewportHeight)
      if (line.geometry.drawRange.count > 1) drawable = true
    }
    return drawable
  }

  public updateMarkers(): void {
    this.markerManager.update()
  }

  public updateView(camera: PerspectiveCamera, refraction?: ObserverRefraction): void {
    if (refraction) camera.getWorldPosition(this.eye)
    // Включая скрытые уровни LOD: рендерер может выбрать их в этом же кадре.
    this.scene.traverse((object: Object3D): void => {
      if ((object === this.crosshair || object instanceof DistanceBasedCSS2DObject) && object.parent) {
        // Маркеры и прицел привязаны к центру родителя. Смещаем только
        // дочерний DOM-якорь, до того как Crosshair вычислит стрелку.
        const offset = object.position.set(0, 0, 0)
        if (refraction) {
          this.center.setFromMatrixPosition(object.parent.matrixWorld).sub(this.eye)
          const range = this.center.length()
          if (range > toThreeJSUnits(refraction.topKm)) {
            bendDirection(offset.copy(this.center).normalize(), refraction, true)
            this.toLocal.setFromMatrix4(object.parent.matrixWorld).invert()
            offset.multiplyScalar(range).sub(this.center).applyMatrix3(this.toLocal)
          }
        }
      }
      object.updateView?.(camera)
    })
  }
}

export { SceneManager }
