// npm run build:surface-previews — миниатюры всегда готовы к первому кадру сферы.
import sharp from 'sharp'
import { writeFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import { Color, RepeatWrapping, SRGBColorSpace } from 'three'
import { Resources } from '@storage/database/resources'
import { ActorResource } from '@storage/database/actorResource'
import { RenderingObjects } from '@storage/database/renderingObjects'
import { globalWaterLevelMeters } from '@/core/terrain/waterLevel'
import { sceneCloudPresets } from '@/config/clouds'
import type { MaskPreview, SurfacePreview } from '@/core/textures/surfacePreview'
import { encodeSurfacePreview } from './lib/encodeSurfacePreview'

// При усреднении линейной маски доля воды или облаков сохраняется.
// Встроенная маска нужна только до загрузки полного ресурса.
const masks: Record<string, MaskPreview> = {}
async function addMask(id: number, channel: MaskPreview['channel']) {
  const resource = Resources.find(row => row.id === id)
  if (!resource?.path) throw new Error('Missing map ' + id)
  const { path, wrapS } = resource
  if (Object.hasOwn(masks, path)) return
  const source = new URL('../storage/images/textures/' + path, import.meta.url)
  const pixels = await sharp(fileURLToPath(source), { ignoreIcc: true })
    .resize(64, 32, { fit: 'fill' }).extractChannel(channel).raw().toBuffer()
  if (pixels.length !== 64 * 32) throw new Error('Expected single channel for ' + path)
  masks[path] = { mask: pixels.toString('base64'), wrapS: wrapS === RepeatWrapping, channel }
}

for (const { actorId, data } of RenderingObjects) {
  if (data.proceduralSurface || globalWaterLevelMeters(data) === undefined) continue
  const links = ActorResource.filter(link => link.actorId === actorId)
  const maps = Resources.filter(res => links.some(link => link.resourceId === res.id))
  if (maps.some(res => res.resourceType === 'specular')) continue
  const slope = maps.find(res => res.resourceType === 'slope')
  if (slope) await addMask(slope.id, 'alpha')
}
for (const { far } of sceneCloudPresets.values()) {
  if (far?.form === 'cumulus' && far.pattern.encoding !== 'rgb-cloud-map' && far.pattern.decode.channel === 'r') {
    await addMask(far.pattern.map.resourceId, 'red')
  }
}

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
const previews: Record<string, SurfacePreview> = {}
for (const { path, wrapS } of entries) {
  const source = new URL('../storage/images/textures/' + path, import.meta.url)
  // Уменьшаем в линейном свете, сохраняем байты sRGB. Встроенные ICC-профили
  // при повторном применении на линейном пути обнуляли отдельные карты.
  const pixels = await sharp(fileURLToPath(source), { ignoreIcc: true })
    .pipelineColourspace('scrgb').resize(64, 32, { fit: 'fill' })
    .toColourspace('srgb').removeAlpha().raw().toBuffer()
  if (pixels.length !== 64 * 32 * 3) throw new Error('Expected RGB pixels for ' + path)
  if (Math.max(...pixels) <= 1) throw new Error('Empty surface preview for ' + path)
  previews[path] = { deflatedRgb: encodeSurfacePreview(pixels), wrapS: wrapS === RepeatWrapping, mean: meanColor(pixels) }
}
await writeFile(new URL('../src/core/textures/surfacePreviews.json', import.meta.url), JSON.stringify(previews, null, 2) + '\n')
await writeFile(new URL('../src/core/textures/surfaceMaskPreviews.json', import.meta.url), JSON.stringify(masks, null, 2) + '\n')
console.log(`Built ${entries.length} surface previews and ${Object.keys(masks).length} linear masks (64×32).`)
