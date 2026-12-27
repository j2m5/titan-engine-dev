import { Vector3 } from 'three'
import type { ImpostorBudget } from './impostorBudget'

const POLL_INTERVAL_MS = 4
const READ_TIMEOUT_MS = 30_000

/** При отправке и получении пикселя активными могут быть разные буферы. */
function withPackBuffer(gl: WebGL2RenderingContext, buffer: WebGLBuffer, action: () => void): void {
  const previous = gl.getParameter(gl.PIXEL_PACK_BUFFER_BINDING) as WebGLBuffer | null
  gl.bindBuffer(gl.PIXEL_PACK_BUFFER, buffer)
  try { action() }
  finally { gl.bindBuffer(gl.PIXEL_PACK_BUFFER, previous) }
}

function enqueuePixel(gl: WebGL2RenderingContext, bytes: number): void {
  const skipX = gl.getParameter(gl.PACK_SKIP_PIXELS), skipY = gl.getParameter(gl.PACK_SKIP_ROWS)
  gl.bufferData(gl.PIXEL_PACK_BUFFER, bytes, gl.STREAM_READ)
  try {
    if (skipX) gl.pixelStorei(gl.PACK_SKIP_PIXELS, 0)
    if (skipY) gl.pixelStorei(gl.PACK_SKIP_ROWS, 0)
    gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.FLOAT, 0)
  } finally {
    if (skipX) gl.pixelStorei(gl.PACK_SKIP_PIXELS, skipX)
    if (skipY) gl.pixelStorei(gl.PACK_SKIP_ROWS, skipY)
  }
}

/** Текущий framebuffer содержит итоговый тексель RGBA32F. Не держим его привязанным во время ожидания. */
export function readSurfacePixel(gl: WebGL2RenderingContext, budget: ImpostorBudget, signal: AbortSignal): Promise<Vector3> {
  return new Promise((resolve, reject) => {
    if (signal.aborted) throw new Error('Подготовка поверхности отменена')
    const pixel = new Float32Array(4)
    const deadline = performance.now() + READ_TIMEOUT_MS
    if (!budget.reserve(pixel, pixel.byteLength)) throw new Error('Бюджет средних карт исчерпан')
    let buffer: WebGLBuffer | null = null, fence: WebGLSync | null = null
    let timer: ReturnType<typeof setTimeout> | undefined
    const release = (): void => {
      clearTimeout(timer)
      signal.removeEventListener('abort', cancel)
      budget.release(pixel)
      if (gl.isContextLost()) return
      if (fence) gl.deleteSync(fence)
      if (buffer) gl.deleteBuffer(buffer)
    }
    const cancel = (): void => {
      release()
      reject(new Error('Подготовка поверхности отменена'))
    }
    const poll = (): void => {
      try {
        if (!buffer || !fence || gl.isContextLost()) throw new Error('Контекст WebGL потерян')
        const status = gl.clientWaitSync(fence, 0, 0)
        if (status === gl.TIMEOUT_EXPIRED) {
          // После паузы вкладки сначала проверяем сигнал. Готовый пиксель по таймауту не отбрасываем.
          if (performance.now() >= deadline) throw new Error('Истекло время ожидания среднего цвета карты')
          timer = setTimeout(poll, POLL_INTERVAL_MS)
          return
        }
        if (status === gl.WAIT_FAILED) throw new Error('Не удалось дождаться результата чтения карты')
        withPackBuffer(gl, buffer, () => gl.getBufferSubData(gl.PIXEL_PACK_BUFFER, 0, pixel))
        if (pixel[3] <= 0 || pixel.some(n => !Number.isFinite(n))) throw new Error('Не удалось прочитать среднее карты')
        resolve(new Vector3(pixel[0], pixel[1], pixel[2]))
      } catch (error) {
        reject(error)
      }
      release()
    }
    try {
      buffer = gl.createBuffer()
      if (!buffer) throw new Error('Не удалось создать буфер чтения карты')
      withPackBuffer(gl, buffer, () => enqueuePixel(gl, pixel.byteLength))
      budget.commit(pixel)
      fence = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0)
      if (!fence) throw new Error('Не удалось создать объект синхронизации WebGL')
      gl.flush()
      signal.addEventListener('abort', cancel)
      timer = setTimeout(poll, POLL_INTERVAL_MS)
    } catch (error) {
      release()
      reject(error)
    }
  })
}
