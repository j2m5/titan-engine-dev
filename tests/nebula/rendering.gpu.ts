import {
  Color, Data3DTexture, DataTexture, DataUtils, FloatType, HalfFloatType, Object3D, PerspectiveCamera, RedFormat, Scene, Vector2, Vector3,
  WebGL3DRenderTarget, WebGLRenderer, WebGLRenderTarget
} from 'three'
import { mergeNebulaParams, type DeepPartial, type NebulaParams } from '@/core/renderables/Nebula/NebulaParams'
import { NebulaVolume } from '@/core/renderables/Nebula/volume/NebulaVolume'
import { NebulaDensityBaker } from '@/core/renderables/Nebula/volume/NebulaDensityBaker'
import { tinyDensityTexture } from '@/core/renderables/Nebula/volume/tinyDensityTexture'
import { IMPOSTOR_FRAME_FILL } from '@/core/renderables/Nebula/volume/lod'
import { ImpostorBaker } from '@/core/renderables/Nebula/volume/ImpostorBaker'
import { DEPTH_VOLUME_LAYER } from '@/core/graphic/passes/DepthVolume'
import { Nebula } from '@/core/renderables/Nebula'
import { nebulaParamsFromData, type NebulaRenderingData } from '@/core/renderables/Nebula/NebulaRenderingData'
import { RenderingObjects } from '@storage/database/renderingObjects'
import { Scenarios } from '@/config/scenarios'
import { three } from '@/config/three'
import { fromAstronomicalUnits } from '@/core/helpers/scaling'

const SIZE = 64

function capture(renderer: WebGLRenderer, scene: Scene, camera: PerspectiveCamera, requireSignal = true, size = SIZE): Float32Array {
  const target = new WebGLRenderTarget(size, size, { type: HalfFloatType })
  try {
    renderer.setRenderTarget(target)
    renderer.render(scene, camera)
    const half = new Uint16Array(size * size * 4)
    renderer.readRenderTargetPixels(target, 0, 0, size, size, half)
    if (renderer.getContext().getError()) throw new Error('Nebula: WebGL error during capture')
    const pixels = Float32Array.from(half, value => DataUtils.fromHalfFloat(value))
    if (pixels.some(value => !Number.isFinite(value) || value < 0)) throw new Error('Nebula: invalid HDR channel')
    if (requireSignal && pixels.reduce((sum, value) => sum + value, 0) < 1) throw new Error('Nebula: empty reference image')
    return pixels
  } finally {
    renderer.setRenderTarget(null)
    target.dispose()
  }
}

/** At the four-pixel handoff, integrated light matters more than exact texel positions. */
export function checkNebulaDeferredLight(): number[] {
  const renderer = new WebGLRenderer()
  renderer.setClearColor(0, 0)
  const camera = new PerspectiveCamera(50, 1, 0.01, 100)
  camera.layers.enable(DEPTH_VOLUME_LAYER)
  const scene = new Scene()
  const baker = new NebulaDensityBaker(renderer, 128)
  const ratios: number[] = []
  const energy = () => capture(renderer, scene, camera).reduce((s, value, i) => s + (i % 4 === 3 ? 0 : value), 0)
  try {
    for (const id of [137, 138]) {
      const params = nebulaParamsFromData(RenderingObjects.find(row => row.actorId === id)!.data)
      const volume = new NebulaVolume(params)
      const tiny = tinyDensityTexture(params)
      scene.add(volume)
      try {
        const texture = baker.bake(params)
        for (const direction of [new Vector3(0, 1, 1), new Vector3(1, 0, 0)]) {
          camera.position.copy(direction).setLength(5)
          camera.lookAt(0, 0, 0)
          volume.material.setBakedDensityTexture(texture)
          const reference = energy()
          volume.material.setBakedDensityTexture(tiny)
          ratios.push(energy() / reference)
        }
      } finally { scene.remove(volume); tiny.dispose(); disposeVolume(volume) }
    }
    if (!ratios.every(ratio => ratio > 0.75 && ratio < 1.25)) throw new Error(`Deferred gas light: ${ratios}`)
    return ratios
  } finally { baker.dispose(); renderer.dispose(); renderer.forceContextLoss() }
}

