import type { Vector3 } from 'three'
import { derivative, smooth } from './landformNoise'
import { ICE_WORLD } from './landformProfiles'

/** In map coordinates q = dot(up, xyz) + w is the signed distance to
 * the centre of a belt in half-widths. A displaced plane traces a small
 * circle. These are broad footprints on the project maps, not surveyed
 * boundaries. The GPU uses the same coefficients as the mesh. */
type Belt = readonly [x: number, y: number, z: number, w: number]
type Province = { floor: number; belts: readonly Belt[]; exclude?: true }

const rad = Math.PI / 180

function plane(lat: number, lon: number, scale: number, offset: number): Belt {
  const phi = lat * rad, lambda = lon * rad
  return [
    -Math.cos(phi) * Math.cos(lambda) * scale, Math.sin(phi) * scale,
    Math.cos(phi) * Math.sin(lambda) * scale, offset
  ]
}

function ring(lat: number, lon: number, radius: number, width: number): Belt {
  const scale = 1 / (Math.sin(radius * rad) * width * rad)
  return plane(lat, lon, scale, -Math.cos(radius * rad) * scale)
}

// q varies from the fitted core value to 1 at the edge. Overlapping
// caps fade smoothly, even across the equator and the map meridian.
function darkBlock(lat: number, lon: number, radius: number, core: number): Belt {
  const scale = (1 - core) / (1 - Math.cos(radius * rad))
  return plane(lat, lon, -scale, scale + core)
}

export const ICE_PROVINCES: Readonly<Partial<Record<number, Province>>> = {
  // Broad old terrain on ganymede.jpg, fitted to area-weighted linear
  // luminance at 4° intervals. Keep the fine bright ejecta out of the DEM.
  [ICE_WORLD.GANYMEDE]: {
    floor: 0.04, exclude: true,
    belts: [
      darkBlock(26, 58, 32, 0.175), darkBlock(30, 26, 28, 0.1), darkBlock(0, 28, 41, 0.47),
      darkBlock(26, 121, 20, 0.375), darkBlock(35, 176, 23, 0.27), darkBlock(-15, 198, 53, 0.15),
      darkBlock(24, 220, 25, 0.275), darkBlock(-52, 235, 16, 0.225),
      darkBlock(-2, 267, 58, 0), darkBlock(-41, 301, 17, 0.33)
    ]
  },
  [ICE_WORLD.ENCELADUS]: { floor: 0.075, belts: [[0, 6, 0, 6]] },
  // Ithaca follows a diagonal on this map. The offset keeps it away from Odysseus.
  [ICE_WORLD.TETHYS]: { floor: 0.12, belts: [[0, 1.96, 3.8, -0.36]] },
  [ICE_WORLD.DIONE]: { floor: 0.29, belts: [[1.12, 1.55, -0.78, -0.98]] },
  [ICE_WORLD.MIRANDA]: {
    floor: 0.07,
    belts: [ring(20, 101, 34, 11), ring(-10, 290, 35, 12), ring(-22, 151, 15, 8)]
  },
  [ICE_WORLD.ARIEL]: { floor: 0.36, belts: [[0.56, 1.49, -0.38, 0.36]] },
  [ICE_WORLD.TITANIA]: { floor: 0.2, belts: [[0.64, 1.83, 0.73, 0.12], [0.35, -0.81, 2.45, 1.42]] },
  [ICE_WORLD.CHARON]: { floor: 0.055, belts: [[0.3, 3.48, 0, -0.11]] }
}

/** Smooth union of belts. g is with respect to unit direction, like Sputnik. */
export function beltCoverage(province: Province, d: Vector3, g: Vector3): number {
  let outside = 1 - province.floor
  g.set(0, 0, 0)
  for (const [x, y, z, w] of province.belts) {
    const q = x * d.x + y * d.y + z * d.z + w
    const t = Math.abs(q)
    if (t >= 1) continue
    const scale = -Math.sign(q) * derivative(t) * outside
    const away = smooth(t)
    g.x = g.x * away + x * scale
    g.y = g.y * away + y * scale
    g.z = g.z * away + z * scale
    outside *= away
  }
  if (province.exclude) {
    g.negate()
    return province.floor + outside
  }
  return 1 - outside
}
