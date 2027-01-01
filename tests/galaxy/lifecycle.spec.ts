import { afterEach, describe, expect, it, vi } from 'vitest'
import { PerspectiveCamera, Sphere } from 'three'
import { AstroControls } from '@/core/libs/AstroControls'
import { Scenarios } from '@/config/scenarios'
import '@/core/framework/TitanThree'
import { Tokens } from '@/core/providers/tokens'
import { scenarioContext } from '@/core/scenario/ScenarioContext'
import { Galaxy } from '@/core/renderables/Galaxy'
import { createTestContainer } from '../helpers/createTestContainer'

const gpu = vi.hoisted(() => ({
  render: vi.fn(), dispose: vi.fn(), invalidate: vi.fn(),
  captureScreenshot: vi.fn(async () => new Blob(['galaxy'])),
  present: vi.fn(async (_signal: AbortSignal) => {})
}))
vi.mock('@/core/renderables/galaxy/GalaxyRenderer', () => ({
  GalaxyRenderer: class { constructor() { return gpu } }
}))

const scenario = Scenarios.find(s => s.name === 'Milky Way')!

function setup() {
  const c = createTestContainer()
  const canvas = document.createElement('canvas')
  const overlay = document.createElement('div')
  const loop = vi.fn()
  const gl = { isContextLost: () => false }
  Object.assign(c.get(Tokens.Renderer), {
    domElement: canvas, setAnimationLoop: loop, renderLists: { dispose: vi.fn() }, getContext: () => gl
  })
  Object.assign(c.get(Tokens.LabelRenderer), { domElement: overlay })
  c.instance(Tokens.Camera, new PerspectiveCamera())
  const astro = new AstroControls(c.get(Tokens.Camera), new Sphere(), canvas)
  c.instance(Tokens.AstroControls, astro)
  const primary = vi.spyOn(c.get(Tokens.ResourceObserver), 'loadPrimaryTextures').mockResolvedValue()
  const post = c.get(Tokens.Postprocessing)
  const initialize = vi.spyOn(post, 'initialize').mockImplementation(() => {})
  const normalShot = vi.spyOn(post, 'captureScreenshot').mockResolvedValue(new Blob(['system']))
  const gaia = vi.spyOn(c.get(Tokens.GaiaSky), 'start').mockReturnValue(null)
  const gate = vi.spyOn(c.get(Tokens.HeightFieldGate), 'recompute')
  vi.spyOn(c.get(Tokens.LeakDetector), 'record').mockReturnValue(null)
  const engine = c.get(Tokens.Engine)
  const app = c.get(Tokens.Application)
  const scene = c.get(Tokens.Scene)
  scenarioContext.set(scenario)

  cleanup = () => {
    app.dispose()
    astro.dispose()
    engine.releaseRendererContextBinding()
    canvas.remove()
    overlay.remove()
  }
  return { scene, app, engine, astro, primary, gaia, initialize, normalShot, gate, loop, canvas }
}

let cleanup: (() => void) | undefined
afterEach(() => {
  cleanup?.()
  cleanup = undefined
  scenarioContext.set(null)
  vi.restoreAllMocks()
  vi.clearAllMocks()
})