/**
 * With the shock field and its colours held fixed, the shape affects only
 * sample placement. Compare both paths to a dense reference.
 */
export function checkNebulaShellSampling(): number[] {
  const renderer = new WebGLRenderer()
  renderer.setClearColor(0, 0)
  const camera = new PerspectiveCamera(50, 1, 0.01, 100)
  camera.layers.enable(DEPTH_VOLUME_LAYER)
  const scene = new Scene()
  const baker = new NebulaDensityBaker(renderer, 128)
  const params = nebulaParamsFromData(RenderingObjects.find(row => row.actorId === 143)!.data)
  const volume = new NebulaVolume(params)
  scene.add(volume)
  try {
    volume.material.setBakedDensityTexture(baker.bake(params))
    const sample = (shape: 'shell' | 'ellipsoid', maxSteps: number) => {
      volume.material.setUniformsFromParams(mergeNebulaParams({ shape, quality: { maxSteps } }, params))
      return capture(renderer, scene, camera)
    }
    const ratios: number[] = []
    for (const z of [2.4, 0.25]) {
      camera.position.set(0.13, 0.1, z)
      const reference = sample('ellipsoid', 256)
      const linear = relativeError(reference, sample('ellipsoid', 64))
      const focused = relativeError(reference, sample('shell', 64))
      ratios.push(focused / linear)
    }
    if (!ratios.every(v => v < 0.85)) throw new Error(`Insufficient shell sampling gain: ${ratios}`)
    return ratios
  } finally { disposeVolume(volume); baker.dispose(); renderer.dispose(); renderer.forceContextLoss() }
}

/** Measure a small, rolled Crab against the same impostor integrated over
 * each output pixel. The reference uses an independent, finer screen grid. */
export function checkNebulaDistantSampling(): number {
  const renderer = new WebGLRenderer()
  renderer.setClearColor(0, 0)
  const camera = new PerspectiveCamera(50, 1, 0.01, 100)
  camera.layers.enable(DEPTH_VOLUME_LAYER)
  camera.position.set(0, 4, 4)
  camera.lookAt(0, 0, 0)
  camera.rotateZ(0.31)
  const scene = new Scene()
  const params = nebulaParamsFromData(RenderingObjects.find(row => row.actorId === 143)!.data)
  const volume = new NebulaVolume(params)
  const field = new NebulaDensityBaker(renderer, 128)
  const baker = new ImpostorBaker(renderer, 256)
  try {
    volume.material.setBakedDensityTexture(field.bake(params))
    const texture = baker.bake(volume, camera, new Vector3(), 1)
    const plane = new Object3D()
    plane.scale.setScalar(1 / IMPOSTOR_FRAME_FILL)
    plane.quaternion.copy(baker.orientation)
    volume.setImpostor(texture, plane)
    volume.material.uniforms.uLodBlend.value = 0
    scene.add(volume)
    const factor = 8, large = SIZE * factor
    const dense = capture(renderer, scene, camera, true, large)
    const far = capture(renderer, scene, camera)
    const reference = new Float32Array(far.length)
    for (let y = 0; y < large; y++) for (let x = 0; x < large; x++) {
      const index = 4 * (Math.floor(y / factor) * SIZE + Math.floor(x / factor))
      for (let c = 0; c < 3; c++) reference[index + c] += dense[4 * (y * large + x) + c] / (factor * factor)
    }
    let error = 0, signal = 0
    for (let i = 0; i < far.length; i++) if (i % 4 !== 3) {
      error += Math.abs(far[i] - reference[i])
      signal += reference[i]
    }
    const ratio = error / signal
    if (!(ratio < 0.08)) throw new Error(`Distant filament sampling error: ${ratio}`)
    return ratio
  } finally {
    baker.dispose(); field.dispose(); disposeVolume(volume)
    renderer.dispose(); renderer.forceContextLoss()
  }
}

