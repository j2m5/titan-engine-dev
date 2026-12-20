// npm run build:surface-previews — миниатюры всегда готовы к первому кадру сферы.
import sharp from 'sharp'
import { writeFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import { Color, RepeatWrapping, SRGBColorSpace } from 'three'
import { Resources } from '@storage/database/resources'

// Средний цвет видимого диска с учётом площади широтных поясов.
function meanColor(pixels: Uint8Array): string {
  const sum = new Color(0, 0, 0)
  const pixel = new Color()
  let area = 0
  for (let y = 0; y < 32; y++) {
    const weight = Math.sin((y + 0.5) * Math.PI / 32)
    for (let x = 0; x < 64; x++) {
      const i = (y * 64 + x) * 3
      pixel.setRGB(pixels[i] / 255, pixels[i + 1] / 255, pixels[i + 2] / 255, SRGBColorSpace)
      sum.add(pixel.multiplyScalar(weight))
      area += weight
    }
  }
  return '#' + sum.multiplyScalar(1 / area).getHexString()
}

const entries = Resources.filter(({ resourceType, lifecycle }) => resourceType === 'diffuse' && lifecycle === 'streamable')
const previews: Record<string, { rgb: string; wrapS: boolean; mean: string }> = {}
for (const { path, wrapS } of entries) {
  const source = new URL('../storage/images/textures/' + path, import.meta.url)
  // Уменьшаем в линейном свете, сохраняем байты sRGB. Встроенные ICC-профили
  // при повторном применении на линейном пути обнуляли отдельные карты.
  const pixels = await sharp(fileURLToPath(source), { ignoreIcc: true })
    .pipelineColourspace('scrgb').resize(64, 32, { fit: 'fill' })
    .toColourspace('srgb').removeAlpha().raw().toBuffer()
  if (pixels.length !== 64 * 32 * 3) throw new Error('Expected RGB pixels for ' + path)
  if (Math.max(...pixels) <= 1) throw new Error('Empty surface preview for ' + path)
  previews[path] = { rgb: pixels.toString('base64'), wrapS: wrapS === RepeatWrapping, mean: meanColor(pixels) }
}
await writeFile(new URL('../src/core/textures/surfacePreviews.json', import.meta.url), JSON.stringify(previews, null, 2) + '\n')
console.log(`Built ${entries.length} surface previews (64×32 sRGB).`)
