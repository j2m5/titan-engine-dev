import { DataTexture, LinearFilter, LinearMipmapLinearFilter, RedFormat, RepeatWrapping, SRGBColorSpace } from 'three'
import { decodeSurfacePreview } from './decodeSurfacePreview'
import packed from './surfacePreviews.json?raw'
import packedMasks from './surfaceMaskPreviews.json?raw'

export interface SurfacePreview {
  deflatedRgb: string
  wrapS: boolean
  mean: string
}

export interface MaskPreview {
  mask: string
  wrapS: boolean
  channel: 'red' | 'alpha'
}

const previews: Record<string, SurfacePreview> = JSON.parse(packed)
const masks: Record<string, MaskPreview> = JSON.parse(packedMasks)

function findPreview(key: string): SurfacePreview | undefined {
  return Object.hasOwn(previews, key) ? previews[key] : undefined
}

export function surfacePreviewColor(key: string): string | undefined {
  return findPreview(key)?.mean
}

/** Канал исходной карты проверяем при выборе. В миниатюре всегда читаем R. */
export function createMaskPreview(key: string, channel: MaskPreview['channel']): DataTexture | undefined {
  if (!Object.hasOwn(masks, key) || masks[key].channel !== channel) return
  const entry = masks[key]
  const bytes = Uint8Array.from(atob(entry.mask), char => char.charCodeAt(0))
  const texture = new DataTexture(bytes, 64, 32, RedFormat)
  texture.name = `preview:${key}`
  texture.flipY = true
  if (entry.wrapS) texture.wrapS = RepeatWrapping
  texture.generateMipmaps = true
  texture.minFilter = LinearMipmapLinearFilter
  texture.magFilter = LinearFilter
  texture.needsUpdate = true
  return texture
}

function opaquePixels(base64: string): Uint8Array {
  const rgb = decodeSurfacePreview(base64)
  const data = new Uint8Array(64 * 32 * 4)
  for (let i = 0, j = 0; i < rgb.length; i += 3, j += 4) {
    data[j] = rgb[i]
    data[j + 1] = rgb[i + 1]
    data[j + 2] = rgb[i + 2]
    data[j + 3] = 255
  }
  return data
}

/** Material-owned, synchronous low-resolution diffuse; independent of the streaming cache. */
export function createSurfacePreview(key: string): DataTexture {
  const entry = findPreview(key)
  const bytes = entry ? opaquePixels(entry.deflatedRgb) : new Uint8Array([128, 128, 128, 255])
  const texture = new DataTexture(bytes, entry ? 64 : 1, entry ? 32 : 1)
  texture.name = `preview:${key}`
  texture.colorSpace = SRGBColorSpace
  // Raster streaming uses ImageBitmap(imageOrientation: flipY); raw pixels need the same flip.
  texture.flipY = true
  if (entry?.wrapS) texture.wrapS = RepeatWrapping
  texture.minFilter = texture.magFilter = LinearFilter
  texture.needsUpdate = true
  return texture
}