/** The flight budget must resolve thin emitting layers in a single frame,
 * before temporal history or reduced-resolution reconstruction can help. */
export function checkNebulaFlightSampling(): Record<string, number> {
  const renderer = new WebGLRenderer()
  renderer.setClearColor(0, 0)
  const camera = new PerspectiveCamera(35, 1, 0.01, 100)
  camera.layers.enable(DEPTH_VOLUME_LAYER)
  const scene = new Scene()
  const baker = new NebulaDensityBaker(renderer, 128)
  const errors: Record<string, number> = {}
  try {
    for (const [id, eye, look] of [
      [143, [0.32, 0.25, 1.1], [-0.03, 0.22, 0]],
      [112, [0.24, -0.08, 0.64], [0.9, 0.63, 0.36]],
      [115, [-0.08, 0.31, 1.056], [-0.32, 0.56, 0]],
      [100, [0, 1.31, 1.79], [0, 0, 0]]
    ] as const) {
      const params = nebulaParamsFromData(RenderingObjects.find(row => row.actorId === id)!.data)
      const volume = new NebulaVolume(params)
      scene.add(volume)
      try {
        camera.position.fromArray(eye)
        camera.lookAt(new Vector3().fromArray(look))
        volume.material.setBakedDensityTexture(baker.bake(params))
        const steps = volume.material.uniforms.uMaxSteps
        steps.value = 256
        const dense = capture(renderer, scene, camera)
        steps.value = 80
        const flight = capture(renderer, scene, camera)
        // A smooth absorption channel can mask large errors in the light.
        let error = 0, signal = 0
        for (let i = 0; i < dense.length; i++) if (i % 4 !== 3) {
          error += Math.abs(dense[i] - flight[i])
          signal += dense[i]
        }
        errors[id] = error / signal
      } finally { disposeVolume(volume) }
    }
    if (Object.values(errors).some(e => !Number.isFinite(e) || e > 0.05)) throw new Error(`Flight sampling error: ${JSON.stringify(errors)}`)
    return errors
  } finally { baker.dispose(); renderer.dispose(); renderer.forceContextLoss() }
}

/** A previous view turns edge-on while the new 16-tile impostor is unpublished. */
export function checkNebulaCameraTurn(): number[] {
  const renderer = new WebGLRenderer()
  renderer.setSize(256, 256)
  renderer.setClearColor(0, 0)
  const scene = new Scene()
  const camera = new PerspectiveCamera(50, 1, 0.01, 100)
  camera.layers.enable(DEPTH_VOLUME_LAYER)
  const signals: number[] = []
  try {
    for (const id of [72, 91]) { // Ring and W26
      const params = nebulaParamsFromData(RenderingObjects.find(row => row.id === id)!.data as NebulaRenderingData)
      params.size = 1
      params.quality.bakeResolution = 64
      const nebula = new Nebula(renderer, params)
      const volume = nebula.children[0] as NebulaVolume
      scene.add(nebula)
      try {
        camera.position.set(0, 0, 5.8)
        camera.lookAt(0, 0, 0)
        const frame = () => { nebula.updateView(camera); nebula.bakeQueue.pumpFrame() }
        for (let i = 0; i < 160 && volume.material.uniforms.uLodBlend.value !== 0; i++) frame()
        if (volume.material.uniforms.uLodBlend.value !== 0) throw new Error('Expected an initial far impostor')
        camera.position.set(5.8, 0, 0)
        camera.lookAt(0, 0, 0)
        frame()
        if (!nebula.bakeQueue.pendingCount) throw new Error('Expected an incomplete camera turn bake')
        const rgb = () => capture(renderer, scene, camera, false).reduce((sum, v, i) => sum + (i % 4 === 3 ? 0 : v), 0)
        const first = rgb()
        nebula.params.quality.forceLOD = 'raymarch'
        nebula.updateView(camera)
        const live = rgb()
        if (live <= 0 || first < live * 0.8) throw new Error(`Nebula ${id} disappeared during turn: ${first} vs ${live}`)
        signals.push(first / live)
      } finally { scene.remove(nebula); nebula.dispose() }
    }
    return signals
  } finally { renderer.dispose(); renderer.forceContextLoss() }
}

