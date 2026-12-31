import type { Buffer } from 'node:buffer'
import sharp from 'sharp'
import { boxDownsampleGreyscale } from './batchBodyRules'

/**
 * Вход → яркость [0..1] в целевом (даунсемпленном) разрешении. 2:1 проверяется
 * до ресемпла — источник должен быть честной эквиректангулярной картой.
 * Ресемпл (`boxDownsampleGreyscale`) — только если целевая ширина меньше
 * исходной (без апсемпла).
 */
export async function loadDownsampledGreyscale(
  inputPath: string,
  ceilingWidth: number
): Promise<{ width: number; height: number; luminance: Float64Array }> {
  const metadata = await sharp(inputPath, { limitInputPixels: false }).metadata()
  const sourceWidth = metadata.width
  const sourceHeight = metadata.height

  if (!sourceWidth || !sourceHeight) {
    throw new Error(`Не удалось прочитать размеры входа: ${inputPath}`)
  }
  if (sourceWidth !== 2 * sourceHeight) {
    throw new Error(`Вход должен быть 2:1 (ширина=2×высота), получено ${sourceWidth}×${sourceHeight}: ${inputPath}`)
  }

  const width = Math.min(sourceWidth, ceilingWidth)
  const height = width / 2

  const { data } = await sharp(inputPath, { limitInputPixels: false })
    .greyscale()
    .raw()
    .toBuffer({ resolveWithObject: true })

  const luminance =
    width < sourceWidth ? boxDownsampleGreyscale(data, sourceWidth, sourceHeight, width, height) : normalizeBytes(data)

  return { width, height, luminance }
}

/** Байты [0..255] → яркость [0..1], без ресемпла. */
function normalizeBytes(data: Buffer): Float64Array {
  const out = new Float64Array(data.length)
  for (let i = 0; i < out.length; i++) out[i] = data[i] / 255

  return out
}
