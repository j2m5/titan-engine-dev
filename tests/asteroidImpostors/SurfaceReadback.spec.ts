import { DataTexture, Texture, Vector3, type WebGLRenderer } from 'three'
import { AsteroidSurfaceAverages } from '@/core/renderables/DetailedRingStreamingSystem/impostors/AsteroidSurfaceAverages'
import { ImpostorBudget } from '@/core/renderables/DetailedRingStreamingSystem/impostors/impostorBudget'

function setup(bytes = 1024) {
  let lost = false
  const gl = {
    TIMEOUT_EXPIRED: 1, WAIT_FAILED: 2, CONDITION_SATISFIED: 3, ALREADY_SIGNALED: 4,
    isContextLost: () => lost, getExtension: () => ({}), getParameter: () => null,
    createBuffer: vi.fn(() => ({})), bindBuffer: vi.fn(), bufferData: vi.fn(), readPixels: vi.fn(),
    fenceSync: vi.fn((): object | null => ({})), flush: vi.fn(), clientWaitSync: vi.fn(() => 3),
    getBufferSubData: vi.fn((_target: number, _offset: number, pixel: Float32Array) => pixel.set([.25, .5, .75, 1])),
    deleteSync: vi.fn(), deleteBuffer: vi.fn()
  }
  const renderer = {
    getContext: () => gl, autoClear: true, getRenderTarget: () => null, getActiveCubeFace: () => 0,
    getActiveMipmapLevel: () => 0, initTexture: vi.fn(), setRenderTarget: vi.fn(), render: vi.fn()
  } as unknown as WebGLRenderer
  const budget = new ImpostorBudget(bytes)
  const averages = new AsteroidSurfaceAverages(renderer, budget)
  const diffuse = new Texture({ width: 16, height: 16 }), arm = new Texture({ width: 8, height: 8 })
  const data = new DataTexture(new Uint8Array([0, 0, 0, 255]), 1, 1)
  return { averages, gl, budget, renderer, diffuse, arm, data, lose: () => { lost = true } }
}

