import { Vector3 } from 'three'
import { fieldNoise, smooth } from '@/core/terrain/landformNoise'
import { seedOffset } from '@/core/terrain/proceduralSurfaceParams'
import type { IceLandform } from '@/core/terrain/landformProfiles'

const ramp = (a: number, b: number, x: number) => smooth(Math.min(1, Math.max(0, (x - a) / (b - a))))

// Centre lines of the first two families in ProceduralIceFaults. The
// third family and hairline branches are too fine to bake into the DEM.
function lane(x: number, bend: number, chip: number) {
  const phase = x + 0.35 * Math.sin(1.63 * x + 0.73 * bend) + 0.18 * bend + 0.023 * chip
  return phase - Math.floor(phase + 0.5)
}

function graben(q: number, width: number) {
  const distance = Math.abs(q) / width
  const bottom = 1 - ramp(0.27, 1, distance)
  const wall = 1 - ramp(0, 0.77, Math.abs(distance - 1.1))
  return 0.24 * wall - bottom
}

/** Heights in body radii. Compute the two axes once per map. Overlapping
 * fractures share a floor. A younger fracture can cut the older banks. */
export function iceTectonics(seed: number, profile: IceLandform, depth: number) {
  const s = seedOffset(seed)
  const a = new Vector3(s.x + 7.5, s.y + 2.4, s.z + 5.3).normalize()
  const pole = Math.abs(a.y) > 0.8 ? new Vector3(1, 0, 0) : new Vector3(0, 1, 0)
  const side = new Vector3().crossVectors(a, pole).normalize()
  const b = new Vector3().crossVectors(a, side).multiplyScalar(0.39).addScaledVector(a, 0.54).add(side).normalize()
  const scratch = new Vector3()
  const shear = profile === 'ice-grooves' ? 7.7 : 4.7
  return (d: Vector3) => {
    const { x, y, z } = d
    const drift = fieldNoise(x * 6.7 + s.y, y * 6.7 + s.z, z * 6.7 + s.x, 811, scratch)
    const age = fieldNoise(x * 8.6 - s.x, y * 8.6 - s.y, z * 8.6 - s.z, 515, scratch)
    const chip = fieldNoise(x * 51 + s.x, y * 51 + s.y, z * 51 + s.z, 173, scratch)
    const bank = fieldNoise(x * 27 - s.y, y * 27 - s.z, z * 27 - s.x, 17, scratch)
    const old = lane(d.dot(a) * shear, drift + 0.12 * bank, chip)
    const young = lane(d.dot(b) * 7.6, age + 0.16 * chip, -bank)
    // Keep the banks smooth at map scale. Chips only deflect their course.
    const keep = ramp(-0.41, 0.36, age)
    const broken = ramp(-0.44, 0.39, drift + 0.12 * bank)
    const rift = graben(old, 0.117 + 0.043 * age) * keep
    const fault = graben(young, 0.091 - 0.022 * drift) * broken * 0.52
    const relief = Math.min(0, rift, fault) + Math.max(0, rift, fault)
    // Compression on the old sheets raises broad paired ridges.
    return depth * (profile === 'ice-ridges' ? -relief : relief)
  }
}
