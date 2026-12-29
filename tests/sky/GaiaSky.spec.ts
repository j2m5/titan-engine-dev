import { describe, it, expect, vi, afterEach } from 'vitest'
import { CubeTexture } from 'three'
import { config } from '@/core/framework/config'
import { SCENE_TO_GALACTIC } from '@/core/sky/galacticFrame'
import { GAIA_LEVELS, gaiaTileByteLength, gaiaTiles, type GaiaTile } from '@/core/sky/gaiaTiles'
import { createGaiaSkyUniforms, gaiaSkyUniforms } from '@/core/sky/gaiaSkyUniforms'
import { GaiaSky, type GaiaSkyRenderer } from '@/core/sky/GaiaSky'

const GL = {
  TEXTURE_CUBE_MAP: 0x8513,
  TEXTURE_CUBE_MAP_POSITIVE_X: 0x8515,
  RGB9_E5: 0x8c3d,
  RGB: 0x1907,
  UNSIGNED_INT_5_9_9_9_REV: 0x8c3e,
  TEXTURE_MIN_FILTER: 0x2801,
  TEXTURE_MAG_FILTER: 0x2800,
  TEXTURE_WRAP_S: 0x2802,
  TEXTURE_WRAP_T: 0x2803,
  CLAMP_TO_EDGE: 0x812f,
  LINEAR: 0x2601,
  NEAREST: 0x2600,
  LINEAR_MIPMAP_LINEAR: 0x2703,
  NEAREST_MIPMAP_NEAREST: 0x2700,
  TEXTURE_MAX_LEVEL: 0x813d,
  TEXTURE_MAX_LOD: 0x813b,
  TEXTURE_MIN_LOD: 0x813a,
  UNPACK_FLIP_Y_WEBGL: 0x9240,
  UNPACK_PREMULTIPLY_ALPHA_WEBGL: 0x9241,
  UNPACK_ALIGNMENT: 0x0cf5
}
const ANISOTROPY = 0x84fe

interface Call {
  name: string
  args: unknown[]
  bound: unknown
}

function fakeRenderer() {
  const calls: Call[] = []
  const domElement = new EventTarget()
  let contextLost = false
  let bound: unknown = null
  let nextId = 1
  const record =
    (name: string) =>
    (...args: unknown[]): void => {
      calls.push({ name, args, bound })
    }
  const gl = {
    ...GL,
    isContextLost: () => contextLost,
    createTexture: () => ({ id: nextId++ }),
    texStorage2D: record('texStorage2D'),
    texParameteri: record('texParameteri'),
    texParameterf: record('texParameterf'),
    texSubImage2D: record('texSubImage2D'),
    pixelStorei: record('pixelStorei'),
    deleteTexture: record('deleteTexture'),
    bindTexture: (): never => {
      throw new Error('голый gl.bindTexture: кэш привязок three разойдётся с GL')
    }
  }
  const store = new Map<unknown, Record<string, unknown>>()
  const renderer = {
    domElement,
    getContext: () => gl,
    state: {
      bindTexture: (_type: number, texture: unknown) => {
        bound = texture
      }
    },
    properties: {
      get: (object: unknown) => {
        if (!store.has(object)) store.set(object, {})
        return store.get(object)
      },
      remove: (object: unknown) => store.delete(object)
    },
    extensions: {
      get: (name: string) => (name === 'EXT_texture_filter_anisotropic' ? { TEXTURE_MAX_ANISOTROPY_EXT: ANISOTROPY } : null)
    },
    capabilities: { getMaxAnisotropy: () => 16 }
  }
  return {
    renderer: renderer as unknown as GaiaSkyRenderer, calls, store,
    loseContext: () => {
      contextLost = true
      domElement.dispatchEvent(new Event('webglcontextlost'))
    },
    restoreContext: () => {
      // Three's listener runs first and replaces the renderer's property store.
      store.clear()
      contextLost = false
      domElement.dispatchEvent(new Event('webglcontextrestored'))
    }
  }
}

