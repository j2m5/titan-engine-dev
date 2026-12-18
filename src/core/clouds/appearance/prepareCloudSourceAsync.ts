import type { Texture } from 'three'
import type { EnabledCloudConfig } from '../CloudConfig'
import { createWeatherSteps, type PreparedCloudSource } from './cloudWeatherPreparation'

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
    // When the GPU stalls, keep delivering small CPU slices instead of
    // stretching every 4 ms of work across a whole slow render frame.
    const resume = () => {
      cancelAnimationFrame(frame)
      signal?.removeEventListener('abort', cancel)
      resolve()
    }
    timer = setTimeout(resume, 32)
    frame = requestAnimationFrame(() => {
      clearTimeout(timer)
      timer = setTimeout(resume, 0)
    })
  })
}
/** Captures all borrowed references once. Only job-owned buffers and derivative textures are written. */
export async function prepareCloudSourceAsync(
  config: EnabledCloudConfig,
  resolveTexture: (id: number) => Texture | undefined,
  options: CloudPreparationOptions = {}
): Promise<PreparedCloudSource> {
  if (options.signal?.aborted) throw aborted()
  const job = createWeatherSteps(config, resolveTexture, options)
  let resumed = 0,
    deadline = 0
  for (;;) {
    const next = job.next()
    if (next.done) {
      options.measured?.('slice', performance.now() - resumed)
      return next.value
    }
    if (performance.now() < deadline) continue
    if (resumed) options.measured?.('slice', performance.now() - resumed)
    try {
      await (options.yield ? options.yield() : frameYield(options.signal))
    } catch (error) {
      // Unwind any suspended tile reader, including aborts between frames.
      job.throw(error)
      throw error
    }
    resumed = performance.now()
    deadline = resumed + (options.budgetMs ?? 4)
  }
}
