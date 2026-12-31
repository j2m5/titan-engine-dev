import type { Vector3 } from 'three'
import { boulderRandom } from './boulderScatter'
import { IMPACT_SHELL } from './impactCraters'
import { derivative, fieldNoise, smooth } from './landformNoise'
import type { Landform } from './landformProfiles'
import { midbandOctaveWeight } from './midbandField'

// Angular frequency, vertical exaggeration relative to a simple crater.
// At 4 cells/radius the outer rim still fits the 0.6-cell search in impactCraters:
// .39² + (.28 × 1.55)² × (1 + .39 / 4) < .6².
const BANDS = [[4, 0.068], [10, 0.125], [26, 0.24], [69, 0.44], [177, 0.72]] as const
export const BASIN_BAND_COUNT = BANDS.length
export const BASIN_FEATHER = 0.04
// Relax exceptionally deep overlaps without clipping the slope. All
// lengths here and in the orbital height channel are in body radii.
export const BASIN_SOFT_LIMIT = 0.00065
export const BASIN_HEADROOM = 0.00024
export const BASIN_HEIGHT_RANGE = 0.0018

/** Ancient impacts on synthetic surfaces only. The mesh and the one-shot
 * orbital texture both use this table, including the same resurfaced regions. */
export function basinBands(seed: number, profile: Landform, surfaceAge = 0.5) {
  const renewal = {
    none: 0, impact: 1, aeolian: 0.41, eroded: 0.32, volcanic: 0.55,
    'ice-craters': 0.92, 'ice-grooves': 0.6, 'ice-plains': 0.3,
    'ice-faults': 0.43, 'ice-ridges': 0.24, 'ice-pits': 0.34
  }[profile]
  const retention = (0.65 + 0.35 * boulderRandom(seed)) * renewal
  const province = Math.imul(seed + 13, 0x7f4a7c15)
  return BANDS.map(([frequency, scale], i) => {
    // The largest basins predate resurfacing. A thin deposit can bury
    // small rims without changing the sites or profiles of older impacts.
    const exposure = 1 + (surfaceAge - 0.5) * 1.48 * smooth(i / (BANDS.length - 1))
    const gain = scale * (0.52 + 0.48 * renewal)
    return {
      tiles: [] as Tile[],
      seed: Math.imul(seed + 1, 0x119de1f3) ^ Math.imul(i + 11, 0x45d9f3b),
      province, frequency, gain, density: Math.min(1, retention * exposure),
      wavelength: 0.09 / frequency,
      amplitude: 0.28 * 0.18 * gain / frequency
    }
  })
}

export type BasinBands = ReturnType<typeof basinBands>

interface Basin {
  x: number; y: number; z: number
  ax: number; ay: number; az: number
  wx: number; wy: number; wz: number
  phase: number; radius: number; depth: number; height: number; floor: number; peak: number
}

interface Tile {
  i: number; j: number; k: number
  basins: Basin[]
}

const outside = (x: number) => Math.max(0, Math.abs(x - 0.5) - 0.5)

/** A projected centre can only reach its own unit cube and its neighbours.
 * Compute the list once for adjacent vertices. Slots are bounded per field
 * and use the exact integer address, so eviction never changes a sample. */
function candidates(b: BasinBands[number], i: number, j: number, k: number, scratch: Vector3): Basin[] {
  const slot = ((i * 73) ^ (j * 151) ^ (k * 211)) & 255
  const tile = b.tiles[slot]
  if (tile && tile.i === i && tile.j === j && tile.k === k) return tile.basins
  const basins: Basin[] = []
  b.tiles[slot] = { i, j, k, basins }
  for (let x = i - 1; x <= i + 1; ++x) {
    for (let y = j - 1; y <= j + 1; ++y) {
      const row = b.seed ^ Math.imul(x, 73856093) ^ Math.imul(y, 19349663)
      for (let z = k - 1; z <= k + 1; ++z) {
        const key = row ^ Math.imul(z, 83492791)
        const chance = boulderRandom(key)
        if (chance >= b.density) continue
        const cx = x + boulderRandom(key + 1), cy = y + boulderRandom(key + 2), cz = z + boulderRandom(key + 3)
        const len = Math.sqrt(cx * cx + cy * cy + cz * cz)
        const shell = Math.abs(len - b.frequency)
        if (shell >= IMPACT_SHELL) continue
        const scale = b.frequency / len
        const dx = outside(cx * scale - i), dy = outside(cy * scale - j), dz = outside(cz * scale - k)
        const size = boulderRandom(key + 4)
        const radius = 0.12 + 0.16 * size * size
        if (dx * dx + dy * dy + dz * dz > (radius * 1.55) ** 2) continue
        const p = 5 / len
        const province = fieldNoise(cx * p, cy * p, cz * p, b.province, scratch)
        const retention = smooth(Math.max(0, Math.min(1, province + 0.68)))
        if (chance > b.density * (0.3 + 0.7 * retention)) continue
        const freshness = boulderRandom(key + 8)
        const preserved = smooth(Math.min(1, Math.max(0, (freshness - 0.1) / 0.7)))
        const weight = smooth(Math.min(1, (IMPACT_SHELL - shell) / BASIN_FEATHER)) * (0.41 + 0.59 * preserved)
        basins.push({
          x: cx * scale, y: cy * scale, z: cz * scale, radius,
          ax: 1 + 0.18 * boulderRandom(key + 5),
          ay: 1 + 0.18 * boulderRandom(key + 6),
          az: 1 + 0.18 * boulderRandom(key + 7),
          wx: 2 * boulderRandom(key + 9) - 1,
          wy: 2 * boulderRandom(key + 10) - 1,
          wz: 2 * boulderRandom(key + 11) - 1,
          phase: 6.28 * freshness, floor: 0.16 + 0.34 * smooth(size) + 0.015 * preserved,
          peak: 0.34 * preserved * smooth(Math.min(1, Math.max(0, (size - 0.25) / 0.59))),
          depth: (0.105 + 0.075 * freshness) * weight,
          height: (0.023 + 0.032 * freshness) * weight
        })
      }
    }
  }
  return basins
}

