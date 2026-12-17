import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { BufferAttribute, Mesh, PerspectiveCamera, Texture, Vector3, type WebGLRenderer } from 'three'
import '@/core/framework/TitanThree'
import { Actor } from '@/core/models/Actor'
import { WaterSphere } from '@/core/renderables/Water/WaterSphere'
import { TerrainSphere } from '@/core/renderables/TerrainSphere'
import { resourceStorage } from '@/core/services/ResourceStorage'
import { constantHeightField } from '@/core/terrain/constantHeightField'
import { cubeFaceDirection, TERRAIN_PATCH_SEGMENTS } from '@/core/terrain/cubeSphere'
import { buildPatchIndex, buildTerrainPatchGeometry } from '@/core/terrain/terrainPatchGeometry'
import { WATER_DETAIL_WRAP } from '@/core/terrain/detailWrap'
import { toThreeJSUnits } from '@/core/helpers/scaling'
import { updateTerrainFrame } from '../helpers/updateTerrainFrame'

const RADIUS = 1735.97
const renderer = { domElement: { height: 1080 }, extensions: { has: () => false } } as unknown as WebGLRenderer
const address = { face: 0, level: 8, i: 128, j: 128 }
const direction = cubeFaceDirection(0, 1 / 256, 1 / 256, new Vector3())

function setup(height = 3564) {
  const actor = Actor.find(19)!
  const field = constantHeightField(RADIUS, height)
  const terrain = new TerrainSphere(actor, field, renderer)
  for (const child of [...terrain.children]) if (child instanceof Mesh) terrain.remove(child)
  const built = buildTerrainPatchGeometry(field, 0, 128, 128, 8, TERRAIN_PATCH_SEGMENTS,
    buildPatchIndex(TERRAIN_PATCH_SEGMENTS), toThreeJSUnits(0.01), WATER_DETAIL_WRAP)
  const patch = new Mesh(built.geometry, terrain.material)
  patch.position.copy(built.center)
  patch.userData.terrainAddress = address
  patch.geometry.setAttribute('patchMorph', new BufferAttribute(new Float32Array(1), 1))
  terrain.add(patch)
  const water = new WaterSphere(actor, 0, renderer)
  terrain.add(water)
  const camera = new PerspectiveCamera(50, 1, 1e-8, 1e6)
  camera.position.copy(direction).multiplyScalar(toThreeJSUnits(RADIUS + 4.664))
  camera.lookAt(0, 0, 0)
  camera.updateMatrixWorld(true)
  const update = () => updateTerrainFrame(water, { camera, elapsed: 0, delta: 0.016, epoch: 0 })
  const visible = () => water.children.filter(child => child instanceof Mesh && child.visible).length
  return { terrain, patch, water, camera, update, visible }
}

