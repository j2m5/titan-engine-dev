import {
  ClampToEdgeWrapping,
  Color,
  DataTexture,
  LinearFilter,
  LinearMipmapLinearFilter,
  NoColorSpace,
  RedFormat,
  RepeatWrapping,
  RGBAFormat,
  SRGBColorSpace,
  Texture
} from 'three'
import {
  readCloudImagePixels,
  reduceCloudPixels,
  createCloudTextureView
} from '@/core/clouds/appearance/cloudImagePixels'
import type { CloudColor, CloudLayerConfig } from '@/core/clouds/CloudConfig'
import { compileCloudByteCoverage } from './cloudByteCoverage'

export type CloudTextureResolver = (resourceId: number) => Texture | undefined
export type CloudAppearanceTextures = {
  weather: DataTexture
  color: Texture | null
  constantColorLinear: readonly [number, number, number]
  colorStrength: number
  dispose(): void
}

export function createCloudDataTexture(
  bytes: Uint8Array,
  width: number,
  height: number,
  format: typeof RedFormat | typeof RGBAFormat = RedFormat
): DataTexture {
  const texture = new DataTexture(bytes, width, height, format)
  texture.colorSpace = NoColorSpace
  texture.wrapS = RepeatWrapping
  texture.wrapT = ClampToEdgeWrapping
  texture.minFilter = LinearMipmapLinearFilter
  texture.magFilter = LinearFilter
  texture.generateMipmaps = true
  texture.flipY = false
  texture.needsUpdate = true
  return texture
}

export function prepareCloudColor(
  choice: CloudColor,
  resolveTexture: CloudTextureResolver,
  validatedSource?: Texture
): Pick<CloudAppearanceTextures, 'color' | 'constantColorLinear' | 'colorStrength'> {
  const source = choice.kind === 'map' ? resolveTexture(choice.map.resourceId) : undefined
  if (choice.kind === 'map') {
    if (!source) throw new Error(`Cloud texture resource ${choice.map.resourceId} is unavailable`)
    if (source !== validatedSource) readCloudImagePixels(source)
  }
  return finalizeCloudColor(choice, source)
}

/** Caller must validate the borrowed image before constructing its independent sampler view. */
export function finalizeCloudColor(
  choice: CloudColor,
  source?: Texture
): Pick<CloudAppearanceTextures, 'color' | 'constantColorLinear' | 'colorStrength'> {
  const constant = new Color()
  let color: Texture | null = null
  if (choice.kind === 'map') {
    color = createCloudTextureView(source!)
    color.wrapS = RepeatWrapping
    color.wrapT = ClampToEdgeWrapping
    color.minFilter = LinearMipmapLinearFilter
    color.magFilter = LinearFilter
    color.generateMipmaps = true
    color.needsUpdate = true
  } else constant.setRGB(...choice.srgb, SRGBColorSpace)
  return {
    color,
    constantColorLinear: [constant.r, constant.g, constant.b],
    colorStrength: choice.kind === 'map' ? choice.strength : 1
  }
}

export function prepareCloudAppearanceTextures(
  layer: CloudLayerConfig,
  resolveTexture: CloudTextureResolver
): CloudAppearanceTextures {
  if (layer.pattern.kind !== 'appearance' && layer.pattern.kind !== 'mask') throw new Error('Unsupported cloud pattern')
  const pattern = layer.pattern
  if (pattern.kind === 'mask' && pattern.encoding === 'rgb-cloud-map')
    throw new Error('RGB cloud maps require RGB preparation')
  const resource = (id: number): Texture => {
    const texture = resolveTexture(id)
    if (!texture) throw new Error(`Cloud texture resource ${id} is unavailable`)
    return texture
  }
  let weather: DataTexture | undefined,
    color: Texture | null = null
  try {
    const original = resource(layer.pattern.map.resourceId)
    const { bytes, width: sw, height: sh, space } = readCloudImagePixels(original)
    const width = original instanceof DataTexture ? sw : Math.min(sw, 1024)
    const height = Math.max(1, Math.round((sh * width) / sw))
    const output = reduceCloudPixels(
      sw,
      sh,
      width,
      height,
      compileCloudByteCoverage(bytes, pattern, space),
      1
    )
    weather = createCloudDataTexture(output, width, height)
    const appearance = prepareCloudColor(layer.color, resolveTexture, original)
    color = appearance.color
    let disposed = false
    const ownedWeather = weather
    return {
      weather,
      ...appearance,
      dispose() {
        if (disposed) return
        disposed = true
        ownedWeather.dispose()
        color?.dispose()
      }
    }
  } catch (error) {
    weather?.dispose()
    color?.dispose()
    throw error
  }
}
