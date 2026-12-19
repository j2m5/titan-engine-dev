import { FloatType, Group, InstancedMesh, Matrix4, PerspectiveCamera, WebGLRenderer, WebGLRenderTarget } from 'three'
import { disposeSceneTree } from '@/core/lifecycle/disposeSceneTree'
import { AsteroidShadows } from '@/core/renderables/DetailedRingStreamingSystem/AsteroidShadows'
import { InstancePool } from '@/core/renderables/DetailedRingStreamingSystem/InstancePool'
import { SeededRandom } from '@/core/renderables/DetailedRingStreamingSystem/SeededRandom'
import { buildArchetypeGeometry } from '@/core/renderables/DetailedRingStreamingSystem/archetypes/ArchetypeGeometry'
import { ArchetypeShape, generateArchetypeParams } from '@/core/renderables/DetailedRingStreamingSystem/archetypes/ArchetypeShape'

/** Реальный Near без внешних карт. Изменение покрытия проверяет именно силуэт. */
export function checkAsteroidCloseupRelief() {
  const size = 256
  const renderer = new WebGLRenderer({ logarithmicDepthBuffer: true })
  renderer.setSize(size, size)
  renderer.setClearColor(0, 0)
  const target = new WebGLRenderTarget(size, size, { type: FloatType })
  const camera = new PerspectiveCamera(50, 1, 0.01, 100)
  camera.updateMatrixWorld(true)
  const source = buildArchetypeGeometry(new ArchetypeShape(generateArchetypeParams(new SeededRandom(27), 'rubble')), 7, 1)
  const capacity = { maxInstances: 2 }
  const pool = new InstancePool(capacity, { ...capacity, closeupRadius: 1 }, capacity, [source], [source], 2.5)
  const group = new Group().add(...pool.getRenderObjects())
  const shadows = new AsteroidShadows(renderer, pool)
  try {
    const { stream, offset } = pool.allocate(pool.nearStreamBase, 1)!
    pool.writeMatrices(stream, offset, new Float32Array(new Matrix4().makeTranslation(0, 0, -3).elements))
    pool.writeFade(stream, offset, 1, 1)
    pool.commitUpdates()
    const u = pool.geometryMaterial.uniforms
    u.lightPosition.value.set(5, 2, 0)
    u.uRockColor.value.set(0x958779)
    u.uSurfaceAmbient.value = 0.04
    u.uShapeAmpMin.value = 0.03
    u.uShapeAmpMax.value = 0.06
    pool.updateVisibility(camera)
    const close = pool.nearMeshes[0].children[0] as InstancedMesh
    const amplitude = close.geometry.getAttribute('instanceRelief')
    const draw = (weight: number) => {
      amplitude.setX(0, weight)
      amplitude.needsUpdate = true
      renderer.setRenderTarget(target)
      renderer.render(group, camera)
      const pixels = new Float32Array(size * size * 4)
      renderer.readRenderTargetPixels(target, 0, 0, size, size, pixels)
      if (pixels.some(value => !Number.isFinite(value))) throw Error('Nonfinite closeup')
      return pixels
    }
    const base = draw(0), part = draw(0.25), full = draw(1), restored = draw(0)
    let covered = 0, rim = 0, relief = 0, partial = 0
    for (let i = 0; i < base.length; i += 4) {
      if (base[i + 3]) covered++
      if (full[i + 3] !== base[i + 3]) rim++
      if (full[i + 3] && base[i + 3]) {
        relief += Math.abs(full[i] - base[i])
        partial += Math.abs(part[i] - base[i])
      }
    }
    if (covered < 8000 || rim < 0.003 * covered || rim > 0.14 * covered) throw Error(`Invalid close silhouette ${rim}/${covered}`)
    if (relief < 0.005 * covered || !(partial > 0 && partial < relief)) throw Error(`Missing relief fade ${partial}/${relief}`)
    if (base.some((value, i) => value !== restored[i])) throw Error('Closeup depends on frame history')
    // Identical light, albedo and seed. Only the close material response changes.
    const scree = close.geometry.getAttribute('scree')
    const original = scree.array.slice()
    scree.array.fill(0)
    scree.needsUpdate = true
    const bare = draw(1)
    if (draw(0).some((value, i) => value !== base[i])) throw Error('Scree leaked into the far limit')
    scree.array.set(original)
    scree.needsUpdate = true
    let debris = 0
    for (let i = 0; i < full.length; i += 4) {
      if (Math.abs(bare[i] - full[i]) > 0.002) debris++
    }
    if (debris < covered * 0.002 || debris > covered * 0.32) throw Error(`Invalid scree coverage ${debris}/${covered}`)


    for (let channel = 0; channel < 3; channel++) {
      u.uRockComposition.value.set(0, 0, 0).setComponent(channel, 1)
      const other = draw(1)
      let difference = 0
      for (let i = 0; i < full.length; i += 4) {
        if (other[i + 3] !== full[i + 3]) throw Error('Material changes the shape')
        difference += Math.abs(other[i] - full[i]) + Math.abs(other[i + 2] - full[i + 2])
      }
      if (difference < 0.001 * covered) throw Error(`Material ${channel} lost its response`)
      if (draw(0).some((value, i) => value !== base[i])) throw Error('Material leaked into the far limit')
    }
    // The light-space lookup must suppress direct light on the far side of
    // real ridges, without changing coverage or contaminating the scene pass.
    u.uRockComposition.value.set(0, 0, 0)
    u.uDustLightDirRing.value.set(5, 2, 3).normalize()
    pool.updateVisibility(camera)
    shadows.update(camera)
    if (renderer.getRenderTarget() !== target || !renderer.autoClear) throw Error('Shadow pass leaked renderer state')
    const shaded = draw(1)
    let occluded = 0
    for (let i = 0; i < full.length; i += 4) {
      if (shaded[i + 3] !== full[i + 3]) throw Error('Shadow changed coverage')
      if (shaded[i] + 0.001 < full[i]) occluded++
      if (shaded[i] > full[i] + 0.0001) throw Error('Shadow added energy')
    }
    if (occluded < covered * 0.002 || occluded > covered * 0.7) throw Error(`Invalid self-shadow ${occluded}/${covered}`)
    camera.position.z = 200
    camera.updateMatrixWorld(true)
    pool.updateVisibility(camera)
    shadows.update(camera)
    if (u.uRockShadowMap.value) throw Error('A distant asteroid retained the shadow texture binding')
    if (renderer.getContext().getError()) throw Error('Closeup WebGL error')
    return { covered, rim, occluded, debris, relief: relief / covered, partial: partial / covered }
  } finally {
    renderer.setRenderTarget(null)
    shadows.dispose()
    disposeSceneTree(group)
    target.dispose()
    renderer.dispose()
    renderer.forceContextLoss()
  }
}
