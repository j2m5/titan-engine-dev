import { afterEach, describe, expect, it, vi } from 'vitest'
import { Vector3 } from 'three'
import { GalaxyFlight } from '@/core/renderables/galaxy/GalaxyFlight'
import { GalaxyControls } from '@/core/renderables/galaxy/GalaxyControls'
import { sampleTour, tourStops, type GalaxyView } from '@/core/renderables/galaxy/route'

function pose(view: GalaxyView): number[] {
  return [...view.eye, ...view.right, ...view.up, ...view.forward, view.lens, view.exposure]
}

describe('galactic camera in kpc', () => {
  it('starts on the inclined view, stays still and begins at the pole only on play', () => {
    const flight = new GalaxyFlight()
    const preview = pose(flight.view)
    expect(flight.playing).toBe(false)
    expect(flight.overview).toBe(true)
    flight.advance(4)
    expect(pose(flight.view)).toEqual(preview)
    expect(flight.view.eye.x).toBeCloseTo(23.5862016, 6)
    expect(flight.view.eye.z).toBe(13.2)
    flight.togglePlay()
    expect(flight.time).toBe(0)
    expect(flight.view.eye.z).toBeCloseTo(37.4)
    flight.advance(11)
    expect(pose(flight.view)).toEqual(preview)
    expect(flight.playing).toBe(true)
  })

  it('reproduces the reference between keys, including roll and exposure', () => {
    const reference = [
      -0.3161083, 8.6312699, 0.2428537, -0.8710743, -0.4883716, 0.0521797, 0.077289, -0.0313832,
      0.9965147, 0.4850319, -0.8720713, -0.0650829, 1.3521527, 0.9936396
    ]
    pose(sampleTour(41.125)).forEach((value, i) => expect(value).toBeCloseTo(reference[i], 6))
    expect(tourStops.map(stop => stop.time)).toEqual([0, 11, 20, 33, 50, 60, 85])
    expect(sampleTour(50).eye.toArray()).toEqual([0, 8.15, 0.016])
    expect(sampleTour(-5)).toEqual(sampleTour(0))
    expect(sampleTour(101)).toEqual(sampleTour(90))
  })

  it('retains a finite orthonormal basis throughout 90 seconds at 60 Hz', () => {
    let maxError = 0
    const cross = new Vector3()
    for (let frame = 0; frame <= 5400; frame++) {
      const view = sampleTour(frame / 60)
      const { forward, up, right } = view
      if (!pose(view).every(Number.isFinite)) throw new Error(`Invalid view at frame ${frame}`)
      maxError = Math.max(maxError, Math.abs(forward.length() - 1), Math.abs(up.length() - 1),
        Math.abs(right.length() - 1), cross.crossVectors(forward, up).distanceTo(right))
    }
    expect(maxError).toBeLessThan(1e-12)
  })

  it('preserves the tilted pose on takeover and returns to the exact paused instant', () => {
    const flight = new GalaxyFlight()
    flight.seek(33.25)
    flight.togglePlay()
    const before = pose(flight.view)
    flight.changeSpeed(70)
    expect(flight.manual).toBe(true)
    expect(flight.playing).toBe(false)
    expect(pose(flight.view)).toEqual(before)
    flight.move(1, 0, 1, 0.5)
    flight.look(-0.2, 0.05, 0.07)
    flight.advance(5)
    expect(pose(flight.view)).not.toEqual(before)
    expect(flight.time).toBe(33.25)
    flight.returnToTour()
    expect(flight.manual).toBe(false)
    expect(pose(flight.view)).toEqual(before)
    flight.togglePlay()
    flight.advance(0.75)
    expect(flight.time).toBe(34)
  })

  it('keeps the tilted starting view on return and replays from zero after the end', () => {
    const flight = new GalaxyFlight()
    flight.look(1, -0.5, 0.5)
    flight.returnToTour()
    expect(flight.view).toEqual(sampleTour(11))
    flight.togglePlay()
    flight.advance(95)
    expect(flight.time).toBe(90)
    expect(flight.playing).toBe(false)
    flight.togglePlay()
    expect(flight.time).toBe(0)
    expect(flight.playing).toBe(true)
  })

  it('slows near the disk, normalizes diagonal movement and adjusts portrait framing', () => {
    const flight = new GalaxyFlight()
    const approachSpeed = flight.speed
    expect(flight.view.fittedLens(0.5)).toBeGreaterThan(flight.view.lens * 2)
    flight.seek(50)
    const localSpeed = flight.speed
    expect(localSpeed).toBeLessThan(approachSpeed / 100)
    expect(flight.view.fittedLens(16 / 9)).toBe(flight.view.lens)
    const origin = flight.view.eye.clone()
    flight.move(1, 1, 1, 0.5)
    expect(flight.view.eye.distanceTo(origin)).toBeCloseTo(localSpeed / 2, 8)
  })
})

