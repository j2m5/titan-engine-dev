import {
  DataTexture, FloatType, Mesh, Object3D, PerspectiveCamera, PlaneGeometry, Scene,
  ShaderMaterial, type WebGLRenderer, WebGLRenderTarget
} from 'three'
import { SpaceScale } from '@/core/constants'
import { AtmosphereEffect } from '@/core/graphic/effects/atmosphere/AtmosphereEffect'
import { captureAtmosphereFrame } from '@/core/graphic/effects/atmosphere/atmosphereFrame'
import { buildAtmosphereEffectFragment, slotUniformName } from '@/core/graphic/effects/atmosphere/atmosphereSlotShader'
import type { AtmosphereConfig } from '@/core/renderables/Atmosphere/AtmosphereConfig'
import type { AtmosphereLUTs } from '@/core/renderables/Atmosphere/AtmosphereLUTGenerator'
import { AtmosphereRegistry } from '@/core/services/AtmosphereRegistry'

/** Сечения серпа. Используем ту же LUT, что в проверке терминатора. */
export function checkIcyLimb(
  renderer: WebGLRenderer, name: string, radiusKm: number, config: AtmosphereConfig, lut: AtmosphereLUTs
): void {
  const width = 256
  const camera = new PerspectiveCamera(35, 1, 0.00001, 1000)
  const target = new WebGLRenderTarget(width, 1, { type: FloatType, depthBuffer: false })
  // Считаем одну строку лучей. Высоту экрана шейдер берёт из текстуры глубины.
  function depthColumn(height: number) {
    const texture = new DataTexture(new Uint8Array(4 * height), 1, height)
    texture.needsUpdate = true
    return texture
  }
  const hd = depthColumn(1080), uhd = depthColumn(2160)
  const registry = new AtmosphereRegistry()
  const object = new Object3D()
  object.position.z = -3.35 * radiusKm * SpaceScale
  object.updateMatrixWorld()
  registry.register({ actorId: 1, generation: 0, ready: true, name, object, config, lut })
  const effect = new AtmosphereEffect(camera, registry)
  const geometry = new PlaneGeometry(2, 2)
  const material = new ShaderMaterial({
    uniforms: { ...Object.fromEntries(effect.uniforms), depthBuffer: { value: hd }, radius: { value: radiusKm } },
    vertexShader: 'void main() { gl_Position = vec4(position.xy, 0., 1.); }',
    fragmentShader: /* glsl */ `
      uniform sampler2D depthBuffer, inputBuffer;
      uniform float radius;
      ${buildAtmosphereEffectFragment()}
      void main() {
        // Промах относительно края диска от −128 до +127 км с шагом в километр.
        float p = radius + floor(gl_FragCoord.x) - 128.;
        float z = sqrt(3.35 * 3.35 * radius * radius - p * p);
        float distanceKm = p < radius ? z - sqrt(radius * radius - p * p) : 1.e20;
        vec3 color = vec3(0.);
        applySlot0(normalize(vec3(p, 0., -z)), distanceKm, color);
        gl_FragColor = vec4(color, 1.);
      }
    `
  })
  const scene = new Scene()
  scene.add(new Mesh(geometry, material))
  function view(fov: number, layers: boolean, phase = 150, depth = hd) {
    camera.fov = fov
    camera.updateProjectionMatrix()
    material.uniforms.depthBuffer.value = depth
    effect.setFrame(captureAtmosphereFrame(camera, registry, 1, 0, depth.image.height))
    effect.update(renderer, target)
    if (effect.slotCount !== 1) throw Error(`${name}: missing atmosphere at fov=${fov}`)
    const angle = phase * Math.PI / 180
    effect.uniforms.get(slotUniformName(0, 'sunDir'))!.value.set(Math.sin(angle), 0, Math.cos(angle))
    if (!layers) effect.uniforms.get(slotUniformName(0, 'hazeLayers'))!.value.set(0, 0)
    renderer.setRenderTarget(target)
    renderer.render(scene, camera)
    const rgb = new Float32Array(width * 4)
    renderer.readRenderTargetPixels(target, 0, 0, width, 1, rgb)
    if (!rgb.every(Number.isFinite) || renderer.getContext().getError()) throw Error(`${name}: invalid limb`)
    return rgb
  }
  try {
    // На лучах к поверхности сигнал не должен обрываться или терять синий канал.
    for (const pixels of [view(35, true), view(35, true, 157)]) {
      for (let x = 56; x < 128; x++) {
        const red = pixels[x * 4], blue = pixels[x * 4 + 2]
        if (!(blue > red && red > 0)) throw Error(`${name}: discolored inner limb at ${x - 128} km: ${red}, ${blue}`)
      }
    }
    if (name === 'Pluto') {
      // Лучи фиксированы. Меняя угол обзора, приближаем серп из ракурса pluto/haze.
      const smooth = view(50, false, 160)
      // По обе стороны касательной к дну LUT лучи всё ещё попадают в видимый диск.
      // На стыке половин таблицы оттенок дымки должен оставаться непрерывным.
      const tangent = width / 2 + Math.floor(config.bottomRadius - radiusKm)
      const blueToRed = (x: number) => smooth[x * 4 + 2] / smooth[x * 4]
      const colorStep = Math.abs(blueToRed(tangent + 1) / blueToRed(tangent) - 1)
      if (!(colorStep < 0.02)) throw Error(`Pluto: haze color jumps at the LUT horizon (${colorStep})`)

      function peakContrast(fov: number, depth = hd): number {
        const pixels = view(fov, true, 160, depth)
        let peak = 0
        for (let x = 140; x < width; x++) {
          const i = x * 4 + 2
          peak = Math.max(peak, Math.abs(pixels[i] / smooth[i] - 1))
        }
        return peak
      }
      const far = peakContrast(160), orbit = peakContrast(50), orbit4k = peakContrast(50, uhd)
      if (!(far < 1e-5 && orbit < 1e-5 && orbit4k < 0.01)) {
        throw Error(`Pluto: visible haze bands at full disk (far ${far}, HD ${orbit}, 4K ${orbit4k})`)
      }
      const near = peakContrast(12)
      if (!(0 < orbit4k && orbit4k < near && near <= 0.031)) {
        throw Error(`Pluto: excessive or missing haze detail on zoom (${orbit4k}, ${near})`)
      }
    }
  } finally {
    renderer.setRenderTarget(null)
    effect.dispose()
    geometry.dispose()
    material.dispose()
    hd.dispose()
    uhd.dispose()
    target.dispose()
  }
}
