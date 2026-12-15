import {
  Color, DataArrayTexture, DepthTexture, FloatType, InstancedBufferAttribute, InstancedMesh, Matrix4,
  PerspectiveCamera, PlaneGeometry, Vector2, Vector3, WebGLRenderer, WebGLRenderTarget
} from 'three'
import { drawDepthVolumes } from '@/core/graphic/passes/DepthVolumePass'
import { BillboardAsteroidMaterial } from '@/core/renderables/DetailedRingStreamingSystem/BillboardAsteroidMaterial'
import { RingDustVolume } from '@/core/renderables/DetailedRingStreamingSystem/dust/RingDustVolume'
import { createImpostorLayout } from '@/core/renderables/DetailedRingStreamingSystem/impostors/impostorLayout'

/** Read actual L1 coverage on a transparent target. Independently measure
 * where its depth shortens the dust path in front of a bright background. */
export function checkRingDustBillboardDepth() {
  const size = 96
  const resolution = new Vector2(size, size)
  const renderer = new WebGLRenderer({ logarithmicDepthBuffer: true })
  renderer.autoClear = false
  const camera = new PerspectiveCamera(40, 1, 0.01, 100)
  camera.position.set(8, 0, 2)
  const scene = new WebGLRenderTarget(size, size, { type: FloatType, depthTexture: new DepthTexture(size, size) })
  const background = new WebGLRenderTarget(size, size, { type: FloatType, depthBuffer: false })
  const bright = new Color(4, 4, 4)
  const volume = new RingDustVolume({
    innerRadius: 4, outerRadius: 16, dustScaleHeight: 4, nearFade: 0.01, maxSteps: 16,
    dustDensity: 0.32, dustColor: new Color(0x7f9db8), anglePower: 2, planetRadius: 0,
    phaseG: 0.7, phaseStrength: 0.92, extinction: 1
  })
  volume.updatePerFrame(camera.position, new Vector3(0, 0, 1))
  const layout = createImpostorLayout(8, 1)
  const texture = (texel: number[]) => {
    const data = new Float32Array(layout.pageSize ** 2 * 4)
    for (let i = 0; i < data.length; i += 4) data.set(texel, i)
    const result = new DataArrayTexture(data, layout.pageSize, layout.pageSize, 1)
    result.type = FloatType
    result.needsUpdate = true
    return result
  }
  // Premultiplied samples with partial coverage, as at an atlas silhouette.
  const normalDepth = texture([0.25, 0.25, 0.5, 0.25])
  const surfaceCoverage = texture([0.125, 0.05, 0, 0.5])
  const material = new BillboardAsteroidMaterial(undefined, false, false, true)
  material.setImpostorSnapshot({
    generation: 1, state: 'ready', reason: null, revisions: [], slotLayers: new Int32Array([0]),
    halfExtents: new Float32Array([1]), atlas: { normalDepth, surfaceCoverage, layout, layerCount: 1, dispose() {} }
  })
  const u = material.uniforms
  u.uLightPosition.value.set(3, 5, 10)
  const geometry = new PlaneGeometry(2.5, 2.5)
  const fade = new InstancedBufferAttribute(new Float32Array([1]), 1)
  geometry.setAttribute('instanceFade', fade)
  geometry.setAttribute('instanceOrigin', new InstancedBufferAttribute(new Float32Array(3), 3))
  geometry.setAttribute('instanceArchetype', new InstancedBufferAttribute(new Float32Array([0]), 1))
  geometry.setAttribute('instanceDetailEnd', new InstancedBufferAttribute(new Float32Array([1]), 1))
  const mesh = new InstancedMesh(geometry, material, 1)
  mesh.frustumCulled = false
  mesh.setMatrixAt(0, new Matrix4().makeScale(0.85, 0.8, 0.8).setPosition(8, 0, -1))
  const read = (target: WebGLRenderTarget) => {
    const pixels = new Float32Array(size * size * 4)
    renderer.readRenderTargetPixels(target, 0, 0, size, size, pixels)
    if (!pixels.every(Number.isFinite)) throw new Error('Invalid ring billboard pixels')
    return pixels
  }
  const rock = (enabled: boolean) => {
    u.uDustDepthCoverage.value = enabled
    renderer.setRenderTarget(scene)
    renderer.setClearColor(0, 0)
    renderer.clear()
    renderer.render(mesh, camera)
    return read(scene).filter((_, i) => i % 4 === 3)
  }
  const dust = () => {
    renderer.setRenderTarget(background)
    renderer.setClearColor(bright, 1)
    renderer.clear()
    drawDepthVolumes(renderer, background, camera, [volume], scene.depthTexture!, resolution)
    return read(background)
  }
  const results = []
  try {
    renderer.setRenderTarget(scene)
    renderer.clear()
    const empty = dust()
    for (const atlas of [false, true]) {
      u.uImpostorReady.value = atlas ? 1 : 0
      let arriving: Float32Array | undefined
      for (const [name, opacity, distance, sector] of [
        ['edge', 1, 100, 1], ['faint', 0.02, 100, 1], ['distance', 1, 3.75, 1],
        ['arriving', 1, 100, 0.4], ['leaving', 1, 100, -0.6], ['off', 0, 100, 1]
      ] as const) {
        u.uFade.value = opacity
        u.uMaxDistance.value = distance
        fade.setX(0, sector)
        fade.needsUpdate = true
        const original = rock(false)
        const expected = original.reduce((sum, a) => sum + a, 0)
        const alpha = rock(true)
        // Opposite signs of the LOD fade must keep complementary pixels.
        if (name === 'arriving') arriving = alpha
        if (name === 'leaving' && arriving?.some((a, i) => a > 0 && alpha[i] > 0))
          throw new Error('Overlapping billboard crossfade, atlas=' + atlas)
        const through = dust()
        let covered = 0, mismatches = 0
        for (let i = 0; i < alpha.length; i++) {
          const shortened = through[i * 4] > empty[i * 4] + 0.1
          if (shortened) covered++
          if (alpha[i] !== Number(shortened)) mismatches++
        }
        results.push({ atlas, name, mismatches, expected, covered })
      }
    }
    if (renderer.getContext().getError()) throw new Error('Billboard depth WebGL error')
    const failures = results.filter(({ name, mismatches, expected, covered }) =>
      mismatches || Math.abs(covered - expected) > Math.max(12, expected * 0.05) ||
      (name === 'off' ? covered !== 0 : covered === 0)
    )
    if (failures.length) throw new Error('Dust depth coverage mismatch ' + JSON.stringify(failures))
    return results
  } finally {
    renderer.setRenderTarget(null)
    mesh.dispose()
    geometry.dispose()
    material.dispose()
    normalDepth.dispose()
    surfaceCoverage.dispose()
    volume.dispose()
    volume.geometry.dispose()
    volume.dustMaterial.dispose()
    scene.dispose()
    background.dispose()
    renderer.dispose()
    renderer.forceContextLoss()
  }
}
