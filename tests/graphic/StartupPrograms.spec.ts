import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { Color, Material, Mesh, Scene, WebGLRenderTarget, type WebGLRenderer } from 'three'
import { Actor } from '@/core/models/Actor'
import { readRenderingData } from '@/core/helpers/renderingData'
import { AtmosphereLUTGenerator } from '@/core/renderables/Atmosphere/AtmosphereLUTGenerator'
import type { AtmosphereConfig } from '@/core/renderables/Atmosphere/AtmosphereConfig'
import { createImpostorWarmup } from '@/core/renderables/DetailedRingStreamingSystem/impostors/impostorWarmup'

/** Capture the actual materials at submission and first use, without a WebGL context. */
function fixture(parallel: boolean) {
  const submitted = new Set<Material>()
  const drawn = new Set<Material>()
  const previous = new WebGLRenderTarget()
  let target: WebGLRenderTarget | null = previous
  const debug = { checkShaderErrors: false, onShaderError: null }
  const linkReady = vi.fn((_material: Material) => true)
  const compile = vi.fn((scene: Scene) => {
    expect(drawn.size).toBe(0)
    scene.traverse(mesh => {
      if (!(mesh instanceof Mesh)) return
      for (const material of [mesh.material].flat()) submitted.add(material)
    })
    return submitted
  })
  const renderer = {
    debug,
    autoClear: true,
    extensions: { has: (name: string) => parallel && name === 'KHR_parallel_shader_compile' },
    properties: { get: (material: Material) => ({ currentProgram: { program: {}, isReady: () => linkReady(material) } }) },
    getContext: () => ({ NO_ERROR: 0, getError: () => 0, isContextLost: () => false,
      getParameter: () => target?.scissor.toArray(), isEnabled: () => target?.scissorTest }),
    getCurrentViewport: () => target?.viewport,
    getRenderTarget: () => target,
    getActiveCubeFace: () => 2,
    getActiveMipmapLevel: () => 1,
    setRenderTarget: vi.fn((next: WebGLRenderTarget | null) => { target = next }),
    getClearColor: (out: Color) => out.set(0), getClearAlpha: () => 1,
    getViewport: (out: unknown) => out, getScissor: (out: unknown) => out, getScissorTest: () => false,
    setViewport: vi.fn(), setScissor: vi.fn(), setScissorTest: vi.fn(), setClearColor: vi.fn(), clearColor: vi.fn(),
    compile,
    render: (scene: Scene) => scene.traverseVisible(mesh => {
      if (!(mesh instanceof Mesh)) return
      expect(mesh.material).toBeInstanceOf(Material)
      drawn.add(mesh.material)
    })
  } as unknown as WebGLRenderer
  const check = (count: number) => {
    expect(drawn.size).toBe(count)
    expect(compile).toHaveBeenCalledTimes(parallel ? 1 : 0)
    expect(submitted.size).toBe(parallel ? count : 0)
    for (const mat of drawn) expect(submitted.has(mat)).toBe(parallel)
    expect(renderer.getRenderTarget()).toBe(previous)
    expect(renderer.setRenderTarget).toHaveBeenLastCalledWith(previous, 2, 1)
    expect(debug).toEqual({ checkShaderErrors: false, onShaderError: null })
  }
  return { renderer, previous, compile, check, linkReady, drawn, submitted }
}

const atmosphere = readRenderingData<AtmosphereConfig>(Actor.find(47)!)!

describe.each([true, false])('startup shader submission, parallel linking supported = %s', parallel => {
  it.each([1, 2])('submits only the atmosphere passes used for %i scattering orders', scatteringOrders => {
    const { renderer, previous, check } = fixture(parallel)
    const generator = new AtmosphereLUTGenerator(renderer)
    try {
      generator.generate(atmosphere, { scatteringOrders })
      check(scatteringOrders === 1 ? 5 : 9)
    } finally {
      generator.dispose()
      previous.dispose()
    }
  })

  it('submits both impostor materials together before drawing the near and far probes', async () => {
    const { renderer, previous, check } = fixture(parallel)
    const warmup = createImpostorWarmup(renderer, { ice: false, cascade: true, lightTint: false })
    try {
      await warmup.run()
      check(2)
    } finally {
      warmup.dispose()
      previous.dispose()
    }
  })
})