/** The production near/far ratio can mask proxy clipping when projected z rounds to w. */
export function checkNebulaDistantViews(): number[] {
  const renderer = new WebGLRenderer()
  renderer.setSize(SIZE, SIZE)
  renderer.setClearColor(0, 0)
  const scene = new Scene()
  const camera = new PerspectiveCamera(three.camera.fov, 1, fromAstronomicalUnits(1), three.camera.far)
  camera.layers.enable(DEPTH_VOLUME_LAYER)
  const baker = new NebulaDensityBaker(renderer, 64)
  const errors: number[] = []
  try {
    for (const [scenario, rowId] of [[9, 70], [10, 72], [11, 74]]) {
      const params = nebulaParamsFromData(RenderingObjects.find(row => row.id === rowId)!.data as NebulaRenderingData)
      const volume = new NebulaVolume(params)
      scene.add(volume)
      try {
        volume.scale.setScalar(params.size)
        volume.material.setBakedDensityTexture(baker.bake(params))
        camera.position.set(...Scenarios.find(item => item.id === scenario)!.defaultCameraPosition)
        camera.lookAt(0, 0, 0)
        camera.far = fromAstronomicalUnits(400000)
        camera.updateProjectionMatrix()
        const reference = capture(renderer, scene, camera)
        camera.far = three.camera.far
        camera.updateProjectionMatrix()
        const error = relativeError(reference, capture(renderer, scene, camera, false))
        if (error > 0.002) throw new Error(`Nebula ${rowId} clipped by far plane: ${error}`)
        errors.push(error)
      } finally { disposeVolume(volume) }
    }
    return errors
  } finally { baker.dispose(); renderer.dispose(); renderer.forceContextLoss() }
}

/** Homogeneous media have an analytic integral independent of march subdivisions. */
export function checkNebulaAbsorption(): { expectedAlpha: number; alphas: number[] } {
  const renderer = new WebGLRenderer()
  renderer.setSize(SIZE, SIZE)
  renderer.setClearColor(0, 0)
  const scene = new Scene()
  const camera = new PerspectiveCamera(50, 1, 0.01, 100)
  camera.position.z = 3
  camera.layers.enable(DEPTH_VOLUME_LAYER)
  const field = new Float32Array(8).fill(0.5)
  const texture = new Data3DTexture(field, 2, 2, 2)
  texture.format = RedFormat
  texture.type = FloatType
  texture.needsUpdate = true
  const volume = new NebulaVolume(mergeNebulaParams({ density: 0.8, dust: { strength: 0 } }))
  volume.material.setBakedDensityTexture(texture)
  scene.add(volume)
  const center = ((SIZE / 2) * SIZE + SIZE / 2) * 4 + 3
  const raySlope = Math.tan(25 * Math.PI / 180) / SIZE
  const pathLength = 2 * Math.sqrt(1 + 2 * raySlope * raySlope)
  const expectedAlpha = 1 - Math.exp(-0.5 * 0.8 * pathLength)
  const alphas: number[] = []
  try {
    for (const steps of [8, 32, 128]) {
      volume.material.uniforms.uMaxSteps.value = steps
      alphas.push(capture(renderer, scene, camera)[center])
    }
    // A warped shell can extend outside either analytic boundary. Focusing
    // samples must still integrate the complete path, even through the centre.
    const filled = capture(renderer, scene, camera)
    volume.material.setUniformsFromParams(mergeNebulaParams({
      shape: 'shell', morphology: 'shock', density: 0.8, dust: { strength: 0 }, quality: { maxSteps: 32 }
    }))
    const weighted = capture(renderer, scene, camera)
    for (let i = 3; i < weighted.length; i += 4) {
      if (Math.abs(weighted[i] - filled[i]) > 0.001) throw new Error('Shell sampling changed the integration length')
    }
    // A very faint field exercises the shortened sampling budget. Scale
    // extinction inversely to keep the optical thickness measurable.
    field.fill(0.0023)
    texture.needsUpdate = true
    volume.material.uniforms.uDensityScale.value = 0.4 / field[0]
    for (const steps of [8, 16, 19, 96, 255]) {
      volume.material.uniforms.uMaxSteps.value = steps
      const alpha = capture(renderer, scene, camera)[center]
      if (Math.abs(alpha - expectedAlpha) > 0.001) throw new Error(`Incomplete sparse path at ${steps} steps: ${alpha}`)
    }
    volume.material.uniforms.uDensityScale.value = 0
    const empty = capture(renderer, scene, camera, false)
    if (empty.some(value => value !== 0)) throw new Error('Zero-density nebula is not transparent')
    if (alphas.some(alpha => Math.abs(alpha - expectedAlpha) > 0.001)) {
      throw new Error(`Nebula absorption depends on steps: ${JSON.stringify({ expectedAlpha, alphas })}`)
    }
    return { expectedAlpha, alphas }
  } finally {
    disposeVolume(volume)
    texture.dispose()
    renderer.dispose()
    renderer.forceContextLoss()
  }
}

