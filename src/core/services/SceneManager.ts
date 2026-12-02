import { Object3D, PerspectiveCamera, Scene } from 'three'
import { CSS2DObject } from 'three/examples/jsm/renderers/CSS2DRenderer'
import { disposeSceneTree } from '@/core/lifecycle/disposeSceneTree'
import { MarkerManager } from '@/core/services/MarkerManager'
import { Acceptable } from '@/core/services/visitors/Acceptable'
import { IObject3DVisitor } from '@/core/services/visitors/IObject3DVisitor'
import { Object3DVisitor } from '@/core/services/visitors/Object3DVisitor'
import { Actor } from '@/core/models/Actor'
import { Crosshair } from '@/core/renderables/utils/Crosshair'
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

class SceneManager {
  public crosshair: CSS2DObject = new Crosshair()
  private buffer: Map<number, Object3D> = new Map()
  private orbitNodes: DynamicNode[] = []
  private orbitDisplayEnabled: boolean | null = null

  public constructor(
    private markerManager: MarkerManager,
    private settings: Settings,
    private scene: Scene,
    private factory: RenderableFactory
  ) {}

  public initialize(): void {
    this.orbitNodes = []
    this.orbitDisplayEnabled = null
    if (!scenarioContext.current) return

    const root = Actor.find(scenarioContext.rootId!)

    if (!root) return

    const visitor = new Object3DVisitor(this.scene)

    const rootObject3D = this.factory.make(root)

    if (isAcceptable(rootObject3D)) rootObject3D.accept(visitor)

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

    this.buffer.clear()
    this.syncOrbitVisibility()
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
      line = node.ensureOrbit(orbit)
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

  public updateView(camera: PerspectiveCamera): void {
    // Включая скрытые уровни LOD: рендерер может выбрать их в этом же кадре.
    this.scene.traverse((object: Object3D): void => object.updateView?.(camera))
  }
}

export { SceneManager }
