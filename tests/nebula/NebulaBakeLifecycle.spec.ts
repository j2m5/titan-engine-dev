import { Color, PerspectiveCamera, Vector2, type WebGLRenderer } from 'three'
import { Nebula } from '@/core/renderables/Nebula'
import { NebulaBakeQueue } from '@/core/renderables/Nebula/volume/NebulaBakeQueue'
import { NebulaVolume } from '@/core/renderables/Nebula/volume/NebulaVolume'

function setup(maxTextureBytes = 64 * 1024 ** 2) {
  const canvas = new EventTarget()
  const render = vi.fn()
  const renderer = {
    domElement: canvas, render,
    getSize: (v: Vector2) => v.set(1024, 1024),
    getRenderTarget: () => null, getActiveCubeFace: () => 0, getActiveMipmapLevel: () => 0,
    setRenderTarget: vi.fn(), getClearColor: (c: Color) => c.set(0), getClearAlpha: () => 1,
    setClearColor: vi.fn(), clear: vi.fn()
  } as unknown as WebGLRenderer
  const queue = new NebulaBakeQueue({ maxStepsPerFrame: 4, maxCpuMs: Infinity, maxTextureBytes })
  const camera = new PerspectiveCamera(50, 1, 0.01, 1e9)
  camera.position.z = 1e6
  const create = () => new Nebula(renderer, { size: 1, quality: { bakeResolution: 64 } }, null, queue)
  const volumeOf = (nebula: Nebula) => nebula.children.find(c => c instanceof NebulaVolume) as NebulaVolume
  const frame = (nebula: Nebula) => { nebula.updateView(camera); queue.pumpFrame() }
  return { canvas, renderer, render, queue, camera, create, volumeOf, frame }
}

