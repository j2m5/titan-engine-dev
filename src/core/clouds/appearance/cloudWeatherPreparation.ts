import {
  ClampToEdgeWrapping,
  DataTexture,
  LinearFilter,
  LinearMipmapLinearFilter,
  NoColorSpace,
  RepeatWrapping,
  RGBAFormat,
  type Texture
} from 'three'
import type { EnabledCloudConfig, CloudPattern } from '../CloudConfig'
import { prepareCloudJitter } from '../cloudJitter'
import { assertCloudSourceSupport } from './cloudAppearance'
import { finalizeCloudColor, type CloudAppearanceTextures, type CloudTextureResolver } from './cloudAppearanceTextures'
import { readCloudImagePixelSteps, type CloudImagePixels } from './cloudImagePixels'
import { createCloudReduction } from './cloudPreparationSteps'
import { compileCloudByteCoverage } from './cloudByteCoverage'
import { cloudRegionWeight, splitCoverage, type CloudWeather } from './cloudWeather'
import type { CloudPreparationOptions } from './prepareCloudSourceAsync'

export type PreparedCloudSource = {
  config: EnabledCloudConfig
  textures: CloudAppearanceTextures
  weather: CloudWeather
  dispose(): void
}
type Group = { pattern: Extract<CloudPattern, { kind: 'mask' | 'appearance' }>; channels: number[] }
let revision = 0

// Identity follows the decoded samples, including the implicit scalar
// encoding. Object property order has no effect on a shared mask.
function coverageKey(pattern: Group['pattern']): string {
  const id = pattern.map.resourceId
  if (pattern.kind === 'mask' && pattern.encoding === 'rgb-cloud-map') return 'rgb:' + id
  const { channel, inputRange, exponent, invert, sampleSpace } = pattern.decode
  const range = pattern.kind === 'appearance' ? pattern.coverageRange : null
  return JSON.stringify([id, channel, inputRange, exponent, invert, sampleSpace, range])
}

export function cloudResourceIds(config: EnabledCloudConfig): number[] {
  const ids = new Set<number>()
  for (const { pattern, color } of config.layers) {
    if ('map' in pattern) ids.add(pattern.map.resourceId)
    if (color.kind === 'map') ids.add(color.map.resourceId)
  }
  return [...ids]
}

