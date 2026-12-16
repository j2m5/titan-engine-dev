import type { Vector3 } from 'three'
import { boulderRandom as random } from './boulderScatter'
import { fieldNoise, smooth } from './landformNoise'

/** В ячейках опорной сетки L10. Первые две полосы читаются также при спуске. */
export const IMPACT_BAND_CELLS = [94, 38, 19] as const
export const IMPACT_DENSITY = [0.57, 0.92, 0.92] as const
export const IMPACT_SHELL = 0.39
export const ICE_CRATER_FEATHER = 0.03

/**
 * A sparse 3D grid straddling the reference sphere avoids polar charts, cube seams
 * and crater rows along patch boundaries. Centers are projected onto the sphere
 * once per candidate. All distances below are in grid cells.
 */
export function impactCraters(
  dir: Vector3,
  cellsPerRadius: number,
  seed: number,
  provinceSeed: number,
  density: number,
  gradient: Vector3,
  shellFeather = 0
): number {
  const x = dir.x * cellsPerRadius,
    y = dir.y * cellsPerRadius,
    z = dir.z * cellsPerRadius
  // Sample the entire cell to avoid empty strips around coordinate planes.
  // The ±.39 shell and maximum apron radius .28 * 1.55 give an
  // unprojected search radius < .60.
  const x1 = Math.floor(x + 0.6),
    y1 = Math.floor(y + 0.6),
    z1 = Math.floor(z + 0.6)
  let bowl = 0,
    rim = 0,
    bx = 0,
    by = 0,
    bz = 0,
    rx = 0,
    ry = 0,
    rz = 0
  for (let i = Math.floor(x - 0.6); i <= x1; i++) {
    for (let j = Math.floor(y - 0.6); j <= y1; j++) {
      const row = seed ^ Math.imul(i, 73856093) ^ Math.imul(j, 19349663)
      for (let k = Math.floor(z - 0.6); k <= z1; k++) {
        const key = row ^ Math.imul(k, 83492791)
        const chance = random(key)
        if (chance >= density) continue
        const cx = i + random(key + 1)
        const cy = j + random(key + 2)
        const cz = k + random(key + 3)
        if ((x - cx) ** 2 + (y - cy) ** 2 + (z - cz) ** 2 > 0.36) continue
        const length = Math.sqrt(cx * cx + cy * cy + cz * cz)
        const shell = Math.abs(length - cellsPerRadius)
        if (shell > IMPACT_SHELL) continue
        const scale = cellsPerRadius / length
        const dx = x - cx * scale,
          dy = y - cy * scale,
          dz = z - cz * scale
        const size = random(key + 4)
        const radius = 0.12 + 0.16 * size * size
        const ax = 0.18 * random(key + 5),
          ay = 0.18 * random(key + 6),
          az = 0.18 * random(key + 7)
        const distance = Math.sqrt((1 + ax) * dx * dx + (1 + ay) * dy * dy + (1 + az) * dz * dz)
        const q = distance / radius
        if (q >= 1.55) continue
        // All three size bands share resurfaced plains. Evaluate at the
        // impact center so crossing a province never clips a rim in half.
        if (chance > 0.3 * density) {
          const kProvince = 340 / length
          const province = fieldNoise(cx * kProvince, cy * kProvince, cz * kProvince, provinceSeed, gradient)
          const retention = smooth(Math.max(0, Math.min(1, province + 0.68)))
          if (chance > density * (0.3 + 0.7 * retention)) continue
        }
        // Float32 can put a centre one ulp across the shell. Fade the entire
        // crater there, using a factor constant over its floor and rim.
        const weight = shellFeather > 0 ? smooth(Math.min(1, (IMPACT_SHELL - shell) / shellFeather)) : 1
        const freshness = random(key + 8)
        const depth = (0.105 + 0.075 * freshness) * weight
        const inv = 1 / Math.max(distance, 1e-12)
        // The deepest excavation and the highest ejecta win independently.
        // Overlapping impacts cannot add an arbitrarily high ridge.
        if (q < 1) {
          const t = Math.max(0, (q - 0.08) / 0.92)
          const depression = radius * depth * (1 - t * t * (3 - 2 * t))
          if (depression > bowl) {
            bowl = depression
            const g = (6 * t * (1 - t) * depth * inv) / 0.92
            bx = g * (1 + ax) * dx
            by = g * (1 + ay) * dy
            bz = g * (1 + az) * dz
          }
        }
        if (q > 0.72) {
          const width = q < 1 ? 0.28 : -0.55
          const t = 1 + (q - 1) / width
          const height = (0.023 + 0.032 * freshness) * weight
          // Uneven ejecta along the rim, including its tangential derivative.
          const wx = 2 * random(key + 9) - 1,
            wy = 2 * random(key + 10) - 1,
            wz = 2 * random(key + 11) - 1
          const phase = (9 * (dx * wx + dy * wy + dz * wz)) / radius + 6.28 * freshness
          const crest = 0.84 + 0.16 * Math.sin(phase)
          const raised = radius * height * smooth(t) * crest
          if (raised > rim) {
            rim = raised
            const g = (6 * t * (1 - t) * height * inv * crest) / width
            const h = height * smooth(t) * 1.44 * Math.cos(phase)
            rx = g * (1 + ax) * dx + h * wx
            ry = g * (1 + ay) * dy + h * wy
            rz = g * (1 + az) * dz + h * wz
          }
        }
      }
    }
  }
  gradient.set(bx + rx, by + ry, bz + rz)
  return rim - bowl
}
