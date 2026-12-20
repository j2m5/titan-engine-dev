import { DataTexture, Mesh, PerspectiveCamera, Scene, SphereGeometry, WebGLRenderer, WebGLRenderTarget } from 'three'
import { Actor } from '@/core/models/Actor'
import { SphereSurfaceMaterial } from '@/core/materials/SphereSurfaceMaterial'
import { resourceStorage } from '@/core/services/ResourceStorage'
import { yavinCloudMap } from '@/core/clouds/profiles/yavinCloudProfile'

/** Actual sphere shaders, with a bright grey diffuse map and opposite R/A masks.
 * Neither the external planet pack nor a running streamer is required. */
export function checkYavinDisc() {
  const renderer = new WebGLRenderer({ logarithmicDepthBuffer: true })
  const size = 256
  const target = new WebGLRenderTarget(size, size)
  const actor = Actor.find(83)!
  const material = new SphereSurfaceMaterial(actor)
  const radius = material.uniforms.uBodyRadiusUnits.value
  const camera = new PerspectiveCamera(42, 1, radius * 0.1, radius * 10)
  camera.position.z = radius * 3
  const scene = new Scene()
  const geometry = new SphereGeometry(radius, 96, 48)
  scene.add(new Mesh(geometry, material))
  material.uniforms.lightPosition.value.set(0, 0, radius * 1000)
  material.uniforms.uWaterGlintGain.value = 0

  const paint = new DataTexture(new Uint8Array([144, 144, 144, 255]), 1, 1)
  paint.name = actor.resources.where('resourceType', 'diffuse').first()!.getAttribute('path')!
  const depth = new DataTexture(new Uint8Array([255, 128, 128, 0, 0, 128, 128, 255, 0, 128, 128, 255, 255, 128, 128, 0]), 4, 1)
  depth.name = actor.resources.where('resourceType', 'slope').first()!.getAttribute('path')!
  const weather = new DataTexture(new Uint8Array([199, 199, 199, 255]), 1, 1)
  paint.needsUpdate = depth.needsUpdate = weather.needsUpdate = true
  const sample = () => {
    renderer.setRenderTarget(target)
    renderer.render(scene, camera)
    const pixels = new Uint8Array(4 * size * size)
    renderer.readRenderTargetPixels(target, 0, 0, size, size, pixels)
    if (renderer.getContext().getError()) throw new Error('Invalid Yavin IV render')
    return pixels
  }
  try {
    const preview = sample()
    resourceStorage.addTexture(paint)
    resourceStorage.addTexture(depth)
    material.updateMaterial()
    const clear = sample()
    material.sceneCloudReceiver.setFarMap(yavinCloudMap, weather)
    const cloudy = sample()
    material.sceneCloudReceiver.setFarMap(null, null)
    const restored = sample()
    let green = 0, wet = 0, cloud = 0, gap = 0, previewSea = 0
    for (let y = 64; y < 192; y++) {
      for (let x = 64; x < 192; x++) {
        const i = 4 * (y * size + x)
        if (preview[i + 2] > preview[i] + 4) previewSea++
        if (x < 128 && clear[i + 1] > clear[i] * 1.4 && clear[i + 1] > clear[i + 2] * 1.4) green++
        if (x >= 128 && clear[i + 2] > clear[i + 1] && clear[i + 1] > clear[i]) wet++
        if (cloudy[i] > clear[i] + 80) cloud++
        if (cloudy[i] < clear[i] + 25) gap++
      }
    }
    const report = { green, wet, cloud, gap, previewSea }
    if (green < 7000 || wet < 8000 || cloud < 350 || gap < 350 || previewSea < 500)
      throw new Error('Missing jungle, ocean or weather breaks ' + JSON.stringify(report))
    if (restored.some((v, i) => v !== clear[i])) throw new Error('Disabling weather changed the surface')
    return report
  } finally {
    renderer.setRenderTarget(null)
    material.dispose()
    geometry.dispose()
    weather.dispose()
    resourceStorage.deleteTexture(paint.name)
    resourceStorage.deleteTexture(depth.name)
    target.dispose()
    renderer.dispose()
  }
}
