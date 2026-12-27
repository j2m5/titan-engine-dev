import { afterEach, describe, it, expect, vi } from 'vitest'
import { Scene, Texture } from 'three'
import { ResourceObserver } from '@/core/services/ResourceObserver'
import { TextureBudget } from '@/core/streaming/TextureBudget'
import { Resource } from '@/core/models/Resource'
import { Actor } from '@/core/models/Actor'
import { ActorResource } from '@/core/models/ActorResource'
import { RenderingObject } from '@/core/models/RenderingObject'
import { AllowedCategories } from '@/core/models/types'
import { Scenarios } from '@/config/scenarios'
import { resourceStorage } from '@/core/services/ResourceStorage'
import { config } from '@/core/framework/config'
import type { SceneObserver } from '@/core/services/SceneObserver'
import type { TextureProvider } from '@/core/textures/TextureProvider'
import type { TextureRequest } from '@/core/textures/types'

function fixture() {
  const requested: string[] = []
  const progress = { setAsset: vi.fn(), setProgress: vi.fn(), setTotal: vi.fn() }
  const textures = {
    load: async (request: TextureRequest) => {
      requested.push(request.name)
      const texture = new Texture()
      texture.name = request.name
      return { ok: true, texture }
    }
  } as unknown as TextureProvider
  const observer = new ResourceObserver(
    { subscribe: vi.fn() } as unknown as SceneObserver,
    textures,
    progress,
    { dispatch: vi.fn() },
    new Scene(),
    new TextureBudget(1024 ** 3)
  )

  return { observer, requested, progress }
}

describe('ResourceObserver: резидентные берутся из lifecycle', () => {
  afterEach(() => {
    vi.restoreAllMocks()
    resourceStorage.deleteAllTextures()
  })

  it('для Солнечной системы с обоими профилями запрашивает все одиночные resident-текстуры', async () => {
    const { observer, requested } = fixture()
    observer.scenario = Scenarios[0]
    await observer.loadPrimaryTextures()

    // Эталон читается из данных В МОМЕНТ ПРОВЕРКИ, а не захардкожен списком —
    // тест обязан следить за флагом lifecycle, а не фиксировать текущий снимок
    // путей. Кубмапа исключена намеренно: ей нужен отдельный запрос формы из
    // шести граней (см. ниже), поэтому в поэлементное сравнение она не входит.
    // Карты высот также исключены: текстурный путь не может загрузить .raw
    const residentSinglePaths: string[] = Resource.all()
      .filter(
        (resource: Resource): boolean =>
          resource.getAttribute('lifecycle') === 'resident' &&
          resource.getAttribute('resourceType') !== 'cube' &&
          resource.getAttribute('resourceType') !== 'height'
      )
      .map((resource: Resource): string => resource.getAttribute('path', ''))
      .toArray()

    const cubeName = 'cubemaps-scene-main'
    const requestedSingles: string[] = requested.filter((name: string): boolean => name !== cubeName)

    // Точное соответствие в обе стороны, отсортированное (а не Set): ничего
    // резидентного не потеряно, ничего лишнего (стримируемого, дублирующего)
    // не запрошено. Sort ловит и повторный запрос одного и того же пути, где
    // сравнение множеств смолчало бы.
    expect(requestedSingles.slice().sort()).toEqual(residentSinglePaths.slice().sort())

    // Кубмапа собирается отдельным путём — шесть граней одним запросом под
    // собственным именем, проверяется по факту обращения, а не поэлементно.
    // Небу Gaia она не нужна — в этом режиме её не запрашивают вовсе
    if (config('background.source') === 'cubemap') expect(requested).toContain(cubeName)
    else expect(requested).not.toContain(cubeName)
  })

  it('пересчитывает набор карт и шаги загрузки при смене сценария в одной сессии', async () => {
    const { observer, requested, progress } = fixture()
    const paths = (set: string) => ['arm', 'diff', 'nor_gl'].map(channel => `asteroids/${set}_${channel}_2k.jpg`)
    const rock = paths('rock_boulder_dry')
    const ice = paths('rocks_ground_04')
    const both = [...rock, ...ice]
    const common = observer.resident.map(resource => resource.path).filter(path => !both.includes(path))
    for (const [id, details] of [[3, []], [2, rock], [13, both], [3, []]] as const) {
      observer.scenario = Scenarios.find(scenario => scenario.id === id)!
      await observer.loadPrimaryTextures()
      const expected = [...common, ...details]
      expect(requested.sort()).toEqual(expected.sort())
      expect(progress.setTotal).toHaveBeenLastCalledWith(expected.length)
      expect(progress.setProgress).toHaveBeenLastCalledWith(expected.length)
      requested.length = 0
      resourceStorage.deleteAllTextures()
    }
  })

  it.each([
    ['typo', 'rock_boulder_dry'],
    ['icy', 'rocks_ground_04']
  ])('для пояса без колец с профилем %s загружает только набор %s', async (profile, set) => {
    const { observer, requested } = fixture()
    observer.scenario = Scenarios.find(scenario => scenario.id === 3)!
    const belt = new Actor({ id: -1, categoryId: AllowedCategories.asteroidBelt })
    vi.spyOn(belt, 'renderingObject', 'get').mockReturnValue(new RenderingObject({ data: { profile } }))
    observer.map.set(-1, belt)
    await observer.loadPrimaryTextures()
    const details = requested.filter(path => path.startsWith('asteroids/'))
    expect(details).toHaveLength(3)
    expect(details.every(path => path.startsWith(`asteroids/${set}_`))).toBe(true)
  })

  it('сохраняет прямую связь карты с актором даже без колец и поясов', async () => {
    const { observer, requested } = fixture()
    observer.scenario = Scenarios.find(scenario => scenario.id === 3)!
    const path = 'asteroids/rocks_ground_04_diff_2k.jpg'
    const resourceId = observer.resident.find(resource => resource.path === path)!.id
    const links = new ActorResource().source()
    const otherId = observer.resident.find(resource => resource.path === 'asteroids/rock_boulder_dry_diff_2k.jpg')!.id
    vi.spyOn(ActorResource.prototype, 'source').mockReturnValue([
      ...links,
      { id: -1, actorId: 57, resourceId },
      { id: -2, actorId: 8, resourceId: otherId }
    ])
    await observer.loadPrimaryTextures()
    expect(requested.filter(name => name.startsWith('asteroids/'))).toEqual([path])
  })

  it('height-ресурсы не попадают в резидентный текстурный список', () => {
    const { observer: { resident } } = fixture()
    expect(resident.length).toBeGreaterThan(0)
    expect(resident.every((resource) => resource.resourceType !== 'height')).toBe(true)
  })
})
