import { observedActor, observedRecord as record } from './observedActor'
import { describe, it, expect, vi, afterEach } from 'vitest'
import { Scene, Texture } from 'three'
import { ResourceObserver } from '@/core/services/ResourceObserver'
import { TextureBudget, textureBytes } from '@/core/streaming/TextureBudget'
import { resourceStorage } from '@/core/services/ResourceStorage'
import { CLIFF_MATERIAL_PATHS, STEEP_DETAIL_PATHS } from '@/core/terrain/steepDetailPaths'
import { Scenarios } from '@/config/scenarios'
import type { SceneObserver, ObservableRecord } from '@/core/services/SceneObserver'
import type { TextureProvider } from '@/core/textures/TextureProvider'
import type { TextureRequest, LoadResult } from '@/core/textures/types'
import type { LoadingProgressReporter } from '@/core/ports/LoadingProgressReporter'
import type { NotificationSink } from '@/core/ports/NotificationSink'

/**
 * Steep-набор зон материала (задача 4 «Material Zones»): у терраформного тела
 * с height-ресурсом и родным detailDiffuse ≠ STEEP_DETAIL_PATHS.diffuse
 * `collectCandidates` обязан добавить в кандидатов ТРИ синтетических пути
 * (STEEP_DETAIL_PATHS) с рангами 2.31/2.32/2.33 — тот же поток, что и
 * у соседних `ResourceObserver*.spec.ts`: реальная БД, честный проход через
 * `closestChange`, без прямых вызовов приватных методов.
 *
 * Энцелад (ice-архетип) — тело с честным родным detail-набором, отличным от
 * steep. Луна (rocky-архетип) стримит грунт и отдельный скальный набор
 * без дублирования запросов. Сатурн — легаси-гигант без
 * height-ресурса вовсе, steep-набору неоткуда взяться.
 */

const SOLAR_SYSTEM = Scenarios.find((s) => s.rootId === 1)!
const SIZE_8K: number = textureBytes(8192, 4096)

function makeObserver(
  budgetBytes: number,
  load: TextureProvider['load']
): {
  observer: ResourceObserver
  handlers: Record<string, (event: ObservableRecord) => Promise<void>>
  data: Map<number, ObservableRecord>
} {
  const handlers: Record<string, (event: ObservableRecord) => Promise<void>> = {}
  const data: Map<number, ObservableRecord> = new Map()

  const sceneObserver = {
    subscribe: vi.fn((event: string, handler: (e: ObservableRecord) => Promise<void>): void => {
      handlers[event] = handler
    }),
    data
  } as unknown as SceneObserver

  const textures = { load } as unknown as TextureProvider

  const observer = new ResourceObserver(
    sceneObserver,
    textures,
    { setAsset: vi.fn(), setProgress: vi.fn(), setTotal: vi.fn() } as unknown as LoadingProgressReporter,
    { dispatch: vi.fn() } as unknown as NotificationSink,
    new Scene(),
    new TextureBudget(budgetBytes)
  )

  return { observer, handlers, data }
}

