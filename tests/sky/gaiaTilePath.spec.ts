import { afterEach, describe, expect, it, vi } from 'vitest'
import { fetchGaiaTile } from '@/core/sky/GaiaSky'
import { gaiaTilePath, gaiaTiles } from '@/core/sky/gaiaTiles'

describe('путь тайла Gaia: общий для рантайма и манифеста облака', () => {
  afterEach(() => {
    vi.useRealTimers()
    vi.unstubAllGlobals()
  })

  it('cancels the body on owner abort and removes the timeout', async () => {
    vi.useFakeTimers()
    const owner = new AbortController()
    let child!: AbortSignal
    const read = vi.fn(() => new Promise<never>(() => {}))
    vi.stubGlobal('fetch', async (_url: string, init: RequestInit) => {
      child = init.signal!
      return { ok: true, arrayBuffer: read }
    })
    const loading = fetchGaiaTile(gaiaTiles()[0], owner.signal)
    const result = expect(loading).rejects.toMatchObject({ name: 'AbortError' })
    await vi.advanceTimersByTimeAsync(10)
    expect(read).toHaveBeenCalledOnce()
    owner.abort()
    expect(child.aborted).toBe(true)
    await vi.advanceTimersByTimeAsync(0)
    expect(vi.getTimerCount()).toBe(0)
    await result
  })

  it('does not fetch an already cancelled request', async () => {
    const fetchMock = vi.fn()
    vi.stubGlobal('fetch', fetchMock)
    const owner = new AbortController()
    owner.abort()
    await expect(fetchGaiaTile(gaiaTiles()[0], owner.signal)).rejects.toMatchObject({ name: 'AbortError' })
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('путь — sky/gaia/<имя>.dat', () => {
    expect(gaiaTilePath({ name: 'pos-x-0-0-0' })).toBe('sky/gaia/pos-x-0-0-0.dat')
  })

  it('fetchGaiaTile запрашивает файл по gaiaTilePath', async () => {
    const tile = gaiaTiles()[0]
    const fetchMock = vi.fn(async (_url: string, _init?: RequestInit) => ({ ok: true, status: 200, arrayBuffer: async () => new ArrayBuffer(4) }))
    vi.stubGlobal('fetch', fetchMock)
    const controller = new AbortController()

    await fetchGaiaTile(tile, controller.signal)

    expect(fetchMock).toHaveBeenCalledTimes(1)
    expect(fetchMock.mock.calls[0][0].endsWith(`/${gaiaTilePath(tile)}`)).toBe(true)
    const request = fetchMock.mock.calls[0][1]?.signal
    expect(request?.aborted).toBe(false)
    controller.abort()
    expect(request?.aborted).toBe(false)
  })
})
