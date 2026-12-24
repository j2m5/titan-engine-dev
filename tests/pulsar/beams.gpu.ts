import {
  Color, DataTexture, DataUtils, FloatType, HalfFloatType, PerspectiveCamera, RedFormat, Vector2, Vector3, WebGLRenderer, WebGLRenderTarget
} from 'three'
import { DEPTH_VOLUME_LAYER } from '@/core/graphic/passes/DepthVolume'
import { PulsarBeams } from '@/core/renderables/Pulsar/PulsarBeams'
import { beamDensity } from '@/core/renderables/Pulsar/beamKinematics'

/** A uniform march across the proxy skips the narrow root of the beam. Compare
 * both wings, including the pixels nearest the axis, to dense CPU integration. */
export function checkPulsarBeams(): Record<string, number> {
  const size = 161, mid = (size - 1) / 2, length = 4e7
  const renderer = new WebGLRenderer()
  const target = new WebGLRenderTarget(size, size, { type: HalfFloatType, depthBuffer: false })
  const beam = new PulsarBeams({
    exposureBias: 1, beamPeriodSeconds: 4, beamTiltRad: 0, beamHalfAngleRad: Math.PI / 30,
    beamLengthUnits: length, beamColor: new Color(1, 1, 1), beamIntensity: 6, beamPhaseRad: 0
  }, null)
  const camera = new PerspectiveCamera(35, 1, 0.01, length * 10)
  camera.layers.enable(DEPTH_VOLUME_LAYER)
  const far = Math.log2(1 + camera.far)
  const depth = new DataTexture(new Float32Array([Math.log2(1 + 2 * length) / far]), 1, 1, RedFormat, FloatType)
  depth.needsUpdate = true
  const pixels = new Uint16Array(size * size * 4)
  const errors: Record<string, number> = {}
  renderer.setClearColor(0, 0)
  renderer.setRenderTarget(target)
  try {
    for (const [view, distance, tilt, width, clipped] of [
      ['side', 2, 90, 6, false], ['inside', 0.55, 74, 6, false], ['depth', 2, 90, 6, true],
      ['axial', 2, 0, 6, false], ['grazing', 2, 20.4, 6, false], ['narrow', 2, 90, 0.5, false], ['wide', 2, 50, 45, false]
    ] as const) {
      const rad = tilt * Math.PI / 180, halfAngle = width * Math.PI / 180
      const axis = new Vector3(0, Math.sin(rad), Math.cos(rad))
      beam.material.uniforms.uAxis.value.copy(axis)
      beam.material.uniforms.uHalfAngle.value = halfAngle
      if (clipped) beam.bindSceneDepth(depth, new Vector2(size, size), far)
      else beam.unbindSceneDepth()
      camera.position.z = length * distance
      camera.updateMatrixWorld()
      renderer.render(beam, camera)
      renderer.readRenderTargetPixels(target, 0, 0, size, size, pixels)
      if (renderer.getContext().getError()) throw new Error('Pulsar WebGL error')

      const eye = new Vector3(0, 0, distance), p = new Vector3()
      let difference = 0, signal = 0
      for (const x of [mid, mid + 2]) for (let y = mid - 42; y <= mid + 42; y++) {
        const dir = new Vector3((x - mid) * 2 / size, (y - mid) * 2 / size, 0).applyMatrix4(camera.projectionMatrixInverse).normalize()
        const start = Math.max(0, distance - 1)
        const step = ((clipped ? distance / -dir.z : distance + 1) - start) / 8192
        let expected = 0
        for (let i = 0; i < 8192; i++) {
          p.copy(eye).addScaledVector(dir, start + (i + 0.5) * step)
          expected += beamDensity(p, axis, halfAngle, 1, 6) * step
        }
        const actual = DataUtils.fromHalfFloat(pixels[4 * (y * size + x)])
        difference += (actual - expected) ** 2
        signal += expected ** 2
      }
      errors[view] = Math.sqrt(difference / signal)
    }
    if (Object.values(errors).some(e => !Number.isFinite(e) || e > 0.02)) {
      throw new Error(`Beam profile differs from dense integral: ${JSON.stringify(errors)}`)
    }
    return errors
  } finally {
    renderer.setRenderTarget(null)
    target.dispose(); depth.dispose(); beam.dispose(); renderer.dispose(); renderer.forceContextLoss()
  }
}
