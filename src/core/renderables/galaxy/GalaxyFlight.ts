import { MathUtils, Vector3 } from 'three'
import { sampleTour, tourDuration, tourStops } from './route'

export interface GalaxySettings {
  quality: 'eco' | 'balanced' | 'high'
  stars: boolean
  localStars: boolean
  clouds: boolean
  dust: boolean
  /** Exposure compensation in stops. */
  ev: number
}

const overviewTime = tourStops[1].time

export class GalaxyFlight {
  readonly tourDuration = tourDuration
  readonly tourStops = tourStops
  readonly view = sampleTour(overviewTime)
  settings: Readonly<GalaxySettings> = {
    quality: 'balanced', stars: true, localStars: true, clouds: true, dust: true, ev: 0
  }
  time = 0
  playing = false
  overview = true
  manual = false
  hidden = false
  contextLost = false
  scrubbing = false
  frameVersion = 0

  private boosted = false
  private readonly direction = new Vector3()
  private gear = 1
  private readonly listeners = new Set<() => void>()
  private revision = 0
  private lastUpdate = 0

  readonly subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }

  readonly getSnapshot = (): number => this.revision

  private changed(continuous = false): void {
    this.frameVersion++
    this.publish(continuous)
  }

  private publish(continuous = false): void {
    // Camera motion is sampled every frame. Telemetry only needs ~12 Hz.
    const now = performance.now()
    if (continuous && now - this.lastUpdate < 80) return
    this.lastUpdate = now
    this.revision++
    this.listeners.forEach(listener => listener())
  }

  configure(changes: Partial<GalaxySettings>): void {
    this.settings = { ...this.settings, ...changes }
    this.changed()
  }

  toggleUI(): void {
    this.hidden = !this.hidden
    this.publish()
  }

  setContextLost(lost: boolean): void {
    this.contextLost = lost
    this.publish()
  }

  setBoost(active: boolean, stopped = false): void {
    const changed = this.boosted !== active
    this.boosted = active
    if (this.manual && (changed || stopped)) this.publish()
  }

  seek(seconds: number): void {
    this.overview = this.manual = this.playing = false
    this.time = MathUtils.clamp(seconds, 0, tourDuration)
    sampleTour(this.time, this.view)
    this.changed()
  }

  returnToTour(): void {
    this.manual = this.playing = false
    sampleTour(this.overview ? overviewTime : this.time, this.view)
    this.changed()
  }

  togglePlay(): void {
    this.playing = !this.playing
    this.overview = this.manual = false
    if (this.time === tourDuration) this.time = 0
    sampleTour(this.time, this.view)
    this.changed()
  }

  advance(seconds: number): void {
    if (!this.playing || seconds <= 0) return
    const next = this.time + seconds
    // Summing fractional frame times can leave a sub-nanosecond remainder.
    this.playing = next < tourDuration - 1e-9
    this.time = this.playing ? next : tourDuration
    sampleTour(this.time, this.view)
    this.changed(this.playing)
  }

  /** kpc/s. Fine steering near the plane, fast travel in intergalactic space. */
  get speed(): number {
    const { eye } = this.view
    const base = 0.021 + Math.abs(eye.z) * 0.23 + Math.max(0, eye.length() - 13) * 0.31
    return Math.min(6.8, base) * this.gear * (this.boosted ? 5 : 1)
  }

  private takeControl(): boolean {
    if (this.manual) return false
    this.manual = true
    this.playing = false
    this.gear = 1
    return true
  }

  changeSpeed(delta: number): void {
    this.takeControl()
    const factor = Math.exp(-MathUtils.clamp(delta / 110, -1, 1) * 0.41)
    this.gear = MathUtils.clamp(this.gear * factor, 1 / 6000, 50)
    this.publish()
  }

  look(yaw: number, pitch: number, roll: number): void {
    const first = this.takeControl()
    this.view.rotate(yaw, pitch, roll)
    this.changed(!first)
  }

  move(right: number, up: number, forward: number, seconds: number): void {
    const first = this.takeControl()
    const view = this.view
    this.direction.copy(view.right).multiplyScalar(right).addScaledVector(view.up, up).addScaledVector(view.forward, forward)
    view.eye.addScaledVector(this.direction.normalize(), seconds * this.speed)
    this.changed(!first)
  }
}
