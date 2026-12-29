import { DefaultLoadingManager, type LoadingManager, type Texture } from 'three'
import { config } from '@/core/framework/config'
import { abortError, checkAborted, isAbortError } from '@/core/textures/cancellation'

export interface BitmapLoader {
  loadAsync(url: string, signal?: AbortSignal, options?: ImageBitmapOptions): Promise<ImageBitmap>
}

/** Only download failures qualify for fast retries. Decode and GPU upload can also throw TypeError. */
export class TransientTextureError extends Error {
  public readonly retryAfterMs: number

  public constructor(message: string, options?: ErrorOptions & { retryAfterMs?: number }) {
    super(message, options)
    this.retryAfterMs = options?.retryAfterMs ?? 0
  }
}

function downloadFailed(cause: unknown): never {
  if (isAbortError(cause)) throw cause
  throw new TransientTextureError(cause instanceof Error ? cause.message : String(cause), { cause })
}

function retryAfterMs(value: string | null): number {
  if (!value) return 0
  if (/^\d+$/.test(value)) {
    const ms = Number(value) * 1000
    return Number.isSafeInteger(ms) ? ms : 0
  }
  const until = Date.parse(value)
  return Number.isFinite(until) ? Math.max(0, until - Date.now()) : 0
}

/** Request-local transport: a shared Three loader's abort() cancels unrelated files. */
export class BitmapTransport implements BitmapLoader {
  public constructor(private readonly manager: LoadingManager = DefaultLoadingManager) {}

  public async loadAsync(url: string, signal?: AbortSignal, options?: ImageBitmapOptions): Promise<ImageBitmap> {
    checkAborted(signal)
    const resolved = this.manager.resolveURL(url)
    this.manager.itemStart(resolved)
    const controller = new AbortController()
    let interrupt!: (reason: Error) => void
    const interrupted = new Promise<never>((_resolve, reject) => {
      interrupt = (reason) => {
        controller.abort(reason)
        reject(controller.signal.reason)
      }
    })
    const onAbort = (): void => interrupt(abortError())
    signal?.addEventListener('abort', onAbort, { once: true })
    const timeoutMs = config('streaming.textureTimeoutMs')
    let downloading = true
    const timer = setTimeout(() => {
      const message = `Texture request timed out after ${timeoutMs} ms: ${resolved}`
      const error = downloading ? new TransientTextureError(message) : new Error(message)
      error.name = 'TimeoutError'
      interrupt(error)
    }, timeoutMs)
    try {
      if (signal?.aborted) onAbort()
      const blob = await Promise.race([this.fetchBlob(resolved, controller.signal), interrupted])
      downloading = false
      // createImageBitmap cannot be aborted: settle now and release any late result below.
      return await Promise.race([this.decode(blob, controller.signal, options), interrupted])
    } catch (cause) {
      // Body reads may reject with AbortError even when our deadline triggered the abort.
      const error = controller.signal.aborted ? controller.signal.reason : cause
      if (signal?.aborted || isAbortError(error)) throw abortError()
      this.manager.itemError(resolved)
      throw error
    } finally {
      clearTimeout(timer)
      signal?.removeEventListener('abort', onAbort)
      this.manager.itemEnd(resolved)
    }
  }

  private async fetchBlob(url: string, signal: AbortSignal): Promise<Blob> {
    checkAborted(signal)
    const response = await fetch(url, { signal, credentials: 'same-origin' }).catch(downloadFailed)
    checkAborted(signal)
    if (!response.ok) {
      const { status } = response
      const message = `Texture HTTP ${status}: ${url}`
      if (status === 408 || status === 429 || (status >= 500 && status < 600)) {
        throw new TransientTextureError(message, { retryAfterMs: retryAfterMs(response.headers.get('Retry-After')) })
      }
      throw new Error(message)
    }
    return response.blob().catch(downloadFailed)
  }

  private async decode(blob: Blob, signal: AbortSignal, options?: ImageBitmapOptions): Promise<ImageBitmap> {
    checkAborted(signal)
    const bitmap = await createImageBitmap(blob, options)
    if (signal.aborted) {
      bitmap.close()
      throw abortError()
    }
    return bitmap
  }
}

const gpuOnlyDisposals = new WeakSet<Texture>()

/** Retire Three's GPU allocation while retaining sources for context restoration. */
export function disposeTextureGpuAllocation(texture: Texture): void {
  gpuOnlyDisposals.add(texture)
  try {
    texture.dispose()
  } finally {
    gpuOnlyDisposals.delete(texture)
  }
}

/** Sources stay open for context restoration. Ordinary disposal is the final release. */
export function ownBitmaps(texture: Texture, bitmaps: readonly ImageBitmap[]): void {
  const release = (): void => {
    if (gpuOnlyDisposals.has(texture)) return
    texture.removeEventListener('dispose', release)
    for (const bitmap of new Set(bitmaps)) bitmap.close()
  }
  texture.addEventListener('dispose', release)
}
