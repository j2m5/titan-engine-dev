import type { PerspectiveCamera, Scene, WebGLRenderer, WebGLRenderTarget } from 'three'
import { Vector2 } from 'three'
import { Pass } from 'postprocessing'
import { OVERLAY_LAYER } from '@/core/graphic/passes/DepthVolume'
import { OrbitLine } from '@/core/renderables/utils/OrbitLine'

export type PrepareOrbitLines = (camera: PerspectiveCamera, viewportHeight: number) => boolean

/**
 * OverlayPass — схематичные объекты (линии орбит) поверх готового кадра.
 *
 * В основном проходе линии попадали в копию кадра и сдвигались линзами чёрной
 * дыры вместе с фоном. Здесь сцена рендерится с маской OVERLAY_LAYER после
 * проходов лензирования: линии ложатся прямыми, а атмосфера, идущая следом,
 * тонирует их так же, как тонировала в основном проходе. Рисуется в
 * inputBuffer (needsSwap = false); обход графа за кадр — без отрисовки
 * обычных объектов.
 */
export class OverlayPass extends Pass {
  private readonly overlayScene: Scene
  private readonly sceneCamera: PerspectiveCamera
  private readonly drawingSize = new Vector2()

  public constructor(scene: Scene, camera: PerspectiveCamera, private readonly prepareOrbitLines?: PrepareOrbitLines) {
    super('OverlayPass')
    this.overlayScene = scene
    this.sceneCamera = camera
    this.needsSwap = false
  }

  public override render(
    renderer: WebGLRenderer,
    inputBuffer: WebGLRenderTarget | null,
    _outputBuffer?: WebGLRenderTarget | null
  ): void {
    const camera = this.sceneCamera
    const height = !this.renderToScreen && inputBuffer
      ? inputBuffer.height
      : renderer.getDrawingBufferSize(this.drawingSize).y
    let empty: OrbitLine[] | undefined
    if (this.prepareOrbitLines) {
      if (!this.prepareOrbitLines(camera, height)) return
    } else {
      empty = []
      if (!this.prepareStandalone(camera, height, empty)) return
    }
    const mask = camera.layers.mask
    const shadowMapAutoUpdate = renderer.shadowMap.autoUpdate

    try {
      // Three submits even a zero-length LINE_STRIP. Standalone scenes can
      // retain these objects while waiting for an orbit to appear in the model.
      if (empty) for (const line of empty) line.layers.disable(OVERLAY_LAYER)
      camera.layers.set(OVERLAY_LAYER)
      renderer.shadowMap.autoUpdate = false
      renderer.setRenderTarget(this.renderToScreen ? null : inputBuffer)
      renderer.render(this.overlayScene, camera)
    } finally {
      camera.layers.mask = mask
      renderer.shadowMap.autoUpdate = shadowMapAutoUpdate
      if (empty) for (const line of empty) line.layers.enable(OVERLAY_LAYER)
    }
  }

  private prepareStandalone(camera: PerspectiveCamera, height: number, empty: OrbitLine[]): boolean {
    let drawable = false
    this.overlayScene.traverseVisible((object) => {
      if (!(object instanceof OrbitLine) || !object.material.visible || !object.layers.isEnabled(OVERLAY_LAYER)) return
      object.syncOrbit(object.model.orbit)
      if (object.geometry.drawRange.count > 1) {
        object.prepareView(camera, height)
        drawable = true
      } else {
        empty.push(object)
      }
    })
    return drawable
  }
}