/** LOD at one camera must be an exact premultiplied mix of the two endpoints. */
export function checkNebulaLodComposition(overrides: DeepPartial<NebulaParams> = {}): { imageError: number; endpointDifference: number } {
  const renderer = new WebGLRenderer()
  // Select the middle of the 150..450 CSS-pixel LOD interval, read a small RT.
  renderer.setSize(1024, 1024)
  renderer.setClearColor(0x153050, 0.3)
  const scene = new Scene()
  const camera = new PerspectiveCamera(50, 1, 0.01, 1e12)
  camera.position.z = 1024 / (2 * Math.tan(25 * Math.PI / 180) * 300)
  camera.layers.enable(DEPTH_VOLUME_LAYER)
  const nebula = new Nebula(renderer, { ...overrides, size: 1, quality: { bake3DTexture: false, maxSteps: 32 } })
  const volume = nebula.children[0] as NebulaVolume
  const depth = new DataTexture(new Float32Array(SIZE * SIZE).fill(Math.log2(camera.position.z + 0.2) / Math.log2(camera.far + 1)), SIZE, SIZE, RedFormat, FloatType)
  depth.needsUpdate = true
  scene.add(nebula)
  try {
    let imageError = 0
    let endpointDifference = 0
    for (const scenario of ['base', 'roll', 'translated', 'depth']) {
      if (scenario === 'roll') camera.rotateZ(0.7)
      if (scenario === 'translated') {
        const offset = new Vector3(1e10, -1e10, 1e10)
        nebula.position.copy(offset)
        camera.position.add(offset)
      }
      if (scenario === 'depth') volume.bindSceneDepth(depth, new Vector2(SIZE, SIZE), Math.log2(camera.far + 1))
      nebula.params.quality.forceLOD = 'impostor'
      nebula.updateView(camera)
      for (let frame = 0; frame < 100 && nebula.bakeQueue.pendingCount; frame++) nebula.bakeQueue.pumpFrame()
      if (nebula.bakeQueue.pendingCount) throw new Error('Nebula bake failed to finish')
      const far = capture(renderer, scene, camera)
      nebula.params.quality.forceLOD = 'raymarch'
      nebula.updateView(camera)
      const near = capture(renderer, scene, camera)
      endpointDifference = Math.max(endpointDifference, relativeError(near, far))
      nebula.params.quality.forceLOD = 'auto'
      nebula.updateView(camera)
      const mixed = capture(renderer, scene, camera)
      const expected = Float32Array.from(near, (value, index) => (value + far[index]) * 0.5)
      imageError = Math.max(imageError, relativeError(expected, mixed))
    }
    // A depth cut can make both representations almost empty. Require distinct
    // endpoints somewhere in the probe, while checking the mix in every case.
    if (endpointDifference < 0.001) throw new Error('LOD probe did not exercise distinct endpoints')
    if (imageError > 0.002) throw new Error(`Nebula LOD loses brightness/alpha: ${imageError}`)
    return { imageError, endpointDifference }
  } finally {
    nebula.dispose()
    depth.dispose()
    renderer.dispose()
    renderer.forceContextLoss()
  }
}