describe('impostor program linking', () => {
  beforeEach(() => { vi.useFakeTimers() })
  afterEach(() => { vi.useRealTimers() })

  it('leaves the caller free to render while either program is linking', async () => {
    const { renderer, previous, linkReady, drawn, submitted } = fixture(true)
    const next = new WebGLRenderTarget()
    const warmup = createImpostorWarmup(renderer, { ice: false, cascade: true, lightTint: false })
    linkReady.mockImplementation(material => material === [...submitted][0])
    try {
      const pending = warmup.run()
      expect(submitted.size).toBe(2)
      expect(renderer.getRenderTarget()).toBe(previous)
      expect(drawn.size).toBe(0)
      renderer.setRenderTarget(next)
      renderer.autoClear = false
      await vi.advanceTimersByTimeAsync(25)
      expect(drawn.size).toBe(0)
      linkReady.mockReturnValue(true)
      await vi.runAllTimersAsync()
      await pending
      expect(drawn).toEqual(submitted)
      expect(renderer.getRenderTarget()).toBe(next)
      expect(renderer.autoClear).toBe(false)
    } finally { warmup.dispose(); previous.dispose(); next.dispose() }
  })

  it.each([false, true])('cancels the draws immediately and releases programs safely, context replaced = %s', async replaced => {
    const { renderer, previous, linkReady, drawn, submitted } = fixture(true)
    const warmup = createImpostorWarmup(renderer, { ice: false, cascade: true, lightTint: false })
    linkReady.mockReturnValue(false)
    try {
      const pending = warmup.run()
      const releases = [...submitted].map(material => vi.spyOn(material, 'dispose'))
      expect(releases).toHaveLength(2)
      warmup.dispose()
      warmup.dispose()
      await pending
      for (const release of releases) expect(release).not.toHaveBeenCalled()
      expect(renderer.getRenderTarget()).toBe(previous)
      linkReady.mockClear().mockReturnValue(true)
      if (replaced) Object.defineProperty(renderer, 'properties', { value: {} })
      await vi.runAllTimersAsync()
      if (replaced) expect(linkReady).not.toHaveBeenCalled()
      else expect(linkReady).toHaveBeenCalledTimes(2)
      for (const release of releases) expect(release).toHaveBeenCalledOnce()
      expect(drawn.size).toBe(0)
    } finally { warmup.dispose(); previous.dispose() }
  })

  it('immediately stops polling on context loss', async () => {
    const { renderer, previous, linkReady, drawn } = fixture(true)
    const warmup = createImpostorWarmup(renderer, { ice: false, cascade: true, lightTint: false })
    linkReady.mockReturnValue(false)
    try {
      const pending = warmup.run()
      expect(vi.getTimerCount()).toBe(1)
      warmup.invalidateGpu()
      expect(vi.getTimerCount()).toBe(0)
      linkReady.mockClear()
      await pending
      expect(linkReady).not.toHaveBeenCalled()
      expect(drawn.size).toBe(0)
      expect(renderer.getRenderTarget()).toBe(previous)
    } finally { warmup.dispose(); previous.dispose() }
  })

  it('falls back to the checked draws when the driver never reports completion', async () => {
    const { renderer, previous, linkReady, check } = fixture(true)
    const warmup = createImpostorWarmup(renderer, { ice: true, cascade: false, lightTint: true })
    linkReady.mockReturnValue(false)
    try {
      const pending = warmup.run()
      expect(vi.getTimerCount()).toBe(1)
      await vi.advanceTimersByTimeAsync(31_000)
      expect(vi.getTimerCount()).toBe(0)
      await pending
      check(2)
    } finally { warmup.dispose(); previous.dispose() }
  })
})

it('restores the renderer when impostor submission fails', async () => {
  const { renderer, previous, compile } = fixture(true)
  const warmup = createImpostorWarmup(renderer, { ice: true, cascade: false, lightTint: true })
  compile.mockImplementationOnce(() => { throw new Error('submission failed') })
  try {
    await expect(warmup.run()).rejects.toThrow('submission failed')
    expect(renderer.setRenderTarget).toHaveBeenLastCalledWith(previous, 2, 1)
    expect(renderer.autoClear).toBe(true)
    expect(renderer.debug).toEqual({ checkShaderErrors: false, onShaderError: null })
  } finally {
    warmup.dispose()
    previous.dispose()
  }
})

it('restores the renderer and invalidates the LUT generator after a failed submission', () => {
  const { renderer, previous, compile } = fixture(true)
  const generator = new AtmosphereLUTGenerator(renderer)
  compile.mockImplementationOnce(() => { throw new Error('submission failed') })
  try {
    expect(() => generator.generate(atmosphere)).toThrow('submission failed')
    expect(renderer.setRenderTarget).toHaveBeenLastCalledWith(previous, 2, 1)
    expect(renderer.autoClear).toBe(true)
    expect(renderer.debug).toEqual({ checkShaderErrors: false, onShaderError: null })
    expect(() => generator.generate(atmosphere)).toThrow('recreate before retry')
  } finally {
    generator.dispose()
    previous.dispose()
  }
})
