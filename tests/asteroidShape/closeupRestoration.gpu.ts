import { InstancedMesh, Matrix4, PerspectiveCamera, WebGLRenderer } from 'three'
import { toThreeJSUnits } from '@/core/helpers/scaling'
import { disposeSceneTree } from '@/core/lifecycle/disposeSceneTree'
import { Actor } from '@/core/models/Actor'
import { AsteroidRingSystem } from '@/core/renderables/DetailedRingStreamingSystem'
import { poolOf } from '../helpers/ringSystemInternals'

/** Реальный инстанс Near и его карта глубины проходят два восстановления. */
export async function checkCloseupRestoration() {
  const size = 160
  const renderer = new WebGLRenderer({ alpha: true })
  const canvas = renderer.domElement
  const gl = renderer.getContext()
  renderer.setSize(size, size)
  const camera = new PerspectiveCamera(50, 1, 0.0001, 100)
  camera.updateMatrixWorld(true)
  const system = new AsteroidRingSystem(Actor.find(41)!, {
    dustEnabled: false, ringGapsFromTexture: false, planetRadiusKm: 0,
    asteroidSizeKm: 10, maxL0Instances: 14, maxL0NearInstances: 14, maxL1Instances: 14
  }, null, null, null, renderer)
  system.quaternion.identity() // Камера и камень заданы в одной системе отсчёта.
  const pool = poolOf(system)
  const u = pool.geometryMaterial.uniforms
  const next = (type: string) => new Promise<void>(resolve => canvas.addEventListener(type, () => resolve(), { once: true }))
  const draw = () => {
    system.updateView(camera)
    const close = pool.nearMeshes[0].children[0]
    if (!(close instanceof InstancedMesh) || close.count !== 1 || !u.uRockShadowMap.value) throw Error('Missing closeup or shadow')
    renderer.setClearColor(0, 0)
    renderer.render(close, camera)
    const pixels = new Uint8Array(size * size * 4)
    gl.readPixels(0, 0, size, size, gl.RGBA, gl.UNSIGNED_BYTE, pixels)
    if (gl.getError()) throw Error('WebGL closeup draw failed')
    return pixels
  }
  try {
    const { stream, offset } = pool.allocate(pool.nearStreamBase, 1)!
    const matrix = new Matrix4().makeTranslation(0, 0, -3 * toThreeJSUnits(10))
    pool.writeMatrices(stream, offset, new Float32Array(matrix.elements))
    pool.writeFade(stream, offset, 1, 1)
    system.setLightPosition(5, 2, 3)
    u.lightPosition.value.set(5, 2, 3)
    const base = draw()
    const lit = base.filter((v, i) => i % 4 === 0 && v > 0).length
    if (lit < 200) throw Error(`Insufficient illuminated area ${lit}`)
    for (let cycle = 0; cycle < 2; cycle++) {
      const lost = next('webglcontextlost')
      renderer.forceContextLoss()
      await lost
      await new Promise<void>(resolve => setTimeout(resolve, 0))
      const restored = next('webglcontextrestored')
      renderer.forceContextRestore()
      await restored
      if (draw().some((v, i) => v !== base[i])) throw Error('Changed closeup after restoring WebGL')
    }
    system.visible = false
    system.updateView(camera)
    const { geometries, textures } = renderer.info.memory
    const error = gl.getError()
    if (error || geometries || textures || u.uRockShadowMap.value) {
      throw Error(`Closeup cleanup failed: GL ${error}, geometries ${geometries}, textures ${textures}`)
    }
    return { lit, geometries, textures, error }
  } finally {
    disposeSceneTree(system)
    renderer.dispose()
    renderer.forceContextLoss()
  }
}
