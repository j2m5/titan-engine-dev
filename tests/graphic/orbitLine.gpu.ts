import {
  DepthTexture, Group, Mesh, MeshBasicMaterial, PerspectiveCamera, Scene,
  SphereGeometry, Vector3, WebGLRenderer, WebGLRenderTarget
} from 'three'
import { AU, SpaceScale } from '@/core/constants'
import { OverlayPass } from '@/core/graphic/passes/OverlayPass'
import { KeplerianModel } from '@/core/libs/KeplerianModel'
import { Actor } from '@/core/models/Actor'
import { OrbitLine } from '@/core/renderables/utils/OrbitLine'

/** Fixed angular sampling and absolute Float32 vertices both miss a nearby distant body. */
export async function checkOrbitLineAlignment(): Promise<unknown> {
  const renderer = new WebGLRenderer({ logarithmicDepthBuffer: true })
  renderer.setSize(256, 256)
  renderer.setClearColor(0x000000)
  const gl = renderer.getContext()
  const results: unknown[] = []
  try {
    for (const actorId of [18, 17]) {
      const actor = Actor.find(actorId)!
      const model = new KeplerianModel(actor)
      const scene = new Scene()
      const parent = new Group()
      // Include a translated hierarchy, as in a body orbiting a moving parent.
      parent.position.set(12345, -23456, 34567)
      scene.add(parent)
      const orbit = new OrbitLine(actor)
      orbit.material.color.set(0x00ff00)
      parent.add(orbit)
      const camera = new PerspectiveCamera(50, 1, 0.001, 1e10)
      const overlay = new OverlayPass(scene, camera)
      const currentEpoch = Date.UTC(2026, 11, 2) / 86400000 + 2440587.5
      const epochs = [currentEpoch, model.getEpochByTrueAnomaly(Math.PI + 0.0007)]
      try {
        for (const [epochIndex, epoch] of epochs.entries()) {
          // The oracle propagates the body independently; it never reads curve vertices.
          const center = model.getStateByEpoch(epoch).position.multiplyScalar(AU * SpaceScale).add(parent.position)
          for (const size of [256, 384]) {
            const target = new WebGLRenderTarget(size, size)
            try {
              const distance = 11000 * SpaceScale
              const normal = new Vector3(0, 0, 1).applyQuaternion(model.getOrbitalFrameQuaternion())
              camera.position.copy(center).addScaledVector(normal, distance)
              const tangent = model.getStateByEpoch(epoch).velocity.normalize()
              // Move the center away from an exact pixel/grid axis on the second view.
              camera.lookAt(center.clone().addScaledVector(tangent, size === 384 ? 900 * SpaceScale : 0))
              camera.updateMatrixWorld(true)
              scene.updateMatrixWorld(true)
              const projected = center.clone().project(camera)
              const bodyX = (projected.x + 1) * size / 2
              const bodyY = (projected.y + 1) * size / 2
              renderer.setRenderTarget(target)
              renderer.clear()
              overlay.render(renderer, target)
              const pixels = new Uint8Array(size * size * 4)
              renderer.readRenderTargetPixels(target, 0, 0, size, size, pixels)
              let nearestPixel = Infinity
              let coveredPixels = 0
              for (let y = 0; y < size; y++) {
                for (let x = 0; x < size; x++) {
                  if (pixels[(y * size + x) * 4 + 1] < 32) continue
                  coveredPixels++
                  nearestPixel = Math.min(nearestPixel, Math.hypot(x + 0.5 - bodyX, y + 0.5 - bodyY))
                }
              }
              const radius = actor.physicalObject!.getAttribute('radius', 0)
              const bodyRadiusPixels = radius / 11000 * size / (2 * Math.tan(25 * Math.PI / 180))
              results.push({ actorId, epochIndex, size, bodyX, bodyY, bodyRadiusPixels, nearestPixel, coveredPixels })
              if (!coveredPixels || nearestPixel > 2) {
                throw Object.assign(new Error(`Orbit misses independently propagated body: actor ${actorId}, epoch ${epochIndex}, ${size}px target, gap ${nearestPixel.toFixed(3)}px`), { results })
              }
              if (epochIndex === 0) checkOrbitOcclusion(renderer, overlay, target, pixels)
            } finally {
              renderer.setRenderTarget(null)
              target.dispose()
            }
          }
        }
      } finally {
        overlay.dispose()
        orbit.geometry.dispose()
        orbit.material.dispose()
      }
    }
    if (gl.getError() !== gl.NO_ERROR) throw new Error('Orbit rendering left a WebGL error')
    return results
  } finally {
    renderer.dispose()
  }
}

/** Place a disc over the centre of an independently rendered orbit. Test
 * both the normal post-lens buffer swap and a direct render into the scene. */
function checkOrbitOcclusion(
  renderer: WebGLRenderer, overlay: OverlayPass, target: WebGLRenderTarget, clearSky: Uint8Array
): void {
  const size = target.width
  const sceneTarget = new WebGLRenderTarget(size, size, { depthTexture: new DepthTexture(size, size) })
  const scene = new Scene(), camera = new PerspectiveCamera(50, 1, 0.001, 1e10)
  const body = new Mesh(new SphereGeometry(1, 64, 32), new MeshBasicMaterial({ color: 0xff0000 }))
  body.position.z = -6
  scene.add(body)
  const pixels = new Uint8Array(clearSky.length)
  const autoClear = renderer.autoClear
  try {
    renderer.autoClear = false
    overlay.setDepthTexture(sceneTarget.depthTexture!)
    for (const swapped of [true, false]) {
      renderer.setRenderTarget(sceneTarget)
      renderer.clear()
      renderer.render(scene, camera)
      const output = swapped ? target : sceneTarget
      if (swapped) {
        renderer.setRenderTarget(output)
        renderer.clear()
      }
      overlay.render(renderer, output)
      renderer.readRenderTargetPixels(output, 0, 0, size, size, pixels)
      let blocked = 0, visible = 0
      for (let y = 0; y < size; ++y) {
        for (let x = 0; x < size; ++x) {
          const green = (y * size + x) * 4 + 1
          if (clearSky[green] < 32) continue
          const r = Math.hypot(x + 0.5 - size / 2, y + 0.5 - size / 2) / size
          if (r < 0.15 && pixels[green] < 32) ++blocked
          if (r > 0.2 && pixels[green] >= 32) ++visible
          if (r < 0.15 && pixels[green] >= 32) throw Error(`Orbit crosses disc (swapped=${swapped})`)
          if (r > 0.2 && pixels[green] < 32) throw Error(`Orbit lost outside disc (swapped=${swapped})`)
        }
      }
      if (!blocked || !visible) throw Error('Orbit must cross both the disc and the sky')
    }
  } finally {
    renderer.autoClear = autoClear
    renderer.setRenderTarget(null)
    overlay.setDepthTexture(null)
    sceneTarget.dispose(); body.geometry.dispose(); body.material.dispose()
  }
}