/** Collect every reference before yielding. Both entry points consume these same steps. */
export function* createWeatherSteps(
  config: EnabledCloudConfig,
  resolve: CloudTextureResolver,
  options?: CloudPreparationOptions
): Generator<void, PreparedCloudSource, void> {
  assertCloudSourceSupport(config)
  const normalized = structuredClone(config),
    layers = normalized.layers
  const sources = new Map<number, Texture>()
  for (const id of cloudResourceIds(config)) {
    const tex = resolve(id)
    if (!tex) throw new Error('Cloud texture resource ' + id + ' is unavailable')
    sources.set(id, tex)
  }
  const stamps = [...new Set(sources.values())].map((texture) => ({
    texture,
    image: texture.image,
    version: texture.version,
    sourceVersion: texture.source.version
  }))
  const check = () => {
    if (
      options?.signal?.aborted ||
      stamps.some(
        (s) =>
          s.image !== s.texture.image || s.version !== s.texture.version || s.sourceVersion !== s.texture.source.version
      )
    )
      throw new DOMException('Cloud preparation aborted', 'AbortError')
  }
  yield
  check()
  const pixels = new Map<Texture, CloudImagePixels>(),
    start = performance.now()
  for (const { texture } of stamps) {
    const reader = readCloudImagePixelSteps(texture, options?.measured)
    let step = reader.next()
    while (!step.done) {
      yield
      check()
      step = reader.next()
    }
    pixels.set(texture, step.value)
  }
  options?.measured?.('read', performance.now() - start)
  const groups = new Map<string, Group>()
  let width = 0,
    height = 0
  for (const [index, layer] of layers.entries()) {
    const p = layer.pattern
    if (p.kind === 'uniform') continue
    if (p.kind !== 'mask' && p.kind !== 'appearance') throw Error('Unsupported cloud pattern')
    const key = coverageKey(p)
    const group = groups.get(key) ?? { pattern: p, channels: [] as number[] }
    group.channels.push(index)
    groups.set(key, group)
    const texture = sources.get(p.map.resourceId)!,
      image = pixels.get(texture)!
    const rgb = p.kind === 'mask' && p.encoding === 'rgb-cloud-map'
    const ratio = rgb
      ? Math.min(1, 2048 / image.width, 1024 / image.height)
      : texture instanceof DataTexture
        ? 1
        : Math.min(1, 1024 / image.width)
    const w = Math.max(1, Math.floor(image.width * ratio))
    if (w > width) {
      width = w
      height = Math.max(1, rgb ? Math.floor(image.height * ratio) : Math.round((image.height * w) / image.width))
    }
    if (rgb)
      layer.pattern = {
        kind: 'mask',
        encoding: 'scalar',
        map: p.map,
        decode: { channel: 'r', inputRange: [0, 1], exponent: 1, invert: false, sampleSpace: 'linear' }
      }
  }
  const reduceStart = performance.now()
  let data: Uint8Array<ArrayBuffer> | undefined
  for (const { pattern, channels } of groups.values()) {
    const image = pixels.get(sources.get(pattern.map.resourceId)!)!
    const job = createCloudReduction(
      image.width,
      image.height,
      width,
      height,
      compileCloudByteCoverage(image.bytes, pattern, image.space),
      1
    )
    while (!job.step(512)) {
      yield
      check()
    }
    if (!data) data = job.output
    if (channels.length === 1 && channels[0] === 0) continue
    // Measure the front on the unsplit mask. Preserve that input while the
    // output is packed in place, including the neighbours across longitude 0.
    const bands = channels.some((k) => layers[k].form === 'band')
    const field = bands ? new Uint8Array(width * height) : null
    if (field)
      for (let y = 0; y < height; y++) {
        for (let x = 0; x < width; x++) field[y * width + x] = job.output[(y * width + x) * 4]
        yield
        check()
      }
    const weights = new Array<number>(channels.length),
      values: number[] = []
    const longitude = normalized.mapping.longitudeOffsetRadians
    const sx = new Float64Array(width),
      sz = new Float64Array(width)
    for (let i = 0; i < width; i++) {
      const a = ((i + 0.5) * Math.PI * 2) / width - longitude
      sx[i] = -Math.cos(a)
      sz[i] = Math.sin(a)
    }
    for (let j = 0; j < height; j++) {
      const lat = Math.PI * ((j + 0.5) / height - 0.5),
        cos = Math.cos(lat),
        y = Math.sin(lat)
      for (let i = 0; i < width; i++) {
        const offset = (j * width + i) * 4,
          c = job.output[offset]
        if (channels.length === 1) {
          data[offset + channels[0]] = c
          continue
        }
        if (!c) continue
        for (let k = 0; k < channels.length; k++)
          weights[k] = cloudRegionWeight(layers[channels[k]], sx[i] * cos, y, sz[i] * cos)
        if (field) {
          const dx = field[j * width + ((i + 1) % width)] - field[j * width + ((i + width - 1) % width)]
          const dy = field[Math.min(height - 1, j + 1) * width + i] - field[Math.max(0, j - 1) * width + i]
          const front = Math.min(1, (Math.abs(dx) + Math.abs(dy)) / 17)
          for (let k = 0; k < channels.length; k++) {
            const layer = layers[channels[k]]
            if (layer.form === 'cumulus') weights[k] *= front * front * 3.4
            if (layer.form === 'band') weights[k] *= 1.6 - 0.42 * front
          }
        }
        splitCoverage(c / 255, weights, values)
        for (let k = 0; k < channels.length; k++) data[offset + channels[k]] = Math.round(255 * values[k])
      }
      yield
      check()
    }
  }
  // Constant secondary layers share the same texture and lifetime as the
  // primary map, and remain independent of its transparent regions.
  for (const [channel, layer] of layers.entries()) {
    if (layer.pattern.kind !== 'uniform') continue
    const code = Math.round(layer.pattern.coverage * 255)
    for (let j = 0; j < height; j++) {
      for (let i = 0; i < width; i++) data![(j * width + i) * 4 + channel] = code
      yield
      check()
    }
  }
  options?.measured?.('reduce', performance.now() - reduceStart)
  if (options) {
    yield
    check()
    const jitter = prepareCloudJitter()
    while (!jitter.next().done) {
      yield
      check()
    }
  }
  const finish = performance.now()
  const mask = new DataTexture(data!, width, height, RGBAFormat)
  mask.colorSpace = NoColorSpace
  mask.flipY = false
  mask.wrapS = RepeatWrapping
  mask.wrapT = ClampToEdgeWrapping
  mask.generateMipmaps = true
  mask.minFilter = LinearMipmapLinearFilter
  mask.magFilter = LinearFilter
  mask.needsUpdate = true
  try {
    const choice = layers.find((l) => l.color.kind === 'map')?.color ?? layers[0].color
    const appearance = finalizeCloudColor(
      choice,
      choice.kind === 'map' ? sources.get(choice.map.resourceId) : undefined
    )
    let disposed = false
    const dispose = () => {
      if (disposed) return
      disposed = true
      mask.dispose()
      appearance.color?.dispose()
    }
    const weather = Object.freeze({ revision: ++revision, layerIds: Object.freeze(layers.map((l) => l.id)), mask })
    options?.measured?.('finalize', performance.now() - finish)
    return { config: normalized, weather, textures: { weather: mask, ...appearance, dispose }, dispose }
  } catch (error) {
    mask.dispose()
    throw error
  }
}
