import { WebGLRenderTarget } from 'three'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { ProceduralSurfaceGenerator, proceduralDiffuseKey } from '@/core/services/ProceduralSurfaceGenerator'
import { resourceStorage } from '@/core/services/ResourceStorage'
import type { Actor } from '@/core/models/Actor'
import type { ProceduralSurfaceParams } from '@/core/terrain/proceduralSurfaceParams'

const VALID_PARAMS: ProceduralSurfaceParams = {
  seed: 931,
  frequencyPerRadius: 3,
  octaves: 6,
  gain: 0.5,
  lacunarity: 2,
  contrast: 1.3,
  palette: ['#1c1414', '#4a241d', '#7a3b28', '#a8683f'],
  albedoNoise: 0.35
}

/**
 * Фикстурный актор без похода в реальную БД: у актора 93 (Korriban I)
 * proceduralSurface появится только Task 6 (см. РУЛИНГ префлайта T4/T6 —
 * порядок задач 1..8 сохраняем, тест не ждёт данных). Приём — тот же, что
 * stubActor в GiantDetailWiring.spec.ts: подменяем геттеры-связи плоским
 * объектом, а не мокаем весь database-модуль («map: new Map()» ломает
 * реальные связи соседних тестов — урок проекта).
 */
function stubActor(id: number, radiusKm: number, data: Record<string, unknown>): Actor {
  return {
    getAttribute: (key: string, fallback?: unknown): unknown => {
      if (key === 'id') return id
      if (key === 'name') return `Stub ${id}`
      return fallback
    },
    renderingObject: { getAttribute: (key: string): unknown => (key === 'data' ? data : undefined) },
    physicalObject: { getAttribute: (key: string): unknown => (key === 'radius' ? radiusKm : undefined) }
  } as unknown as Actor
}

// Мок renderer: считаем вызовы render, RT подменяем реальным WebGLRenderTarget
// (он не требует GL до фактического рендера).
const makeRenderer = () => ({ render: vi.fn(), getRenderTarget: () => null, setRenderTarget: vi.fn() })

