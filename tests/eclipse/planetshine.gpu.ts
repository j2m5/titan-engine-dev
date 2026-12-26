import '@/core/framework/TitanThree'
import {
  DataTexture, FloatType, Mesh, PerspectiveCamera, RedFormat, Scene, SphereGeometry, WebGLRenderer, WebGLRenderTarget
} from 'three'
import { Actor } from '@/core/models/Actor'
import { SphereSurfaceMaterial } from '@/core/materials/SphereSurfaceMaterial'
import { TerrainMaterial } from '@/core/materials/TerrainMaterial'
import { WaterMaterial } from '@/core/renderables/Water/WaterMaterial'
import { titanCloudMap } from '@/core/clouds/profiles/titanCloudProfile'

/** Actual scene materials at night. A flat patch with zero centre and morph
 * offsets coincides with the reference sphere, including at the LOD switch. */
export function checkPlanetshine() {
  const renderer = new WebGLRenderer()
  const size = 129
  const target = new WebGLRenderTarget(size, size, { type: FloatType })
  const camera = new PerspectiveCamera(45, 1, 0.1, 10)
  camera.position.z = 3
  const surface = Actor.find(25)!
  const sphere = new SphereSurfaceMaterial(surface)
  const terrain = new TerrainMaterial(surface)
  const sea = new WaterMaterial(Actor.find(83)!)
  const titan = new SphereSurfaceMaterial(Actor.find(29)!)
  const weather = new DataTexture(new Uint8Array([255, 255, 255, 255]), 1, 1)
  weather.needsUpdate = true
  const paint = new DataTexture(new Uint8Array([180, 180, 180, 255]), 1, 1)
  paint.needsUpdate = true
  // At the central pixel (+Z), a crest lies 1–3 texels towards +X.
  const heights = new Uint8Array(512)
  heights.fill(255, 129, 132)
  const ridge = new DataTexture(heights, 512, 1, RedFormat)
  ridge.needsUpdate = true
  const scene = new Scene()
  const geometry = new SphereGeometry(1, 128, 64)
  const mesh = new Mesh(geometry, sphere as SphereSurfaceMaterial | TerrainMaterial | WaterMaterial)
  scene.add(mesh)
  const sample = (x: number, z: number, radius: number) => {
    mesh.material.uniforms.uPlanetshineSource.value.set(x, 0, z, radius)
    renderer.setRenderTarget(target)
    renderer.render(scene, camera)
    const rgb = new Float32Array(4)
    renderer.readRenderTargetPixels(target, 64, 64, 1, 1, rgb)
    if (!rgb.every(Number.isFinite) || renderer.getContext().getError()) throw new Error('Invalid planetshine render')
    return Array.from(rgb.slice(0, 3))
  }
  const results: Record<string, number[]> = {}
  try {
    for (const material of [sphere, terrain, sea]) {
      mesh.material = material
      const u = material.uniforms
      u.uBodyRadiusUnits.value = 1
      if (u.diffuseMap) u.diffuseMap.value = paint
      u.lightPosition.value.set(0, 0, -10000)
      u.uPlanetshineLight.value.setRGB(0.035, 0.025, 0.015)
      const off = sample(0, 0, 0)
      const overhead = sample(0, 1000, 240)
      const horizon = sample(1000, 1, 240)
      const setting = sample(1000, -119, 240)
      const below = sample(1000, -300, 240)
      const name = material === sphere ? 'sphere' : material === terrain ? 'terrain' : 'water'
      const gain = (v: number[]) => v[1] - off[1]
      results[name] = [gain(overhead), gain(horizon), gain(setting), gain(below)]
      if (!(gain(overhead) > 0.00001 && gain(overhead) > gain(horizon) && gain(horizon) > gain(setting)
        && gain(setting) > 0 && Math.abs(gain(below)) < 1e-7)) {
        throw new Error('Missing directional light or broken horizon fade ' + JSON.stringify(results))
      }
      if (material !== sea && !(overhead[0] > overhead[1] && overhead[1] > overhead[2] && overhead[0] < 0.1))
        throw new Error('Incorrect reflected colour or excessive gain ' + JSON.stringify(overhead))
      u.lightPosition.value.z = 10000
      const day = sample(0, 0, 0)
      const both = sample(0, 1000, 240)
      if (day.some((v, i) => Math.abs(v - both[i]) > 1e-6))
        throw new Error('Sunlight changed under a full primary on ' + name)
    }
    if (Math.abs(results.sphere[0] - results.terrain[0]) > 0.0001)
      throw new Error('Light changed at the terrain transition ' + JSON.stringify(results))
    mesh.material = terrain
    const u = terrain.uniforms
    u.lightPosition.value.z = -10000
    terrain.defines.USE_TERRAIN_SHADOW = '1'
    terrain.needsUpdate = true
    u.uShadowHeightMap.value = ridge
    u.uShadowTexelAngle.value = 2 * Math.PI / 512
    u.uShadowMaxDistUnits.value = 0.2
    u.uShadowHeightRange.value = 0.014
    const shaded = sample(1000, 81, 240)
    const exposed = sample(-1000, 81, 240)
    results.ridge = [shaded[1], exposed[1]]
    if (!(shaded[1] < exposed[1] * 0.65 && exposed[1] > 0.001))
      throw new Error('Foreground ridge did not intercept light ' + JSON.stringify(results.ridge))
    mesh.material = titan
    titan.uniforms.uBodyRadiusUnits.value = 1
    titan.uniforms.lightPosition.value.z = -10000
    titan.uniforms.uPlanetshineLight.value.setRGB(0.03, 0.02, 0.01)
    titan.sceneCloudReceiver.setFarMap(titanCloudMap, weather)
    const litCloud = sample(0, 1000, 80)
    const darkCloud = sample(0, -1000, 80)
    results.cloud = litCloud
    if (!(litCloud[0] > litCloud[1] && litCloud[1] > 0.002 && darkCloud[0] < 1e-6))
      throw new Error('Opaque clouds did not receive light ' + JSON.stringify({ litCloud, darkCloud }))
    return results
  } finally {
    renderer.setRenderTarget(null)
    for (const item of [sphere, terrain, sea, titan, paint, ridge, weather, geometry, target, renderer]) item.dispose()
  }
}
