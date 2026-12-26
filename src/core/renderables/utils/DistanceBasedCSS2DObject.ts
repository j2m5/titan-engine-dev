import { CSS2DObject } from 'three/examples/jsm/renderers/CSS2DRenderer'
import { Actor } from '@/core/models/Actor'
import { ObservableRecord, SceneObserver } from '@/core/services/SceneObserver'
import { smoothstep } from 'three/src/math/MathUtils'
import { toThreeJSUnits } from '@/core/helpers/scaling'
import { UpdateContext } from '@/core/UpdateContext'
import { DynamicNode } from './DynamicNode'

abstract class DistanceBasedCSS2DObject extends CSS2DObject {
  public model: Actor
  private observer: SceneObserver

  private readonly MASS_WEIGHT = 1
  private readonly DEPTH_WEIGHT = 1
  private readonly DISTANCE_WEIGHT = 2

  protected constructor(model: Actor, observer: SceneObserver, element: HTMLElement = document.createElement('div')) {
    super(element)
    this.model = model
    this.observer = observer
  }

  public updateObject(_ctx: UpdateContext): void {
    const record: ObservableRecord | undefined = this.observer.getData(this.model.getAttribute('id')!)

    if (!record) return

    const radius: number = this.model.physicalObject?.getAttribute('radius') ?? 0
    const extent = this.parent instanceof DynamicNode ? this.parent.renderable?.annotationFadeDistance : undefined
    const min = Math.max(toThreeJSUnits(radius * 4), extent ?? 0)
    const max = 2 * min

    const fade = smoothstep(record.distance, min, max)

    this.element.style.opacity = `${fade}`

    if (this.userData.depth) {
      // дефолт 1, а не 0: Math.log10(0) = -Infinity утянул бы priority в NaN-арифметику
      const mass = Math.log10(this.model.physicalObject?.getAttribute('mass') ?? 1)
      const distance = Math.log10(record.distance + 1)

      this.userData.priority = Math.max(
        0,
        mass * this.MASS_WEIGHT - this.userData.depth * this.DEPTH_WEIGHT - distance * this.DISTANCE_WEIGHT
      )
    }
  }
}

export { DistanceBasedCSS2DObject }