/** Backfaces of the enlarged raster proxy must fit the bake camera at diagonal views. */
export function checkNebulaDiagonalBake(): { alpha: number } {
  const renderer = new WebGLRenderer()
  renderer.setSize(SIZE, SIZE)
  const volume = new NebulaVolume(mergeNebulaParams({ density: 1 }))
  const texture = new Data3DTexture(new Float32Array(8).fill(0.5), 2, 2, 2)
  texture.format = RedFormat
  texture.type = FloatType
  texture.needsUpdate = true
  volume.material.setBakedDensityTexture(texture)
  const camera = new PerspectiveCamera()
  camera.position.set(3, 3, 3)
  const baker = new ImpostorBaker(renderer, SIZE)
  const render = renderer.render
  let alpha = 0
  renderer.render = (object, bakeCamera) => {
    render.call(renderer, object, bakeCamera)
    const pixel = new Uint16Array(4)
    renderer.readRenderTargetPixels(renderer.getRenderTarget()!, SIZE / 2, SIZE / 2, 1, 1, pixel)
    alpha = DataUtils.fromHalfFloat(pixel[3])
  }
  try {
    baker.bake(volume, camera, new Vector3(), 1)
    if (alpha < 0.7) throw new Error(`Diagonal nebula bake clipped the proxy: alpha=${alpha}`)
    return { alpha }
  } finally {
    renderer.render = render
    baker.dispose()
    texture.dispose()
    disposeVolume(volume)
    renderer.dispose()
    renderer.forceContextLoss()
  }
}

/** Tiled draws must reproduce one-shot baking; an unfinished density uses live noise. */
export function checkNebulaIncrementalBaking(): { fallbackError: number; densityError: number; impostorError: number } {
  const renderer = new WebGLRenderer()
  renderer.setSize(SIZE, SIZE)
  renderer.setClearColor(0, 0)
  const params = mergeNebulaParams({ seed: 42, noise: { octaves: 3, worleyStrength: 0 }, quality: { maxSteps: 24 } })
  const volume = new NebulaVolume(params)
  const live = new NebulaVolume(mergeNebulaParams({ ...params, quality: { ...params.quality, bake3DTexture: false } }))
  const scene = new Scene()
  const camera = new PerspectiveCamera(50, 1, 0.01, 100)
  camera.position.set(0.4, 0.2, 3)
  camera.lookAt(0, 0, 0)
  camera.layers.enable(DEPTH_VOLUME_LAYER)
  const density = new NebulaDensityBaker(renderer, 16)
  const incremental = new NebulaDensityBaker(renderer, 16)
  const impostor = new ImpostorBaker(renderer, 256)
  const render = renderer.render
  try {
    scene.add(live)
    const liveImage = capture(renderer, scene, camera)
    scene.remove(live)
    scene.add(volume)
    const fallbackError = relativeError(liveImage, capture(renderer, scene, camera))
    volume.material.setBakedDensityTexture(density.bake(params))
    const bakedImage = capture(renderer, scene, camera)
    incremental.start(params)
    for (let layer = 0; layer < 16; layer++) {
      if (incremental.step() !== (layer === 15)) throw new Error('Density completion published at the wrong slice')
    }
    volume.material.setBakedDensityTexture(incremental.texture)
    const densityError = relativeError(bakedImage, capture(renderer, scene, camera))

    let pixels = new Float32Array()
    renderer.render = (object, bakeCamera) => {
      render.call(renderer, object, bakeCamera)
      const target = renderer.getRenderTarget()!
      const half = new Uint16Array(target.width * target.height * 4)
      renderer.readRenderTargetPixels(target, 0, 0, target.width, target.height, half)
      pixels = Float32Array.from(half, value => DataUtils.fromHalfFloat(value))
    }
    const previous = impostor.bake(volume, camera, new Vector3(), 1)
    const reference = pixels
    impostor.begin(volume, camera, new Vector3(), 1)
    // A new frame may update scene transforms while the old bake is incomplete.
    volume.position.x = 50
    volume.updateWorldMatrix(true, false)
    for (let tile = 0; tile < 4; tile++) {
      if (impostor.step() !== (tile === 3)) throw new Error('Impostor completion published at the wrong tile')
      if (tile < 3 && impostor.texture !== previous) throw new Error('Partial impostor was published')
      if (volume.matrixWorld.elements[12] !== 50) throw new Error('Bake did not restore the current world transform')
    }
    const impostorError = relativeError(reference, pixels)
    if (fallbackError > 1e-6 || densityError > 1e-6 || impostorError > 1e-6) {
      throw new Error(`Incremental bake differs: ${JSON.stringify({ fallbackError, densityError, impostorError })}`)
    }
    if (renderer.getContext().getError()) throw new Error('WebGL error during incremental baking')
    return { fallbackError, densityError, impostorError }
  } finally {
    renderer.render = render
    density.dispose()
    incremental.dispose()
    impostor.dispose()
    disposeVolume(volume)
    disposeVolume(live)
    renderer.dispose()
    renderer.forceContextLoss()
  }
}

