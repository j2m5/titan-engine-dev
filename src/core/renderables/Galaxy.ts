import { Object3D, type WebGLRenderer } from 'three'
import type { Acceptable } from '@/core/services/visitors/Acceptable'
import type { IObject3DVisitor } from '@/core/services/visitors/IObject3DVisitor'
import type { Actor } from '@/core/models/Actor'
import type { LoadingProgressReporter } from '@/core/ports/LoadingProgressReporter'
import type { GalaxyFlight, GalaxyControls, GalaxyRenderer } from './galaxy/galaxyRuntime'

/** One galactic coordinate frame, borrowed canvas and session-scoped GPU resources. */
export class Galaxy extends Object3D implements Acceptable<IObject3DVisitor> {
  private activeFlight?: GalaxyFlight
  private readonly lifetime = new AbortController()
  private pipeline?: GalaxyRenderer
  private controls?: GalaxyControls
  private running = false
  private blocked = false
  private lastFrame = -1
  private wasMoving = false

  constructor(readonly model: Actor) {
    super()
    this.name = model.getAttribute('name', '')
  }

  get flight(): GalaxyFlight {
    if (!this.activeFlight) throw new Error('Galaxy flight is not ready')
    return this.activeFlight
  }

  accept(visitor: IObject3DVisitor): void {
    visitor.visitRoot(this)
  }

  async prepare(renderer: WebGLRenderer, progress?: LoadingProgressReporter): Promise<void> {
    const { signal } = this.lifetime
    progress?.setTotal(3)
    progress?.setAsset('Milky Way · loading shaders')
    const { GalaxyFlight, GalaxyControls, GalaxyRenderer } = await import('./galaxy/galaxyRuntime')
    if (signal.aborted) return
    this.activeFlight = new GalaxyFlight()

    const canvas = renderer.domElement
    const gl = renderer.getContext()
    canvas.addEventListener('webglcontextlost', event => {
      event.preventDefault()
      this.pipeline?.invalidate()
      this.flight.setContextLost(true)
      this.syncInput()
    }, { signal })
    canvas.addEventListener('webglcontextrestored', () => {
      this.flight.setContextLost(false)
      this.syncInput()
      this.requestFrame()
    }, { signal })
    document.addEventListener('visibilitychange', this.requestFrame, { signal })
    progress?.setProgress(1)
    progress?.setAsset('Milky Way · building the disk')
    do {
      if (gl.isContextLost() || this.flight.contextLost) await this.waitForContext(canvas)
      if (signal.aborted) return
      this.pipeline ??= new GalaxyRenderer(renderer)
      this.frame(0)
      progress?.setProgress(2)
      progress?.setAsset('Milky Way · lighting the stars')
      await this.pipeline.present(signal)
      if (signal.aborted) return
    } while (gl.isContextLost() || this.flight.contextLost)

    this.controls = new GalaxyControls(canvas, this.flight)
    this.syncInput()
    progress?.setProgress(3)
    progress?.setAsset('')
  }

  private waitForContext(canvas: HTMLCanvasElement): Promise<void> {
    const { signal } = this.lifetime
    return new Promise((resolve, reject) => {
      const finish = (): void => {
        clearTimeout(timeout)
        signal.removeEventListener('abort', finish)
        canvas.removeEventListener('webglcontextrestored', finish)
        resolve()
      }
      const timeout = setTimeout(() => {
        reject(new Error('WebGL context unavailable while loading Milky Way'))
        finish()
      }, 15_000)
      canvas.addEventListener('webglcontextrestored', finish)
      signal.addEventListener('abort', finish)
    })
  }

  setRunning(running: boolean): void {
    this.running = running
    this.syncInput()
  }

  setModalOpen(blocked: boolean): void {
    this.blocked = blocked
    this.syncInput()
  }

  private syncInput(): void {
    if (this.controls) this.controls.enabled = this.running && !this.blocked && !this.flight.contextLost
  }

  readonly requestFrame = (): void => { this.lastFrame = -1 }

  frame(delta: number): void {
    if (!this.pipeline || this.flight.contextLost) return
    this.controls?.update(delta)
    const { flight } = this
    const moving = !this.blocked && (flight.playing || !!this.controls?.moving)
    // A settled camera needs one final full-quality frame. Leave it on the canvas until something changes.
    if (this.lastFrame === flight.frameVersion && this.wasMoving === moving) return
    this.pipeline.render(flight.view, flight.settings, moving)
    this.wasMoving = moving
    this.lastFrame = flight.frameVersion
  }

  captureScreenshot(): Promise<Blob | null> {
    if (!this.pipeline || this.flight.contextLost) return Promise.resolve(null)
    this.requestFrame()
    return this.pipeline.captureScreenshot(this.flight.view, this.flight.settings)
  }

  dispose(): void {
    this.lifetime.abort()
    this.controls?.dispose()
    this.controls = undefined
    this.pipeline?.dispose()
    this.pipeline = undefined
  }
}