describe('чтение средних цветов через WebGL2', () => {
  beforeEach(() => { vi.useFakeTimers() })
  afterEach(() => { vi.useRealTimers() })

  it('ставит обе карты в очередь один раз и читает их только после сигнала GPU', async () => {
    const { averages, diffuse, arm, gl, budget } = setup()
    gl.clientWaitSync.mockReturnValueOnce(gl.TIMEOUT_EXPIRED)
    const a = averages.prepare(diffuse, arm), b = averages.prepare(diffuse, arm)
    expect(gl.readPixels.mock.calls.map(args => args[6])).toEqual([0, 0])
    expect(gl.getBufferSubData).not.toHaveBeenCalled()
    const active = budget.snapshot().allocatedBytes
    await vi.runAllTimersAsync()
    expect(gl.clientWaitSync).toHaveBeenCalledTimes(3)
    expect(gl.getBufferSubData).toHaveBeenCalledTimes(2)
    expect(gl.deleteBuffer).toHaveBeenCalledTimes(2)
    expect(gl.deleteSync).toHaveBeenCalledTimes(2)
    expect((await a).diffuse).toEqual(new Vector3(.25, .5, .75))
    expect(await b).toEqual(await a)
    expect(active - budget.snapshot().allocatedBytes).toBeGreaterThanOrEqual(32)
    await averages.prepare(diffuse, arm)
    expect(gl.readPixels).toHaveBeenCalledTimes(2)
    averages.clear()
    expect(budget.snapshot()).toMatchObject({ allocatedBytes: 0, reservedBytes: 0 })
  })

  it('разделяет чтение одной линейной карты между обеими ролями', async () => {
    const { averages, diffuse, gl } = setup()
    const result = averages.prepare(diffuse, diffuse)
    await vi.runAllTimersAsync()
    const colors = await result
    expect(colors.diffuse).toEqual(colors.arm)
    expect(colors.diffuse).not.toBe(colors.arm)
    expect(gl.readPixels).toHaveBeenCalledTimes(1)
    averages.clear()
  })

  it('при ошибке старого чтения сохраняет новый запрос той же карты', async () => {
    const { averages, diffuse, data, gl } = setup()
    gl.clientWaitSync.mockReturnValueOnce(gl.WAIT_FAILED)
    const failed = expect(averages.prepare(diffuse, data)).rejects.toThrow()
    diffuse.needsUpdate = true
    const next = averages.prepare(diffuse, data)
    await vi.runAllTimersAsync()
    await failed
    expect((await next).diffuse.x).toBe(.25)
    await averages.prepare(diffuse, data)
    expect(gl.readPixels).toHaveBeenCalledTimes(2)
    expect(gl.deleteSync).toHaveBeenCalledTimes(2)
    averages.clear()
  })

  it('после отказа fenceSync освобождает буфер и разрешает повторное чтение', async () => {
    const { averages, diffuse, data, gl } = setup()
    gl.fenceSync.mockReturnValueOnce(null)
    await expect(averages.prepare(diffuse, data)).rejects.toThrow()
    expect(gl.deleteBuffer).toHaveBeenCalledTimes(1)
    const next = averages.prepare(diffuse, data)
    await vi.runAllTimersAsync()
    expect((await next).diffuse.y).toBe(.5)
    expect(gl.deleteBuffer).toHaveBeenCalledTimes(2)
    averages.clear()
  })

  it('после долгой паузы вкладки принимает уже готовый пиксель', async () => {
    const { averages, diffuse, data, gl } = setup()
    gl.clientWaitSync.mockReturnValue(gl.ALREADY_SIGNALED)
    const pending = averages.prepare(diffuse, data)
    const now = vi.spyOn(performance, 'now').mockReturnValue(performance.now() + 31_000)
    try {
      vi.runOnlyPendingTimers()
      expect((await pending).diffuse).toEqual(new Vector3(.25, .5, .75))
      expect(gl.getBufferSubData).toHaveBeenCalledOnce()
      expect(gl.deleteSync).toHaveBeenCalledOnce()
      expect(gl.deleteBuffer).toHaveBeenCalledOnce()
    } finally { now.mockRestore(); averages.clear() }
  })

  it('вечный TIMEOUT_EXPIRED не блокирует подготовку сцены и освобождает чтение', async () => {
    const { averages, diffuse, data, gl } = setup()
    gl.clientWaitSync.mockReturnValue(gl.TIMEOUT_EXPIRED)
    const result = vi.fn()
    const pending = averages.prepare(diffuse, data).catch(result)
    vi.advanceTimersByTime(31_000)
    await Promise.resolve()
    const timers = vi.getTimerCount()
    averages.clear()
    await pending
    expect(timers).toBe(0)
    expect(result).toHaveBeenCalledWith(expect.objectContaining({ message: expect.stringContaining('ожидания') }))
    expect(gl.getBufferSubData).not.toHaveBeenCalled()
    expect(gl.deleteSync).toHaveBeenCalledTimes(1)
    expect(gl.deleteBuffer).toHaveBeenCalledTimes(1)
  })

  it.each([false, true])('clear немедленно отменяет чтение и освобождает бюджет, lost=%s', async lost => {
    const { averages, diffuse, arm, gl, budget, lose } = setup()
    const cancelled = expect(averages.prepare(diffuse, arm)).rejects.toThrow('отменена')
    if (lost) lose()
    averages.clear()
    expect(budget.snapshot()).toMatchObject({ allocatedBytes: 0, reservedBytes: 0 })
    expect(vi.getTimerCount()).toBe(0)
    await cancelled
    expect(gl.clientWaitSync).not.toHaveBeenCalled()
    expect(gl.getBufferSubData).not.toHaveBeenCalled()
    expect(gl.deleteSync).toHaveBeenCalledTimes(lost ? 0 : 2)
    expect(gl.deleteBuffer).toHaveBeenCalledTimes(lost ? 0 : 2)
  })

  it('сбрасывает состояние рендера после исключения и не кэширует пустой ответ GPU', async () => {
    const { averages, diffuse, data, renderer, gl, budget } = setup()
    vi.mocked(renderer.render).mockImplementationOnce(() => { throw new Error('render failed') })
    await expect(averages.prepare(diffuse, data)).rejects.toThrow('render failed')
    expect(renderer.autoClear).toBe(true)
    expect(renderer.setRenderTarget).toHaveBeenLastCalledWith(null, 0, 0)
    gl.getBufferSubData.mockImplementationOnce(() => {})
    const empty = expect(averages.prepare(diffuse, data)).rejects.toThrow('Не удалось прочитать')
    await vi.runAllTimersAsync()
    await empty
    const next = averages.prepare(diffuse, data)
    await vi.runAllTimersAsync()
    expect((await next).diffuse.z).toBe(.75)
    averages.clear()
    expect(budget.snapshot()).toMatchObject({ allocatedBytes: 0, reservedBytes: 0 })
  })

  it('резерв второй карты учитывает незавершённое чтение первой', async () => {
    // Полноэкранный треугольник, 1×1 RGBA32F и один буфер чтения.
    const { averages, diffuse, arm, gl, budget } = setup(36 + 16 + 16)
    await expect(averages.prepare(diffuse, arm)).rejects.toThrow('Бюджет')
    expect(gl.readPixels).toHaveBeenCalledTimes(1)
    await vi.runAllTimersAsync()
    const retried = averages.prepare(diffuse, arm)
    await vi.runAllTimersAsync()
    expect((await retried).arm.x).toBe(.25)
    expect(gl.readPixels).toHaveBeenCalledTimes(2)
    expect(budget.snapshot().peakBytes).toBeLessThanOrEqual(budget.limitBytes)
    averages.clear()
  })

  it('не запускает чтение без резерва GPU', async () => {
    const { averages, diffuse, data, gl, budget } = setup(1)
    await expect(averages.prepare(diffuse, data)).rejects.toThrow('Бюджет')
    expect(gl.readPixels).not.toHaveBeenCalled()
    expect(budget.snapshot()).toMatchObject({ allocatedBytes: 0, reservedBytes: 0 })
  })
})
