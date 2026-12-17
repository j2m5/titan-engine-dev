import { ShaderMaterial, UniformsUtils } from 'three'
import { brownDwarfStorms } from './BrownDwarfWeather'
import { AbstractShader } from '@/core/materials/shaders/AbstractShader'
import { BrownDwarfShaderTemplate } from '@/core/renderables/BrownDwarf/BrownDwarfShaderTemplate'
import type { BrownDwarfParameters } from './BrownDwarfParameters'
import { brownDwarfAppearance } from './BrownDwarfPhotometry'

/**
 * Материал тела карлика.
 *
 * Юниформы клонируются: шаблонные объекты общие на модуль, а палитра
 * пер-объектная (в одной сцене могут стоять карлики разной температуры).
 * Поле облаков считается в шейдере аналитически (bdField) — сюда идут только
 * его числовые параметры.
 */
class BrownDwarfMaterial extends ShaderMaterial {
  public constructor(params: BrownDwarfParameters) {
    super({
      vertexShader: AbstractShader.prepareSource(BrownDwarfShaderTemplate.vertexShader),
      fragmentShader: AbstractShader.prepareSource(BrownDwarfShaderTemplate.fragmentShader),
      uniforms: UniformsUtils.clone(BrownDwarfShaderTemplate.uniforms)
    })

    const light = brownDwarfAppearance(params)
    this.uniforms.uColorHot.value.copy(light.hot)
    this.uniforms.uColorHotDeep.value.copy(light.deep)
    this.uniforms.uColorCloud.value.copy(light.cloud)
    this.uniforms.uColorCloudHigh.value.copy(light.high)
    this.uniforms.uCloudAlbedo.value.copy(light.cloudAlbedo)
    this.uniforms.uGapAlbedo.value.copy(light.gapAlbedo)
    this.uniforms.uHazeAlbedo.value.copy(light.hazeAlbedo)
    this.uniforms.uOpticalDepth.value = light.opticalDepth
    this.uniforms.uGapGlow.value = params.gapGlow
    this.uniforms.uLimbDarkening.value = params.limbDarkening
    this.uniforms.uGapThreshold.value = params.gapThreshold
    this.uniforms.uDeckSoftness.value = params.deckSoftness
    this.uniforms.uParallax.value = params.parallax
    this.uniforms.uBreathAmplitude.value = params.breathAmplitude
    this.uniforms.uSeed.value = params.seed
    this.uniforms.uBandCount.value = params.bandCount
    this.uniforms.uTurbulence.value = params.turbulence
    this.uniforms.uBandWarp.value = params.bandWarp
    this.uniforms.uZonalShear.value = params.zonalShear
    this.uniforms.uFineDetail.value = params.fineDetail
    this.uniforms.uPolarChaos.value = params.polarChaos
    this.uniforms.uVortexStrength.value = params.vortexStrength
    this.uniforms.uStormDepth.value = params.stormDepth
    this.uniforms.uStormCount.value = params.stormCount
    this.uniforms.uStorms.value = brownDwarfStorms(params)
    this.uniforms.uBreakup.value = params.breakup
    this.uniforms.uHaze.value = params.haze
  }
}

export { BrownDwarfMaterial }
