import {
  FloatType, Mesh, Object3D, PerspectiveCamera, PlaneGeometry, Scene, ShaderMaterial, Vector3, WebGLRenderer, WebGLRenderTarget
} from 'three'
import { SpaceScale } from '@/core/constants'
import { AtmosphereEffect } from '@/core/graphic/effects/atmosphere/AtmosphereEffect'
import { buildAtmosphereEffectFragment } from '@/core/graphic/effects/atmosphere/atmosphereSlotShader'
import { readRenderingData } from '@/core/helpers/renderingData'
import { Actor } from '@/core/models/Actor'
import type { AtmosphereConfig } from '@/core/renderables/Atmosphere/AtmosphereConfig'
import { AtmosphereLUTGenerator } from '@/core/renderables/Atmosphere/AtmosphereLUTGenerator'
import { AtmosphereRegistry } from '@/core/services/AtmosphereRegistry'

/** One ray through the real Tatooine LUT, looking above the horizon or towards a distant slope. */
export function checkBinarySky() {
  const renderer = new WebGLRenderer()
  const target = new WebGLRenderTarget(1, 1, { type: FloatType })
  const camera = new PerspectiveCamera(55, 1, 0.00001, 1000)
  const scene = new Scene()
  const registry = new AtmosphereRegistry()
  const config = readRenderingData<AtmosphereConfig>(Actor.find(75)!)!
  const generator = new AtmosphereLUTGenerator(renderer)
  const object = new Object3D()
  object.position.z = -(config.bottomRadius + 1) * SpaceScale
  object.updateMatrixWorld()
  registry.register({ actorId: 75, generation: 0, ready: true, name: 'Tatooine', object, config, lut: generator.generate(config) })
  const effect = new AtmosphereEffect(camera, registry)
  effect.update(renderer, target)
  const u = (name: string) => effect.uniforms.get('uSlot0_' + name)!
  const geometry = new PlaneGeometry(2, 2)
  const material = new ShaderMaterial({
    uniforms: { ...Object.fromEntries(effect.uniforms), distanceKm: { value: 0 }, backdrop: { value: 0 } },
    vertexShader: 'void main() { gl_Position = vec4(position.xy, 0., 1.); }',
    fragmentShader: `
      uniform sampler2D depthBuffer, inputBuffer;
      ${buildAtmosphereEffectFragment()}
      uniform float distanceKm, backdrop;
      void main() {
        vec3 color = vec3(backdrop);
        applySlot0(normalize(vec3(1., 0., .1)), distanceKm, color);
        gl_FragColor = vec4(color, 1.);
      }
    `
  })
  scene.add(new Mesh(geometry, material))
  const day = new Vector3(0, 0, 1)
  const low = new Vector3(1, 0, 0.12).normalize()
  const primary = new Vector3(0.7, 0.7, 0.7)
  const amber = new Vector3(0.43, 0.21, 0.1)
  const sample = (sun: Vector3, binary: boolean, background = 0, eclipse = false) => {
    u('sunDir').value.copy(sun)
    u('secondaryStarRadius').value = binary ? 556800 : 0
    u('secondaryCount').value = Number(eclipse)
    material.uniforms.backdrop.value = background
    renderer.setRenderTarget(target)
    renderer.render(scene, camera)
    const rgb = new Float32Array(4)
    renderer.readRenderTargetPixels(target, 0, 0, 1, 1, rgb)
    if (!rgb.every(Number.isFinite) || renderer.getContext().getError()) throw Error('Invalid binary sky')
    return new Vector3().fromArray(rgb)
  }
  const close = (a: Vector3, b: Vector3, label: string) => {
    if (a.distanceTo(b) > 0.0001 + b.length() * 0.002) throw Error(label + JSON.stringify({ a, b }))
  }
  try {
    u('exposure').value = 1
    u('hdrKnee').value = 1
    u('primaryLight').value.fromArray(primary.toArray())
    u('secondaryLight').value.fromArray(amber.toArray())
    u('secondaryStar').value.copy(low).multiplyScalar(2e8)
    u('secondaryOccluders').value[0].set(low.x * 1e6, 0, low.z * 1e6, 40000)
    const results = []
    for (const distance of [1e8, 15]) {
      material.uniforms.distanceKm.value = distance
      const a = sample(day, false)
      const b = sample(low, false)
      if (!(b.length() > 0.001 && a.distanceTo(b) > 0.001)) throw Error('Expected distinct scattering lobes')
      const both = sample(day, true)
      close(both, a.clone().multiply(primary).add(b.multiply(amber)), 'Wrong two-sun scattering ')
      close(sample(day, true, 1).sub(both), sample(day, false, 1).sub(a), 'Background attenuated twice ')
      close(sample(day, true, 0, true), a.multiply(primary), 'Companion eclipse affected both suns ')
      results.push({ distance, color: both.toArray() })
    }
    return results
  } finally {
    geometry.dispose()
    material.dispose()
    effect.dispose()
    generator.dispose()
    target.dispose()
    renderer.dispose()
  }
}
