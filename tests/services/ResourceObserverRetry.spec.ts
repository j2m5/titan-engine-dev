import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { Scene, type WebGLRenderer } from 'three'
import { Scenarios } from '@/config/scenarios'
import { ResourceObserver } from '@/core/services/ResourceObserver'
import { resourceStorage } from '@/core/services/ResourceStorage'
import type { SceneObserver } from '@/core/services/SceneObserver'
import { TextureBudget } from '@/core/streaming/TextureBudget'
import { TextureProvider } from '@/core/textures/TextureProvider'
import { observedRecord } from './observedActor'

const path = 'planets/saturn/saturn.jpg'
const solar = Scenarios.find(scenario => scenario.rootId === 1)!

// Saturn requests one streamed map. Exercise the real transport, ranking and storage.
function fixture() {
  const saturn = observedRecord('Saturn', 300)
  const data = new Map([[saturn.actorId, saturn]])
  let refresh!: () => Promise<void>
  const sceneObserver = {
    data,
    subscribe(_event: string, callback: () => Promise<void>) { refresh = callback }
  } as unknown as SceneObserver
  const renderer = { initTexture() {}, capabilities: { getMaxAnisotropy: () => 1 } } as unknown as WebGLRenderer
  const notifications: string[] = []
  const observer = new ResourceObserver(
    sceneObserver,
    new TextureProvider(renderer),
    { setAsset() {}, setProgress() {}, setTotal() {} },
    { dispatch: notification => notifications.push(notification.message) },
    new Scene(),
    new TextureBudget(1024 ** 3)
  )
  observer.scenario = solar
  const fetchImage = vi.fn<typeof fetch>(async () => new Response(new Blob()))
  vi.stubGlobal('fetch', fetchImage)
  vi.stubGlobal('createImageBitmap', vi.fn(async () => ({ width: 2, height: 2, close() {} })))
  const tick = async (ms = 0) => {
    await vi.advanceTimersByTimeAsync(ms)
    await refresh()
  }
  return { fetchImage, refresh, tick, observer, notifications, data, saturn }
}

