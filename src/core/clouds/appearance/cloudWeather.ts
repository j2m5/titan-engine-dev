import type { DataTexture } from 'three'
import type { CloudLayerConfig } from '../CloudConfig'

export type CloudWeather = Readonly<{ revision: number; layerIds: readonly string[]; mask: DataTexture }>

// Layers share optical depth, not opacity. Keep one opaque core for a white texel.
export function splitCoverage(c: number, weights: readonly number[], result: number[] = []): number[] {
  let total = 0,
    core = 0
  for (let i = 0; i < weights.length; i++) {
    total += weights[i]
    if (weights[i] > weights[core]) core = i
  }
  // A pair of regional masks (e.g. cirrus and stratocumulus) may both
  // fade to zero. Retain the source front once in its first layer.
  if (total === 0) {
    for (let i = 0; i < weights.length; i++) result[i] = i === 0 ? c : 0
    return result
  }
  const tau = Math.log1p(-Math.min(c, 254 / 255))
  for (let i = 0; i < weights.length; i++) {
    result[i] = c === 0 || weights[i] === 0 ? 0 : c === 1 && i === core ? 1 : -Math.expm1((tau * weights[i]) / total)
  }
  return result
}

// Continuous in the body frame even at the date line and poles. Vary the
// mixture on a regional scale while the source retains its exact coastline.
export function cloudRegionWeight(layer: CloudLayerConfig, x: number, y: number, z: number): number {
  const phase = (layer.detail.seed >>> 0) % 997
  const n = 0.5 + 0.29 * Math.sin(13 * x - 23 * y + 11 * z + phase) + 0.21 * Math.sin(37 * z + 17 * x + phase * 0.7)
  switch (layer.form) {
    case 'cirrus':
      return Math.max(0, n - 0.31) * 0.68
    case 'stratocumulus':
      return Math.max(0, n - 0.38) * 2.1
    case 'cumulus':
      return 0.02 + Math.max(0, n - 0.21) * 1.45
    case 'deck':
      return 0.6 + n
    case 'band':
      return 0.3 + n
    default:
      return 1
  }
}
