import { ShaderMaterial, Uniform, UniformsUtils, Vector3, Vector4 } from 'three'
import type { PulsarParameters } from '@/core/renderables/Pulsar/PulsarParameters'
import { AbstractShader } from '@/core/materials/shaders/AbstractShader'
import { WhiteDwarfShaderTemplate } from '@/core/renderables/WhiteDwarf/WhiteDwarfShaderTemplate'
import {
  WhiteDwarfParameters,
  WHITE_DWARF_DISPLAY_SCALE
} from '@/core/renderables/WhiteDwarf/WhiteDwarfParameters'
import {
  colorTemperatureToRGB,
  normalizeColor,
  planckX,
  srgbColorToLinear,
  visibleBandRadianceRatio,
  STAR_CORE_INTENSITY
} from '@/core/materials/shaders/lib/helpers'
import { Colorable } from '@/core/models/types'

/** Материал диска компактной звезды с общим дальним видом. */
class WhiteDwarfMaterial extends ShaderMaterial {
  public constructor(params: WhiteDwarfParameters, pulsar: PulsarParameters | null = null) {
    super({
      defines: pulsar ? { PULSAR_SURFACE: 1 } : { WD_PHOTOSPHERE: 1 },
      vertexShader: AbstractShader.prepareSource(WhiteDwarfShaderTemplate.vertexShader),
      fragmentShader: AbstractShader.prepareSource(WhiteDwarfShaderTemplate.fragmentShader),
      uniforms: UniformsUtils.clone(WhiteDwarfShaderTemplate.uniforms)
    })

    if (pulsar) {
      if (pulsar.surfaceProfile === 'crescent') this.defines.PULSAR_CRESCENT = 1
      this.uniforms.uPulsarOptics = new Uniform(new Vector3(pulsar.compactness, 0, 1))
      this.uniforms.uPulsarRay = new Uniform(new Vector4())
      this.uniforms.uMagneticAxis = new Uniform(new Vector3(0, 1, 0))
      this.uniforms.uMagneticEast = new Uniform(new Vector3(0, 0, -1))
    } else if (params.granulation) {
      this.defines.WD_GRANULATION = 1
      this.uniforms.uGranulation.value.set(params.granulation.frequency, params.granulation.contrast, 1)
    }

    const base: Colorable = srgbColorToLinear(normalizeColor(colorTemperatureToRGB(params.temperature)))

    this.uniforms.uColorBase.value.setRGB(base.r, base.g, base.b)
    this.uniforms.uPlanckX.value.fromArray(planckX(params.temperature))
    this.uniforms.uScaleHeight.value = params.scaleHeight
    // Отношение в видимой полосе. Большая часть болометрической мощности
    // горячего карлика приходится на ультрафиолет.
    this.uniforms.uCoreIntensity.value =
      STAR_CORE_INTENSITY *
      visibleBandRadianceRatio(params.temperature) *
      WHITE_DWARF_DISPLAY_SCALE *
      params.exposureBias
  }
}

export { WhiteDwarfMaterial }