describe('galaxy session through the application container', () => {
  it('prepares just one galaxy, skips the system pipeline and gives the shared renderer back', async () => {
    const { app, engine, scene, astro, primary, gaia, initialize, normalShot, gate, loop } = setup()
    await app.run(scenario)
    expect(primary).not.toHaveBeenCalled()
    expect(gaia).not.toHaveBeenCalled()
    expect(initialize).not.toHaveBeenCalled()
    expect(gate).not.toHaveBeenCalled()
    expect(engine.galaxy).toBeInstanceOf(Galaxy)
    expect(scene.children).toEqual([engine.galaxy])
    expect(astro.enabled).toBe(false)
    expect(gpu.render).toHaveBeenCalled()
    expect(loop).toHaveBeenLastCalledWith(expect.any(Function))
    gpu.render.mockClear()
    engine.update()
    engine.update()
    expect(gpu.render).not.toHaveBeenCalled()
    engine.galaxy!.flight.seek(60)
    engine.update()
    expect(gpu.render).toHaveBeenCalledTimes(1)
    await engine.captureScreenshot()
    expect(gpu.captureScreenshot).toHaveBeenCalledTimes(1)
    expect(engine.galaxy!.flight.time).toBe(60)
    expect(normalShot).not.toHaveBeenCalled()
    app.dispose()
    expect(engine.galaxy).toBeNull()
    expect(scene.children).toHaveLength(0)
    expect(astro.enabled).toBe(true)
    expect(gpu.dispose).toHaveBeenCalledTimes(1)
    expect(loop).toHaveBeenLastCalledWith(null)
    await engine.captureScreenshot()
    expect(normalShot).toHaveBeenCalledTimes(1)
  })

  it('cancels the GPU wait and never starts a stale session', async () => {
    let entered!: () => void
    const pending = new Promise<void>(resolve => { entered = resolve })
    gpu.present.mockImplementationOnce(signal => new Promise(resolve => {
      entered()
      signal.addEventListener('abort', () => resolve(), { once: true })
    }))
    const { app, engine } = setup()
    const start = vi.spyOn(engine, 'start')
    const loading = app.run(scenario)
    await Promise.race([pending, loading])
    expect(gpu.present).toHaveBeenCalled()
    app.dispose()
    await loading
    expect(start).not.toHaveBeenCalled()
    expect(gpu.dispose).toHaveBeenCalledTimes(1)
  })

  it('holds a frame across context loss, restores the atlas and removes listeners on exit', async () => {
    const { app, engine, canvas } = setup()
    await app.run(scenario)
    const lost = new Event('webglcontextlost', { cancelable: true })
    canvas.dispatchEvent(lost)
    expect(lost.defaultPrevented).toBe(true)
    gpu.render.mockClear()
    engine.update()
    expect(gpu.render).not.toHaveBeenCalled()
    canvas.dispatchEvent(new Event('webglcontextrestored'))
    engine.update()
    expect(gpu.invalidate).toHaveBeenCalledTimes(1)
    expect(gpu.render).toHaveBeenCalledTimes(1)
    const flight = engine.galaxy!.flight
    app.dispose()
    canvas.dispatchEvent(new Event('webglcontextrestored'))
    window.dispatchEvent(new KeyboardEvent('keydown', { code: 'Digit5' }))
    expect(gpu.invalidate).toHaveBeenCalledTimes(1)
    expect(flight.overview).toBe(true)
  })

  it('waits for the restored first frame before exposing controls', async () => {
    const { app, canvas, engine } = setup()
    const start = vi.spyOn(engine, 'start')
    gpu.present.mockImplementationOnce(async () => {
      canvas.dispatchEvent(new Event('webglcontextlost', { cancelable: true }))
      setTimeout(() => canvas.dispatchEvent(new Event('webglcontextrestored')), 0)
    })
    await app.run(scenario)
    expect(gpu.present).toHaveBeenCalledTimes(2)
    expect(gpu.invalidate).toHaveBeenCalledTimes(1)
    expect(start).toHaveBeenCalledTimes(1)
    expect(engine.galaxy!.flight.contextLost).toBe(false)
  })

  it('releases movement while a dialog is open, including a key held before the dialog', async () => {
    const { app, engine } = setup()
    await app.run(scenario)
    const root = engine.galaxy!
    window.dispatchEvent(new KeyboardEvent('keydown', { code: 'KeyW' }))
    root.setModalOpen(true)
    window.dispatchEvent(new KeyboardEvent('keydown', { code: 'Digit5' }))
    root.setModalOpen(false)
    root.frame(0.01)
    expect(root.flight.overview).toBe(true)
    expect(root.flight.manual).toBe(false)
  })
})