describe('water draws over rendered dry land', () => {
  beforeEach(() => {
    const actor = Actor.find(19)!
    for (const name of ['', 'default.png', 'night.jpg', actor.resources.where('resourceType', 'diffuse').first()!.getAttribute('path') as string]) {
      const texture = new Texture()
      texture.name = name
      texture.image = { width: 4, height: 2 }
      resourceStorage.addTexture(texture)
    }
  })
  afterEach(() => resourceStorage.deleteAllTextures())

  it('submits zero water patches over a completely dry nadir view', () => {
    const scene = setup()
    scene.update()
    expect(scene.visible()).toBe(0)
  })

  it('retains water over submerged terrain and a single coastal vertex', () => {
    for (const height of [-100, 3564]) {
      const scene = setup(height)
      if (height > 0) {
        const position = scene.patch.geometry.getAttribute('position')
        const vertex = new Vector3().fromBufferAttribute(position, 0).add(scene.patch.position)
        vertex.setLength(toThreeJSUnits(RADIUS - 0.1)).sub(scene.patch.position)
        position.setXYZ(0, vertex.x, vertex.y, vertex.z)
        position.needsUpdate = true
      }
      scene.update()
      expect(scene.visible()).toBeGreaterThan(0)
    }
  })

  it('restores water immediately on missing terrain, morph, material hiding, or looking past the roof', () => {
    const scene = setup()
    scene.update()
    expect(scene.visible()).toBe(0)
    scene.patch.visible = false
    scene.update()
    expect(scene.visible()).toBeGreaterThan(0)
    scene.patch.visible = true
    scene.patch.geometry.getAttribute('patchMorph').setX(0, 0.5)
    scene.update()
    expect(scene.visible()).toBeGreaterThan(0)
    scene.patch.geometry.getAttribute('patchMorph').setX(0, 0)
    scene.patch.material.visible = false
    scene.update()
    expect(scene.visible()).toBeGreaterThan(0)
    scene.patch.material.visible = true
    scene.update()
    expect(scene.visible()).toBe(0)
    scene.camera.lookAt(scene.camera.position.clone().add(new Vector3(0, 1, 0)))
    scene.update()
    expect(scene.visible()).toBeGreaterThan(0)
  })

  it('retains water when zooming out exposes land outside the certified patch', () => {
    const scene = setup()
    scene.update()
    expect(scene.visible()).toBe(0)
    scene.camera.zoom = 0.1
    scene.camera.updateProjectionMatrix()
    scene.update()
    expect(scene.visible()).toBeGreaterThan(0)
  })

  it('invalidates a dry certificate when a reused position buffer gains a coastal low', () => {
    const scene = setup()
    scene.update()
    expect(scene.visible()).toBe(0)
    const position = scene.patch.geometry.getAttribute('position')
    const point = new Vector3().fromBufferAttribute(position, 500).add(scene.patch.position)
    point.setLength(toThreeJSUnits(RADIUS - 0.1)).sub(scene.patch.position)
    position.setXYZ(500, point.x, point.y, point.z)
    position.needsUpdate = true
    scene.update()
    expect(scene.visible()).toBeGreaterThan(0)
  })

  it('requires the complete roof when the viewport crosses a patch boundary', () => {
    const scene = setup()
    const field = constantHeightField(RADIUS, 3564)
    const built = buildTerrainPatchGeometry(field, 0, 129, 128, 8, TERRAIN_PATCH_SEGMENTS,
      buildPatchIndex(TERRAIN_PATCH_SEGMENTS), toThreeJSUnits(0.01), WATER_DETAIL_WRAP)
    const next = new Mesh(built.geometry, scene.terrain.material)
    next.position.copy(built.center)
    next.userData.terrainAddress = { ...address, i: 129 }
    next.geometry.setAttribute('patchMorph', new BufferAttribute(new Float32Array(1), 1))
    scene.terrain.add(next)
    scene.camera.position.copy(cubeFaceDirection(0, 2 / 256, 1 / 256, new Vector3()))
      .multiplyScalar(toThreeJSUnits(RADIUS + 4.664))
    scene.camera.lookAt(0, 0, 0)
    scene.update()
    expect(scene.visible()).toBe(0)
    scene.terrain.remove(next)
    scene.update()
    expect(scene.visible()).toBeGreaterThan(0)
    scene.terrain.add(next)
    scene.update()
    expect(scene.visible()).toBe(0)
  })

  it('keeps water for clipped, transparent, wireframe, wrong-layer and non-rendered terrain', () => {
    const scene = setup()
    const check = () => { scene.update(); expect(scene.visible()).toBeGreaterThan(0) }
    scene.camera.near = toThreeJSUnits(2)
    scene.camera.updateProjectionMatrix()
    check()
    scene.camera.near = 1e-8
    scene.camera.updateProjectionMatrix()
    scene.patch.material.transparent = true
    check()
    scene.patch.material.transparent = false
    scene.patch.material.wireframe = true
    check()
    scene.patch.material.wireframe = false
    scene.patch.layers.set(2)
    check()
    scene.patch.layers.set(0)
    scene.patch.geometry.setDrawRange(0, 0)
    check()
  })

  it('does not certify a roof above the camera', () => {
    const scene = setup(5000)
    scene.update()
    expect(scene.visible()).toBeGreaterThan(0)
  })
})
