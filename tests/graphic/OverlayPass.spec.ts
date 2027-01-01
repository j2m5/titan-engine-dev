import { describe, it, expect, vi } from 'vitest'
import { DepthTexture, PerspectiveCamera, Scene, Vector2, WebGLRenderTarget } from 'three'
import type { WebGLRenderer } from 'three'
import { OverlayPass } from '@/core/graphic/passes/OverlayPass'
import { OVERLAY_LAYER } from '@/core/graphic/passes/DepthVolume'
import { OrbitLine, orbitSceneDepth } from '@/core/renderables/utils/OrbitLine'
import { Actor } from '@/core/models/Actor'

/** Рендерер-заглушка: запоминает, что рисовали, куда и с какой маской слоёв */
function makeRenderer(camera: PerspectiveCamera) {
  const log = { current: null as unknown, targets: [] as unknown[], masks: [] as number[], scenes: [] as unknown[] }
  const renderer = {
    shadowMap: { autoUpdate: true },
    getDrawingBufferSize: (target: Vector2) => target.set(1920, 1080),
    setRenderTarget: vi.fn((target: unknown) => {
      log.current = target
    }),
    render: vi.fn((scene: unknown) => {
      log.scenes.push(scene)
      log.masks.push(camera.layers.mask)
      log.targets.push(log.current)
    })
  } as unknown as WebGLRenderer
  return { renderer, log }
}

