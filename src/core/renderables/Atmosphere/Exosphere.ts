import { BoxGeometry, ShaderMaterial, Uniform } from 'three'
import { applyEclipseUniforms, createEclipseUniforms, type EclipseUniformData } from '@/core/eclipse/eclipseUniforms'
import type { DepthVolumeRegistry } from '@/core/services/DepthVolumeRegistry'
import { AdditiveVolume } from '../utils/AdditiveVolume'
import type { ExosphereParams } from './exosphereProfiles'
import { exosphereFragment, exosphereVertex } from './exosphereShader'

class ExosphereMaterial extends ShaderMaterial {
  public setEclipse(data: EclipseUniformData): void {
    applyEclipseUniforms(this.uniforms, data)
  }
}

/** Оптически тонкая эмиссия. Вращается вместе с поверхностью и получает те же затмения. */
export class Exosphere extends AdditiveVolume {
  constructor(radiusKm: number, profile: ExosphereParams, registry: DepthVolumeRegistry) {
    super(new BoxGeometry(2, 2, 2), new ExosphereMaterial({
      name: `Exosphere:${profile.name}`,
      defines: { [`EXOSPHERE_${profile.name.toUpperCase()}`]: 1 },
      vertexShader: exosphereVertex,
      fragmentShader: exosphereFragment,
      uniforms: {
        ...createEclipseUniforms(),
        uRadius: new Uniform(radiusKm),
        uExtent: new Uniform(radiusKm + 5 * profile.heightKm),
        uHeight: new Uniform(profile.heightKm),
        uIntensity: new Uniform(profile.intensity)
      }
    }), registry)
  }
}
