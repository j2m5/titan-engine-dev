import { vi } from 'vitest'
import { Camera, Color, Object3D, PerspectiveCamera, Vector3, WebGLRenderer } from 'three'
import { ImpostorBaker } from '@/core/renderables/Nebula/volume/ImpostorBaker'
import { IMPOSTOR_FRAME_FILL } from '@/core/renderables/Nebula/volume/lod'
import { DEPTH_VOLUME_LAYER } from '@/core/graphic/passes/DepthVolume'

describe('ImpostorBaker', () => {
  function setup() {
    const render = vi.fn()
    const renderer = {
      getRenderTarget: () => null,
      getActiveCubeFace: () => 0,
      getActiveMipmapLevel: () => 0,
      setRenderTarget: () => {},
      getClearAlpha: () => 1,
      getClearColor: (color: Color) => color.set(0),
      setClearColor: () => {},
      clear: () => {},
      render
    } as unknown as WebGLRenderer
    const volume = new Object3D()
    volume.layers.set(DEPTH_VOLUME_LAYER)

    const baker = new ImpostorBaker(renderer, 64)
    return { baker, volume, render }
  }

  it('matches the perspective at both faces of the cloud and refreshes after a straight approach', () => {
    const { baker, volume, render } = setup()
    const camera = new PerspectiveCamera(50, 1, 0.1, 1e5)
    const center = new Vector3(15, 20, -8)
    const radius = 3
    camera.position.copy(center).add(new Vector3(0, 0, 12 * radius))
    volume.position.copy(center)
    volume.scale.setScalar(radius)
    try {
      baker.bake(volume, camera, center, radius)
      const capture = render.mock.calls[0][1] as PerspectiveCamera
      capture.updateMatrixWorld()
      for (const z of [-0.75, 0, 0.75]) {
        const point = center.clone().add(new Vector3(0.5 * radius, 0, z * radius))
        expect(point.project(capture).x).toBeCloseTo(IMPOSTOR_FRAME_FILL * 0.5 * 12 / (12 - z), 6)
      }
      expect(baker.shouldRebake(center, camera.position, 0.02)).toBe(false)
      camera.position.z = center.z + radius * 6
      expect(baker.shouldRebake(center, camera.position, 0.02)).toBe(true)
      camera.position.z = center.z + radius * 1000
      baker.bake(volume, camera, center, radius)
      camera.position.z *= 2
      expect(baker.shouldRebake(center, camera.position, 0.02)).toBe(false)
    } finally { baker.dispose() }
  })

  it('камера запекания видит слой объёмов DepthVolumePass', () => {
    const { baker, volume, render } = setup()
    baker.bake(volume, new PerspectiveCamera(), new Vector3(), 10)

    expect(render).toHaveBeenCalledTimes(1)
    const bakeCamera = render.mock.calls[0][1] as Camera
    expect(bakeCamera.layers.test(volume.layers)).toBe(true)
    baker.dispose()
  })
})
