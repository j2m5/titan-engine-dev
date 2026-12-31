import { Vector3 } from 'three'
import { derivative, fieldNoise, smooth } from './landformNoise'
import { midbandOctaveWeight, type MidbandSample } from './midbandField'
import type { ValueRange } from './terrainRange'

// Rock spurs and smaller sand bars. The water material uses these same
// lengths in metres, weights and seeds at the full physical resolution.
export const SHORE_BANDS = [
  { length: 310, weight: 0.73, seed: 41461 },
  { length: 84, weight: 0.27, seed: 56777 }
] as const
export const SHORE_FADE = 8

const maxGrade = 3 * Math.sqrt(3) * SHORE_BANDS.reduce((s, b) => s + b.weight / b.length, 0)

/** Sub-texel displacement on both sides of the waterline. The underlying DEM
 * stays bilinear for map queries, conservative bounds and wave lookups. */
export class ShoreRelief {
  private readonly noise = new Vector3()
  private readonly gradient = new Vector3()
  private readonly range: number

  public constructor(
    private readonly radius: number,
    private readonly level: number,
    public readonly amplitude: number
  ) {
    this.range = amplitude * SHORE_FADE
  }

  private field(dir: Vector3, step: number): number {
    let value = 0
    this.gradient.set(0, 0, 0)
    for (const { length, weight, seed } of SHORE_BANDS) {
      const w = weight * midbandOctaveWeight(step, length)
      if (!w) continue
      const k = this.radius / length
      value += w * fieldNoise(dir.x * k, dir.y * k, dir.z * k, seed, this.noise)
      this.gradient.addScaledVector(this.noise, w / length)
    }
    return value * this.amplitude
  }

  public residual(step: number): number {
    let sum = 0
    for (const b of SHORE_BANDS) sum += b.weight * (1 - midbandOctaveWeight(step, b.length))
    return sum * this.amplitude
  }

  public height(dir: Vector3, map: number, step = 0, tilt?: MidbandSample, mapE = 0, mapN = 0): number {
    const t = Math.abs(map - this.level) / this.range
    if (t >= 1) return 0
    const h = this.field(dir, step)
    const cover = 1 - smooth(t)
    if (tilt) {
      const c = Math.hypot(dir.x, dir.z)
      if (c > 1e-8) {
        const g = this.gradient
        const east = (g.x * dir.z - g.z * dir.x) / c
        const north = c * g.y - (dir.y * (dir.x * g.x + dir.z * g.z)) / c
        const grade = -Math.sign(map - this.level) * derivative(t) * h / this.range
        tilt.tiltE += cover * this.amplitude * east + grade * mapE
        tilt.tiltN += cover * this.amplitude * north + grade * mapN
      }
    }
    return cover * h
  }

  public upper(dir: Vector3, chord: number, map: ValueRange): number {
    const nearest = Math.max(0, map.min - this.level, this.level - map.max)
    if (nearest >= this.range) return 0
    const farthest = Math.max(Math.abs(map.min - this.level), Math.abs(map.max - this.level))
    const h = Math.min(this.amplitude, this.field(dir, 0) + maxGrade * this.amplitude * chord * this.radius)
    // A negative displacement is largest at the weakest coverage.
    return h * (1 - smooth(Math.min(1, (h > 0 ? nearest : farthest) / this.range)))
  }
}
