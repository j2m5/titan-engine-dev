import type { Vector3 } from 'three'
import { BEDROCK_STEP_RADIANS } from './cubeSphere'
import { derivative, smooth } from './landformNoise'
import { LANDFORM_BAND_CELLS } from './landformProfiles'
import type { MidbandParams } from './midbandParams'

export const DUNE_SCALE = 1 / (BEDROCK_STEP_RADIANS * LANDFORM_BAND_CELLS[0])

export function hasTitanDunes(params: MidbandParams): boolean {
  return params.landform === 'aeolian' && params.landformSeed === 29
}

/** Longitudinal crests. Two slowly turning directions bend the crests
 * over tens of kilometres. A broad mask with finer gaps separates sand seas.
 * Values and derivatives use the longest aeolian band as the unit. */
export function titanDunes(dir: Vector3, g: Vector3): number {
  const x = dir.x * DUNE_SCALE, y = dir.y * DUNE_SCALE, z = dir.z * DUNE_SCALE
  const turn = 0.114 * x + 0.039 * y - 0.074 * z
  const bend = 0.18 * x + 0.29 * y + 0.16 * z
  const drift = 0.047 * x - 0.108 * y + 0.071 * z
  const gap = 0.16 * x + 0.59 * y - 0.137 * z + 1.8 * Math.sin(bend)
  const phase = 2 * Math.PI * (0.024 * x + 0.71 * y - 0.021 * z + 0.59 * Math.sin(turn) + 0.24 * Math.sin(bend))
  const wave = 0.8 * Math.sin(phase) + 0.2 * Math.sin(2 * phase - 0.8)
  const slope = 0.8 * Math.cos(phase) + 0.4 * Math.cos(2 * phase - 0.8)
  const cover = Math.min(1, Math.max(0, 0.62 + 0.52 * Math.sin(drift) + 0.48 * Math.sin(gap)))
  const amplitude = 0.002 + 0.037 * smooth(cover)
  const flow = 0.59 * Math.cos(turn), meander = 0.24 * Math.cos(bend)
  const change = 0.037 * derivative(cover) * wave
  const edge = change * 0.52 * Math.cos(drift), stop = change * 0.48 * Math.cos(gap)
  const curve = 1.8 * Math.cos(bend)
  g.set(0.024 + 0.114 * flow + 0.18 * meander, 0.71 + 0.039 * flow + 0.29 * meander,
    -0.021 - 0.074 * flow + 0.16 * meander).multiplyScalar(2 * Math.PI * amplitude * slope)
  g.x += 0.047 * edge + (0.16 + 0.18 * curve) * stop
  g.y += -0.108 * edge + (0.59 + 0.29 * curve) * stop
  g.z += 0.071 * edge + (-0.137 + 0.16 * curve) * stop
  return amplitude * wave
}

/** Only replace the longest wave. Preserve ripples, polar shores and the
 * derivative of the terrain through the dune belt's latitude transition. */
export function blendTitanDunes(dir: Vector3, base: number, gradient: Vector3, scratch: Vector3): number {
  const t = Math.min(1, Math.max(0, (0.54 - Math.abs(dir.y)) / 0.27))
  if (t === 0) return base
  const sand = titanDunes(dir, scratch)
  const weight = smooth(t)
  gradient.lerp(scratch, weight)
  gradient.y -= (sand - base) * Math.sign(dir.y) * derivative(t) / (0.27 * DUNE_SCALE)
  return base + weight * (sand - base)
}