/** Offline relief preparation. Each projected centre belongs to exactly
 * one cube even though the runtime sampler also sees it from its neighbours. */
export function* basinCentres(band: BasinBands[number], scratch: Vector3) {
  const f = band.frequency
  for (let i = -f; i < f; ++i) {
    for (let j = -f; j < f; ++j) {
      for (let k = -f; k < f; ++k) {
        if (Math.abs(Math.hypot(i + 0.5, j + 0.5, k + 0.5) - f) > Math.sqrt(0.75)) continue
        for (const centre of candidates(band, i, j, k, scratch)) {
          if (Math.floor(centre.x) === i && Math.floor(centre.y) === j && Math.floor(centre.z) === k) yield centre
        }
      }
    }
  }
}

function basinRelief(b: BasinBands[number], dir: Vector3, gradient: Vector3): number {
  const x = dir.x * b.frequency, y = dir.y * b.frequency, z = dir.z * b.frequency
  const list = candidates(b, Math.floor(x), Math.floor(y), Math.floor(z), gradient)
  let bowl = 0, rim = 0, bx = 0, by = 0, bz = 0, rx = 0, ry = 0, rz = 0
  for (const c of list) {
    const dx = x - c.x, dy = y - c.y, dz = z - c.z
    const dist2 = c.ax * dx * dx + c.ay * dy * dy + c.az * dz * dz
    if (dist2 >= (1.55 * c.radius) ** 2) continue
    const dist = Math.sqrt(dist2)
    const q = dist / c.radius
    const inv = 1 / Math.max(dist, 1e-12)
    if (q < 1) {
      const t = Math.max(0, (q - c.floor) / (1 - c.floor))
      const peak = Math.min(1, q / 0.27)
      const depth = c.radius * c.depth * (1 - smooth(t) - c.peak * (1 - smooth(peak)))
      if (depth > bowl) {
        bowl = depth
        const g = c.depth * inv * (derivative(t) / (1 - c.floor) - c.peak * derivative(peak) / 0.27)
        bx = g * c.ax * dx
        by = g * c.ay * dy
        bz = g * c.az * dz
      }
    }
    if (q > 0.72) {
      const width = q < 1 ? 0.28 : -0.55
      const t = 1 + (q - 1) / width
      const phase = 9 * (dx * c.wx + dy * c.wy + dz * c.wz) / c.radius + c.phase
      const crest = 0.84 + 0.16 * Math.sin(phase)
      const raised = c.radius * c.height * smooth(t) * crest
      if (raised > rim) {
        rim = raised
        const g = derivative(t) * c.height * inv * crest / width
        const h = c.height * smooth(t) * 1.44 * Math.cos(phase)
        rx = g * c.ax * dx + h * c.wx
        ry = g * c.ay * dy + h * c.wy
        rz = g * c.az * dz + h * c.wz
      }
    }
  }
  gradient.set(bx + rx, by + ry, bz + rz)
  return rim - bowl
}

/** Return height in radii and write the tangential slope before
 * projection. The derivative of (gain / frequency) H(frequency · d) is
 * gain · grad(H), independently of the size of the body. */
export function sampleBasins(
  bands: BasinBands, dir: Vector3, stepRadians: number, gradient: Vector3, sum: Vector3
): number {
  let h = 0
  sum.set(0, 0, 0)
  for (const b of bands) {
    const w = midbandOctaveWeight(stepRadians, b.wavelength)
    if (!w) break
    const weight = b.gain * w
    const value = basinRelief(b, dir, gradient)
    h += weight * value / b.frequency
    sum.addScaledVector(gradient, weight)
  }
  const excess = Math.abs(h) - BASIN_SOFT_LIMIT
  if (excess <= 0) return h
  const compression = BASIN_HEADROOM / (BASIN_HEADROOM + excess)
  sum.multiplyScalar(compression * compression)
  return Math.sign(h) * (BASIN_SOFT_LIMIT + excess * compression)
}