describe('streamed texture recovery', () => {
  beforeEach(() => { vi.useFakeTimers() })
  afterEach(() => {
    resourceStorage.deleteAllTextures()
    vi.unstubAllGlobals()
    vi.useRealTimers()
  })

  it('recovers a wanted texture one second after a network failure without retrying on every frame', async () => {
    const { fetchImage, tick } = fixture()
    fetchImage.mockRejectedValueOnce(new TypeError('Failed to fetch'))
    await tick()
    await tick(999)
    expect(fetchImage).toHaveBeenCalledTimes(1)
    expect(resourceStorage.getTexture(path)).toBeUndefined()
    await tick(1)
    expect(resourceStorage.getTexture(path)).toBeDefined()
    await tick(30_000)
    expect(fetchImage).toHaveBeenCalledTimes(2)
  })

  it('backs off after two quick retries and reports a single outage once', async () => {
    const { fetchImage, tick, notifications } = fixture()
    for (const status of [503, 408, 429, 502]) {
      fetchImage.mockResolvedValueOnce(new Response(null, { status }))
    }
    await tick()
    for (const [retry, delay] of [1000, 3000, 30_000, 30_000].entries()) {
      await tick(delay - 1)
      expect(fetchImage).toHaveBeenCalledTimes(retry + 1)
      expect(resourceStorage.getTexture(path)).toBeUndefined()
      await tick(1)
      expect(fetchImage).toHaveBeenCalledTimes(retry + 2)
    }
    expect(resourceStorage.getTexture(path)).toBeDefined()
    expect(notifications).toHaveLength(1)
  })

  it('recovers a broken response body just like a connection failure', async () => {
    const { fetchImage, tick } = fixture()
    fetchImage.mockResolvedValueOnce(new Response(new ReadableStream({
      start(controller) { controller.error(new TypeError('Connection lost')) }
    })))
    await tick()
    await tick(1000)
    expect(resourceStorage.getTexture(path)).toBeDefined()
  })

  it.each(['missing file', 'bad image'] as const)('keeps the normal cooldown for a %s', async fault => {
    const { fetchImage, tick } = fixture()
    if (fault === 'missing file') {
      fetchImage.mockResolvedValueOnce(new Response(null, { status: 404 }))
    } else {
      vi.mocked(createImageBitmap).mockRejectedValueOnce(new TypeError('Invalid bitmap'))
    }
    await tick()
    await tick(29_999)
    expect(fetchImage).toHaveBeenCalledTimes(1)
    expect(resourceStorage.getTexture(path)).toBeUndefined()
    await tick(1)
    expect(resourceStorage.getTexture(path)).toBeDefined()
  })

  it.each(['lost demand', 'scenario change'] as const)('forgets pending retries after %s', async change => {
    const { fetchImage, tick, data, saturn, observer } = fixture()
    fetchImage.mockRejectedValueOnce(new TypeError('Failed to fetch'))
      .mockRejectedValueOnce(new TypeError('Failed to fetch'))
    await tick()
    if (change === 'lost demand') data.clear()
    else observer.scenario = null
    await tick(4000)
    expect(fetchImage).toHaveBeenCalledTimes(1)
    if (change === 'lost demand') data.set(saturn.actorId, saturn)
    else observer.scenario = solar
    await tick()
    expect(fetchImage).toHaveBeenCalledTimes(2)
    await tick(1000)
    expect(resourceStorage.getTexture(path)).toBeDefined()
  })

  it('starts fresh after a successful recovery and a later eviction', async () => {
    const { fetchImage, tick, observer, notifications, saturn } = fixture()
    for (let outage = 1; outage <= 2; outage++) {
      fetchImage.mockResolvedValueOnce(new Response(null, { status: 429 }))
      await tick()
      expect(resourceStorage.getTexture(path)).toBeUndefined()
      expect(notifications).toHaveLength(outage)
      await tick(1000)
      expect(resourceStorage.getTexture(path)).toBeDefined()
      observer.evictPath({ actorId: saturn.actorId, name: 'Saturn', path, typeRank: 0, actorPriority: 1 })
    }
  })

  it('keeps only one retry in flight and cancels it when the last owner disappears', async () => {
    const { fetchImage, refresh, tick, data, saturn, notifications } = fixture()
    fetchImage.mockRejectedValueOnce(new TypeError('Failed to fetch'))
      .mockImplementationOnce(() => new Promise<Response>(() => {}))
    await tick()
    await vi.advanceTimersByTimeAsync(1000)
    const pending = refresh()
    const signal = fetchImage.mock.calls[1][1]!.signal!
    expect(signal.aborted).toBe(false)
    await tick(5000)
    expect(fetchImage).toHaveBeenCalledTimes(2)
    data.clear()
    await tick()
    expect(signal.aborted).toBe(true)
    await pending
    expect(vi.getTimerCount()).toBe(0)
    expect(notifications).toHaveLength(1)
    data.set(saturn.actorId, saturn)
    await tick()
    expect(resourceStorage.getTexture(path)).toBeDefined()
  })

  it.each([
    [429, '12', 12_000],
    [503, 'Thu, 01 Jan 2026 00:01:00 GMT', 60_000],
    [503, '0', 1000],
    [429, 'invalid', 1000]
  ] as const)('respects HTTP %i with Retry-After %s without shortening the normal delay', async (status, header, delay) => {
    vi.setSystemTime(new Date('2026-01-01T00:00:00Z'))
    const { fetchImage, tick } = fixture()
    fetchImage.mockResolvedValueOnce(new Response(null, { status, headers: { 'Retry-After': header } }))
    await tick()
    await tick(delay - 1)
    expect(fetchImage).toHaveBeenCalledOnce()
    await tick(1)
    expect(resourceStorage.getTexture(path)).toBeDefined()
  })
})
