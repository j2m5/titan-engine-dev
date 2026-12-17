import { Color, RGBAFormat, SRGBColorSpace, Texture } from 'three'
import type { CloudColor } from '@/core/clouds/CloudConfig'
import { readCloudImagePixels, reduceCloudPixels } from './cloudImagePixels'
import { createCloudDataTexture, type CloudAppearanceTextures } from './cloudAppearanceTextures'
import { decodeRgbCloud } from './rgbCloudMap'

export function prepareRgbCloudTextures(
  source: Texture,
  options: { maxWidth?: number; colorStrength?: number; color?: CloudColor } = {}
): CloudAppearanceTextures {
  const maxWidth = options.maxWidth ?? 2048
  const choice = options.color
  const colorStrength = choice ? (choice.kind === 'map' ? choice.strength : 1) : (options.colorStrength ?? 1)
  if (!Number.isInteger(maxWidth) || maxWidth <= 0) throw new RangeError('Invalid cloud maxWidth')
  if (!Number.isFinite(colorStrength) || colorStrength < 0 || colorStrength > 1)
    throw new RangeError('Invalid cloud colorStrength')
  if (choice?.kind === 'constant' && choice.srgb.some((value) => !Number.isFinite(value) || value < 0 || value > 1))
    throw new RangeError('Invalid cloud constant color')
  const linear = choice?.kind === 'constant' ? new Color().setRGB(...choice.srgb, SRGBColorSpace) : new Color(1, 1, 1)
  const constantColorLinear: [number, number, number] = [linear.r, linear.g, linear.b]
  const { bytes, width: sw, height: sh, space } = readCloudImagePixels(source)
  const scale = Math.min(1, Math.min(maxWidth, 2048) / sw, 1024 / sh)
  const dw = Math.max(1, Math.floor(sw * scale)),
    dh = Math.max(1, Math.floor(sh * scale))
  const withAlbedo = choice?.kind !== 'constant'
  const reduced = reduceCloudPixels(
    sw,
    sh,
    dw,
    dh,
    (at) => {
      const value = decodeRgbCloud([bytes[at] / 255, bytes[at + 1] / 255, bytes[at + 2] / 255], space)
      return [value.coverage, ...value.albedo]
    },
    withAlbedo ? 4 : 1
  )
  // When color is requested the reducer returns (coverage, R, G, B).
  // Reuse that buffer for RGBA albedo after extracting coverage.
  const weatherBytes = withAlbedo ? new Uint8Array(dw * dh) : reduced
  if (withAlbedo) {
    for (let pixel = 0; pixel < weatherBytes.length; pixel++) {
      const at = pixel * 4
      weatherBytes[pixel] = reduced[at]
      for (let c = 0; c < 3; c++) reduced[at + c] = reduced[at + c + 1]
      reduced[at + 3] = 255
    }
  }
  const weather = createCloudDataTexture(weatherBytes, dw, dh)
  const color = withAlbedo ? createCloudDataTexture(reduced, dw, dh, RGBAFormat) : null
  let disposed = false
  return {
    weather,
    color,
    constantColorLinear,
    colorStrength,
    dispose() {
      if (disposed) return
      disposed = true
      weather.dispose()
      color?.dispose()
    }
  }
}
