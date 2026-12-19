import type { Vector3Like } from 'three'

// Единичное направление на центр и косинус углового радиуса сферической шапки.
// Числовые массивы без методов можно передать воркеру и загрузить в vec4[].
export type WaterCaps = readonly (readonly [number, number, number, number])[]

const RAD = Math.PI / 180

export function resolveWaterCaps(regions: unknown, context: string): WaterCaps | undefined {
  if (regions === undefined) return undefined
  if (!Array.isArray(regions) || !regions.length) {
    throw new Error(`waterRegions ${context}: требуется непустой список областей`)
  }
  return Array.from(regions, (region, index) => {
    if (!Array.isArray(region) || region.length !== 3 || !Array.from(region).every(Number.isFinite) ||
        Math.abs(region[0]) > 90 || region[2] <= 0 || region[2] > 180) {
      throw new Error(`waterRegions ${context} [${index}]: нужны широта, долгота карты и радиус (0, 180] в градусах`)
    }
    const lat = region[0] * RAD
    const lon = (region[1] % 360) * RAD
    return [-Math.cos(lat) * Math.cos(lon), Math.sin(lat), Math.cos(lat) * Math.sin(lon), Math.cos(region[2] * RAD)]
  })
}

/**
 * 1 — целиком внутри, -1 — снаружи, 0 — область может пересекать границу.
 * Для единичного центра изменение проекции ограничено длиной хорды.
 * chord = 0 даёт точную проверку точки, в т.ч. на шве карты и на полюсах.
 */
export function waterRegion(caps: WaterCaps | undefined, dir: Vector3Like, chord = 0): -1 | 0 | 1 {
  if (!caps) return 1
  let result: -1 | 0 = -1
  for (const [x, y, z, threshold] of caps) {
    const d = x * dir.x + y * dir.y + z * dir.z - threshold
    if (d >= chord) return 1
    if (d >= -chord) result = 0
  }
  return result
}
