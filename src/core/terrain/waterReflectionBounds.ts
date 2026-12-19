import { Vector3 } from 'three'
import type { HeightMapData } from './heightMapFormat'

// Shared with the horizon search in WaterCoastReflection.
export const WATER_REFLECTION_VIEW_METERS = 18000
export const WATER_REFLECTION_REACH_METERS = 65000
const CACHE_METERS = 3000
const MAX_SAMPLES = 4096

/** Upper bound on reflected terrain above the liquid datum, including submerged basins. */
export class WaterReflectionBounds {
  private readonly origin = new Vector3()
  private high = Infinity

  public constructor(
    private readonly map: HeightMapData,
    private readonly radius: number,
    private readonly level: number
  ) {}

  public ceiling(up: Vector3, col: number, row: number): number {
    if (this.origin.distanceToSquared(up) * this.radius ** 2 <= CACHE_METERS ** 2 && this.high < Infinity) return this.high
    this.origin.copy(up)
    const { width, height, minMeters, maxMeters, data } = this.map
    // Default to the whole map at poles, on small bodies or for costly windows.
    // Leave room for float decode and interpolation at the top of a cell.
    const pad = 1 + (Math.abs(minMeters) + Math.abs(maxMeters) + Math.abs(this.level)) * 1e-6
    this.high = maxMeters - this.level + pad
    // A visible point lies within twice the view range of the sub-camera
    // point (triangle inequality). Add the reflected ray, origin reuse and
    // displacement margin. A ball of radius d subtends asin(d / R).
    const span = (2 * WATER_REFLECTION_VIEW_METERS + WATER_REFLECTION_REACH_METERS + CACHE_METERS + 1000) / this.radius
    const cosLat = Math.hypot(up.x, up.z)
    if (span >= cosLat) return this.high
    const dx = Math.asin(span / cosLat) * width / (2 * Math.PI)
    const dy = Math.asin(span) * height / Math.PI
    // Include all four samples of every touched bilinear cell.
    const left = Math.floor(col - dx), right = Math.ceil(col + dx)
    const top = Math.floor(row - dy), bottom = Math.ceil(row + dy)
    if (top < 0 || bottom >= height || (right - left + 1) * (bottom - top + 1) > MAX_SAMPLES) return this.high
    let peak = 0
    for (let y = top; y <= bottom; y++) {
      const start = y * width
      for (let x = left; x <= right; x++) peak = Math.max(peak, data[start + (x + width) % width])
    }
    this.high = minMeters + peak * (maxMeters - minMeters) / 65535 - this.level + pad
    return this.high
  }
}
