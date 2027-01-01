import { Object3D } from 'three'
import { CSS2DObject } from 'three/examples/jsm/renderers/CSS2DRenderer'
import { SceneObserver } from '@/core/services/SceneObserver'
import { ModelLike } from '@/core/framework/Memoquent/Model'
import { Actor } from '@/core/models/Actor'
import { ObjectLabel } from '@/core/renderables/utils/ObjectLabel'
import { ObjectMarker } from '@/core/renderables/utils/ObjectMarker'
import { Settings } from '@/core/ports/Settings'

export type MarkerShape = 'circle' | 'diamond' | 'hex'

export type MarkerOptions<TModel extends ModelLike = Actor> = {
  model: TModel
  object: Object3D
  shape: MarkerShape
  depth: number
  onClick?: () => void
}

type MarkerEntry = {
  marker: CSS2DObject
  label: CSS2DObject
  bounds: DOMRect | null
  labelOffset: number | null
}

type Bounds = Pick<DOMRect, 'left' | 'right' | 'top' | 'bottom'>
const GAP = 3

function intersects(a: Bounds, b: Bounds): boolean {
  return a.right + GAP > b.left && a.left < b.right + GAP && a.bottom + GAP > b.top && a.top < b.bottom + GAP
}

function isCulled(element: HTMLElement): boolean {
  return element.style.display === 'none' || element.style.opacity === '0'
}

class MarkerManager {
  private markers: MarkerEntry[] = []

  public constructor(
    private sceneObserver: SceneObserver,
    private settings: Settings
  ) {}

  public add(options: MarkerOptions): void {
    const marker: CSS2DObject = new ObjectMarker(options, this.sceneObserver)
    const label: CSS2DObject = new ObjectLabel(options, this.sceneObserver)

    options.object.add(marker, label)
    this.markers.push({ marker, label, bounds: null, labelOffset: null })
  }

  /**
   * Снимает маркеры и подписи с их узлов. Одной очистки массива недостаточно:
   * CSS2DObject-ы остаются детьми узлов, то есть в графе сцены. Снятие с родителя
   * по отдельности критично и для DOM: CSS2DObject удаляет свой <div> из контейнера
   * CSS2DRenderer по событию 'removed', которое Three возбуждает только на самом
   * снимаемом объекте, а не на потомках при обходе поддерева — общий sweep дерева
   * это событие не вызовет, и DOM-элементы маркеров и подписей накопятся.
   */
  public dispose(): void {
    for (const entry of this.markers) {
      entry.marker.removeFromParent()
      entry.label.removeFromParent()
    }

    this.markers = []
  }

  /** Runs after CSS2DRenderer: keep its display culling, suppress overlaps without losing layout. */
  public update(): void {
    if (!this.settings.showMarkers) {
      for (const entry of this.markers) {
        const element = entry.marker.element as HTMLElement
        element.style.visibility = 'hidden'
        entry.label.element.style.visibility = 'hidden'
      }
      return
    }

    if (!this.markers.length) return
    // Reserve the live bounds of visible HUD panels, including during resize.
    const occupied: Bounds[] = []
    for (const panel of document.getElementsByClassName('marker-obstacle')) {
      const rect = panel.getBoundingClientRect()
      if (rect.width && rect.height) occupied.push(rect)
    }

    // Give symbols first choice. A long name must not hide another target.
    const sorted = [...this.markers].sort((a, b) => (b.marker.userData.priority ?? 0) - (a.marker.userData.priority ?? 0))
    for (const entry of sorted) {
      entry.bounds = null
      entry.labelOffset = null
      const marker = entry.marker.element
      if (isCulled(marker)) continue
      const rect = marker.getBoundingClientRect()
      if (rect.right < 0 || rect.left > window.innerWidth || rect.bottom < 0 || rect.top > window.innerHeight) continue
      if (occupied.some(other => intersects(rect, other))) continue
      occupied.push(rect)
      entry.bounds = rect
    }

    // Both elements share one projected centre. Rebuild the two candidates
    // from the symbol so the previous frame's offset cannot feed back.
    for (const entry of sorted) {
      const marker = entry.bounds
      const label = entry.label.element
      if (!marker || isCulled(label)) continue
      const { left, right, height } = label.getBoundingClientRect()
      if (left < 0 || right > window.innerWidth) continue
      for (const side of [1, -1]) {
        const top = side > 0 ? marker.bottom + GAP : marker.top - GAP - height
        const box = { top, bottom: top + height, left, right }
        if (top < 0 || box.bottom > window.innerHeight || occupied.some(other => intersects(box, other))) continue
        occupied.push(box)
        entry.labelOffset = side * ((marker.height + height) / 2 + GAP)
        break
      }
    }

    // Batch the writes after measuring every element to avoid forced layouts.
    for (const { marker, label, bounds, labelOffset } of sorted) {
      marker.element.style.visibility = bounds ? '' : 'hidden'
      label.element.style.visibility = labelOffset === null ? 'hidden' : ''
      if (labelOffset !== null) label.element.style.top = `${labelOffset}px`
    }
  }
}

export { MarkerManager }
