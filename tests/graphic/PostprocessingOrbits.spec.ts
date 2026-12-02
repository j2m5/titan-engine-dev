import { describe, expect, it, vi } from 'vitest'
import { PerspectiveCamera, Scene, Vector2, WebGLRenderTarget } from 'three'
import type { EffectComposer, Pass } from 'postprocessing'
import { Postprocessing } from '@/core/graphic/Postprocessing'
import { OverlayPass } from '@/core/graphic/passes/OverlayPass'
import { AtmosphereRegistry } from '@/core/services/AtmosphereRegistry'
import { DepthVolumeRegistry } from '@/core/services/DepthVolumeRegistry'
import { LensRegistry } from '@/core/services/LensRegistry'

const endpoints = vi.hoisted(() => [] as Array<() => { composer: EffectComposer }>)
vi.mock('postprocessing', async (original) => ({
  ...await original<object>(),
  EffectComposer: class {
    passes: Pass[] = []
    addPass(pass: Pass) { this.passes.push(pass) }
    setSize() {}
    dispose() {}
  }
}))
vi.mock('@/core/graphic/clouds/SceneCloudComposition', async (original) => ({
  ...await original<object>(),
  SceneCloudComposition: class {
    constructor(...args: unknown[]) { endpoints.push(args[4] as typeof endpoints[number]) }
    setSize() {}
    dispose() {}
  }
}))

describe('postprocessing orbit endpoint wiring', () => {
  it('shares the visibility gate with the main and cloud near endpoint, including after context restore', () => {
    endpoints.length = 0
    const camera = new PerspectiveCamera()
    const canvas = document.createElement('canvas')
    const renderer = {
      domElement: canvas,
      getContext: () => ({ isContextLost: () => false }),
      getRenderTarget: () => null,
      getSize: (target: Vector2) => target.set(960, 540),
      getDrawingBufferSize: (target: Vector2) => target.set(1920, 1080),
      shadowMap: { autoUpdate: true },
      render: vi.fn(),
      setRenderTarget: vi.fn()
    }
    const prepare = vi.fn(() => false)
    const runtime = { bindRenderer() {}, setContextLost() {}, resetScenario() {} }
    const pp = new Postprocessing(
      renderer as never, new Scene(), camera, new AtmosphereRegistry(), new DepthVolumeRegistry(),
      new LensRegistry(), runtime as never, undefined, prepare
    )
    const target = new WebGLRenderTarget(3840, 2160)
    for (let generation = 0; generation < 2; generation++) {
      if (generation === 0) pp.initialize()
      else {
        canvas.dispatchEvent(new Event('webglcontextlost', { cancelable: true }))
        canvas.dispatchEvent(new Event('webglcontextrestored'))
      }
      const near = endpoints[generation]().composer
      for (const composer of [pp.composer!, near]) {
        const overlay = composer.passes.find((pass) => pass instanceof OverlayPass)!
        overlay.render(renderer as never, target, target)
      }
    }
    expect(prepare.mock.calls).toEqual(Array.from({ length: 4 }, () => [camera, 2160]))
    expect(renderer.render).not.toHaveBeenCalled()
    pp.dispose()
    target.dispose()
  })
})
