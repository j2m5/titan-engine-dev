import { DataTexture, Texture } from 'three'
import type { EnabledCloudConfig } from '../CloudConfig'
import { prepareCloudJitter } from '../cloudJitter'
import { assertCloudAppearanceSupport } from './cloudAppearance'
import { createCloudDataTexture, finalizeCloudColor } from './cloudAppearanceTextures'
import { createCloudImageTileReader } from './cloudImageTiles'
import { streamCloudCoverage } from './streamCloudCoverage'
import type { prepareCloudSource } from './prepareCloudSource'

export interface CloudPreparationOptions {
  signal?: AbortSignal
  /** Internal deterministic scheduling seam; runtime uses the browser frame scheduler. */
  yield?: () => Promise<void>
  budgetMs?: number
  measured?: (stage: 'slice' | 'allocation' | 'native' | 'read' | 'reduce' | 'finalize', milliseconds: number) => void
  /** Live transient RGBA bytes at native allocations, including Canvas storage.
   * Excludes borrowed source images and the final packed density output. */
  transientRgbaBytes?: (bytes: number) => void
}
const aborted = () => new DOMException('Cloud preparation aborted', 'AbortError')
function frameYield(signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    let frame = 0,
      timer: ReturnType<typeof setTimeout> | undefined
    const cancel = () => {
      cancelAnimationFrame(frame)
      clearTimeout(timer)
      signal?.removeEventListener('abort', cancel)
      reject(aborted())
    }
    if (signal?.aborted) {
      reject(aborted())
      return
    }
    signal?.addEventListener('abort', cancel, { once: true })
    frame = requestAnimationFrame(() => {
      timer = setTimeout(() => {
        signal?.removeEventListener('abort', cancel)
        resolve()
      }, 0)
    })
  })
}
/** Captures all borrowed references once. Only job-owned buffers and derivative textures are written. */
export async function prepareCloudSourceAsync(
  config: EnabledCloudConfig,
  resolveTexture: (id: number) => Texture | undefined,
  options: CloudPreparationOptions = {}
): Promise<ReturnType<typeof prepareCloudSource>> {
  assertCloudAppearanceSupport(config)
  const normalized = structuredClone(config),
    layer = normalized.layers[0],
    pattern = layer.pattern
  if (pattern.kind !== 'appearance' && pattern.kind !== 'mask') throw new Error('Unsupported cloud pattern')
  const resource = (id: number) => {
    const value = resolveTexture(id)
    if (!value) throw new Error(`Cloud texture resource ${id} is unavailable`)
    return value
  }
  const source = resource(pattern.map.resourceId)
  const colorSource =
    layer.color.kind === 'map'
      ? layer.color.map.resourceId === pattern.map.resourceId
        ? source
        : resource(layer.color.map.resourceId)
      : undefined
  const captures = [...new Set([source, ...(colorSource ? [colorSource] : [])])].map((texture) => ({
    texture,
    image: texture.image,
    version: texture.version,
    sourceVersion: texture.source.version
  }))
  const check = () => {
    if (options.signal?.aborted) throw aborted()
    if (
      captures.some(
        (c) =>
          c.texture.image !== c.image || c.texture.version !== c.version || c.texture.source.version !== c.sourceVersion
      )
    )
      throw aborted()
  }
  let resumed = 0,
    deadline = 0
  const yieldFrame = async () => {
    check()
    if (resumed) options.measured?.('slice', performance.now() - resumed)
    await (options.yield ? options.yield() : frameYield(options.signal))
    check()
    resumed = performance.now()
    deadline = resumed + (options.budgetMs ?? 4)
  }
  const budgetExpired = () => {
    check()
    return performance.now() >= deadline
  }
  await yieldFrame()
  const readStart = performance.now()
  const reader = createCloudImageTileReader(source, options.measured, options.transientRgbaBytes)
  const { width: sw, height: sh } = reader
  options.measured?.('read', performance.now() - readStart)
  const reduceStart = performance.now()
  const rgb = pattern.kind === 'mask' && pattern.encoding === 'rgb-cloud-map'
  const scale = rgb ? Math.min(1, 2048 / sw, 1024 / sh) : 1
  const width = rgb ? Math.max(1, Math.floor(sw * scale)) : source instanceof DataTexture ? sw : Math.min(sw, 1024)
  const height = rgb ? Math.max(1, Math.floor(sh * scale)) : Math.max(1, Math.round((sh * width) / sw))
  let output: Uint8Array
  try {
    const reduction = streamCloudCoverage(reader, width, height, pattern)
    let next = reduction.next()
    while (!next.done) {
      if (budgetExpired()) await yieldFrame()
      next = reduction.next()
    }
    output = next.value
  } finally {
    reader.dispose()
  }
  options.measured?.('reduce', performance.now() - reduceStart)
  if (colorSource && colorSource !== source) {
    const color = createCloudImageTileReader(colorSource, options.measured, options.transientRgbaBytes)
    try {
      for (let y = 0; y < color.height; y += 16)
        for (let x = 0; x < color.width; x += 1024) {
          color.read(x, y, Math.min(1024, color.width - x), Math.min(16, color.height - y))
          if (budgetExpired()) await yieldFrame()
        }
    } finally {
      color.dispose()
    }
  }
  if (budgetExpired()) await yieldFrame()
  const jitter = prepareCloudJitter()
  while (!jitter.next().done) {
    if (budgetExpired()) await yieldFrame()
  }
  check()
  const finalizeStart = performance.now()
  const weather = createCloudDataTexture(output, width, height)
  try {
    const appearance = finalizeCloudColor(layer.color, colorSource)
    if (rgb)
      layer.pattern = {
        kind: 'mask',
        encoding: 'scalar',
        map: pattern.map,
        decode: { channel: 'r', inputRange: [0, 1], exponent: 1, invert: false, sampleSpace: 'linear' }
      }
    let disposed = false
    const textures = {
      weather,
      ...appearance,
      dispose() {
        if (disposed) return
        disposed = true
        weather.dispose()
        appearance.color?.dispose()
      }
    }
    options.measured?.('finalize', performance.now() - finalizeStart)
    options.measured?.('slice', performance.now() - resumed)
    return { config: normalized, textures, dispose: () => textures.dispose() }
  } catch (error) {
    weather.dispose()
    throw error
  }
}
