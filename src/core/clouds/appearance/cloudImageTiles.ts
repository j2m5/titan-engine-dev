import {
  DataTexture,
  LinearSRGBColorSpace,
  NoColorSpace,
  RGBAFormat,
  SRGBColorSpace,
  Texture,
  UnsignedByteType
} from 'three'
import type { CloudInputColorSpace } from '../cloudPatternMath'

export interface CloudImageTile {
  bytes: Uint8Array | Uint8ClampedArray
  offset: number
  rowStride: number
}

export function cloudImageSize(texture: Texture) {
  const image = texture.image as ImageBitmap | HTMLImageElement | DataTexture['image']
  const bitmap = typeof ImageBitmap !== 'undefined' && image instanceof ImageBitmap
  const html = typeof HTMLImageElement !== 'undefined' && image instanceof HTMLImageElement
  const width = html ? image.naturalWidth : image?.width,
    height = html ? image.naturalHeight : image?.height
  if (!Number.isInteger(width) || !Number.isInteger(height) || width <= 0 || height <= 0)
    throw new Error('Unsupported, closed or unloaded cloud resource image')
  return { image, bitmap, loaded: bitmap || (html && image.complete), width, height }
}

/** Reads canonical bottom-origin regions without ever staging the whole image.
 * DataTexture regions borrow the original bytes; Canvas regions own one native tile.
 */
export function createCloudImageTileReader(
  texture: Texture,
  measured?: (stage: 'allocation' | 'native', milliseconds: number) => void,
  transientRgbaBytes?: (bytes: number) => void
) {
  const space: CloudInputColorSpace | undefined =
    texture.colorSpace === SRGBColorSpace
      ? 'srgb'
      : texture.colorSpace === NoColorSpace || texture.colorSpace === LinearSRGBColorSpace
        ? 'linear'
        : undefined
  if (!space) throw new Error(`Unsupported cloud texture colorSpace: ${texture.colorSpace}`)
  const { image, bitmap, loaded, width, height } = cloudImageSize(texture)
  const data = texture instanceof DataTexture
  const sourceBytes = data ? (image as DataTexture['image']).data : undefined
  if (data) {
    if (
      texture.format !== RGBAFormat ||
      texture.type !== UnsignedByteType ||
      !(sourceBytes instanceof Uint8Array || sourceBytes instanceof Uint8ClampedArray) ||
      sourceBytes.length !== width * height * 4
    )
      throw new Error('Unsupported cloud DataTexture image; expected unsigned byte RGBA')
  } else if (!loaded) throw new Error('Unsupported or unloaded cloud resource image')
  const flip = bitmap ? false : texture.flipY
  const allocationStart = performance.now()
  const canvas = data ? undefined : document.createElement('canvas')
  if (canvas) {
    canvas.width = Math.min(1024, width)
    canvas.height = Math.min(16, height)
  }
  const canvasBytes = canvas ? canvas.width * canvas.height * 4 : 0
  transientRgbaBytes?.(canvasBytes)
  measured?.('allocation', performance.now() - allocationStart)
  const context = canvas?.getContext('2d', { colorSpace: 'srgb', willReadFrequently: true })
  if (!data && !context) throw new Error('Cloud resource image requires an sRGB Canvas 2D context')
  return {
    width,
    height,
    space,
    read(x: number, y: number, w: number, h: number): CloudImageTile {
      if (w > 1024 || h > 16) throw new Error('Cloud native tile exceeds bounded read size')
      if (data)
        return {
          bytes: sourceBytes as Uint8Array | Uint8ClampedArray,
          offset: ((flip ? height - 1 - y : y) * width + x) * 4,
          rowStride: (flip ? -width : width) * 4
        }
      try {
        const start = performance.now()
        context!.clearRect(0, 0, w, h)
        context!.drawImage(image as ImageBitmap | HTMLImageElement, x, flip ? height - y - h : y, w, h, 0, 0, w, h)
        const bytes = context!.getImageData(0, 0, w, h, { colorSpace: 'srgb' }).data
        // Includes the Canvas backing store and the one live getImageData tile.
        transientRgbaBytes?.(canvasBytes + bytes.byteLength)
        measured?.('native', performance.now() - start)
        return { bytes, offset: flip ? (h - 1) * w * 4 : 0, rowStride: (flip ? -w : w) * 4 }
      } catch (cause) {
        throw new Error(
          `Cloud resource image is unreadable: ${cause instanceof Error ? cause.message : String(cause)}`,
          { cause }
        )
      }
    },
    dispose() {
      if (canvas) {
        canvas.width = 0
        canvas.height = 0
      }
      transientRgbaBytes?.(0)
    }
  }
}