describe('OverlayPass: оверлеи поверх лензированного кадра', () => {
  it('skips the scene draw for an empty scene and an empty or hidden orbit', () => {
    const camera = new PerspectiveCamera()
    const scene = new Scene()
    const pass = new OverlayPass(scene, camera)
    const { renderer } = makeRenderer(camera)
    pass.render(renderer, null)
    const line = new OrbitLine(Actor.find(19)!)
    line.visible = false
    scene.add(line)
    pass.render(renderer, null)
    const empty = new OrbitLine({ orbit: null, getAttribute: (_key: string, fallback?: unknown) => fallback } as Actor)
    scene.add(empty)
    pass.render(renderer, null)
    expect(renderer.render).not.toHaveBeenCalled()
    line.geometry.dispose()
    line.material.dispose()
    empty.geometry.dispose()
    empty.material.dispose()
  })

  it('prepares standalone curves at the target resolution and observes data changes', () => {
    const camera = new PerspectiveCamera()
    const scene = new Scene()
    const actor = Actor.find(19)!
    let orbit = actor.orbit
    const model = Object.create(actor) as Actor
    Object.defineProperty(model, 'orbit', { get: () => orbit })
    const line = new OrbitLine(model)
    scene.add(line)
    const prepare = vi.spyOn(line, 'prepareView')
    const pass = new OverlayPass(scene, camera)
    const { renderer } = makeRenderer(camera)
    const target = new WebGLRenderTarget(3840, 2160)
    pass.render(renderer, target)
    expect(prepare).toHaveBeenLastCalledWith(camera, 2160)
    expect(renderer.render).toHaveBeenCalledOnce()
    line.visible = false
    pass.render(renderer, target)
    expect(renderer.render).toHaveBeenCalledOnce()
    line.visible = true
    orbit = null
    pass.render(renderer, target)
    expect(renderer.render).toHaveBeenCalledOnce()
    orbit = actor.orbit
    pass.render(renderer, target)
    expect(renderer.render).toHaveBeenCalledTimes(2)
    line.geometry.dispose()
    line.material.dispose()
    target.dispose()
  })

  it('uses the injected visibility gate without traversing the scene', () => {
    const camera = new PerspectiveCamera()
    const scene = new Scene()
    const traverse = vi.spyOn(scene, 'traverseVisible')
    const prepare = vi.fn(() => false)
    const pass = new OverlayPass(scene, camera, prepare)
    const { renderer } = makeRenderer(camera)
    pass.render(renderer, null)
    expect(prepare).toHaveBeenCalledWith(camera, 1080)
    expect(renderer.render).not.toHaveBeenCalled()
    expect(traverse).not.toHaveBeenCalled()
  })

  it('excludes a zero-vertex line from a mixed standalone draw and restores its layer', () => {
    const camera = new PerspectiveCamera()
    const scene = new Scene()
    const active = new OrbitLine(Actor.find(19)!)
    const empty = new OrbitLine(Actor.find(108)!)
    scene.add(active, empty)
    const pass = new OverlayPass(scene, camera)
    const { renderer } = makeRenderer(camera)
    vi.mocked(renderer.render).mockImplementationOnce(() => {
      expect(active.layers.test(camera.layers)).toBe(true)
      expect(empty.layers.test(camera.layers)).toBe(false)
    })
    try {
      pass.render(renderer, null)
      expect(renderer.render).toHaveBeenCalledOnce()
      expect(empty.layers.isEnabled(OVERLAY_LAYER)).toBe(true)
    } finally {
      for (const line of [active, empty]) { line.geometry.dispose(); line.material.dispose() }
    }
  })

  it.each([true, false])('restores exact state after a draw failure (shadows=%s)', (shadows) => {
    const camera = new PerspectiveCamera()
    camera.layers.mask = 0x25
    const pass = new OverlayPass(new Scene(), camera, () => true)
    const { renderer } = makeRenderer(camera)
    renderer.shadowMap.autoUpdate = shadows
    const depth = new DepthTexture(4, 4)
    const dispose = vi.spyOn(depth, 'dispose')
    pass.setDepthTexture(depth)
    const error = new Error('overlay draw')
    vi.mocked(renderer.render).mockImplementationOnce(() => {
      expect(orbitSceneDepth.value).toBe(depth)
      throw error
    })
    expect(() => pass.render(renderer, null)).toThrow(error)
    expect(orbitSceneDepth.value).toBeNull()
    expect(camera.layers.mask).toBe(0x25)
    expect(renderer.shadowMap.autoUpdate).toBe(shadows)
    expect(() => pass.render(renderer, null)).not.toThrow()
    expect(camera.layers.mask).toBe(0x25)
    expect(renderer.shadowMap.autoUpdate).toBe(shadows)
    pass.dispose()
    expect(dispose).not.toHaveBeenCalled()
    depth.dispose()
  })
  const camera = new PerspectiveCamera(50, 1, 1e-6, 1000)
  const scene = new Scene()
  const inputBuffer = new WebGLRenderTarget(4, 4)
  const outputBuffer = new WebGLRenderTarget(4, 4)

  it('рисует сцену с маской OVERLAY_LAYER в inputBuffer без swap и восстанавливает маску камеры', () => {
    const pass = new OverlayPass(scene, camera, () => true)
    const { renderer, log } = makeRenderer(camera)
    const maskBefore = camera.layers.mask

    expect(pass.needsSwap).toBe(false)
    pass.render(renderer, inputBuffer, outputBuffer)

    expect(log.scenes).toEqual([scene])
    expect(log.masks).toEqual([1 << OVERLAY_LAYER])
    expect(log.targets).toEqual([inputBuffer])
    expect(camera.layers.mask).toBe(maskBefore)
    expect((renderer.shadowMap as { autoUpdate: boolean }).autoUpdate).toBe(true)
  })

  it('линия орбиты живёт на слое оверлеев: основной проход и копия кадра её не видят', () => {
    const actor = {
      orbit: null,
      getAttribute: (key: string, def?: unknown): unknown => (key === 'name' ? 'X' : key === 'color' ? '#ffffff' : def)
    } as unknown as Actor
    const line = new OrbitLine(actor)

    expect(line.layers.mask).toBe(1 << OVERLAY_LAYER)
    expect(line.material.depthTest).toBe(true)
    expect(line.material.depthWrite).toBe(false)
    line.geometry.dispose()
    line.material.dispose()
  })
})
