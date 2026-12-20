import { describe, it, expect, vi, beforeEach } from 'vitest'
import { CubeTexture, Scene } from 'three'
import { Application } from '@/Application'
import { resourceStorage } from '@/core/services/ResourceStorage'
import { Scenarios } from '@/config/scenarios'
import type { Engine } from '@/core/Engine'
import type { ResourceObserver } from '@/core/services/ResourceObserver'
import type { LeakDetector } from '@/core/lifecycle/LeakDetector'
import { CameraToObjectTransition } from '@/core/transitions/CameraToObjectTransition'

const leakDetector = { record: () => null } as unknown as LeakDetector
const heightFieldGate = { recompute: vi.fn(), dispose: vi.fn(), clearNodeCache: vi.fn() } as never

describe('Application.teardown', () => {
  beforeEach(() => {
    vi.restoreAllMocks()
  })

  it('готовит шейдер процедурных тел во время загрузки и отменяет запуск при смене сцены', async () => {
    const engine = { dispose: vi.fn(), initialize: vi.fn(), start: vi.fn() } as unknown as Engine
    const actors = new Map([[93, { id: 93 }]])
    const observer = {
      scenario: null, map: actors, loadPrimaryTextures: vi.fn(() => Promise.resolve())
    } as unknown as ResourceObserver
    const generator = { dispose: vi.fn(), prepare: vi.fn() }
    const app = new Application(engine, observer, new Scene(), leakDetector, heightFieldGate, generator as never)
    const pending = app.run(Scenarios[0])
    expect(generator.prepare).toHaveBeenCalledTimes(1)
    expect([...generator.prepare.mock.calls[0][0]]).toEqual([...actors.values()])
    expect(observer.loadPrimaryTextures).toHaveBeenCalledTimes(1)
    app.dispose()
    await pending
    expect(engine.initialize).not.toHaveBeenCalled()
    expect(generator.dispose).toHaveBeenCalledTimes(2)
  })

  it('разбирает граф до освобождения текстур', () => {
    const order: string[] = []
    const engine = { dispose: vi.fn(() => order.push('engine')), initialize: vi.fn(), start: vi.fn() } as unknown as Engine
    const observer = {} as unknown as ResourceObserver
    vi.spyOn(resourceStorage, 'deleteAllTextures').mockImplementation(() => {
      order.push('textures')
    })

    new Application(engine, observer, new Scene(), leakDetector, heightFieldGate).teardown()

    expect(order).toEqual(['engine', 'textures'])
  })

  it('отменяет идущий полёт к объекту: иначе анимация утащит камеру нового сценария', () => {
    const engine = { dispose: vi.fn(), initialize: vi.fn(), start: vi.fn() } as unknown as Engine
    vi.spyOn(resourceStorage, 'deleteAllTextures').mockImplementation(() => {})
    const cancel = vi.spyOn(CameraToObjectTransition, 'cancelActive')

    new Application(engine, {} as unknown as ResourceObserver, new Scene(), leakDetector, heightFieldGate).teardown()

    expect(cancel).toHaveBeenCalledTimes(1)
  })

  it('отпускает кэш коллизии камеры после разборки графа', () => {
    const order: string[] = []
    const engine = { dispose: vi.fn(() => order.push('engine')), initialize: vi.fn(), start: vi.fn() } as unknown as Engine
    const observer = {} as unknown as ResourceObserver
    vi.spyOn(resourceStorage, 'deleteAllTextures').mockImplementation(() => {})
    const cameraCollision = { clear: vi.fn(() => order.push('collision')) }

    new Application(engine, observer, new Scene(), leakDetector, heightFieldGate, undefined, undefined, undefined, cameraCollision).teardown()

    expect(order).toEqual(['engine', 'collision'])
  })

  it('отпускает кэш узлов карточки объекта после разборки графа', () => {
    const order: string[] = []
    const engine = { dispose: vi.fn(() => order.push('engine')), initialize: vi.fn(), start: vi.fn() } as unknown as Engine
    const observer = {} as unknown as ResourceObserver
    vi.spyOn(resourceStorage, 'deleteAllTextures').mockImplementation(() => {})
    const bodyInfo = { clear: vi.fn(() => order.push('bodyInfo')) }

    new Application(
      engine,
      observer,
      new Scene(),
      leakDetector,
      heightFieldGate,
      undefined,
      undefined,
      undefined,
      undefined,
      bodyInfo
    ).teardown()

    expect(order).toEqual(['engine', 'bodyInfo'])
  })

  it('сбрасывает кеш узлов гейта карт высот', () => {
    const engine = { dispose: vi.fn(), initialize: vi.fn(), start: vi.fn() } as unknown as Engine
    const observer = {} as unknown as ResourceObserver
    vi.spyOn(resourceStorage, 'deleteAllTextures').mockImplementation(() => {})
    const clearNodeCache = vi.fn()
    const gate = { recompute: vi.fn(), dispose: vi.fn(), clearNodeCache } as never

    new Application(engine, observer, new Scene(), leakDetector, gate).teardown()

    expect(clearNodeCache).toHaveBeenCalledTimes(1)
  })

  it('dispose() выполняет ту же разборку', () => {
    const engine = { dispose: vi.fn(), initialize: vi.fn(), start: vi.fn() } as unknown as Engine
    const observer = { scenario: null } as unknown as ResourceObserver
    vi.spyOn(resourceStorage, 'deleteAllTextures').mockImplementation(() => {})

    new Application(engine, observer, new Scene(), leakDetector, heightFieldGate).dispose()

    expect(engine.dispose).toHaveBeenCalledTimes(1)
    expect(resourceStorage.deleteAllTextures).toHaveBeenCalledTimes(1)
  })

  it('свежее приложение не вызывает record() при первой разборке сессии', () => {
    const engine = { dispose: vi.fn(), initialize: vi.fn(), start: vi.fn() } as unknown as Engine
    const observer = {} as unknown as ResourceObserver
    const recordSpy = vi.fn(() => null)
    const detector = { record: recordSpy } as unknown as LeakDetector
    vi.spyOn(resourceStorage, 'deleteAllTextures').mockImplementation(() => {})

    new Application(engine, observer, new Scene(), detector, heightFieldGate).teardown()

    expect(recordSpy).not.toHaveBeenCalled()
  })

  it('вызывает record() при разборке после того как сценарий уже был загружен', async () => {
    const engine = { dispose: vi.fn(), initialize: vi.fn(), start: vi.fn() } as unknown as Engine
    const observer = {
      scenario: null,
      loadPrimaryTextures: vi.fn(() => Promise.resolve()),
      sceneBackground: new CubeTexture(),
      map: new Map()
    } as unknown as ResourceObserver
    const recordSpy = vi.fn(() => null)
    const detector = { record: recordSpy } as unknown as LeakDetector
    vi.spyOn(resourceStorage, 'deleteAllTextures').mockImplementation(() => {})

    const application = new Application(engine, observer, new Scene(), detector, heightFieldGate)
    await application.run(Scenarios[0])
    recordSpy.mockClear()

    application.teardown()

    expect(recordSpy).toHaveBeenCalledTimes(1)
  })

  it('повторная разборка свежего приложения тоже не вызывает record(), пока ничего не загружено', () => {
    const engine = { dispose: vi.fn(), initialize: vi.fn(), start: vi.fn() } as unknown as Engine
    const observer = {} as unknown as ResourceObserver
    const recordSpy = vi.fn(() => null)
    const detector = { record: recordSpy } as unknown as LeakDetector
    vi.spyOn(resourceStorage, 'deleteAllTextures').mockImplementation(() => {})

    const application = new Application(engine, observer, new Scene(), detector, heightFieldGate)

    application.teardown()
    application.teardown()

    expect(recordSpy).not.toHaveBeenCalled()
  })

  it('после dispose() флаг загрузки не сбрасывается — следующая разборка снова вызывает record()', async () => {
    const engine = { dispose: vi.fn(), initialize: vi.fn(), start: vi.fn() } as unknown as Engine
    const observer = {
      scenario: null,
      loadPrimaryTextures: vi.fn(() => Promise.resolve()),
      sceneBackground: new CubeTexture(),
      map: new Map()
    } as unknown as ResourceObserver
    const recordSpy = vi.fn(() => null)
    const detector = { record: recordSpy } as unknown as LeakDetector
    vi.spyOn(resourceStorage, 'deleteAllTextures').mockImplementation(() => {})

    const application = new Application(engine, observer, new Scene(), detector, heightFieldGate)
    await application.run(Scenarios[0])

    application.dispose()
    recordSpy.mockClear()

    application.teardown()

    expect(recordSpy).toHaveBeenCalledTimes(1)
  })

  it('зовёт releaseAll строителя патчей, но не dispose — воркер живёт до выгрузки страницы', () => {
    const engine = { dispose: vi.fn(), initialize: vi.fn(), start: vi.fn() } as unknown as Engine
    const observer = {} as unknown as ResourceObserver
    vi.spyOn(resourceStorage, 'deleteAllTextures').mockImplementation(() => {})
    const builder = { offThread: true, mapCopies: 2, acquire: vi.fn(), request: vi.fn(), requestShadow: vi.fn(), requestNearTile: vi.fn(), release: vi.fn(), releaseAll: vi.fn(), dispose: vi.fn() }

    new Application(engine, observer, new Scene(), leakDetector, heightFieldGate, undefined, undefined, builder).teardown()

    expect(builder.releaseAll).toHaveBeenCalledTimes(1)
    expect(builder.dispose).not.toHaveBeenCalled()
  })

  it('engine.dispose до clearPendingUpgrades фабрики, та — до releaseAll строителя', () => {
    // releaseAll только после разборки всех групп: запоздалый release отпустил бы новую регистрацию того же поля
    const order: string[] = []
    const engine = { dispose: vi.fn(() => order.push('engine')), initialize: vi.fn(), start: vi.fn() } as unknown as Engine
    const observer = {} as unknown as ResourceObserver
    vi.spyOn(resourceStorage, 'deleteAllTextures').mockImplementation(() => {})
    const builder = {
      offThread: true,
      mapCopies: 2,
      acquire: vi.fn(),
      request: vi.fn(),
      requestShadow: vi.fn(),
      requestNearTile: vi.fn(),
      release: vi.fn(),
      releaseAll: vi.fn(() => order.push('releaseAll')),
      dispose: vi.fn()
    }
    const factory = { clearPendingUpgrades: vi.fn(() => order.push('clearPendingUpgrades')) }

    new Application(engine, observer, new Scene(), leakDetector, heightFieldGate, undefined, factory, builder).teardown()

    expect(order).toEqual(['engine', 'clearPendingUpgrades', 'releaseAll'])
  })
})