function relativeError(a: Float32Array, b: Float32Array): number {
  let difference = 0, total = 0
  for (let i = 0; i < a.length; i++) {
    difference += Math.abs(a[i] - b[i])
    total += Math.abs(a[i])
  }
  return difference / Math.max(total, 1e-9)
}

function disposeVolume(volume: NebulaVolume): void {
  volume.removeFromParent()
  volume.dispose()
  volume.geometry.dispose()
  volume.material.dispose()
}

/** Both GPU density paths must respond to seed, and repeat it deterministically. */
export function checkNebulaSeed(): { results: { baked: boolean; repeatError: number; seedDifference: number }[] } {
  const renderer = new WebGLRenderer()
  renderer.setSize(SIZE, SIZE)
  renderer.setClearColor(0, 0)
  const scene = new Scene()
  const camera = new PerspectiveCamera(50, 1, 0.01, 100)
  camera.layers.enable(DEPTH_VOLUME_LAYER)
  camera.position.z = 3
  const results: { baked: boolean; repeatError: number; seedDifference: number }[] = []
  try {
    for (const baked of [false, true]) {
      const images: Float32Array[] = []
      for (const seed of [1337, 1337, 42]) {
        // Isolate density: seeded dust alone must not satisfy this regression.
        const params = mergeNebulaParams({ seed, dust: { strength: 0 }, quality: { bake3DTexture: baked, maxSteps: 32 } })
        const volume = new NebulaVolume(params)
        const baker = baked ? new NebulaDensityBaker(renderer, 32) : null
        try {
          if (baker) volume.material.setBakedDensityTexture(baker.bake(params))
          scene.add(volume)
          images.push(capture(renderer, scene, camera))
        } finally {
          disposeVolume(volume)
          baker?.dispose()
        }
      }
      results.push({ baked, repeatError: relativeError(images[0], images[1]), seedDifference: relativeError(images[0], images[2]) })
    }
    if (results.some(result => result.repeatError > 1e-6 || result.seedDifference < 0.01)) {
      throw new Error(`Nebula seed regression: ${JSON.stringify(results)}`)
    }
    return { results }
  } finally {
    renderer.dispose()
    renderer.forceContextLoss()
  }
}

