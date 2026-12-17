import { DoubleSide, MeshBasicMaterial, OrthographicCamera, Scene, WebGLRenderer } from 'three'
import { Actor } from '@/core/models/Actor'
import { releaseSceneGeometryGpuHandles } from '@/core/lifecycle/retainedSceneGeometry'
import { disposeSceneTree } from '@/core/lifecycle/disposeSceneTree'
import { SkyboxBackground } from '@/core/renderables/SkyboxBackground'
import { Ring } from '@/core/renderables/Ring'
import { OrbitLine } from '@/core/renderables/utils/OrbitLine'
import { FakeStar } from '@/core/renderables/utils/FakeStar'

export async function checkRetainedSceneGeometry(): Promise<unknown> {
  const renderer = new WebGLRenderer()
  const gl = renderer.getContext()
  const size = 48
  renderer.setSize(size, size)
  const scene = new Scene()
  const camera = new OrthographicCamera(-1, 1, 1, -1, 0.1, 10)
  camera.position.set(1, 2, 3)
  camera.lookAt(0, 0, 0)
  camera.layers.enableAll()
  const owners = [
    new SkyboxBackground(null),
    new Ring(Actor.find(40)!),
    new OrbitLine(Actor.find(7)!),
    new FakeStar(Actor.find(4)!, renderer)
  ]
  // A solid silhouette makes a missing index/vertex buffer visible in the readback.
  const material = new MeshBasicMaterial({ color: 0xffffff, side: DoubleSide })
  scene.overrideMaterial = material
  scene.add(...owners)
  const onLost = () => releaseSceneGeometryGpuHandles(scene)
  const canvas = renderer.domElement
  const nextEvent = (name: string) => new Promise<void>(resolve => canvas.addEventListener(name, () => resolve(), { once: true }))
  canvas.addEventListener('webglcontextlost', onLost)

  const capture = () => owners.map(owner => {
    for (const object of owners) object.visible = object === owner
    renderer.render(scene, camera)
    const pixels = new Uint8Array(size * size * 4)
    gl.readPixels(0, 0, size, size, gl.RGBA, gl.UNSIGNED_BYTE, pixels)
    return pixels
  })

  try {
    if (!gl.getExtension('WEBGL_lose_context')) throw new Error('WEBGL_lose_context is required')
    for (const owner of owners) {
      owner.geometry.computeBoundingSphere()
      const { center, radius } = owner.geometry.boundingSphere!
      owner.scale.setScalar(0.9 / radius)
      owner.position.copy(center).multiplyScalar(-owner.scale.x).applyQuaternion(owner.quaternion)
    }

    const before = capture()
    const coveredPixels = before.map(pixels => pixels.filter((v, i) => i % 4 === 0 && v > 0).length)
    if (coveredPixels.some(count => count === 0)) throw new Error(`Empty initial silhouette: ${coveredPixels}`)
    for (let cycle = 0; cycle < 2; cycle++) {
      const lost = nextEvent('webglcontextlost')
      renderer.forceContextLoss()
      await lost
      await new Promise<void>(resolve => setTimeout(resolve, 0))
      const restored = nextEvent('webglcontextrestored')
      renderer.forceContextRestore()
      await restored
      const after = capture()
      for (const [i, pixels] of after.entries()) {
        if (pixels.some((value, j) => value !== before[i][j])) throw new Error(`Changed silhouette: ${owners[i].constructor.name}`)
      }
    }
    for (const child of [...scene.children]) disposeSceneTree(child)
    const error = gl.getError()
    const remaining = renderer.info.memory.geometries
    if (error !== gl.NO_ERROR || remaining !== 0) throw new Error(`Geometry teardown left WebGL error ${error} and ${remaining} geometries`)
    return { cycles: 2, owners: owners.map(o => o.constructor.name), coveredPixels }
  } finally {
    canvas.removeEventListener('webglcontextlost', onLost)
    for (const child of [...scene.children]) disposeSceneTree(child)
    material.dispose()
    renderer.dispose()
  }
}
