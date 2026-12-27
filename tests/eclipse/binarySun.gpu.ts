import '@/core/framework/TitanThree'
import {
  DataTexture, FloatType, Mesh, PerspectiveCamera, RedFormat, Scene, SphereGeometry, WebGLRenderer, WebGLRenderTarget
} from 'three'
import { Actor } from '@/core/models/Actor'
import { SphereSurfaceMaterial } from '@/core/materials/SphereSurfaceMaterial'
import { TerrainMaterial } from '@/core/materials/TerrainMaterial'

/** Actual planet and patch materials. Sample the +Z point in linear space at fixed exposure. */
export function checkBinarySun() {
  const renderer = new WebGLRenderer()
  const target = new WebGLRenderTarget(129, 129, { type: FloatType })
  const camera = new PerspectiveCamera(45, 1, 0.1, 10)
  camera.position.z = 3
  const scene = new Scene()
  const model = Actor.find(62)!
  const sphere = new SphereSurfaceMaterial(model)
  const terrain = new TerrainMaterial(model)
  const paint = new DataTexture(new Uint8Array([128, 128, 128, 255]), 1, 1)
  paint.needsUpdate = true
  const heights = new Uint8Array(512)
  heights.fill(255, 129, 134)
  const ridge = new DataTexture(heights, 512, 1, RedFormat)
  ridge.needsUpdate = true
  const depths = new Float32Array(4 * 8)
  const boulderMap = new DataTexture(depths, 4, 8, RedFormat, FloatType)
  const geometry = new SphereGeometry(1, 128, 64)
  const mesh = new Mesh(geometry, sphere as SphereSurfaceMaterial | TerrainMaterial)
  scene.add(mesh)
  const sample = (ax: number, az: number, bx: number, bz: number) => {
    const u = mesh.material.uniforms
    u.lightPosition.value.set(ax, 0, az)
    if (u.uEclipseStarRadius.value > 0) u.uEclipseStar.value.copy(u.lightPosition.value)
    u.uSecondaryStar.value.set(bx, 0, bz)
    renderer.setRenderTarget(target)
    renderer.render(scene, camera)
    const rgb = new Float32Array(4)
    renderer.readRenderTargetPixels(target, 64, 64, 1, 1, rgb)
    if (!rgb.every(Number.isFinite) || renderer.getContext().getError()) throw Error('Invalid binary light draw')
    return Array.from(rgb.slice(0, 3))
  }
  const close = (a: number[], b: number[], label: string) => {
    if (a.some((x, i) => Math.abs(x - b[i]) > 1e-4)) throw Error(label + JSON.stringify({ a, b }))
  }
  const results: Record<string, number[]> = {}
  try {
    for (const material of [sphere, terrain]) {
      const key = material === sphere ? 'sphere' : 'terrain'
      mesh.material = material
      const u = material.uniforms
      u.uBodyRadiusUnits.value = 1
      u.diffuseMap.value = paint
      // Before the ephemeris is available a single lightPosition must still work.
      const initial = sample(0, 1000, 0, 0)
      u.uEclipseStarRadius.value = 3
      u.uSecondaryStarRadius.value = 2
      u.uPrimaryLight.value.setRGB(0.75, 0.75, 0.75)
      u.uSecondaryLight.value.setRGB(0.35, 0.17, 0.06)
      const day = sample(0, 1000, 0, -1000)
      const amber = sample(0, -1000, 0, 1000)
      const both = sample(0, 1000, 0, 1000)
      const night = sample(0, -1000, 0, -1000)
      close(day, initial.map(x => x * 0.75), key + ' went dark before the first ephemeris')
      if (!(amber[0] > amber[1] && amber[1] > amber[2] && amber[2] > 0.001 && day[1] > amber[1]))
        throw Error(key + ' lost its second sunset ' + JSON.stringify({ day, amber }))
      close(night, [0, 0, 0], key + ' leaks through the planet')
      close(both, day.map((x, i) => x + amber[i]), key + ' added light twice')
      u.uEclipseOccluders.value[0].set(0, 0, 100, 4)
      u.uEclipseCount.value = 1
      close(sample(0, 1000, 0, 1000), amber, key + ' eclipsing the primary affects the companion')
      u.uEclipseCount.value = 0
      u.uSecondaryOccluders.value[0].set(0, 0, 100, 4)
      u.uSecondaryCount.value = 1
      close(sample(0, 1000, 0, 1000), day, key + ' eclipsing the companion affects the primary')
      u.uSecondaryCount.value = 0
      results[key] = amber
    }
    close(results.sphere, results.terrain, 'second sunset changes at terrain LOD')
    const u = terrain.uniforms
    u.uTerrainAmbient.value = 0
    // Both rows of the atlas describe the receiver itself. The centre lies
    // between four texels, so ignoring the slope loses half of each beam.
    const primary = sample(0, 1000, 0, -1000)
    const secondary = sample(0, -1000, 0, 1000)
    terrain.defines.USE_BOULDER_SHADOW = '1'
    terrain.needsUpdate = true
    u.uBoulderShadowMap.value = boulderMap
    u.uBoulderShadowSettings.value.set(0.25, 0.005, 10, 20)
    u.uBoulderShadowStrength.value = 1
    u.uSecondaryBoulderStrength.value = 1
    for (const [row, matrix] of [u.uBoulderShadowMatrix, u.uSecondaryBoulderMatrix].entries()) {
      const slope = row === 0 ? 0.6 : -0.6
      matrix.value.set(1, 0, 0, 0.5, 0, 1, 0, 0.5, slope, 0, 0, 0.5, 0, 0, 0, 1)
      for (let y = 0; y < 4; y++)
        for (let x = 0; x < 4; x++)
          depths[row * 16 + y * 4 + x] = 0.5 + slope * ((x + 0.5) / 4 - 0.5)
    }
    boulderMap.needsUpdate = true
    const tiltedPrimary = sample(0, 1000, 0, -1000)
    const tiltedSecondary = sample(0, -1000, 0, 1000)
    close(tiltedPrimary, primary, 'primary self-shadow on tilted ground')
    close(tiltedSecondary, secondary, 'companion self-shadow on tilted ground')
    const primaryDepths = depths.slice(0, 16)
    depths.fill(0, 0, 16)
    boulderMap.needsUpdate = true
    close(sample(0, 1000, 0, 1000), secondary, 'primary boulder shadow should admit only the companion')
    depths.set(primaryDepths)
    depths.fill(0, 16)
    boulderMap.needsUpdate = true
    close(sample(0, 1000, 0, 1000), primary, 'companion boulder shadow should admit only the primary')

    delete terrain.defines.USE_BOULDER_SHADOW
    terrain.defines.USE_TERRAIN_SHADOW = '1'
    terrain.needsUpdate = true
    u.uShadowHeightMap.value = ridge
    u.uShadowTexelAngle.value = 2 * Math.PI / 512
    u.uShadowMaxDistUnits.value = 0.2
    u.uShadowHeightRange.value = 0.02
    // A ridge on +X can only shade one of the opposite rays. Swapping them
    // preserves the geometry and reverses the colour in the cast shadow.
    const left = sample(1000, 160, -1000, 160)
    const right = sample(-1000, 160, 1000, 160)
    if (!(left[0] > 0.005 && left[0] > 2 * left[2] && right[2] > 3 * left[2]))
      throw Error('Ridge did not split the two beams ' + JSON.stringify({ left, right }))
    return { ...results, tiltedPrimary, tiltedSecondary, left, right }
  } finally {
    renderer.setRenderTarget(null)
    for (const item of [sphere, terrain, paint, ridge, boulderMap, geometry, target, renderer]) item.dispose()
  }
}
