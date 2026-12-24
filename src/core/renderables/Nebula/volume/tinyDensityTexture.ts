import { Data3DTexture, LinearFilter, RGFormat, Vector3 } from 'three'
import type { NebulaParams } from '../NebulaParams'
import { NebulaField } from '../fields/NebulaField'

/**
 * 1 KiB approximation for clouds only a few pixels across. A regular RG8
 * texture reuses the baked shader and avoids compiling the procedural marcher
 * just to draw a distant speck. The full bake replaces it on approach.
 */
export function tinyDensityTexture(params: NebulaParams): Data3DTexture {
  const side = 8
  const data = new Uint8Array(side ** 3 * 2)
  const field = new NebulaField(params)
  // The CPU field fills gaps between thin sheets and omits the GPU cell
  // carving. Match the integrated radiance of the filamentary preview.
  const gasFill = params.morphology === 'filamentary' ? 0.56 : 1
  const p = new Vector3()
  let offset = 0
  for (let z = 0; z < side; z++) for (let y = 0; y < side; y++) for (let x = 0; x < side; x++) {
    p.set(x + 0.5, y + 0.5, z + 0.5).multiplyScalar(2 / side).subScalar(1)
    data[offset++] = Math.round(255 * gasFill * field.sampleDensity(p))
    data[offset++] = Math.round(255 * field.sampleDustDensity(p))
  }
  const texture = new Data3DTexture(data, side, side, side)
  texture.format = RGFormat
  texture.minFilter = texture.magFilter = LinearFilter
  texture.needsUpdate = true
  return texture
}
