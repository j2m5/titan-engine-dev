import {
  Camera,
  FloatType,
  GLSL3,
  Mesh,
  NoBlending,
  PlaneGeometry,
  RawShaderMaterial,
  Scene,
  WebGLRenderer,
  WebGLRenderTarget
} from 'three'
import { RenderingObjects } from '@storage/database'
import { createAtmosphereUniforms, type AtmosphereConfig } from '@/core/renderables/Atmosphere/AtmosphereConfig'
import { adjustAtmosphereForTerrainFloor } from '@/core/renderables/Atmosphere/terrainFloorAdjust'
import { AtmosphereLUTGenerator } from '@/core/renderables/Atmosphere/AtmosphereLUTGenerator'
import { createParametricAtmosphereShader } from '@/core/renderables/Atmosphere/atmosphereParametric'

/**
 * Ближний склон над математическим горизонтом Венеры. В обоих направлениях
 * луча сравниваем видимость с интегралом по конечному отрезку до грунта.
 */
export function checkTerrainHorizon(titan = false) {
  const renderer = new WebGLRenderer()
  const width = 512,
    height = 16
  const target = new WebGLRenderTarget(width, height, { type: FloatType, depthBuffer: false })
  const geometry = new PlaneGeometry(2, 2)
  const generator = new AtmosphereLUTGenerator(renderer)
  const raw = RenderingObjects.find((row) => row.actorId === (titan ? 53 : 46))!.data as unknown as AtmosphereConfig
  const config = adjustAtmosphereForTerrainFloor(raw, raw.terrainFloorMeters ?? 0)
  const material = new RawShaderMaterial()
  try {
    const lut = generator.generate(config)
    material.setValues({
      defines: titan ? { TITAN_HAZE: 1 } : {},
      glslVersion: GLSL3,
      depthTest: false,
      depthWrite: false,
      blending: NoBlending,
      uniforms: {
        ...createAtmosphereUniforms(config),
        transmittance_texture: { value: lut.transmittance },
        scattering_texture: { value: lut.scattering },
        single_mie_scattering_texture: { value: lut.scattering },
        irradiance_texture: { value: lut.irradiance }
      },
      vertexShader: 'precision highp float; in vec3 position; void main() { gl_Position = vec4(position, 1.0); }',
      fragmentShader:
        createParametricAtmosphereShader() +
        /* glsl */ `
        out vec4 fragColor;
        void main() {
          AtmosphereParameters atm = buildAtmosphere();
          int row = int(gl_FragCoord.y);
          #ifdef TITAN_HAZE
          // Наблюдатель над Титаном на высоте 55 км. Отрезок заканчивается
          // на склоне выше нижней границы LUT, даже у самой крутой строки.
          float r = ${raw.bottomRadius.toFixed(3)} + 55.0;
          float horizon = -sqrt(1.0 - pow(atm.bottom_radius / r, 2.0));
          float mu = horizon + 0.024 * (gl_FragCoord.x / 512.0 - 0.5);
          float d = 302.0 + 4.0 * float(row);
          vec3 a = vec3(0,0,r);
          vec3 b = a + d * vec3(sqrt(1.0 - mu * mu), 0.0, mu);
          vec3 T;
          vec3 L = GetSkyRadianceToPoint(a, b, 0.0, vec3(0.0, 0.8, 0.6), T);
          fragColor = vec4(L, T.r);
          #else
          float d = row < 4 ? 0.25 : row < 8 ? 2.5 : row < 12 ? 7.0 : 16.0;
          float r = atm.bottom_radius + 6.7;
          float horizon = -sqrt(1.0 - pow(atm.bottom_radius / r, 2.0));
          float mu = mix(horizon - 0.015, 0.012, gl_FragCoord.x / 512.0);
          vec3 a = vec3(0,0,r);
          vec3 b = a + d * vec3(sqrt(1.0 - mu * mu), 0.0, mu);
          if (row % 4 == 2) {
            vec3 tau = vec3(0.0);
            for (int i = 0; i < 32; i++) {
              float h = length(mix(a, b, (float(i) + 0.5) / 32.0)) - atm.bottom_radius;
              tau += atm.rayleigh_scattering * GetProfileDensity(atm.rayleigh_density, h, atm.density_origin)
                   + atm.mie_extinction * GetProfileDensity(atm.mie_density, h, atm.density_origin)
                   + atm.absorption_extinction * GetProfileDensity(atm.absorption_density, h, atm.density_origin);
            }
            fragColor = vec4(exp(-tau * (d / 32.0)), 1.0);
          } else {
            vec3 T;
            bool reverse = row % 4 == 1;
            vec3 L = GetSkyRadianceToPoint(reverse ? b : a, reverse ? a : b, 0.0, vec3(0.0, 0.8, 0.6), T);
            fragColor = vec4(row % 4 == 3 ? L : T, 1.0);
          }
          #endif
        }
      `
    })
    const scene = new Scene()
    scene.add(new Mesh(geometry, material))
    renderer.setRenderTarget(target)
    renderer.render(scene, new Camera())
    const pixels = new Float32Array(width * height * 4)
    renderer.readRenderTargetPixels(target, 0, 0, width, height, pixels)
    if (titan) {
      let seam = 0
      let peak = 0
      for (let i = 0; i < pixels.length; i += 4) {
        peak = Math.max(peak, pixels[i])
        if (i % (4 * width)) seam = Math.max(seam, Math.abs(pixels[i] - pixels[i - 4]))
      }
      if (renderer.getContext().getError() || !(peak > 0 && seam / peak < 0.01))
        throw new Error('Titan haze seam ' + JSON.stringify({ peak, seam, relative: seam / peak }))
      return { peak, seam, relative: seam / peak }
    }
    if (renderer.getContext().getError() || pixels[0] < 0.8) throw new Error('Empty terrain horizon GPU probe')
    let error = 0,
      jump = 0,
      asymmetry = 0,
      peak = 0,
      scatteringJump = 0,
      worst = 0
    const stride = 4 * width
    for (let y = 0; y < height; y += 4) {
      for (let x = 0; x < width; ++x) {
        for (let channel = 0; channel < 3; channel++) {
          const i = y * stride + x * 4 + channel
          error = Math.max(error, Math.abs(pixels[i] - pixels[i + 2 * stride]))
          if (x > 0) jump = Math.max(jump, Math.abs(pixels[i] - pixels[i - 4]))
          asymmetry = Math.max(asymmetry, Math.abs(pixels[i] - pixels[i + stride]))
          const j = i + 3 * stride
          peak = Math.max(peak, pixels[j])
          if (x && Math.abs(pixels[j] - pixels[j - 4]) > scatteringJump) {
            scatteringJump = Math.abs(pixels[j] - pixels[j - 4])
            worst = i
          }
        }
      }
    }
    const result = { error, jump, asymmetry, scatteringJump: scatteringJump / peak, worst, peak }
    if (!(error < 0.01 && jump < 0.005 && asymmetry < 0.005 && peak > 0 && scatteringJump < 0.025 * peak))
      throw new Error('Horizon seam ' + JSON.stringify(result))
    return result
  } finally {
    generator.dispose()
    geometry.dispose()
    material.dispose()
    target.dispose()
    renderer.dispose()
  }
}
