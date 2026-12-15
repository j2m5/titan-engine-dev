import {
  Color, DataTexture, DataUtils, FloatType, HalfFloatType, PerspectiveCamera, RedFormat,
  Vector2, Vector3, WebGLRenderer, WebGLRenderTarget
} from 'three'
import { DEPTH_VOLUME_LAYER } from '@/core/graphic/passes/DepthVolume'
import { RingDustVolume } from '@/core/renderables/DetailedRingStreamingSystem/dust/RingDustVolume'

/** Sightline through two ring segments separated by the central hole. The
 * planet casts a shadow but is omitted from the depth fixture so we can
 * measure both segments, reversing only the light direction. */
export function checkRingDustBacklight() {
  const renderer = new WebGLRenderer({ logarithmicDepthBuffer: true })
  const camera = new PerspectiveCamera(35, 1, 0.01, 100)
  camera.layers.set(DEPTH_VOLUME_LAYER)
  const target = new WebGLRenderTarget(17, 17, { type: HalfFloatType, depthBuffer: false })
  const pixel = new Uint16Array(4)
  const data = new Float32Array([1])
  const depth = new DataTexture(data, 1, 1, RedFormat, FloatType)
  const logFar = Math.log2(camera.far + 1)
  const volume = new RingDustVolume({
    innerRadius: 4, outerRadius: 12, dustScaleHeight: 1, nearFade: 0.01, maxSteps: 16,
    dustDensity: 0.25, dustColor: new Color(0x7f9db8), anglePower: 2, planetRadius: 0,
    phaseG: 0.7, phaseStrength: 0.92, extinction: 1
  })
  const light = new Vector3()
  const sample = (sunX: number, radius = 0, background = 0, distance = camera.far) => {
    data[0] = Math.log2(distance + 1) / logFar
    depth.needsUpdate = true
    volume.dustMaterial.uniforms.uDustPlanetRadius.value = radius
    volume.updatePerFrame(camera.position, light.set(sunX, 0, 0))
    renderer.setClearColor(new Color(background, background, background), 1)
    renderer.setRenderTarget(target)
    renderer.render(volume, camera)
    renderer.readRenderTargetPixels(target, 8, 8, 1, 1, pixel)
    const rgba = Array.from(pixel, DataUtils.fromHalfFloat)
    const gl = renderer.getContext()
    if (gl.getError() !== gl.NO_ERROR || !rgba.every(Number.isFinite) || rgba[3] !== 1)
      throw new Error('Invalid backlit ring readback ' + rgba)
    return rgba
  }
  try {
    volume.bindSceneDepth(depth, new Vector2(17, 17), logFar)
    camera.position.set(16, 0, 0)
    camera.lookAt(0, 0, 0)
    const forward = sample(-1)
    const reverse = sample(1)
    if (!(forward[2] > forward[1] && forward[1] > forward[0] && forward[2] > 1 && forward[2] > 10 * reverse[2]))
      throw new Error('Expected cool HDR highlights towards the star')
    const transmission = (distance: number) => sample(1, 0, 1, distance)[0] - sample(1, 0, 0, distance)[0]
    const clear = transmission(2)
    const partial = transmission(6)
    const near = transmission(13)
    const both = transmission(camera.far)
    if (!(clear === 1 && clear > partial && partial > near && near > both && both > 0))
      throw new Error('Dust must stop at foreground depth ' + JSON.stringify({ clear, partial, near, both }))
    const frontShadow = sample(-1, 1)[2] / forward[2]
    const rearShadow = sample(1, 1)[2] / reverse[2]
    // The contributions are proportional to 1-Tnear and Tnear-Tboth.
    // The scene shadow transmits 4% of direct light. Allow for differing step lengths.
    const frontWeight = (1 - near) / (1 - both)
    if (
      Math.abs(frontShadow - (1 - 0.96 * frontWeight)) > 0.025 ||
      Math.abs(rearShadow - (0.04 + 0.96 * frontWeight)) > 0.025
    )
      throw new Error('Incorrect shadow order ' + JSON.stringify({ frontShadow, rearShadow, frontWeight }))

    // At 7.5 scale heights the optical depth drops below 0.003, but the
    // forward peak is still visible. Moving up by H ln(2) halves the density.
    const blueAtHeight = (height: number) => {
      camera.position.set(16, height, 0)
      camera.lookAt(0, height, 0)
      return sample(-1)[2]
    }
    const lower = blueAtHeight(7.5 - Math.LN2)
    const upper = blueAtHeight(7.5)
    if (!(upper > 0.005 && Math.abs(upper / lower - 0.5) < 0.02))
      throw new Error('Abrupt cutoff in backlit dust ' + JSON.stringify({ lower, upper }))

    // Same optical depth for the background, but the foreground glow
    // saturates much earlier. This must not truncate the absorption.
    camera.position.set(16, 0, 0)
    camera.lookAt(0, 0, 0)
    const uniforms = volume.dustMaterial.uniforms
    uniforms.uDustDensity.value *= 8
    uniforms.uDustExtinction.value /= 8
    const dense = transmission(camera.far)
    if (Math.abs(dense - both) > 0.002)
      throw new Error('Incomplete absorption through dense dust ' + JSON.stringify({ dense, both }))
    uniforms.uDustDensity.value /= 8
    uniforms.uDustExtinction.value *= 8

    camera.position.set(8, 0, 0)
    camera.lookAt(9, 0, 0)
    const inside = transmission(camera.far)
    if (!(inside > 0 && inside < 1)) throw new Error('No visible dust inside the ring')
    camera.position.set(8, 6, 0)
    camera.up.set(0, 0, 1)
    camera.lookAt(8, 0, 0)
    if (sample(1, 0, 0.5).some((value, i) => value !== (i === 3 ? 1 : 0.5)))
      throw new Error('Face-on dust changed the background')
    return { forward, reverse, clear, partial, near, both, frontShadow, rearShadow, lower, upper, dense, inside }
  } finally {
    renderer.setRenderTarget(null)
    volume.unbindSceneDepth()
    volume.dispose()
    volume.geometry.dispose()
    volume.dustMaterial.dispose()
    depth.dispose()
    target.dispose()
    renderer.dispose()
    renderer.forceContextLoss()
  }
}
