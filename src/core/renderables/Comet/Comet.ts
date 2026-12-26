import { type BufferGeometry, Mesh, Quaternion, ShaderMaterial, Uniform, Vector3 } from 'three'
import { observerUniforms } from '@/core/graphic/effects/atmosphere/refractionShader'
import { readRenderingData } from '@/core/helpers/renderingData'
import { toThreeJSUnits } from '@/core/helpers/scaling'
import { KeplerianModel } from '@/core/libs/KeplerianModel'
import type { Actor } from '@/core/models/Actor'
import type { DepthVolumeRegistry } from '@/core/services/DepthVolumeRegistry'
import type { UpdateContext } from '@/core/UpdateContext'
import { buildArchetypeGeometry } from '../DetailedRingStreamingSystem/archetypes/ArchetypeGeometry'
import { SeededRandom } from '../DetailedRingStreamingSystem/SeededRandom'
import { cometProfileIssues, type CometProfile, DEFAULT_COMET } from './cometProfile'
import { nucleusRadii, nucleusShape } from './nucleus'
import { nucleusFragment, nucleusVertex } from './nucleusShader'

export class Comet extends Mesh<BufferGeometry, ShaderMaterial> {
  private readonly orbit: KeplerianModel
  private readonly inverse = new Quaternion()

  public constructor(model: Actor, _registry: DepthVolumeRegistry) {
    const data = readRenderingData<CometProfile>(model)
    const profile = data && !cometProfileIssues(data).length ? data : DEFAULT_COMET
    const radius = toThreeJSUnits(1.5 * (model.physicalObject?.getAttribute('radius') ?? 5))
    const shape = nucleusShape(profile.seed)
    const rng = new SeededRandom(profile.seed)
    const geometry = buildArchetypeGeometry(shape, 32, radius)
    super(geometry, new ShaderMaterial({
      name: 'CometNucleus',
      uniforms: {
        ...observerUniforms,
        uRadius: new Uniform(radius),
        uRadii: new Uniform(nucleusRadii(shape)),
        uSun: new Uniform(new Vector3(1, 0, 0)),
        uLight: new Uniform(0.4),
        uOffset: new Uniform(new Vector3(rng.next(), rng.next(), rng.next()).multiplyScalar(5))
      },
      vertexShader: nucleusVertex,
      fragmentShader: nucleusFragment
    }))
    this.model = model
    this.orbit = new KeplerianModel(model)
    this.name = model.getAttribute('name', '') + 'Nucleus'
    this.userData.type = 'comet'
    this.userData.clickable = true
  }

  public updateObject({ epoch }: UpdateContext): void {
    const { position } = this.orbit.getStateByEpoch(epoch)
    const uniforms = this.material.uniforms
    // Адаптация при облёте позволяет различить рельеф даже в афелии.
    uniforms.uLight.value = 0.19 + 0.52 / (1 + position.lengthSq())
    uniforms.uSun.value.copy(position).normalize().negate().applyQuaternion(this.inverse.copy(this.quaternion).invert())
  }

  public dispose(): void {
    this.material.uniforms.uRadii.value.dispose()
  }
}
