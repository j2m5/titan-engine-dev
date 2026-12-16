import { describe, expect, it, vi } from 'vitest'
import { Camera, Mesh, PlaneGeometry, Scene, ShaderMaterial, type WebGLRenderer } from 'three'
import { CloudProgramWarmup } from '@/core/clouds/takram/CloudProgramWarmup'
import { bindSceneCloudReceiver } from '@/core/clouds/receivers/SceneCloudReceiver'
import { TerrainBoulderMaterial } from '@/core/materials/TerrainBoulderMaterial'

function fixture(parallel = true, linked = true, material = new ShaderMaterial()) {
  const scene = new Scene(),
    camera = new Camera()
  scene.add(new Mesh(new PlaneGeometry(2, 2), material))
  let ready = false
  let shadersReady = false
  const debug = { checkShaderErrors: true }
  const program = {
    program: {},
    vertexShader: {},
    fragmentShader: {},
    isReady: vi.fn(() => ready),
    getUniforms: vi.fn(() => {
      expect(debug.checkShaderErrors).toBe(true)
    })
  }
  const properties = new Map<object, { currentProgram: typeof program }>()
  const renderer = {
    debug,
    getContext: () => ({
      LINK_STATUS: 0x8b82,
      getProgramParameter: () => linked,
      getShaderParameter: () => shadersReady
    }),
    extensions: { has: () => parallel },
    properties: { get: (owner: object) => properties.get(owner) ?? {} },
    compile: vi.fn(() => {
      properties.set(material, { currentProgram: program })
      return new Set([material])
    })
  } as unknown as WebGLRenderer
  return {
    scene,
    camera,
    material,
    program,
    renderer,
    ready: () => {
      ready = true
      shadersReady = true
    },
    programReady: () => {
      ready = true
    }
  }
}

describe('cloud shader warmup', () => {
  it('can test whether a backend can be retired without querying uniforms or blocking the next planet', () => {
    const f = fixture(),
      warmup = new CloudProgramWarmup()
    warmup.compile(f.renderer, f.scene, f.camera)
    expect(warmup.hasPendingLinks).toBe(true)
    f.programReady()
    expect(warmup.hasPendingLinks).toBe(false)
    expect(f.program.getUniforms).not.toHaveBeenCalled()
  })
  it.each(['terrain', 'boulders'])(
    'retains a linking %s program across a planet change without waiting for uniforms',
    (kind) => {
      const terrain = new ShaderMaterial({ fragmentShader: 'void main() {}' })
      const receiver = bindSceneCloudReceiver(terrain, 'terrain')
      const rock = new TerrainBoulderMaterial(Object.assign(terrain, { sceneCloudReceiver: receiver }))
      const endpoint = (kind === 'terrain' ? receiver : rock.sceneCloudReceiver!).getEndpointMaterial('near')
      const f = fixture(true, true, endpoint)
      const warmup = new CloudProgramWarmup()
      const release = vi.fn()
      endpoint.addEventListener('dispose', release)
      warmup.compile(f.renderer, f.scene, f.camera)
      warmup.compile(f.renderer, f.scene, f.camera)
      rock.dispose()
      receiver.dispose()
      warmup.clear()
      expect(warmup.ready()).toBe(true)
      expect(release).not.toHaveBeenCalled()
      f.programReady()
      warmup.clear()
      expect(release).toHaveBeenCalledOnce()
      expect(f.program.getUniforms).not.toHaveBeenCalled()
      f.program.isReady.mockClear()
      warmup.clear()
      expect(f.program.isReady).not.toHaveBeenCalled()
      terrain.dispose()
    }
  )

  it('flushes cancelled endpoint references when the renderer is torn down before link completion', () => {
    const terrain = new ShaderMaterial({ fragmentShader: 'void main() {}' })
    const receiver = bindSceneCloudReceiver(terrain, 'terrain')
    const near = receiver.getEndpointMaterial('near')
    const f = fixture(true, true, near),
      warmup = new CloudProgramWarmup()
    const release = vi.fn()
    near.addEventListener('dispose', release)
    warmup.compile(f.renderer, f.scene, f.camera)
    warmup.clear()
    receiver.retryEndpointMaterial()
    expect(release).not.toHaveBeenCalled()
    warmup.dispose()
    warmup.dispose()
    expect(release).toHaveBeenCalledOnce()
    receiver.dispose()
    terrain.dispose()
  })
  it('waits for shader objects even when the linked program is already available from a driver cache', () => {
    const f = fixture(),
      warmup = new CloudProgramWarmup()
    warmup.compile(f.renderer, f.scene, f.camera)
    f.programReady()
    expect(warmup.ready()).toBe(false)
    expect(f.program.getUniforms).not.toHaveBeenCalled()
    f.ready()
    expect(warmup.ready()).toBe(true)
  })
  it('keeps the endpoint pending until compilation finishes without submitting draws or timers', () => {
    const f = fixture(),
      warmup = new CloudProgramWarmup()
    warmup.compile(f.renderer, f.scene, f.camera)
    expect(warmup.ready()).toBe(false)
    expect(f.program.getUniforms).not.toHaveBeenCalled()
    f.ready()
    expect(warmup.ready()).toBe(true)
    expect(f.program.getUniforms).toHaveBeenCalledOnce()
    expect(f.renderer.debug.checkShaderErrors).toBe(true)
    // Warmup does not own shaders: disposing the real owner is still the only release.
    expect(f.program.program).toBeDefined()
  })
  it('leaves failed-program diagnostics intact for the checked render path', () => {
    const f = fixture(true, false),
      warmup = new CloudProgramWarmup()
    warmup.compile(f.renderer, f.scene, f.camera)
    f.ready()
    expect(warmup.ready()).toBe(true)
    expect(f.program.getUniforms).not.toHaveBeenCalled()
    expect(f.renderer.debug.checkShaderErrors).toBe(true)
  })
  it('clears pending work synchronously and never polls a retired program', () => {
    const f = fixture(),
      warmup = new CloudProgramWarmup()
    warmup.compile(f.renderer, f.scene, f.camera)
    warmup.clear()
    expect(warmup.ready()).toBe(true)
    expect(f.program.isReady).not.toHaveBeenCalled()
  })
  it('uses the existing synchronous draw path when parallel compilation is unavailable', () => {
    const f = fixture(false),
      warmup = new CloudProgramWarmup()
    warmup.compile(f.renderer, f.scene, f.camera)
    expect(warmup.ready()).toBe(true)
    expect(f.renderer.compile).not.toHaveBeenCalled()
  })
})