describe('Nebula bake lifecycle', () => {
  it('fades in a complete adaptive bake, reduces only live samples in motion and settles at full quality', () => {
    const { renderer, render, camera, queue, frame, volumeOf } = setup()
    const nebula = new Nebula(renderer, { size: 1, quality: { adaptive: true, bake3DTexture: false, maxSteps: 96 } }, null, queue)
    const u = volumeOf(nebula).material.uniforms
    const steps = () => [u.uMaxSteps.value, u.uLightSteps.value]
    const tiles: number[][] = []
    render.mockImplementation(() => { tiles.push(steps()) })
    try {
      frame(nebula)
      camera.position.z *= 0.9
      for (let i = 0; i < 3; i++) frame(nebula)
      expect(u.uLodBlend.value).toBeGreaterThan(0)
      expect(u.uLodBlend.value).toBeLessThan(1)
      expect(steps()).toEqual([48, 4])
      expect(tiles).toEqual(Array(16).fill([96, 6]))
      for (let i = 0; i < 12; i++) frame(nebula)
      expect(u.uLodBlend.value).toBe(0)
      expect(steps()).toEqual([96, 6])
      camera.position.z = 2
      frame(nebula)
      expect(steps()).toEqual([48, 4])
      nebula.params.quality.forceLOD = 'raymarch'
      frame(nebula)
      expect(steps()).toEqual([96, 6])
      expect(u.uLodBlend.value).toBe(1)
    } finally { nebula.dispose() }
  })

  it('keeps parallax errors within a few pixels when approaching a detailed nebula', () => {
    const { renderer, camera, queue, frame, volumeOf } = setup()
    const nebula = new Nebula(renderer, {
      size: 1, shape: 'shell', morphology: 'ionized', quality: { adaptive: true, bake3DTexture: false }
    }, null, queue)
    const blend = volumeOf(nebula).material.uniforms.uLodBlend
    try {
      camera.position.z = 16
      for (let i = 0; i < 16; i++) frame(nebula)
      expect(blend.value).toBe(0)
      camera.position.z = 15.9
      frame(nebula)
      expect(queue.pendingCount).toBe(0)
      camera.position.z = 8
      frame(nebula)
      expect(blend.value).toBe(1)
      expect(queue.pendingCount).toBe(1)
      for (let i = 0; i < 14; i++) frame(nebula)
      expect(blend.value).toBe(0)
      expect(queue.pendingCount).toBe(0)
    } finally { nebula.dispose() }
  })

  it('finishes at most one moving impostor, then refreshes at the settled viewpoint', () => {
    const { renderer, render, camera, queue, frame, volumeOf } = setup()
    const nebula = new Nebula(renderer, {
      size: 1, shape: 'shell', morphology: 'ionized', quality: { adaptive: true, bake3DTexture: false }
    }, null, queue)
    const blend = volumeOf(nebula).material.uniforms.uLodBlend
    try {
      camera.position.z = 8
      for (let i = 0; i < 16; i++) frame(nebula)
      expect(blend.value).toBe(0)
      render.mockClear()
      for (let i = 1; i <= 38; i++) {
        camera.position.z = 8 - i * 0.11
        frame(nebula)
      }
      expect(render).toHaveBeenCalledTimes(16)
      expect(blend.value).toBe(1)
      for (let i = 0; i < 20; i++) frame(nebula)
      expect(render).toHaveBeenCalledTimes(32)
      expect(blend.value).toBeGreaterThan(0)
      expect(blend.value).toBeLessThan(1)
      expect(queue.pendingCount).toBe(0)
    } finally { nebula.dispose() }
  })

  it('spends some of the reduced pixel budget on sampling narrow sheets in flight', () => {
    const { renderer, camera, queue, frame, volumeOf } = setup()
    const nebula = new Nebula(renderer, {
      size: 1, morphology: 'shock',
      quality: { adaptive: true, bake3DTexture: false, resolutionScale: 0.5, maxSteps: 112 }
    }, null, queue)
    const steps = volumeOf(nebula).material.uniforms.uMaxSteps
    try {
      camera.position.z = 2
      frame(nebula)
      camera.position.z = 1.8
      frame(nebula)
      expect(steps.value).toBeGreaterThan(48)
      expect(steps.value).toBeLessThan(112)
      nebula.params.quality.maxSteps = 40
      frame(nebula)
      expect(steps.value).toBe(40)
    } finally { nebula.dispose() }
  })

  it('uses the higher resolution only with a complete field, including after context restoration', () => {
    const { renderer, camera, queue, frame, canvas, volumeOf } = setup()
    const nebula = new Nebula(renderer, {
      size: 1, shape: 'shell', morphology: 'shock',
      quality: { adaptive: true, bakeResolution: 64, resolutionScale: 0.75, temporalBlend: 0.9 }
    }, null, queue)
    const volume = volumeOf(nebula)
    try {
      camera.position.z = 2
      frame(nebula)
      expect(volume.resolutionScale).toBe(0.5)
      nebula.params.quality.forceLOD = 'raymarch'
      frame(nebula)
      expect(volume.resolutionScale).toBe(0.75)
      nebula.params.quality.forceLOD = 'auto'
      for (let i = 0; i < 32; i++) frame(nebula)
      expect(volume.resolutionScale).toBe(0.75)
      canvas.dispatchEvent(new Event('webglcontextrestored'))
      frame(nebula)
      expect(volume.resolutionScale).toBe(0.5)
      expect(nebula.params.quality.resolutionScale).toBe(0.75)
    } finally { nebula.dispose() }
  })

  it('keeps the sampling budget of baked thin walls in flight while limiting shadow steps', () => {
    const { renderer, camera, queue, frame, volumeOf } = setup()
    const nebula = new Nebula(renderer, {
      size: 1, shape: 'shell', morphology: 'shock',
      quality: { adaptive: true, bakeResolution: 64, resolutionScale: 0.75, maxSteps: 96, lightSteps: 6 }
    }, null, queue)
    const u = volumeOf(nebula).material.uniforms
    try {
      camera.position.z = 2
      frame(nebula)
      camera.position.z = 1.9
      frame(nebula)
      expect(u.uMaxSteps.value).toBeLessThan(96)
      for (let i = 0; i < 32; i++) frame(nebula)
      expect(u.uDensityReady.value).toBe(1)
      camera.position.z = 1.8
      frame(nebula)
      expect(u.uMaxSteps.value).toBe(96)
      expect(u.uLightSteps.value).toBe(4)
    } finally { nebula.dispose() }
  })

  it('defers tiny fields with a reusable 1 KiB texture and releases below the hysteresis band', () => {
    const { renderer, camera, queue, frame, canvas, volumeOf } = setup()
    const nebula = new Nebula(renderer, { size: 1, quality: { adaptive: true, deferBelowPx: 4 } }, null, queue)
    const material = volumeOf(nebula).material
    const tiny = material.uniforms.uDensityTex.value
    const dispose = vi.fn()
    try {
      expect(queue.allocatedBytes).toBe(0)
      expect(tiny?.image.data.byteLength).toBe(1024)
      expect(tiny.image.data.some((v: number) => v > 0)).toBe(true)
      tiny.addEventListener('dispose', dispose)
      expect(material.defines.NEB_BAKED_ONLY).toBeDefined()
      canvas.dispatchEvent(new Event('webglcontextrestored'))
      frame(nebula)
      expect(material.uniforms.uDensityTex.value).toBe(tiny)
      expect(queue.pendingCount).toBe(0)
      expect(volumeOf(nebula).visible).toBe(true)
      camera.position.z = 200
      frame(nebula)
      expect(queue.pendingCount).toBe(1)
      camera.position.z = 350
      frame(nebula)
      expect(queue.allocatedBytes).toBeGreaterThan(0)
      for (let i = 0; i < 32; i++) frame(nebula)
      expect(material.uniforms.uDensityTex.value).not.toBe(tiny)
      camera.position.z = 1000
      frame(nebula)
      expect(queue.allocatedBytes).toBe(0)
      expect(queue.pendingCount).toBe(0)
      expect(material.uniforms.uDensityTex.value).toBe(tiny)
    } finally { nebula.dispose() }
    expect(dispose).toHaveBeenCalledTimes(1)
  })

  it('skips offscreen impostors without culling a distant object at the edge or beyond far', () => {
    const { renderer, camera, queue, frame, volumeOf } = setup()
    const nebula = new Nebula(renderer, { size: 1, quality: { adaptive: true, bake3DTexture: false } }, null, queue)
    camera.position.z = 100
    camera.far = 10
    camera.updateProjectionMatrix()
    try {
      camera.lookAt(0, 0, 200)
      frame(nebula)
      expect(queue.pendingCount).toBe(0)
      camera.lookAt(0, 0, 0)
      nebula.position.x = 47
      frame(nebula)
      expect(queue.pendingCount).toBe(1)
      expect(volumeOf(nebula).visible).toBe(true)
      nebula.position.x = 70
      frame(nebula)
      expect(queue.pendingCount).toBe(0)
      expect(volumeOf(nebula).visible).toBe(false)
    } finally { nebula.dispose() }
  })

  it('releases a deferred field when flying away with the cloud behind the camera', () => {
    const { renderer, camera, queue, frame, volumeOf } = setup()
    const nebula = new Nebula(renderer, { size: 1, quality: { adaptive: true, deferBelowPx: 4, bakeResolution: 64 } }, null, queue)
    try {
      camera.position.z = 100
      frame(nebula)
      expect(queue.allocatedBytes).toBeGreaterThan(0)
      camera.position.z = -1000
      frame(nebula)
      expect(volumeOf(nebula).visible).toBe(false)
      expect(queue.allocatedBytes).toBe(0)
      expect(queue.pendingCount).toBe(0)
    } finally { nebula.dispose() }
  })

  it.each([false, true])('pauses offscreen density and resumes only valid slices (restore=%s)', (restore) => {
    const { renderer, camera, queue, canvas, frame, render, volumeOf } = setup()
    const nebula = new Nebula(renderer, { size: 1, quality: { adaptive: true, bakeResolution: 64 } }, null, queue)
    const ready = volumeOf(nebula).material.uniforms.uDensityReady
    try {
      frame(nebula)
      expect(render).toHaveBeenCalledTimes(4)
      camera.lookAt(0, 0, 2e6)
      frame(nebula)
      expect(queue.pendingCount).toBe(0)
      if (restore) canvas.dispatchEvent(new Event('webglcontextrestored'))
      queue.pumpFrame()
      expect(queue.pendingCount).toBe(0)
      expect(render).toHaveBeenCalledTimes(4)
      camera.lookAt(0, 0, 0)
      const remainingFrames = restore ? 16 : 15
      for (let i = 0; i < remainingFrames - 1; i++) frame(nebula)
      expect(ready.value).toBe(0)
      frame(nebula)
      expect(ready.value).toBe(1)
      expect(render).toHaveBeenCalledTimes(restore ? 68 : 64)
    } finally { nebula.dispose() }
  })

  it('keeps the live fallback after an initial bake failure and prepares the other nebula', async () => {
    const { create, volumeOf, render, queue } = setup()
    const first = create(), second = create()
    const error = vi.spyOn(console, 'error').mockImplementation(() => {})
    try {
      render.mockImplementationOnce(() => { throw new Error('initial density failure') })
      await expect(queue.prepareInitial()).resolves.toBeUndefined()
      expect(volumeOf(first).visible).toBe(true)
      expect(volumeOf(first).material.uniforms.uDensityReady.value).toBe(0)
      expect(volumeOf(first).material.uniforms.uLodBlend.value).toBe(1)
      expect(volumeOf(second).material.uniforms.uDensityReady.value).toBe(1)
      expect(queue.pendingCount).toBe(0)
      expect(error).toHaveBeenCalledWith(expect.any(String), expect.objectContaining({ message: 'initial density failure' }))
    } finally { first.dispose(); second.dispose(); error.mockRestore() }
  })

  it('submits no constructor work and publishes only complete density and impostor generations', () => {
    const { create, volumeOf, frame, render, queue } = setup()
    const nebula = create()
    const material = volumeOf(nebula).material, u = material.uniforms, initialVersion = material.version
    try {
      expect(render).not.toHaveBeenCalled()
      expect(u.uDensityReady.value).toBe(0)
      for (let i = 0; i < 15; i++) frame(nebula)
      expect(render).toHaveBeenCalledTimes(60)
      expect(u.uDensityReady.value).toBe(0)
      expect(u.uLodBlend.value).toBe(1)
      expect(material.version).toBe(initialVersion)
      frame(nebula)
      expect(u.uDensityReady.value).toBe(1)
      expect(material.version).toBe(initialVersion + 1)
      expect(u.uDensityTex.value).not.toBeNull()
      for (let i = 0; i < 3; i++) frame(nebula)
      expect(u.uLodBlend.value).toBe(1)
      frame(nebula)
      expect(u.uLodBlend.value).toBe(0)
      expect(u.uImpostorMap.value).not.toBeNull()
      expect(queue.pendingCount).toBe(0)
    } finally { nebula.dispose() }
    expect(queue.allocatedBytes).toBe(0)
  })

  it('shares the per-frame and memory limits, then admits a waiting nebula after disposal', () => {
    const bytes = 64 ** 3 * 2 + 2 * 512 ** 2 * 8
    const { create, volumeOf, frame, render, queue } = setup(bytes)
    const first = create()
    const second = create()
    try {
      frame(second)
      expect(render).toHaveBeenCalledTimes(4)
      expect(queue.allocatedBytes).toBe(bytes)
      expect(volumeOf(second).material.uniforms.uDensityReady.value).toBe(0)
      first.dispose()
      expect(queue.pendingCount).toBe(0)
      frame(second)
      expect(render).toHaveBeenCalledTimes(8)
      expect(queue.allocatedBytes).toBe(bytes)
      for (let i = 0; i < 19; i++) frame(second)
      expect(volumeOf(second).material.uniforms.uLodBlend.value).toBe(0)
    } finally { first.dispose(); second.dispose() }
    expect(queue.allocatedBytes).toBe(0)
    expect(queue.pendingCount).toBe(0)
  })

  it('restoration cancels partial work, falls back to live rendering and obeys the same budget', () => {
    const { create, volumeOf, frame, canvas, render, queue } = setup()
    const nebula = create()
    const material = volumeOf(nebula).material, u = material.uniforms
    try {
      for (let i = 0; i < 20; i++) frame(nebula)
      expect(u.uLodBlend.value).toBe(0)
      const readyVersion = material.version
      render.mockClear()
      canvas.dispatchEvent(new Event('webglcontextrestored'))
      expect(render).not.toHaveBeenCalled()
      expect(u.uDensityReady.value).toBe(0)
      expect(u.uLodBlend.value).toBe(1)
      expect(material.version).toBe(readyVersion + 1)
      for (let i = 0; i < 19; i++) frame(nebula)
      expect(u.uLodBlend.value).toBe(1)
      frame(nebula)
      expect(u.uLodBlend.value).toBe(0)
      expect(render).toHaveBeenCalledTimes(80)
      expect(material.version).toBe(readyVersion + 2)
    } finally { nebula.dispose() }
    canvas.dispatchEvent(new Event('webglcontextrestored'))
    queue.pumpFrame()
    expect(render).toHaveBeenCalledTimes(80)
  })

  it('a failed job releases its reservation and leaves a visible live fallback without retrying every frame', () => {
    const { create, volumeOf, frame, render, queue } = setup()
    const nebula = create()
    try {
      render.mockImplementationOnce(() => { throw new Error('GPU failure') })
      expect(() => frame(nebula)).toThrow('GPU failure')
      expect(queue.pendingCount).toBe(0)
      expect(queue.allocatedBytes).toBe(0)
      expect(volumeOf(nebula).visible).toBe(true)
      expect(volumeOf(nebula).material.uniforms.uLodBlend.value).toBe(1)
      frame(nebula)
      expect(render).toHaveBeenCalledTimes(1)
    } finally { nebula.dispose() }
  })

  it('returns to the procedural program when impostor baking fails after density is ready', () => {
    const { create, volumeOf, frame, render, queue } = setup()
    const nebula = create(), material = volumeOf(nebula).material
    try {
      for (let i = 0; i < 16; i++) frame(nebula)
      expect(material.uniforms.uDensityReady.value).toBe(1)
      const readyVersion = material.version
      render.mockImplementationOnce(() => { throw new Error('Impostor GPU failure') })
      expect(() => frame(nebula)).toThrow('Impostor GPU failure')
      expect(material.version).toBe(readyVersion + 1)
      expect(material.uniforms.uDensityReady.value).toBe(0)
      expect(material.uniforms.uDensityTex.value).toBeNull()
      expect(material.uniforms.uLodBlend.value).toBe(1)
      expect(queue.pendingCount).toBe(0)
      expect(queue.allocatedBytes).toBe(0)
    } finally { nebula.dispose() }
  })

  it.each([5, 18])('abandons an incomplete generation on context restore (after %s frames)', (frames) => {
    const { create, volumeOf, frame, canvas, render, queue } = setup()
    const nebula = create()
    try {
      for (let i = 0; i < frames; i++) frame(nebula)
      expect(queue.pendingCount).toBe(1)
      render.mockClear()
      canvas.dispatchEvent(new Event('webglcontextrestored'))
      expect(render).not.toHaveBeenCalled()
      const u = volumeOf(nebula).material.uniforms
      expect(u.uDensityReady.value).toBe(0)
      expect(u.uLodBlend.value).toBe(1)
      for (let i = 0; i < 20; i++) frame(nebula)
      expect(render).toHaveBeenCalledTimes(80)
      expect(u.uLodBlend.value).toBe(0)
      expect(queue.pendingCount).toBe(0)
    } finally { nebula.dispose() }
    expect(queue.allocatedBytes).toBe(0)
  })
})
