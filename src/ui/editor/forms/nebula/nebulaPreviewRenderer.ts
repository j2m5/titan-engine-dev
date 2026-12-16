import {
  HalfFloatType, Mesh, MeshBasicMaterial, OrthographicCamera, PerspectiveCamera, PlaneGeometry,
  ReinhardToneMapping, UnsignedByteType, WebGLRenderer, WebGLRenderTarget
} from 'three'
import { DEPTH_VOLUME_LAYER } from '@/core/graphic/passes/DepthVolume'
import { nebulaParamsFromData, type NebulaRenderingData } from '@/core/renderables/Nebula/NebulaRenderingData'
import { NebulaDensityBaker } from '@/core/renderables/Nebula/volume/NebulaDensityBaker'
import { NebulaVolume } from '@/core/renderables/Nebula/volume/NebulaVolume'

function release(volume: NebulaVolume | null): void {
  volume?.dispose()
  volume?.geometry.dispose()
  volume?.material.dispose()
}

/** Independent of the simulation and its bake queue. The caller schedules only active frames. */
export function createNebulaPreview(canvas: HTMLCanvasElement) {
  const renderer = new WebGLRenderer({ canvas, preserveDrawingBuffer: true })
  const { width, height } = canvas
  const target = new WebGLRenderTarget(width, height, {
    type: renderer.extensions.has('EXT_color_buffer_float') ? HalfFloatType : UnsignedByteType,
    depthBuffer: false
  })
  const camera = new PerspectiveCamera(50, width / height, 0.01, 20)
  camera.layers.enable(DEPTH_VOLUME_LAYER)
  // The volume produces premultiplied linear HDR. Map it to the display in
  // a second pass, retaining a faint background for extinction-only clouds.
  const screen = new Mesh(new PlaneGeometry(2, 2), new MeshBasicMaterial({ map: target.texture }))
  const screenCamera = new OrthographicCamera(-1, 1, 1, -1, 0, 2)
  screenCamera.position.z = 1
  renderer.toneMapping = ReinhardToneMapping
  let baker: NebulaDensityBaker | undefined
  let volume: NebulaVolume | null = null
  let pending: NebulaVolume | null = null
  let yaw = 0, pitch = 0.35

  function draw(): void {
    if (!volume || pending) return
    camera.position.setFromSphericalCoords(2.85, Math.PI / 2 - pitch, yaw)
    camera.lookAt(0, 0, 0)
    renderer.setRenderTarget(target)
    renderer.render(volume, camera)
    renderer.setRenderTarget(null)
    renderer.render(screen, screenCamera)
  }

  return {
    start(data: NebulaRenderingData): void {
      const params = nebulaParamsFromData(data)
      // Fit the object at unit scale, retaining the light's relative position.
      params.lighting.starPosition?.divideScalar(params.size)
      params.quality.bake3DTexture = true
      const resolution = Math.min(96, params.quality.bakeResolution)
      if (baker?.resolution !== resolution) {
        baker?.dispose()
        baker = new NebulaDensityBaker(renderer, resolution)
      }
      release(pending)
      pending = new NebulaVolume(params)
      baker.start(params)
      renderer.setClearColor(params.density === 0 ? 0x343947 : 0x050609)
      renderer.toneMappingExposure = params.density > 0 && params.density < 0.3 ? 5 : 1.65
    },
    step(): boolean {
      if (!pending || !baker) return true
      if (!baker.step(8)) return false
      pending.material.setBakedDensityTexture(baker.texture)
      const previous = volume
      volume = pending
      pending = null
      // Keep the old material alive until Three can reuse its shader program.
      try { draw() } finally { release(previous) }
      return true
    },
    rotate(dx: number, dy: number): void {
      yaw -= dx * 0.012
      pitch = Math.max(-1.55, Math.min(1.55, pitch + dy * 0.012))
      draw()
    },
    reset(): void {
      yaw = 0
      pitch = 0.35
      draw()
    },
    dispose(): void {
      release(pending)
      release(volume)
      baker?.dispose()
      target.dispose()
      screen.material.dispose()
      screen.geometry.dispose()
      renderer.dispose()
      renderer.forceContextLoss()
    }
  }
}
