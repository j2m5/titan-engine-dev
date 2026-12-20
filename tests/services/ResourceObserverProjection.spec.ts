import { afterEach, describe, expect, it, vi } from 'vitest'
import { Scene, Texture } from 'three'
import { ResourceObserver } from '@/core/services/ResourceObserver'
import type { SceneObserver } from '@/core/services/SceneObserver'
import type { TextureProvider } from '@/core/textures/TextureProvider'
import type { LoadingProgressReporter } from '@/core/ports/LoadingProgressReporter'
import type { NotificationSink } from '@/core/ports/NotificationSink'
import { TextureBudget } from '@/core/streaming/TextureBudget'
import { resourceStorage } from '@/core/services/ResourceStorage'
import { Scenarios } from '@/config/scenarios'
import { distanceForApparentSize } from '@/core/helpers/apparentSize'
import { toThreeJSUnits } from '@/core/helpers/scaling'
import { observedActor, observedRecord } from './observedActor'

function fixture(name = 'Jupiter', pixels = 3.6, height = 2160) {
  const projection = { fovDegrees: 50, viewportHeight: height }
  const actor = observedActor(name)
  const radius = toThreeJSUnits(actor.physicalObject!.getAttribute('radius', 0))
  const record = observedRecord(name, distanceForApparentSize(2 * radius, pixels, 50, height))
  const data = new Map([[record.actorId, record]])
  let recompute!: () => Promise<void>
  const sceneObserver = {
    data,
    subscribe: (_: string, handler: () => Promise<void>) => {
      recompute = handler
    }
  }
  const load = vi.fn(async () => {
    const texture = new Texture()
    texture.image = { width: 64, height: 32 }
    return { ok: true as const, texture }
  })
  const observer = new ResourceObserver(
    sceneObserver as unknown as SceneObserver,
    { load } as unknown as TextureProvider,
    { setAsset: vi.fn(), setProgress: vi.fn(), setTotal: vi.fn() } as unknown as LoadingProgressReporter,
    { dispatch: vi.fn() } as unknown as NotificationSink,
    new Scene(),
    new TextureBudget(1024 ** 3),
    () => projection
  )
  observer.scenario = Scenarios.find((scenario) => scenario.rootId === 1)!
  return { projection, load, recompute: () => recompute() }
}

afterEach(() => resourceStorage.deleteAllTextures())

describe('ResourceObserver: live physical projection cutoff', () => {
  it.each(['Jupiter', 'Neptune', 'Mars'])(
    'requests uncached %s before the 3.83px full-disc switch at 4K',
    async (name) => {
      const { load, recompute } = fixture(name)
      await recompute()
      expect(load).toHaveBeenCalledWith(
        expect.objectContaining({ name: expect.stringMatching(new RegExp(`planets/${name.toLowerCase()}/`)) }),
        expect.any(AbortSignal)
      )
    }
  )

  it('recomputes demand after physical drawing buffer resize without camera movement', async () => {
    const { projection, load, recompute } = fixture('Jupiter', 1.8, 1080)
    await recompute()
    expect(load).not.toHaveBeenCalled()
    projection.viewportHeight = 2160
    await recompute()
    expect(load).toHaveBeenCalled()
  })

  it('recomputes demand after camera FOV zoom without distance changes', async () => {
    const { projection, load, recompute } = fixture('Jupiter', 2.2)
    await recompute()
    expect(load).not.toHaveBeenCalled()
    projection.fovDegrees = 30
    await recompute()
    expect(load).toHaveBeenCalled()
  })

  it.each([1080, 2160, 4320])('still excludes a 1px body at physical height %s', async (height) => {
    const { load, recompute } = fixture('Jupiter', 1, height)
    await recompute()
    expect(load).not.toHaveBeenCalled()
  })

  it.each([1080, 2160])('keeps the physical cutoff between 3.49 and 3.51px at height %s', async (height) => {
    const below = fixture('Jupiter', 3.49, height)
    await below.recompute()
    expect(below.load).not.toHaveBeenCalled()
    const above = fixture('Jupiter', 3.51, height)
    await above.recompute()
    expect(above.load).toHaveBeenCalled()
  })
})