describe('ProceduralSurfaceGenerator', () => {
  beforeEach(() => resourceStorage.deleteAllTextures())

  it('ключ синтетический и не пересекается с файловыми путями', () => {
    expect(proceduralDiffuseKey(93)).toBe('procedural://93/diffuse')
  })

  it('компилирует один проход только для процедурных сцен и использует его при первом рендере', () => {
    const has = vi.fn(() => false)
    const renderer = { ...makeRenderer(), compile: vi.fn(), extensions: { has } }
    const generator = new ProceduralSurfaceGenerator(renderer as never)
    const body = stubActor(93, 1740, { proceduralSurface: VALID_PARAMS })
    const mapped = stubActor(19, 1700, {})
    generator.prepare([body])
    has.mockReturnValue(true)
    generator.prepare([mapped])
    expect(renderer.compile).not.toHaveBeenCalled()
    expect(renderer.setRenderTarget).not.toHaveBeenCalled()

    generator.prepare([mapped, body])
    generator.prepare([body])
    expect(has).toHaveBeenCalledWith('KHR_parallel_shader_compile')
    expect(renderer.compile).toHaveBeenCalledTimes(1)
    expect(renderer.render).not.toHaveBeenCalled()
    expect(renderer.setRenderTarget).toHaveBeenLastCalledWith(null)
    expect(resourceStorage.getTexture(proceduralDiffuseKey(93))).toBeUndefined()
    const pass = renderer.compile.mock.calls[0][0].children[0]
    generator.ensureDiffuse(body)
    expect(renderer.render.mock.calls[0][0].children[0]).toBe(pass)
    expect(pass.material.uniforms.uFieldFrequency.value).toBe(VALID_PARAMS.frequencyPerRadius)
    generator.dispose()

    generator.prepare([body])
    expect(renderer.compile).toHaveBeenCalledTimes(2)
    const next = renderer.compile.mock.lastCall![0].children[0]
    expect(next).not.toBe(pass)
    const dispose = vi.spyOn(next.material, 'dispose')
    generator.dispose()
    expect(dispose).toHaveBeenCalledTimes(1)
  })

  it('при прогреве не привязывает повторно чужой буфер, оставшийся после dispose', () => {
    const previous = new WebGLRenderTarget()
    previous.dispose()
    const renderer = {
      ...makeRenderer(), getRenderTarget: () => previous, compile: vi.fn(),
      extensions: { has: () => true }
    }
    const generator = new ProceduralSurfaceGenerator(renderer as never)
    try {
      generator.prepare([stubActor(93, 1740, { proceduralSurface: VALID_PARAMS })])
      expect(renderer.compile).toHaveBeenCalledOnce()
      expect(renderer.setRenderTarget).not.toHaveBeenCalled()
    } finally {
      generator.dispose()
    }
  })

  it('ensureDiffuse рендерит один раз, регистрирует текстуру под ключом, повторный вызов — no-op', () => {
    const renderer = makeRenderer()
    const generator = new ProceduralSurfaceGenerator(renderer as never)
    const actor = stubActor(93, 1740, { proceduralSurface: VALID_PARAMS })

    const key = generator.ensureDiffuse(actor)
    expect(resourceStorage.getTexture(key)).toBeDefined()

    const calls = renderer.render.mock.calls.length
    generator.ensureDiffuse(actor)
    expect(renderer.render.mock.calls.length).toBe(calls)
  })

  it('актор без proceduralSurface — громкая ошибка', () => {
    const generator = new ProceduralSurfaceGenerator(makeRenderer() as never)
    const actor = stubActor(19, 1737, {})

    expect(() => generator.ensureDiffuse(actor)).toThrow(/proceduralSurface/)
  })

  it('переиспользует проход генерации, меняет сид и освобождает программу при разборке', () => {
    const renderer = makeRenderer()
    const generator = new ProceduralSurfaceGenerator(renderer as never)
    generator.ensureDiffuse(stubActor(93, 1740, { proceduralSurface: VALID_PARAMS }))
    const pass = renderer.render.mock.calls[0][0].children[0]
    const firstSeed = pass.material.uniforms.uBasinSeeds.value[0]
    const released = vi.fn()
    pass.material.addEventListener('dispose', released)
    pass.geometry.addEventListener('dispose', released)
    generator.ensureDiffuse(stubActor(94, 700, { proceduralSurface: { ...VALID_PARAMS, seed: 941 } }))
    expect(renderer.render.mock.calls[1][0].children[0].material === pass.material).toBe(true)
    expect(pass.material.uniforms.uBasinSeeds.value[0]).not.toBe(firstSeed)
    generator.dispose()
    expect(released).toHaveBeenCalledTimes(2)
  })

  it('восстанавливает активный таргет и освобождает незавершённый при сбое', () => {
    const previous = new WebGLRenderTarget(2, 1)
    const renderer = { ...makeRenderer(), getRenderTarget: () => previous }
    const generator = new ProceduralSurfaceGenerator(renderer as never)
    const actor = stubActor(93, 1740, { proceduralSurface: VALID_PARAMS })
    const released = vi.fn()
    renderer.render.mockImplementationOnce(() => {
      renderer.setRenderTarget.mock.calls[0][0].addEventListener('dispose', released)
      throw new Error('test failure')
    })
    expect(() => generator.ensureDiffuse(actor)).toThrow('test failure')
    expect(renderer.setRenderTarget).toHaveBeenLastCalledWith(previous)
    expect(released).toHaveBeenCalledOnce()
    expect(resourceStorage.getTexture(proceduralDiffuseKey(93))).toBeUndefined()
    expect(generator.ensureDiffuse(actor)).toBe(proceduralDiffuseKey(93))
    generator.dispose()
    previous.dispose()
  })

  it('повторно рисует тот же ледяной профиль после восстановления контекста и смены сценария', () => {
    const domElement = document.createElement('canvas')
    const renderer = { ...makeRenderer(), domElement }
    const generator = new ProceduralSurfaceGenerator(renderer as never)
    const actor = stubActor(156, 741, { proceduralSurface: VALID_PARAMS, landform: 'ice-ridges' })
    const key = generator.ensureDiffuse(actor)
    const snapshot = () => {
      const scene = renderer.render.mock.lastCall![0]
      const u = scene.children[0].material.uniforms
      return [u.uSurfaceType.value, u.uSand.value, ...u.uBasinSeeds.value]
    }
    const expected = snapshot()
    expect(expected.slice(0, 2)).toEqual([5, false])
    expect(expected).toHaveLength(7)
    const texture = resourceStorage.getTexture(key)
    domElement.dispatchEvent(new Event('webglcontextrestored'))
    expect(renderer.render).toHaveBeenCalledTimes(2)
    expect(resourceStorage.getTexture(key)).toBe(texture)
    expect(snapshot()).toEqual(expected)
    generator.dispose()
    domElement.dispatchEvent(new Event('webglcontextrestored'))
    expect(renderer.render).toHaveBeenCalledTimes(2)
    generator.ensureDiffuse(actor)
    domElement.dispatchEvent(new Event('webglcontextrestored'))
    expect(renderer.render).toHaveBeenCalledTimes(4)
    expect(snapshot()).toEqual(expected)
    generator.dispose()
  })

  it('dispose снимает текстуры и таргеты', () => {
    const generator = new ProceduralSurfaceGenerator(makeRenderer() as never)
    const actor = stubActor(93, 1740, { proceduralSurface: VALID_PARAMS })
    const key = generator.ensureDiffuse(actor)

    generator.dispose()

    expect(resourceStorage.getTexture(key)).toBeUndefined()
  })
})
