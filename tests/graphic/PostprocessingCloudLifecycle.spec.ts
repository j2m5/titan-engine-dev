import { describe, expect, it, vi } from 'vitest'
import { Object3D, PerspectiveCamera, Scene, Vector2, Vector3, WebGLRenderTarget } from 'three'
import { Postprocessing } from '@/core/graphic/Postprocessing'
import { AtmosphereRegistry } from '@/core/services/AtmosphereRegistry'
import { SpaceScale } from '@/core/constants'
import { LensRegistry } from '@/core/services/LensRegistry'

function fixture() {
  const canvas = document.createElement('canvas')
  const runtime = {
    bindRenderer: vi.fn(),
    setOptions: vi.fn(),
    setContextLost: vi.fn(),
    resetHistory: vi.fn(),
    resetScenario: vi.fn(),
    beginFrame: vi.fn(),
    recordPasses: vi.fn()
  }
  const settings = { showMarkers: true, showOrbitLines: true, showClouds: false, cloudQuality: 'low' as const }
  const renderer = {
    domElement: canvas,
    getContext: vi.fn(() => ({ isContextLost: (): boolean => false })),
    getSize: (v: Vector2) => v.set(960, 540),
    getDrawingBufferSize: (v: Vector2) => v.set(960, 540),
    getRenderTarget: vi.fn((): WebGLRenderTarget | null => null),
    setRenderTarget: vi.fn()
  }
  const pp = new Postprocessing(
    renderer as never,
    new Scene(),
    new PerspectiveCamera(),
    new AtmosphereRegistry(),
    null as never,
    new LensRegistry(),
    runtime as never,
    settings
  )
  const composer = {
    render: vi.fn(),
    dispose: vi.fn(),
    inputBuffer: new WebGLRenderTarget(),
    outputBuffer: new WebGLRenderTarget()
  }
  pp.composer = composer as never
  return { pp, canvas, runtime, settings, composer, renderer }
}
describe('postprocessing cloud lifecycle', () => {
  it('disposes old composers at loss and rebuilds only afterward, without resurrecting disposed scenes', () => {
    const f = fixture(),
      initialize = vi.spyOn(f.pp, 'initialize').mockImplementation(() => {})
    f.canvas.dispatchEvent(new Event('webglcontextlost', { cancelable: true }))
    expect(f.composer.dispose).toHaveBeenCalledOnce()
    f.canvas.dispatchEvent(new Event('webglcontextrestored'))
    expect(initialize).toHaveBeenCalledOnce()
    expect(f.composer.dispose.mock.invocationCallOrder[0]).toBeLessThan(initialize.mock.invocationCallOrder[0])
    f.canvas.dispatchEvent(new Event('webglcontextlost', { cancelable: true }))
    f.pp.dispose()
    initialize.mockClear()
    f.canvas.dispatchEvent(new Event('webglcontextrestored'))
    expect(initialize).not.toHaveBeenCalled()
  })
  it('defers initialization intent while actually lost without creating a composer', () => {
    const f = fixture()
    f.pp.composer = null
    f.renderer.getContext.mockReturnValue({ isContextLost: () => true })
    expect(() => f.pp.initialize()).not.toThrow()
    expect(f.pp.composer).toBeNull()
    expect(f.runtime.setContextLost).toHaveBeenCalledWith(true)
    f.pp.dispose()
  })
  it.each([true, false])('detaches a bound target only when owned by the composer: %s', (owned) => {
    const f = fixture(),
      foreign = new WebGLRenderTarget()
    f.renderer.getRenderTarget.mockReturnValue(owned ? f.composer.inputBuffer : foreign)
    f.composer.dispose.mockImplementation(() => {
      expect(f.renderer.setRenderTarget.mock.calls).toEqual(owned ? [[null]] : [])
    })
    f.pp.dispose()
    foreign.dispose()
    f.composer.inputBuffer.dispose()
    f.composer.outputBuffer.dispose()
  })
  it('reads the core settings port and uses physical dimensions and fresh presentation serials', () => {
    const f = fixture()
    f.pp.render(0.016)
    f.pp.render(0)
    expect(f.runtime.setOptions).toHaveBeenCalledWith(false, 'low')
    expect(f.runtime.beginFrame.mock.calls.map((call) => [call[1].toArray(), call[2], call[3]])).toEqual([
      [[960, 540], 1, 0.016],
      [[960, 540], 2, 0]
    ])
  })
  it('keeps local giant clouds over the lensed sky only while the whole shell is in front', () => {
    const { pp, runtime } = fixture()
    const object = new Object3D()
    const registry = pp['lensRegistry']
    const lens = { object, rsUnits: 10 * SpaceScale, simulationRadiusUnits: 500 * SpaceScale, background: () => null }
    registry.register(lens)
    const giantView = vi.fn().mockReturnValue({
      nearWeight: 1,
      black: false,
      centerKm: new Vector3(0, 0, -1030),
      body: {
        datumRadiusMeters: 1000000,
        getSurface: () => null,
        descriptor: {
          volume: {
            layers: [
              { baseAltitudeMeters: -40000, thicknessMeters: 30000 },
              { baseAltitudeMeters: 10000, thicknessMeters: 15000 }
            ]
          }
        }
      }
    })
    Object.assign(runtime, { isEnabled: true, giantView })
    const blocked = () => {
      pp.render(0.016)
      return runtime.beginFrame.mock.calls.at(-1)?.[5]
    }
    try {
      // Range to the far edge of the shell = 1030 + 1000 + 25 km.
      object.position.z = -2560 * SpaceScale
      expect(blocked()).toBe(false)
      const second = new Object3D()
      second.position.z = -2550 * SpaceScale
      registry.register({ ...lens, object: second })
      expect(blocked()).toBe(true)
      second.visible = false
      expect(blocked()).toBe(false)
      giantView.mockReturnValue(null)
      expect(blocked()).toBe(true)
    } finally {
      pp.dispose()
    }
  })

  it('retains the shared near composer while a giant transition still needs it with clouds off', () => {
    const f = fixture()
    const giantView = vi.fn().mockReturnValue({ nearWeight: 0.5, black: false })
    Object.assign(f.runtime, { isEnabled: false, giantView })
    const composition = {
      prepareGiant: vi.fn(() => ({ texture: f.composer.outputBuffer.texture, weight: 0.5 })),
      releaseVolumeResources: vi.fn(),
      cancelPreparation: vi.fn(),
      dispose: vi.fn()
    }
    Object.assign(f.pp, { composition })
    vi.spyOn(f.pp['blend'], 'prepare').mockReturnValue(true)
    f.pp.render()
    f.pp.render()
    expect(composition.prepareGiant).toHaveBeenCalledTimes(2)
    expect(composition.releaseVolumeResources).not.toHaveBeenCalled()
    giantView.mockReturnValue(null)
    f.pp.render()
    expect(composition.releaseVolumeResources).toHaveBeenCalledOnce()
    f.pp.dispose()
  })
  it('explicit jumps invalidate history; scenario teardown cancels jobs', () => {
    const f = fixture()
    f.pp.invalidateCloudHistory()
    expect(f.runtime.resetHistory).toHaveBeenCalledOnce()
    f.pp.dispose()
    expect(f.runtime.resetScenario).toHaveBeenCalledOnce()
  })
  it('prevents draws during context loss and removes its named listeners on teardown', () => {
    const f = fixture()
    const loss = new Event('webglcontextlost', { cancelable: true })
    f.canvas.dispatchEvent(loss)
    expect(loss.defaultPrevented).toBe(true)
    expect(f.runtime.setContextLost).toHaveBeenCalledWith(true)
    expect(f.composer.dispose).toHaveBeenCalledOnce()
    f.pp.render(0.016)
    expect(f.composer.render).not.toHaveBeenCalled()
    f.pp.dispose()
    f.runtime.setContextLost.mockClear()
    f.canvas.dispatchEvent(new Event('webglcontextlost'))
    f.canvas.dispatchEvent(new Event('webglcontextrestored'))
    expect(f.runtime.setContextLost).not.toHaveBeenCalled()
  })
})
