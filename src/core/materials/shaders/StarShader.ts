import { AbstractShader } from '@/core/materials/shaders/AbstractShader'
import { Uniform, Vector3, type Vector4 } from 'three'
import { Actor } from '@/core/models/Actor'
import { StarShaderTemplate as Shader } from '@/core/materials/shaders/lib/StarShaderTemplate'
import {
  buildStarPalette,
  STAR_CORE_INTENSITY,
  StarPalette
} from '@/core/materials/shaders/lib/helpers'
import { starActivityFor, starActivityOf, starLimbCoeffFor, starTemperatureOf } from '@/core/renderables/utils/starActivity'
import { starGranuleScale, starSeed, starSpots } from '@/core/renderables/utils/starRegions'
import { toThreeJSUnits } from '@/core/helpers/scaling'
import { Colorable } from '@/core/models/types'

interface StarUniforms {
  spectralColor: Colorable
  uColorCool: Colorable
  uColorHot: Colorable
  uCoreIntensity: number
  uLimbCoeff: Vector3
  uStarSpots: Vector4[]
  uStarRadius: number
  uGranuleScale: number
  uRadiative: number
  /** Доля грануляции 0..1 — конвективная активность по температуре (см. starActivity) */
  uGranulation: number
  /** Свечение издалека; объект Uniform подменяет StarLod.glowGain (см. Star) */
  uGlowGain: number
  time: number
}

class StarShader extends AbstractShader<keyof StarUniforms> {
  public constructor(model: Actor) {
    super(Shader)

    const temperature = starTemperatureOf(model)
    const palette: StarPalette = buildStarPalette(temperature)
    const activity: number = starActivityFor(model)

    this.uniforms = {
      spectralColor: new Uniform(palette.base),
      uColorCool: new Uniform(palette.cool),
      uColorHot: new Uniform(palette.hot),
      uCoreIntensity: new Uniform(STAR_CORE_INTENSITY),
      uLimbCoeff: new Uniform(new Vector3(...starLimbCoeffFor(model))),
      uStarSpots: new Uniform(starSpots(starSeed(model))),
      uStarRadius: new Uniform(toThreeJSUnits(model.physicalObject?.getAttribute('radius', 0) ?? 0)),
      uGranuleScale: new Uniform(starGranuleScale(temperature)),
      uRadiative: new Uniform(1 - starActivityOf(temperature)),
      uGranulation: new Uniform(activity),
      uGlowGain: new Uniform(1),
      time: new Uniform(0)
    }
    this.name = 'StarShader'
  }
}

export { StarShader }
