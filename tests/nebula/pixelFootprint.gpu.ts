import {
  Data3DTexture, DataTexture, DataUtils, FloatType, HalfFloatType, PerspectiveCamera, RedFormat,
  RGBAFormat, Vector2, WebGLRenderer, WebGLRenderTarget
} from 'three'
import { mergeNebulaParams } from '@/core/renderables/Nebula/NebulaParams'
import { NebulaVolume } from '@/core/renderables/Nebula/volume/NebulaVolume'

/** In a close-up, a voxel spans many pixels and alternating samples should
 * average out. At a distance a well-resolved filament must retain contrast. */
export function checkNebulaPixelFootprint(): Record<string, number> {
  const size = 64, lowSize = size / 2, resolution = 64
  const renderer = new WebGLRenderer()
  const target = new WebGLRenderTarget(size, size, { type: HalfFloatType, depthBuffer: false })
  const volume = new NebulaVolume(mergeNebulaParams({
    morphology: 'shock', shape: 'shell', quality: { bakeResolution: resolution, resolutionScale: 0.5 }
  }))
  const camera = new PerspectiveCamera(20, 1, 0.01, 100)
  camera.position.z = 3
  camera.layers.mask = volume.layers.mask
  const sceneDepth = new Float32Array(size * size).fill(1)
  const depth = new DataTexture(sceneDepth, size, size, RedFormat, FloatType)
  depth.needsUpdate = true
  const field = new Data3DTexture(new Uint8Array(resolution ** 3), resolution, resolution, resolution)
  field.format = RedFormat
  field.needsUpdate = true
  const data = new Float32Array(lowSize * lowSize * 4)
  const low = new DataTexture(data, lowSize, lowSize, RGBAFormat, FloatType)
  const signal = (x: number) => 1 + 0.7 * Math.cos(x * Math.PI / 3)
  for (let i = 0; i < lowSize * lowSize; i++) {
    const x = i % lowSize, y = Math.floor(i / lowSize)
    data[4 * i] = signal(x)
    data[4 * i + 1] = (x + y) % 2 === 0 ? 2 : 0
    data[4 * i + 2] = 2
    data[4 * i + 3] = 0.5
  }
  low.needsUpdate = true
  volume.material.setBakedDensityTexture(field)
  volume.bindSceneDepth(depth, new Vector2(size, size), Math.log2(camera.far + 1))
  volume.bindLowResolution(low, new Vector2(lowSize, lowSize))
  const pixels = new Uint16Array(size * size * 4)
  const sample = (voxelPixels: number) => {
    camera.fov = 2 * Math.atan(lowSize / (voxelPixels * resolution * camera.position.z)) * 180 / Math.PI
    camera.updateProjectionMatrix()
    renderer.render(volume, camera)
    renderer.readRenderTargetPixels(target, 0, 0, size, size, pixels)
    if (renderer.getContext().getError()) throw new Error('Invalid volume reconstruction')
    let ripple = 0, error = 0
    for (let y = 4; y < size - 4; y++) for (let x = 4; x < size - 4; x++) {
      const index = 4 * (y * size + x)
      error = Math.max(error, Math.abs(DataUtils.fromHalfFloat(pixels[index]) - signal((x + 0.5) * 0.5 - 0.5)))
      ripple = Math.max(ripple, Math.abs(DataUtils.fromHalfFloat(pixels[index + 1]) - 1))
      if (DataUtils.fromHalfFloat(pixels[index + 2]) !== 2 || DataUtils.fromHalfFloat(pixels[index + 3]) !== 0.5) {
        throw new Error('Constant HDR radiance or opacity changed')
      }
    }
    return { ripple, error }
  }
  try {
    renderer.setClearColor(0, 0)
    renderer.setRenderTarget(target)
    const { error } = sample(2), { ripple } = sample(10)
    if (!(error < 0.05 && ripple < 0.1)) throw new Error(`Filament error ${error}, close ripple ${ripple}`)
    // One of the four central samples is a bright foreground object. The
    // adjacent sky pixel must fall back to the three matching neighbours.
    const mid = size / 2
    for (let y = mid; y < mid + 2; y++) for (let x = mid; x < mid + 2; x++) sceneDepth[y * size + x] = 0.1
    depth.needsUpdate = true
    data[4 * (lowSize / 2 * lowSize + lowSize / 2) + 2] = 30
    low.needsUpdate = true
    renderer.render(volume, camera)
    renderer.readRenderTargetPixels(target, 0, 0, size, size, pixels)
    const sky = DataUtils.fromHalfFloat(pixels[4 * ((mid - 1) * size + mid - 1) + 2])
    if (sky !== 2 || renderer.getContext().getError()) throw new Error(`Foreground leaked into sky: ${sky}`)
    return { error, ripple, sky }
  } finally {
    renderer.setRenderTarget(null)
    volume.unbindLowResolution(); volume.unbindSceneDepth()
    volume.dispose(); volume.geometry.dispose(); volume.material.dispose()
    field.dispose(); depth.dispose(); low.dispose(); target.dispose(); renderer.dispose(); renderer.forceContextLoss()
  }
}