const tails: GaiaTile[] = gaiaTiles().filter((tile) => tile.level === 4)
const level3: GaiaTile[] = gaiaTiles().filter((tile) => tile.level === 3)
const ok = (tile: GaiaTile): Promise<ArrayBuffer> => Promise.resolve(new ArrayBuffer(gaiaTileByteLength(tile)))
const of = (calls: Call[], name: string): Call[] => calls.filter((call) => call.name === name)
const idOf = (call: Call): number => (call.bound as { id: number }).id

afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

describe('gaiaSkyUniforms', () => {
  it('приглушает звёзды до 70% при исходной экспозиции галактики', () => {
    const uniforms = createGaiaSkyUniforms()
    expect(uniforms.uGaiaExposure.value).toBe(2 ** -5)
    expect(uniforms.uGaiaStarGain).toMatchObject({ value: 0.7 })
  })

  it('значения из конфига: экспозиция 2^стопов, потолок, ориентация, уровень «ничего»', () => {
    const uniforms = createGaiaSkyUniforms()
    expect(uniforms.uGaiaExposure.value).toBe(2 ** config('background.gaia.exposureStops'))
    expect(uniforms.uGaiaStarCeiling.value).toBe(config('background.gaia.starCeiling'))
    expect(uniforms.uGaiaOrientation.value.equals(SCENE_TO_GALACTIC)).toBe(true)
    expect(uniforms.uGaiaMinLod.value).toBe(GAIA_LEVELS)
    expect(uniforms.uGaiaGalaxy.value).toBeNull()
  })

  it('общий набор приложения отделён от свежих наборов фабрики', () => {
    expect(createGaiaSkyUniforms().uGaiaMinLod).not.toBe(gaiaSkyUniforms.uGaiaMinLod)
  })
})

