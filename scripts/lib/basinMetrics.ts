import { Vector3 } from 'three'

const floor = [0.30, 0.36, 0.42, 0.48, 0.54, 0.60, 0.66]
const rim = [0.88, 0.92, 0.96, 1, 1.04, 1.08]
export const BASIN_RAYS = 36

/** Промер в долях радиуса чаши по дугам большого круга. У каждого
 * направления одинаковый вес. Центральный пик и выбросы не входят. */
export function measureBasinRim(centre: Vector3, angularRadius: number, heightMeters: (point: Vector3) => number) {
  const east = new Vector3(centre.z, 0, -centre.x)
  if (east.lengthSq() < 1e-20) east.set(1, 0, 0)
  else east.normalize()
  const north = new Vector3().crossVectors(centre, east).normalize()
  const point = new Vector3(), side = new Vector3()
  const sample = (fractions: number[]) => {
    let total = 0
    for (const fraction of fractions) {
      const arc = fraction * angularRadius
      point.copy(centre).multiplyScalar(Math.cos(arc)).addScaledVector(side, Math.sin(arc)).normalize()
      total += heightMeters(point)
    }
    return total / fractions.length
  }

  let sum = 0, raysAbove = 0
  for (let i = 0; i < BASIN_RAYS; i++) {
    const angle = 2 * Math.PI * i / BASIN_RAYS
    side.copy(north).multiplyScalar(Math.cos(angle)).addScaledVector(east, Math.sin(angle))
    const delta = sample(rim) - sample(floor)
    sum += delta
    if (delta > 0) raysAbove++
  }
  return { rimMeters: sum / BASIN_RAYS, raysAbove }
}
