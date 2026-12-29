import { type BufferGeometry, ShaderMaterial, Uniform, Vector3 } from 'three'
import type { DepthVolumeRegistry } from '@/core/services/DepthVolumeRegistry'
import { AdditiveVolume } from '../utils/AdditiveVolume'
import { boxVolumeVertex } from '../utils/volumeShader'
import { comaFragment } from './comaShader'
import { CometStreams } from './CometStreams'
import { tailFragment, tailVertex } from './tailShader'

/** Оболочка или набор потоков. Оба прохода читают одну и ту же непрозрачную глубину. */
export class CometVolume extends AdditiveVolume {
  constructor(geometry: BufferGeometry, radiusKm: number, registry: DepthVolumeRegistry) {
    const streams = geometry instanceof CometStreams
    super(geometry, new ShaderMaterial({
      name: streams ? 'CometStreams' : 'Coma',
      vertexShader: streams ? tailVertex : boxVolumeVertex,
      fragmentShader: streams ? tailFragment : comaFragment,
      uniforms: {
        uRadius: new Uniform(radiusKm),
        uExtent: new Uniform(0),
        uActivity: new Uniform(0),
        uSun: new Uniform(new Vector3()),
        uPole: new Uniform(new Vector3())
      }
    }), registry)
    this.visible = false
  }

  public setActivity(activity: number, extent: number, antiSun: Vector3, normal: Vector3): void {
    this.visible = activity > 0
    const u = this.material.uniforms
    u.uActivity.value = activity
    u.uExtent.value = extent
    u.uSun.value.copy(antiSun).negate()
    u.uPole.value.copy(normal)
  }
}
