import { isEditableTarget } from '@/core/helpers/isEditableTarget'
import type { GalaxyFlight } from './GalaxyFlight'
import { tourStops } from './route'

const motion = new Set([
  'KeyW', 'KeyA', 'KeyS', 'KeyD', 'KeyR', 'KeyF', 'KeyQ', 'KeyE',
  'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'
])

export class GalaxyControls {
  private readonly events = new AbortController()
  private readonly held = new Set<string>()
  private drag?: { id: number; x: number; y: number; moved: boolean }
  private active = true
  private discardElapsed = false

  constructor(private readonly canvas: HTMLCanvasElement, private readonly flight: GalaxyFlight) {
    const { signal } = this.events
    window.addEventListener('keydown', this.keyDown, { signal })
    window.addEventListener('keyup', this.keyUp, { signal })
    window.addEventListener('blur', this.reset, { signal })
    document.addEventListener('visibilitychange', this.suspend, { signal })
    canvas.addEventListener('pointerdown', this.pointerDown, { signal })
    canvas.addEventListener('pointermove', this.pointerMove, { signal })
    canvas.addEventListener('lostpointercapture', this.releasePointer, { signal })
    canvas.addEventListener('wheel', this.wheel, { passive: false, signal })
    canvas.addEventListener('contextmenu', event => event.preventDefault(), { signal })
    window.addEventListener('pointerup', this.pointerUp, { signal })
    window.addEventListener('pointercancel', this.reset, { signal })
  }

  set enabled(value: boolean) {
    this.active = value
    if (!value) this.suspend()
  }

  get moving(): boolean {
    return this.held.size > 0 || !!this.drag?.moved || this.flight.scrubbing
  }

  update(delta: number): void {
    if (!this.active || document.hidden) return
    // The first frame after a hidden tab or suspension can include the entire gap.
    if (this.discardElapsed) {
      this.discardElapsed = false
      return
    }
    if (this.held.size === 0) {
      this.flight.advance(delta)
      return
    }
    const dt = Math.min(delta, 0.065)
    const axis = (plus: string, minus: string): number => Number(this.held.has(plus)) - Number(this.held.has(minus))
    const yaw = axis('ArrowRight', 'ArrowLeft')
    const pitch = axis('ArrowUp', 'ArrowDown')
    const roll = axis('KeyQ', 'KeyE')
    if (yaw || pitch || roll) this.flight.look(yaw * dt, pitch * dt, roll * dt)
    const right = axis('KeyD', 'KeyA')
    const up = axis('KeyR', 'KeyF')
    const forward = axis('KeyW', 'KeyS')
    if (right || up || forward) this.flight.move(right, up, forward, dt)
  }

  private keyDown = (event: KeyboardEvent): void => {
    if (!this.active || event.defaultPrevented || event.altKey || event.ctrlKey || event.metaKey || isEditableTarget(event.target)) return
    const { code } = event
    if (code === 'Space' && event.target instanceof HTMLButtonElement && event.target.matches(':focus-visible')) return
    if (code === 'Space' || code.startsWith('Arrow')) event.preventDefault()
    if (event.repeat) return
    if (motion.has(code)) {
      this.held.add(code)
      this.flight.setBoost(event.shiftKey)
    } else if (code === 'ShiftLeft' || code === 'ShiftRight') {
      this.flight.setBoost(true)
    } else if (code === 'KeyH') {
      this.flight.toggleUI()
    } else if (code === 'Escape' && this.flight.hidden) {
      this.flight.toggleUI()
    } else if (code === 'Escape' && this.flight.manual) {
      this.reset()
      this.flight.returnToTour()
    } else if (code === 'Space') {
      this.reset()
      this.flight.togglePlay()
    } else if (/^Digit[1-7]$/.test(code)) {
      this.reset()
      this.flight.seek(tourStops[Number(code[5]) - 1].time)
    }
  }

  private keyUp = (event: KeyboardEvent): void => {
    const stopped = this.held.delete(event.code) && this.held.size === 0
    if (this.active) this.flight.setBoost(event.shiftKey, stopped)
  }

  private wheel = (event: WheelEvent): void => {
    if (!this.active || event.ctrlKey) return
    event.preventDefault()
    this.flight.changeSpeed(event.deltaY)
  }

  private pointerDown = (event: PointerEvent): void => {
    if (!this.active || this.drag || (event.button !== 0 && event.button !== 2)) return
    if (document.activeElement instanceof HTMLElement) document.activeElement.blur()
    this.canvas.setPointerCapture(event.pointerId)
    this.drag = { id: event.pointerId, x: event.clientX, y: event.clientY, moved: false }
  }

  private pointerMove = (event: PointerEvent): void => {
    const drag = this.drag
    if (!drag || drag.id !== event.pointerId) return
    const dx = event.clientX - drag.x
    const dy = event.clientY - drag.y
    if (!drag.moved && Math.hypot(dx, dy) < 3) return
    drag.moved = true
    drag.x = event.clientX
    drag.y = event.clientY
    const height = this.canvas.clientHeight || window.innerHeight
    const aspect = (this.canvas.clientWidth || window.innerWidth) / height
    const sensitivity = this.flight.view.fittedLens(aspect) / height
    this.flight.look(-dx * sensitivity, dy * sensitivity, 0)
  }

  private pointerUp = (event: PointerEvent): void => {
    this.flight.scrubbing = false
    if (this.drag?.id !== event.pointerId) return
    if (!this.drag.moved && event.button === 0) this.flight.toggleUI()
    this.releasePointer()
  }

  private releasePointer = (): void => {
    const id = this.drag?.id
    this.drag = undefined
    if (id !== undefined && this.canvas.hasPointerCapture(id)) this.canvas.releasePointerCapture(id)
  }

  private suspend = (): void => {
    this.discardElapsed = true
    this.reset()
  }

  private reset = (): void => {
    this.releasePointer()
    this.flight.setBoost(false, this.held.size > 0)
    this.held.clear()
    this.flight.scrubbing = false
  }

  dispose(): void {
    this.enabled = false
    this.events.abort()
  }
}