describe('ResourceObserver: steep-набор зон материала в кандидатах', () => {
  it.each(['Moon', 'Venus', 'Earth'])(
    '%s streams the matching talus pair instead of the old secondary grain',
    async (name) => {
      const load = vi.fn((request: TextureRequest): Promise<LoadResult> => {
        const texture = new Texture()
        texture.image = { width: 2048, height: 2048 }
        texture.name = request.name
        return Promise.resolve({ ok: true as const, texture })
      })
      const { observer, handlers, data } = makeObserver(SIZE_8K * 16, load)
      observer.scenario = SOLAR_SYSTEM
      data.set(observedActor(name).getAttribute('id')!, record(name, 10))
      await handlers['ClosestChange'](record(name, 10))
      const paths = load.mock.calls.map(([request]) => request.name)
      expect(paths.filter((path) => path === 'terrain/rocky_trail_diff.webp')).toHaveLength(1)
      expect(paths.filter((path) => path === 'terrain/rocky_trail_nor.webp')).toHaveLength(1)
      expect(paths).not.toContain('terrain/moon_01_nor.webp')
    }
  )
  it('Mars streams the shared talus color and grain normal once, alongside sand and cliffs', async () => {
    const load = vi.fn((request: TextureRequest): Promise<LoadResult> => {
      const texture = new Texture()
      texture.image = { width: 2048, height: 2048 }
      texture.name = request.name
      return Promise.resolve({ ok: true as const, texture })
    })
    const { observer, handlers, data } = makeObserver(SIZE_8K * 16, load)
    observer.scenario = SOLAR_SYSTEM
    data.set(observedActor('Mars').getAttribute('id')!, record('Mars', 10))
    await handlers['ClosestChange'](record('Mars', 10))
    const paths = load.mock.calls.map(([request]) => request.name)
    expect(paths.filter((p) => p === 'terrain/rocky_trail_diff.webp')).toHaveLength(1)
    expect(paths.filter((p) => p === 'terrain/rocky_trail_nor.webp')).toHaveLength(1)
    expect(paths).toContain('terrain/sand_diff.webp')
    expect(paths).toContain(STEEP_DETAIL_PATHS.diffuse)
  })

  afterEach(() => {
    resourceStorage.deleteAllTextures()
  })

  it('reuses lunar cliff maps as ground on Io and streams the separate jointed outcrop', async () => {
    const load = vi.fn(async (request: TextureRequest): Promise<LoadResult> => {
      const texture = new Texture()
      texture.name = request.name
      texture.image = { width: 2048, height: 2048 }
      return { ok: true, texture }
    })
    const { observer, handlers, data } = makeObserver(SIZE_8K * 16, load)
    observer.scenario = SOLAR_SYSTEM
    for (const name of ['Moon', 'Io']) {
      data.set(observedActor(name).getAttribute('id')!, record(name, 10))
      await handlers.ClosestChange(record(name, 10))
    }
    const loaded = load.mock.calls.map(([request]) => request.name)
    for (const paths of [CLIFF_MATERIAL_PATHS.fractured, CLIFF_MATERIAL_PATHS.jointed]) {
      for (const path of Object.values(paths)) expect(loaded.filter(name => name === path)).toHaveLength(1)
    }
    expect(loaded).not.toContain(STEEP_DETAIL_PATHS.diffuse)
  })

  it('Энцелад (ice-архетип, честный height) — получает все три steep-пути с рангами 2.31/2.32/2.33 ПОСЛЕ родного detail-набора', async () => {
    const order: string[] = []
    const load = vi.fn((request: TextureRequest): Promise<LoadResult> => {
      order.push(request.name)
      const texture = new Texture()
      texture.image = { width: 2048, height: 1024 }
      texture.name = request.name
      return Promise.resolve({ ok: true as const, texture })
    })

    const { observer, handlers, data } = makeObserver(SIZE_8K * 16, load)
    observer.scenario = SOLAR_SYSTEM

    data.set(observedActor('Enceladus').getAttribute('id')!, record('Enceladus', 10))
    await handlers['ClosestChange'](record('Enceladus', 10))

    // Родной ice-набор Энцелада запрошен как обычно.
    expect(order).toContain('planets/enceladus/enceladus_slope.webp')
    expect(order).toContain('terrain/ice_diff.webp')
    expect(order).toContain('terrain/ice_nor.webp')
    expect(order).toContain('terrain/ice_arm.webp')
    expect(order).toContain('terrain/moon_01_nor.webp')

    // Три steep-пути запрошены тоже — дискриминация путей.
    expect(order).toContain(STEEP_DETAIL_PATHS.diffuse)
    expect(order).toContain(STEEP_DETAIL_PATHS.normal)
    expect(order).toContain(STEEP_DETAIL_PATHS.arm)

    // Дискриминация рангов: typeRank — единственное, что определяет порядок в
    // `decideStreaming.load` (ranked по typeRank asc). detailNormal2 (2.3) —
    // последний родной ранг Энцелада, steep-ранги (2.31/2.32/2.33) идут
    // строго ПОСЛЕ него, в порядке normal → arm → diffuse.
    const idxDetailNormal2 = order.indexOf('terrain/moon_01_nor.webp')
    const idxSteepNormal = order.indexOf(STEEP_DETAIL_PATHS.normal)
    const idxSteepArm = order.indexOf(STEEP_DETAIL_PATHS.arm)
    const idxSteepDiffuse = order.indexOf(STEEP_DETAIL_PATHS.diffuse)

    expect(idxDetailNormal2).toBeGreaterThanOrEqual(0)
    expect(idxSteepNormal).toBeGreaterThan(idxDetailNormal2)
    expect(idxSteepArm).toBeGreaterThan(idxSteepNormal)
    expect(idxSteepDiffuse).toBeGreaterThan(idxSteepArm)
  })

  it('Луна — грунт и отдельный набор скал загружаются без дублей', async () => {
    const load = vi.fn((request: TextureRequest): Promise<LoadResult> => {
      const texture = new Texture()
      texture.image = { width: 2048, height: 1024 }
      texture.name = request.name
      return Promise.resolve({ ok: true as const, texture })
    })

    const { observer, handlers, data } = makeObserver(SIZE_8K * 16, load)
    observer.scenario = SOLAR_SYSTEM

    data.set(observedActor('Moon').getAttribute('id')!, record('Moon', 10))
    await handlers['ClosestChange'](record('Moon', 10))

    const cliffs = CLIFF_MATERIAL_PATHS.fractured
    // Диффуз+slope+3 detail грунта (вторичная нормаль общая с основной) и 3 карты скал.
    expect(load).toHaveBeenCalledTimes(8)
    expect(load).toHaveBeenCalledWith(
      expect.objectContaining({ name: 'planets/moon/moon.jpg' }),
      expect.any(AbortSignal)
    )
    expect(load).toHaveBeenCalledWith(
      expect.objectContaining({ name: 'planets/moon/moon_slope.webp' }),
      expect.any(AbortSignal)
    )
    expect(load).toHaveBeenCalledWith(
      expect.objectContaining({ name: 'terrain/rocky_trail_diff.webp' }),
      expect.any(AbortSignal)
    )
    expect(load).toHaveBeenCalledWith(
      expect.objectContaining({ name: cliffs.diffuse }),
      expect.any(AbortSignal)
    )
    expect(load).toHaveBeenCalledWith(
      expect.objectContaining({ name: cliffs.normal }),
      expect.any(AbortSignal)
    )
    expect(load).toHaveBeenCalledWith(
      expect.objectContaining({ name: cliffs.arm }),
      expect.any(AbortSignal)
    )

    // Каждый путь запрошен ровно один раз — гейт не задвоил родной steep-набор.
    for (const path of Object.values(cliffs)) expect(resourceStorage.textures.where('name', path).count()).toBe(1)
    expect(load.mock.calls.map(([request]) => request.name)).not.toContain(STEEP_DETAIL_PATHS.diffuse)
  })

  it('Сатурн (легаси-гигант, без height-ресурса) — steep-путей нет вовсе', async () => {
    const load = vi.fn((request: TextureRequest): Promise<LoadResult> => {
      const texture = new Texture()
      texture.image = { width: 2048, height: 1024 }
      texture.name = request.name
      return Promise.resolve({ ok: true as const, texture })
    })

    const { observer, handlers, data } = makeObserver(SIZE_8K * 16, load)
    observer.scenario = SOLAR_SYSTEM

    data.set(observedActor('Saturn').getAttribute('id')!, record('Saturn', 300))
    await handlers['ClosestChange'](record('Saturn', 300))

    // Только диффуз планеты — легаси-тело, ни height, ни steep-набора.
    expect(load).toHaveBeenCalledTimes(1)
    expect(load).toHaveBeenCalledWith(
      expect.objectContaining({ name: 'planets/saturn/saturn.jpg' }),
      expect.any(AbortSignal)
    )
    expect(load).not.toHaveBeenCalledWith(
      expect.objectContaining({ name: STEEP_DETAIL_PATHS.diffuse }),
      expect.any(AbortSignal)
    )
    expect(load).not.toHaveBeenCalledWith(
      expect.objectContaining({ name: STEEP_DETAIL_PATHS.normal }),
      expect.any(AbortSignal)
    )
    expect(load).not.toHaveBeenCalledWith(
      expect.objectContaining({ name: STEEP_DETAIL_PATHS.arm }),
      expect.any(AbortSignal)
    )
  })
})
