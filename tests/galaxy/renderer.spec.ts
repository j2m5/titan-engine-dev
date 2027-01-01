import { describe, expect, it, vi } from 'vitest'
import { Vector2, Vector4, WebGLRenderTarget, type WebGLRenderer } from 'three'
import { GalaxyFlight } from '@/core/renderables/galaxy/GalaxyFlight'
import { GalaxyRenderer } from '@/core/renderables/galaxy/GalaxyRenderer'

function setup() {
  const size = new Vector2(1024, 576)
  const viewport = new Vector4(2, 4, 900, 520)
  const previous = new WebGLRenderTarget(1, 1)
  const gl = {
    MAX_RENDERBUFFER_SIZE: 0x84e8,
    getParameter: () => 8192,
    getProgramInfoLog: () => 'program error',
    getShaderInfoLog: () => 'bad shader'
  }
  const diagnostic = vi.fn()
  const renderer = {
    domElement: document.createElement('canvas'),
    autoClear: true,
    debug: { onShaderError: diagnostic, checkShaderErrors: false },
    extensions: { has: () => true },
    capabilities: { maxTextureSize: 8192 },
    getSize: (target: Vector2) => target.copy(size),
    getDrawingBufferSize: (target: Vector2) => target.copy(size).multiplyScalar(2),
    getPixelRatio: () => 2,
    setDrawingBufferSize: vi.fn(),
    getContext: () => gl,
    getRenderTarget: () => previous,
    setRenderTarget: vi.fn(),
    getActiveCubeFace: () => 3,
    getActiveMipmapLevel: () => 2,
    getViewport: (out: Vector4) => out.copy(viewport),
    setViewport: vi.fn(),
    getScissorTest: () => true,
    setScissorTest: vi.fn(),
    render: vi.fn()
  }
  const galaxy = new GalaxyRenderer(renderer as unknown as WebGLRenderer)
  const flight = new GalaxyFlight()
  function expectRestored() {
    expect(renderer.autoClear).toBe(true)
    expect(renderer.setRenderTarget).toHaveBeenLastCalledWith(previous, 3, 2)
    expect(renderer.setViewport).toHaveBeenLastCalledWith(viewport)
    expect(renderer.setScissorTest).toHaveBeenLastCalledWith(true)
    expect(renderer.debug.onShaderError).toBe(diagnostic)
    expect(renderer.debug.checkShaderErrors).toBe(false)
    galaxy.dispose()
    previous.dispose()
  }
  return { renderer, gl, galaxy, flight, expectRestored }
}

describe('galactic renderer failure boundaries', () => {
  it('surfaces a first-frame shader failure to the scenario loader and restores the diagnostics hook', () => {
    const { renderer, gl, galaxy, flight, expectRestored } = setup()
    renderer.render.mockImplementationOnce(() => renderer.debug.onShaderError(gl, {}, {}, {}))
    expect(() => galaxy.render(flight.view, flight.settings, false)).toThrow(/Milky Way shader compilation failed/)
    expectRestored()
  })

  it('restores the original DPR, size and active render target if 4K capture fails', () => {
    const { renderer, galaxy, flight, expectRestored } = setup()
    renderer.render.mockImplementationOnce(() => { throw new Error('allocation failed') })
    expect(() => galaxy.captureScreenshot(flight.view, flight.settings)).toThrow('allocation failed')
    expect(renderer.setDrawingBufferSize).toHaveBeenNthCalledWith(1, 3840, 2160, 1)
    expect(renderer.setDrawingBufferSize).toHaveBeenLastCalledWith(1024, 576, 2)
    expectRestored()
  })
})
