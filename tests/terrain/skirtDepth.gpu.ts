import {
  BufferAttribute,
  BufferGeometry,
  DataTexture,
  Mesh,
  PerspectiveCamera,
  Scene,
  WebGLRenderer,
  WebGLRenderTarget
} from 'three'
import { three } from '@/config/three'
import { toThreeJSUnits } from '@/core/helpers/scaling'
import { TerrainMaterial } from '@/core/materials/TerrainMaterial'
import { Actor } from '@/core/models/Actor'
import { TERRAIN_PATCH_SEGMENTS } from '@/core/terrain/cubeSphere'

/**
 * With a Solar System depth range the top mesh and skirt can quantize to
 * the same depth at low altitude. The red skirt must only fill the gap on
 * the right. Reversing the patch draw order must not affect the seam.
 */
export function checkTerrainSkirtDepth() {
  const renderer = new WebGLRenderer({ logarithmicDepthBuffer: true })
  const { fov, near, far } = three.camera
  const camera = new PerspectiveCamera(fov, 1, near, far)
  const target = new WebGLRenderTarget(32, 32)
  const scene = new Scene()
  const firstSkirt = (TERRAIN_PATCH_SEGMENTS + 1) ** 2
  const patch = (skirt: boolean) => {
    const material = new TerrainMaterial(Actor.find(8)!)
    material.defines = {}
    const texture = new DataTexture(new Uint8Array(skirt ? [255, 0, 0, 255] : [0, 255, 0, 255]), 1, 1)
    texture.needsUpdate = true
    material.uniforms.diffuseMap.value = texture
    material.uniforms.lightPosition.value.set(0, 0, 10)
    material.defaultAttributeValues.patchCenter = [0, 0, 1]
    const positions = new BufferAttribute(new Float32Array((firstSkirt + 2) * 3), 3)
    const a = skirt ? firstSkirt : 0
    const scale = toThreeJSUnits(0.03)
    const right = skirt ? scale : 0
    positions.setXYZ(a, -scale, -scale, 0)
    positions.setXYZ(a + 1, right, -scale, 0)
    positions.setXYZ(2, right, scale, 0)
    positions.setXYZ(3, -scale, scale, 0)
    const geometry = new BufferGeometry()
    geometry.setAttribute('position', positions)
    geometry.setIndex([a, a + 1, 2, a, 2, 3])
    const mesh = new Mesh(geometry, material)
    mesh.frustumCulled = false
    scene.add(mesh)
    return { mesh, texture }
  }
  const top = patch(false)
  const wall = patch(true)
  let checks = 0
  try {
    renderer.setRenderTarget(target)
    const pixels = new Uint8Array(target.width * target.height * 4)
    for (const distance of [9, 24, 35]) {
      top.mesh.position.z = -toThreeJSUnits(distance / 1000)
      wall.mesh.position.z = top.mesh.position.z
      for (const order of [1, -1]) {
        wall.mesh.renderOrder = order
        renderer.render(scene, camera)
        renderer.readRenderTargetPixels(target, 0, 0, target.width, target.height, pixels)
        for (let i = 0; i < pixels.length; i += 4) {
          const left = (i / 4) % target.width < target.width / 2
          if (pixels[i + Number(left)] < 240 || pixels[i + Number(!left)] > 10)
            throw new Error(`Terrain seam at ${distance} m, order ${order}, pixel ${i / 4}: ${pixels.slice(i, i + 3)}`)
        }
        checks++
      }
    }
    if (renderer.getContext().getError() !== 0) throw new Error('Skirt depth GL error')
    return { checks }
  } finally {
    renderer.setRenderTarget(null)
    for (const { mesh, texture } of [top, wall]) {
      mesh.geometry.dispose()
      mesh.material.dispose()
      texture.dispose()
    }
    target.dispose()
    renderer.dispose()
    renderer.forceContextLoss()
  }
}