/** A shared world translation must not change the volume's image. */
export function checkNebulaWorldPrecision(): { imageError: number } {
  const renderer = new WebGLRenderer()
  renderer.setSize(SIZE, SIZE)
  renderer.setClearColor(0, 0)
  const scene = new Scene()
  const camera = new PerspectiveCamera(50, 1, 0.01, 1e8)
  camera.layers.enable(DEPTH_VOLUME_LAYER)
  const volume = new NebulaVolume(mergeNebulaParams({ quality: { bake3DTexture: false, maxSteps: 32 } }))
  volume.scale.setScalar(500)
  scene.add(volume)
  try {
    camera.position.set(250, -100, 1500)
    camera.lookAt(0, 0, 0)
    const reference = capture(renderer, scene, camera)
    const offset = new Vector3(1e12, -1e12, 1e12)
    volume.position.copy(offset)
    camera.position.add(offset)
    const translated = capture(renderer, scene, camera)
    const imageError = relativeError(reference, translated)
    if (imageError > 0.005) throw new Error(`Nebula loses precision after world translation: ${imageError}`)
    return { imageError }
  } finally {
    disposeVolume(volume)
    renderer.dispose()
    renderer.forceContextLoss()
  }
}

/** Bakes must leave the renderer usable, including when the render throws. */
export function checkNebulaBakeState(): { cases: number; failures: string[] } {
  const renderer = new WebGLRenderer({ premultipliedAlpha: false })
  renderer.setSize(SIZE, SIZE)
  const previous = new WebGL3DRenderTarget(8, 8, 8)
  const camera = new PerspectiveCamera(50, 1, 0.01, 100)
  camera.position.z = 3
  const params = mergeNebulaParams({ quality: { bake3DTexture: false, maxSteps: 8 } })
  const volume = new NebulaVolume(params)
  const impostor = new ImpostorBaker(renderer, 16)
  const density = new NebulaDensityBaker(renderer, 8)
  const render = renderer.render
  const failures: string[] = []
  let cases = 0
  try {
    for (const kind of ['impostor', 'density']) for (const throws of [false, true]) {
      renderer.setRenderTarget(previous, 3)
      renderer.setClearColor(0x336699, 0.7)
      const clearColor = renderer.getClearColor(new Color()).clone()
      const failure = new Error('injected render failure')
      let caught: unknown
      if (throws) renderer.render = () => { throw failure }
      try {
        if (kind === 'impostor') impostor.bake(volume, camera, new Vector3(), 1)
        else density.bake(params)
      } catch (error) {
        caught = error
      } finally {
        renderer.render = render
      }
      const label = `${kind}, throws=${throws}`
      if (caught !== (throws ? failure : undefined)) failures.push(`${label}: unexpected exception`)
      if (renderer.getRenderTarget() !== previous || renderer.getActiveCubeFace() !== 3) failures.push(`${label}: wrong target/layer`)
      if (renderer.getClearAlpha() !== 0.7 || !renderer.getClearColor(new Color()).equals(clearColor)) failures.push(`${label}: wrong clear state`)
      cases++
    }
    // Premultiplied texture pixels outside the volume must be transparent BLACK,
    // independent of the canvas's premultipliedAlpha and caller's clear colour.
    renderer.setClearColor(0xff0000, 1)
    // Read the baker's actual target while bound, without exposing test-only API.
    renderer.render = (object, bakeCamera) => {
      render.call(renderer, object, bakeCamera)
      const half = new Uint16Array(4)
      renderer.readRenderTargetPixels(renderer.getRenderTarget()!, 0, 0, 1, 1, half)
      if (half.some(value => value !== 0)) failures.push('impostor: coloured transparent background')
    }
    try {
      impostor.bake(volume, camera, new Vector3(), 1)
    } finally {
      renderer.render = render
    }
    if (renderer.getContext().getError()) failures.push('WebGL error')
    if (failures.length) throw new Error(`Nebula bake state: ${JSON.stringify(failures)}`)
    return { cases, failures }
  } finally {
    renderer.render = render
    renderer.setRenderTarget(null)
    impostor.dispose()
    density.dispose()
    disposeVolume(volume)
    previous.dispose()
    renderer.dispose()
    renderer.forceContextLoss()
  }
}