describe('galaxy input on the shared canvas', () => {
  const key = (code: string, type = 'keydown', target: EventTarget = window) =>
    target.dispatchEvent(new KeyboardEvent(type, { code, bubbles: true, cancelable: true }))

  function setup() {
    const canvas = document.createElement('canvas')
    const flight = new GalaxyFlight()
    const controls = new GalaxyControls(canvas, flight)
    after.push(() => controls.dispose())
    return { canvas, flight, controls }
  }

  const after: Array<() => void> = []
  afterEach(() => {
    while (after.length) after.pop()!()
  })

  it('ignores edits and repeated keys and stops responding after disposal', () => {
    const { controls, flight } = setup()
    const input = document.createElement('input')
    document.body.append(input)
    key('Digit5', 'keydown', input)
    input.remove()
    expect(flight.overview).toBe(true)
    key('Digit5')
    expect(flight.time).toBe(50)
    key('Space')
    window.dispatchEvent(new KeyboardEvent('keydown', { code: 'Space', repeat: true }))
    expect(flight.playing).toBe(true)
    controls.dispose()
    key('Digit3')
    expect(flight.time).toBe(50)
  })

  it.each(['blur', 'pointercancel', 'visibilitychange'])('releases movement on %s', type => {
    const { controls, flight } = setup()
    key('KeyW')
    controls.update(0.02)
    expect(flight.manual).toBe(true)
    const before = pose(flight.view)
    const target = type === 'visibilitychange' ? document : window
    target.dispatchEvent(new Event(type))
    controls.update(0.02)
    expect(pose(flight.view)).toEqual(before)
    expect(controls.moving).toBe(false)
  })

  it.each([10, 60, 144])('plays the full tour in 90 seconds at %i fps', fps => {
    const { controls, flight } = setup()
    flight.togglePlay()
    for (let frame = 0; frame < 50 * fps; frame++) controls.update(1 / fps)
    expect(flight.time).toBeCloseTo(50, 9)
    expect(flight.view.eye.y).toBeCloseTo(8.15, 9)
    for (let frame = 50 * fps; frame < 90 * fps; frame++) controls.update(1 / fps)
    expect(flight.time).toBe(90)
    expect(flight.playing).toBe(false)
  })

  it('keeps manual motion bounded after a stall', () => {
    const { controls, flight } = setup()
    const start = flight.view.eye.clone()
    const speed = flight.speed
    key('KeyW')
    controls.update(2)
    expect(flight.view.eye.distanceTo(start)).toBeCloseTo(0.065 * speed, 8)
  })

  it('excludes the interval spent in a hidden tab or suspended by the host', () => {
    const { controls, flight } = setup()
    flight.togglePlay()
    controls.update(0.25)
    const time = flight.time
    document.dispatchEvent(new Event('visibilitychange'))
    controls.update(30)
    expect(flight.time).toBe(time)
    controls.update(0.125)
    expect(flight.time).toBe(time + 0.125)
    controls.enabled = false
    controls.enabled = true
    controls.update(15)
    expect(flight.time).toBe(time + 0.125)
    controls.update(0.25)
    expect(flight.time).toBe(time + 0.375)
  })

  it('updates the displayed speed immediately on boost and publishes the last short movement', () => {
    const { controls, flight } = setup()
    flight.seek(50)
    flight.changeSpeed(0)
    const speed = flight.speed
    const changed = vi.fn()
    const unsubscribe = flight.subscribe(changed)
    window.dispatchEvent(new KeyboardEvent('keydown', { code: 'ShiftLeft', shiftKey: true }))
    expect(flight.speed).toBeCloseTo(speed * 5)
    expect(changed).toHaveBeenCalledOnce()
    key('ShiftLeft', 'keyup')
    expect(flight.speed).toBeCloseTo(speed)
    expect(changed).toHaveBeenCalledTimes(2)
    key('KeyW')
    controls.update(0.01)
    changed.mockClear()
    key('KeyW', 'keyup')
    expect(changed).toHaveBeenCalledOnce()
    unsubscribe()
    flight.seek(0)
    expect(changed).toHaveBeenCalledOnce()
  })

  it('does not wake the GPU to hide the dashboard or adjust the speed of an idle camera', () => {
    const { flight } = setup()
    const before = flight.frameVersion
    flight.toggleUI()
    flight.changeSpeed(100)
    expect(flight.frameVersion).toBe(before)
  })

  it('distinguishes a click from a camera drag, respects suspension and releases capture', () => {
    const { controls, flight, canvas } = setup()
    canvas.setPointerCapture = vi.fn()
    canvas.hasPointerCapture = () => true
    canvas.releasePointerCapture = vi.fn()
    const pointer = (type: string, clientX: number) => {
      const event = new MouseEvent(type, { clientX, bubbles: true })
      Object.defineProperty(event, 'pointerId', { value: 7 })
      const target = type === 'pointerup' ? window : canvas
      target.dispatchEvent(event)
    }
    pointer('pointerdown', 1)
    pointer('pointerup', 1)
    expect(flight.hidden).toBe(true)
    key('Escape')
    expect(flight.hidden).toBe(false)
    pointer('pointerdown', 1)
    pointer('pointermove', 28)
    expect(flight.manual).toBe(true)
    expect(controls.moving).toBe(true)
    controls.enabled = false
    expect(canvas.releasePointerCapture).toHaveBeenCalledWith(7)
    key('Digit5')
    expect(flight.manual).toBe(true)
    controls.enabled = true
    expect(controls.moving).toBe(false)
    key('Escape')
    expect(flight.manual).toBe(false)
  })
})