describe('GaiaSky', () => {
  it.each(['headers', 'body'])('retries a stalled %s read and completes the missing face only once', async phase => {
    vi.useFakeTimers()
    const { renderer, calls } = fakeRenderer()
    const uniforms = createGaiaSkyUniforms()
    let release!: () => void
    const blocked = new Promise<void>(resolve => { release = resolve })
    const requests: { url: string; signal: AbortSignal }[] = []
    const stalledFace = 'neg-x-4-0-0.dat'
    vi.stubGlobal('fetch', async (url: string, init: RequestInit) => {
      const first = url.endsWith(stalledFace) && !requests.some(request => request.url === url)
      requests.push({ url, signal: init.signal! })
      // A late response may still resolve after the request was cancelled.
      if (first && phase === 'headers') await blocked
      return {
        ok: true,
        arrayBuffer: async () => {
          if (first && phase === 'body') await blocked
          return new ArrayBuffer(174760)
        }
      }
    })
    const sky = new GaiaSky(renderer, uniforms, undefined, tails)
    try {
      const loading = sky.start()
      await vi.advanceTimersByTimeAsync(29_999)
      expect(requests).toHaveLength(6)
      const stalled = requests.find(request => request.url.endsWith(stalledFace))!
      expect(stalled.signal.aborted).toBe(false)
      expect(uniforms.uGaiaMinLod.value).toBe(12)
      await vi.advanceTimersByTimeAsync(1)
      expect(stalled.signal.aborted).toBe(true)
      expect(requests.filter(request => request.url.endsWith(stalledFace))).toHaveLength(2)
      expect(requests.filter(request => request.signal.aborted)).toHaveLength(1)
      expect(await loading).toEqual({ loaded: 6, failed: [], aborted: false, cancelled: false })
      expect(uniforms.uGaiaMinLod.value).toBe(4)
      const uploads = of(calls, 'texSubImage2D').length
      release()
      await vi.runAllTimersAsync()
      expect(of(calls, 'texSubImage2D')).toHaveLength(uploads)
      expect(requests).toHaveLength(7)
    } finally {
      sky.dispose()
      release()
    }
  })

  it('start: три кубмапы RGB9_E5 — галактика 12 ур. 2048², звёзды 7 ур. 2048², грубые 5 ур. 16²', () => {
    const { renderer, calls } = fakeRenderer()
    void new GaiaSky(renderer, createGaiaSkyUniforms(), ok, []).start()

    expect(of(calls, 'texStorage2D').map((call) => call.args)).toEqual([
      [GL.TEXTURE_CUBE_MAP, 12, GL.RGB9_E5, 2048, 2048],
      [GL.TEXTURE_CUBE_MAP, 7, GL.RGB9_E5, 2048, 2048],
      [GL.TEXTURE_CUBE_MAP, 5, GL.RGB9_E5, 16, 16]
    ])
    const filters = of(calls, 'texParameteri')
      .filter((call) => call.args[1] === GL.TEXTURE_MIN_FILTER)
      .map((call) => call.args[2])
    expect(filters).toEqual([GL.LINEAR_MIPMAP_LINEAR, GL.NEAREST_MIPMAP_NEAREST, GL.LINEAR_MIPMAP_LINEAR])
  })

  it('анизотропия — только у линейных текстур (галактика, грубые звёзды)', () => {
    const { renderer, calls } = fakeRenderer()
    void new GaiaSky(renderer, createGaiaSkyUniforms(), ok, []).start()

    const anisotropic = of(calls, 'texParameterf').filter((call) => call.args[1] === ANISOTROPY)
    expect(anisotropic.map(idOf)).toEqual([1, 3])
    expect(anisotropic.every((call) => call.args[2] === 16)).toBe(true)
  })

  it('обёртки: юниформы получают CubeTexture, чей __webglTexture — созданная GL-текстура', () => {
    const { renderer, store } = fakeRenderer()
    const uniforms = createGaiaSkyUniforms()
    void new GaiaSky(renderer, uniforms, ok, []).start()

    const expected = [
      [uniforms.uGaiaGalaxy, 1],
      [uniforms.uGaiaStars, 2],
      [uniforms.uGaiaStarsCoarse, 3]
    ] as const
    for (const [uniform, id] of expected) {
      expect(uniform.value).toBeInstanceOf(CubeTexture)
      expect(uniform.value!.version).toBe(0)
      expect((store.get(uniform.value)!.__webglTexture as { id: number }).id).toBe(id)
    }
  })

  it('повторный start — без эффекта: небо одно на все сценарии', () => {
    const { renderer, calls } = fakeRenderer()
    const sky = new GaiaSky(renderer, createGaiaSkyUniforms(), ok, [])
    void sky.start()
    expect(sky.start()).toBeNull()
    expect(of(calls, 'texStorage2D')).toHaveLength(3)
  })

  it('хвосты всех граней: уровни 4…11 залиты, uGaiaMinLod = 4, MIN_LOD галактики = 4', async () => {
    const { renderer, calls } = fakeRenderer()
    const uniforms = createGaiaSkyUniforms()
    await new GaiaSky(renderer, uniforms, ok, tails).start()

    const uploads = of(calls, 'texSubImage2D')
    expect(uploads).toHaveLength(6 * 8 * 2)
    const coarseLevels = uploads.filter((call) => idOf(call) === 3).map((call) => call.args[1])
    expect(new Set(coarseLevels)).toEqual(new Set([0, 1, 2, 3, 4]))
    expect(uploads[0].args[0]).toBe(GL.TEXTURE_CUBE_MAP_POSITIVE_X)
    expect(uploads[0].args.slice(6, 8)).toEqual([GL.RGB, GL.UNSIGNED_INT_5_9_9_9_REV])
    expect(uniforms.uGaiaMinLod.value).toBe(4)
    const minLods = of(calls, 'texParameterf').filter((call) => call.args[1] === GL.TEXTURE_MIN_LOD)
    expect(minLods.map((call) => call.args[2])).toEqual([11, 4])
    expect(minLods.every((call) => idOf(call) === 1)).toBe(true)
  })

  it('неполный уровень не засчитывается: тайл уровня 3 одной грани — уровень остаётся 4', async () => {
    const { renderer } = fakeRenderer()
    const uniforms = createGaiaSkyUniforms()
    await new GaiaSky(renderer, uniforms, ok, [...tails, level3[0]]).start()
    expect(uniforms.uGaiaMinLod.value).toBe(4)
  })

  it('флаги распаковки сброшены до первой заливки (flipY three не переворачивает тайлы)', async () => {
    const { renderer, calls } = fakeRenderer()
    await new GaiaSky(renderer, createGaiaSkyUniforms(), ok, tails.slice(0, 1)).start()

    const firstUpload = calls.findIndex((call) => call.name === 'texSubImage2D')
    const flip = calls.findIndex(
      (call) => call.name === 'pixelStorei' && call.args[0] === GL.UNPACK_FLIP_Y_WEBGL && call.args[1] === false
    )
    expect(flip).toBeGreaterThanOrEqual(0)
    expect(flip).toBeLessThan(firstUpload)
  })

  it('недоступный архив проверяет только первым файлом через 2 и 10 секунд, затем ждёт нового сценария', async () => {
    vi.useFakeTimers()
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const { renderer, calls } = fakeRenderer()
    const uniforms = createGaiaSkyUniforms()
    const fetchTile = vi.fn(ok).mockRejectedValue(new Error('404'))
    const sky = new GaiaSky(renderer, uniforms, fetchTile, tails)
    expect((await sky.start())?.aborted).toBe(true)
    expect(fetchTile).toHaveBeenCalledTimes(3)
    await vi.advanceTimersByTimeAsync(1999)
    expect(fetchTile).toHaveBeenCalledTimes(3)
    await vi.advanceTimersByTimeAsync(1)
    expect(fetchTile).toHaveBeenCalledTimes(4)
    await vi.advanceTimersByTimeAsync(9999)
    expect(fetchTile).toHaveBeenCalledTimes(4)
    await vi.advanceTimersByTimeAsync(1)
    expect(fetchTile).toHaveBeenCalledTimes(5)
    await vi.advanceTimersByTimeAsync(60000)
    expect(fetchTile.mock.calls.map(([tile]) => tile)).toEqual(Array(5).fill(tails[0]))

    expect(warn).toHaveBeenCalledTimes(1)
    expect(String(warn.mock.calls[0][0])).toContain('npm run fetch:gaia-sky')
    fetchTile.mockImplementation(ok)
    expect((await sky.start())?.loaded).toBe(6)
    expect(uniforms.uGaiaMinLod.value).toBe(4)
    expect(of(calls, 'texStorage2D')).toHaveLength(3)
    expect(sky.start()).toBeNull()
    sky.dispose()
  })

  it('догружает пропущенную базовую грань и только потом детали в те же текстуры', async () => {
    vi.useFakeTimers()
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    const { renderer, calls } = fakeRenderer()
    const uniforms = createGaiaSkyUniforms()
    const fetchTile = vi.fn((tile: GaiaTile) => tile === tails[1] ? Promise.reject(new Error('offline')) : ok(tile))
    const sky = new GaiaSky(renderer, uniforms, fetchTile, [...tails, ...level3])
    expect((await sky.start())?.loaded).toBe(5)
    expect(uniforms.uGaiaMinLod.value).toBe(GAIA_LEVELS)
    expect(fetchTile.mock.calls.every(([tile]) => tile.level === 4)).toBe(true)
    fetchTile.mockClear().mockImplementation(ok)
    await vi.advanceTimersByTimeAsync(2000)
    expect(fetchTile.mock.calls.map(([tile]) => tile)).toEqual([tails[1], ...level3])
    expect(uniforms.uGaiaMinLod.value).toBe(3)
    expect(of(calls, 'texStorage2D')).toHaveLength(3)
    expect(sky.start()).toBeNull()
    expect(vi.getTimerCount()).toBe(0)
    sky.dispose()
  })

  it('отказ первого из недостающих тайлов не блокирует остальные, start не дублирует очередь', async () => {
    vi.useFakeTimers()
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    const { renderer } = fakeRenderer()
    const uniforms = createGaiaSkyUniforms()
    const missing = new Set(level3.slice(0, 2))
    const fetchTile = vi.fn((tile: GaiaTile) => missing.has(tile) ? Promise.reject(new Error('offline')) : ok(tile))
    const sky = new GaiaSky(renderer, uniforms, fetchTile, [...tails, ...level3])
    await sky.start()
    expect(uniforms.uGaiaMinLod.value).toBe(4)
    fetchTile.mockClear()
    missing.delete(level3[1])
    await vi.advanceTimersByTimeAsync(2000)
    expect(fetchTile.mock.calls.map(([tile]) => tile)).toEqual(level3.slice(0, 2))
    expect(uniforms.uGaiaMinLod.value).toBe(4)

    missing.clear()
    const retry = sky.start()
    expect(sky.start()).toBeNull()
    expect((await retry)?.loaded).toBe(1)
    expect(uniforms.uGaiaMinLod.value).toBe(3)
    expect(vi.getTimerCount()).toBe(0)
    await vi.advanceTimersByTimeAsync(10000)
    expect(fetchTile).toHaveBeenCalledTimes(3)
    sky.dispose()
  })

  it('потеря контекста и dispose отменяют таймер, новое небо получает свой лимит повторов', async () => {
    vi.useFakeTimers()
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    const { renderer, loseContext, restoreContext } = fakeRenderer()
    const fetchTile = vi.fn(ok).mockRejectedValue(new Error('offline'))
    const sky = new GaiaSky(renderer, createGaiaSkyUniforms(), fetchTile, tails)
    await sky.start()
    await vi.advanceTimersByTimeAsync(2000)
    expect(fetchTile).toHaveBeenCalledTimes(4)
    loseContext()
    expect(vi.getTimerCount()).toBe(0)
    await vi.advanceTimersByTimeAsync(10000)
    expect(fetchTile).toHaveBeenCalledTimes(4)
    restoreContext()
    await vi.advanceTimersByTimeAsync(2000)
    expect(fetchTile).toHaveBeenCalledTimes(8)
    sky.dispose()
    expect(vi.getTimerCount()).toBe(0)
    await vi.advanceTimersByTimeAsync(60000)
    expect(fetchTile).toHaveBeenCalledTimes(8)
  })

  it('dispose: текстуры удалены, юниформы пусты, уровень — «ничего»; start создаёт заново', async () => {
    const { renderer, calls, store } = fakeRenderer()
    const uniforms = createGaiaSkyUniforms()
    const sky = new GaiaSky(renderer, uniforms, ok, tails)
    await sky.start()
    const wrapper = uniforms.uGaiaGalaxy.value

    sky.dispose()
    expect(of(calls, 'deleteTexture')).toHaveLength(3)
    expect(uniforms.uGaiaGalaxy.value).toBeNull()
    expect(uniforms.uGaiaMinLod.value).toBe(GAIA_LEVELS)
    expect(store.has(wrapper)).toBe(false)

    expect(sky.start()).not.toBeNull()
    expect(of(calls, 'texStorage2D')).toHaveLength(6)
  })

  it('тайл, пришедший после dispose, не пишется', async () => {
    const { renderer, calls } = fakeRenderer()
    let release: () => void = () => {}
    const late = (tile: GaiaTile): Promise<ArrayBuffer> =>
      new Promise((resolve) => {
        release = () => resolve(new ArrayBuffer(gaiaTileByteLength(tile)))
      })
    const sky = new GaiaSky(renderer, createGaiaSkyUniforms(), late, tails.slice(0, 1))
    const loading = sky.start()!
    sky.dispose()
    release()
    await loading

    expect(of(calls, 'texSubImage2D')).toHaveLength(0)
  })

  it('каждое восстановление пересоздаёт три текстуры, перепривязывает обёртки и загружает тайлы', async () => {
    const { renderer, calls, store, loseContext, restoreContext } = fakeRenderer()
    const uniforms = createGaiaSkyUniforms()
    const fetchTile = vi.fn(ok)
    const sky = new GaiaSky(renderer, uniforms, fetchTile, tails)
    await sky.start()
    const wrappers = [uniforms.uGaiaGalaxy.value, uniforms.uGaiaStars.value, uniforms.uGaiaStarsCoarse.value]

    for (let cycle = 1; cycle <= 2; cycle++) {
      loseContext()
      expect(uniforms.uGaiaMinLod.value).toBe(GAIA_LEVELS)
      expect(uniforms.uGaiaGalaxy.value).toBeNull()
      expect(wrappers.every(wrapper => !store.has(wrapper))).toBe(true)
      expect(sky.start()).toBeNull()
      restoreContext()
      expect(uniforms.uGaiaMinLod.value).toBe(GAIA_LEVELS)
      expect([uniforms.uGaiaGalaxy.value, uniforms.uGaiaStars.value, uniforms.uGaiaStarsCoarse.value]).toEqual(wrappers)
      expect(wrappers.map(wrapper => (store.get(wrapper)!.__webglTexture as { id: number }).id))
        .toEqual([1, 2, 3].map(id => id + cycle * 3))
      await vi.waitFor(() => expect(uniforms.uGaiaMinLod.value).toBe(4))
      expect(fetchTile).toHaveBeenCalledTimes(6 * (cycle + 1))
      expect(sky.start()).toBeNull()
    }
    expect(of(calls, 'deleteTexture')).toHaveLength(0)
    expect(of(calls, 'texStorage2D')).toHaveLength(9)
    sky.dispose()
    expect(of(calls, 'deleteTexture')).toHaveLength(3)
  })

  it('останавливает очередь, если GL уже потерян, а событие ещё не доставлено', async () => {
    const { renderer, calls } = fakeRenderer()
    const fetchTile = vi.fn(ok)
    const sky = new GaiaSky(renderer, createGaiaSkyUniforms(), fetchTile, [...tails, ...level3])
    const loading = sky.start()
    vi.spyOn(renderer.getContext(), 'isContextLost').mockReturnValue(true)

    expect(await loading).toEqual({ loaded: 0, failed: [], aborted: false, cancelled: true })
    expect(fetchTile).toHaveBeenCalledTimes(1)
    expect(of(calls, 'texSubImage2D')).toHaveLength(0)
    sky.dispose()
  })

  it('поздний тайл потерянного контекста не меняет новое небо и не вызывает предупреждение', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const { renderer, calls, loseContext, restoreContext } = fakeRenderer()
    const uniforms = createGaiaSkyUniforms()
    let release: () => void = () => {}
    const fetchTile = vi.fn((tile: GaiaTile, _signal?: AbortSignal): Promise<ArrayBuffer> => {
      if (fetchTile.mock.calls.length > 1) return ok(tile)
      return new Promise(resolve => { release = () => resolve(new ArrayBuffer(gaiaTileByteLength(tile))) })
    })
    const sky = new GaiaSky(renderer, uniforms, fetchTile, tails)
    const oldLoad = sky.start()!
    const oldSignal = fetchTile.mock.calls[0][1]
    loseContext()
    expect(oldSignal?.aborted).toBe(true)
    restoreContext()
    await vi.waitFor(() => expect(uniforms.uGaiaMinLod.value).toBe(4))
    const uploadsBeforeLateReply = of(calls, 'texSubImage2D').length
    release()

    expect(await oldLoad).toEqual({ loaded: 0, failed: [], aborted: false, cancelled: true })
    expect(of(calls, 'texSubImage2D')).toHaveLength(uploadsBeforeLateReply)
    expect(fetchTile).toHaveBeenCalledTimes(7)
    expect(warn).not.toHaveBeenCalled()
    sky.dispose()
  })

  it('start при потерянном контексте ждёт восстановления, dispose отменяет автозапуск', async () => {
    const { renderer, calls, loseContext, restoreContext } = fakeRenderer()
    const uniforms = createGaiaSkyUniforms()
    const fetchTile = vi.fn(ok)
    const sky = new GaiaSky(renderer, uniforms, fetchTile, tails)
    loseContext()
    expect(sky.start()).toBeNull()
    expect(fetchTile).not.toHaveBeenCalled()
    expect(of(calls, 'texStorage2D')).toHaveLength(0)
    sky.dispose()
    restoreContext()
    expect(fetchTile).not.toHaveBeenCalled()

    loseContext()
    expect(sky.start()).toBeNull()
    restoreContext()
    await vi.waitFor(() => expect(uniforms.uGaiaMinLod.value).toBe(4))
    expect(fetchTile).toHaveBeenCalledTimes(6)
    sky.dispose()
  })

  it('dispose во время потери контекста не удаляет старые GL-объекты и не запускает загрузку заново', async () => {
    const { renderer, calls, loseContext, restoreContext } = fakeRenderer()
    const fetchTile = vi.fn(ok)
    const sky = new GaiaSky(renderer, createGaiaSkyUniforms(), fetchTile, tails)
    await sky.start()
    loseContext()
    sky.dispose()
    restoreContext()

    expect(of(calls, 'deleteTexture')).toHaveLength(0)
    expect(fetchTile).toHaveBeenCalledTimes(6)
    await sky.start()
    expect(fetchTile).toHaveBeenCalledTimes(12)
    sky.dispose()
  })
})
