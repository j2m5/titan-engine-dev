import { describe, expect, it } from 'vitest'
import { sampleOceanSurface } from '@/core/materials/shaders/lib/chunks/waterOceanMath'
import type { Vec3 } from '@/core/materials/shaders/lib/chunks/waterOctavesMath'

const dot = (a: Vec3, b: Vec3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2]
const cross = (a: Vec3, b: Vec3): Vec3 => [
  a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]
]
const normalized = (v: Vec3): Vec3 => v.map(x => x / Math.hypot(...v)) as Vec3

// Sample resolved surface normals, which drive the visible intersecting bands.
// Neither the sample positions nor the tangent axes depend on wave parameters.
function patchMetrics(up: Vec3, origin: Vec3, time: number) {
  const u = normalized(cross(up, Math.abs(up[1]) < 0.8 ? [0, 1, 0] : [1, 0, 0]))
  const v = cross(up, u)
  const size = 80
  const field = new Float64Array(size * size * 2)
  let energy = 0
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    const p = origin.map((value, i) => value + 4 * (x * u[i] + y * v[i])) as Vec3
    const gradient = sampleOceanSurface(p, up, time, 0.5, 1).gradient
    const a = dot(gradient, u), b = dot(gradient, v)
    field[2 * (y * size + x)] = a
    field[2 * (y * size + x) + 1] = b
    energy += a * a + b * b
  }
  function correlation(dx: number, dy: number) {
    let covariance = 0, leftEnergy = 0, rightEnergy = 0
    const leftMean = [0, 0], rightMean = [0, 0]
    let count = 0
    for (let y = Math.max(0, -dy); y < size - Math.max(0, dy); y++) {
      for (let x = Math.max(0, -dx); x < size - Math.max(0, dx); x++) {
        const a = 2 * (y * size + x), b = 2 * ((y + dy) * size + x + dx)
        count++
        for (let axis = 0; axis < 2; axis++) {
          covariance += field[a + axis] * field[b + axis]
          leftEnergy += field[a + axis] ** 2
          rightEnergy += field[b + axis] ** 2
          leftMean[axis] += field[a + axis]
          rightMean[axis] += field[b + axis]
        }
      }
    }
    for (let axis = 0; axis < 2; axis++) {
      covariance -= leftMean[axis] * rightMean[axis] / count
      leftEnergy -= leftMean[axis] ** 2 / count
      rightEnergy -= rightMean[axis] ** 2 / count
    }
    return covariance / Math.sqrt(leftEnergy * rightEnergy)
  }
  let repetition = 0
  // Search arbitrary orientations and three distant translations. A few global
  // plane waves retain their slope pattern even when their tile is very large.
  for (let angle = 0; angle < 24; angle++) {
    const theta = angle * Math.PI / 24
    for (const distance of [16, 24, 32]) {
      repetition = Math.max(repetition, Math.abs(correlation(
        Math.round(distance * Math.cos(theta)), Math.round(distance * Math.sin(theta))
      )))
    }
  }
  return { repetition, coherence: (correlation(1, 0) + correlation(0, 1)) / 2, rms: Math.sqrt(energy / size ** 2) }
}

const patches: { name: string; up: Vec3; origin: Vec3; time: number }[] = [
  { name: 'north pole', up: [0, 1, 0], origin: [173.7, -531.1, 782.9], time: 7.3 },
  { name: 'south pole', up: [0, -1, 0], origin: [-6103.1, 3271.3, 992.7], time: 41.9 },
  { name: 'oblique east', up: normalized([1, 2, -3]), origin: [8941.9, -1903.3, 6712.1], time: 113.7 },
  { name: 'oblique west', up: normalized([-3, 1, 2]), origin: [-891.3, 13917.7, -3201.9], time: 251.3 }
]

describe.each(patches)('ocean crest irregularity at $name', ({ up, origin, time }) => {
  it('breaks long straight repeating slope patterns while retaining coherent waves', () => {
    const metric = patchMetrics(up, origin, time)
    const context = JSON.stringify(metric)
    // A flat field or uncorrelated noise must not pass by losing repetition.
    expect(metric.rms, context).toBeGreaterThan(0.04)
    expect(metric.coherence, context).toBeGreaterThan(0.5)
    expect(metric.repetition, context).toBeLessThan(0.6)
  })
})
