import type { Vector2, Vector3 } from 'three'

const TWO_PI = 2 * Math.PI

/** Развёртка SphereGeometry для единичного направления. Первая строка карты — север. */
export function terrainDirectionToUv(dir: Vector3, out: Vector2): Vector2 {
  let phi = Math.atan2(dir.z, -dir.x)
  if (phi < 0) phi += TWO_PI

  return out.set(phi / TWO_PI, Math.acos(Math.min(Math.max(dir.y, -1), 1)) / Math.PI)
}

/** Тексель i центрирован на (i + 0.5) / width. Долгота циклическая. */
export function wrappedTexelX(u: number, width: number): number {
  const x = (u - Math.floor(u)) * width - 0.5
  return x < 0 ? x + width : x
}

/** Координаты в текселях от северного края, с ограничением по центрам крайних строк. */
export function clampedTexelY(texelsFromNorth: number, height: number): number {
  return Math.min(Math.max(texelsFromNorth - 0.5, 0), height - 1)
}

/**
 * Билинейка карты высот и сетки клиренса в единицах входного массива.
 * Только высота сводится к среднему ряда на последнем полутекселе у полюса.
 */
export function sampleTerrainGrid(
  data: Uint16Array | Float32Array,
  width: number,
  height: number,
  u: number,
  v: number,
  poles?: { north: number; south: number }
): number {
  const x = wrappedTexelX(u, width)
  // После округления x + width может дать ровно width. Тогда fx = 1 выбирает столбец 0.
  const x0 = Math.min(Math.floor(x), width - 1)
  const x1 = (x0 + 1) % width
  const fx = x - x0

  const texelsFromNorth = Math.min(Math.max(v, 0), 1) * height
  const y = clampedTexelY(texelsFromNorth, height)
  const y0 = Math.floor(y)
  const y1 = Math.min(y0 + 1, height - 1)
  const fy = y - y0

  const h00 = data[y0 * width + x0]
  const h10 = data[y0 * width + x1]
  const h01 = data[y1 * width + x0]
  const h11 = data[y1 * width + x1]
  const raw = (h00 * (1 - fx) + h10 * fx) * (1 - fy) + (h01 * (1 - fx) + h11 * fx) * fy

  if (poles) {
    if (texelsFromNorth < 0.5) return poles.north + (raw - poles.north) * 2 * texelsFromNorth
    const texelsFromSouth = height - texelsFromNorth
    if (texelsFromSouth < 0.5) return poles.south + (raw - poles.south) * 2 * texelsFromSouth
  }
  return raw
}
