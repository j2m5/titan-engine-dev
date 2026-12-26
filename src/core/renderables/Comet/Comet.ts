import { BoxGeometry, type BufferGeometry, Mesh, Quaternion, ShaderMaterial, Uniform, Vector3 } from 'three'
import { SolarRadius, SpaceScale } from '@/core/constants'
import { observerUniforms } from '@/core/graphic/effects/atmosphere/refractionShader'
import { readRenderingData } from '@/core/helpers/renderingData'
import { toThreeJSUnits } from '@/core/helpers/scaling'
import { KeplerianModel } from '@/core/libs/KeplerianModel'
import { OrientationModel } from '@/core/libs/OrientationModel'
import type { Actor } from '@/core/models/Actor'
import type { DepthVolumeRegistry } from '@/core/services/DepthVolumeRegistry'
import type { UpdateContext } from '@/core/UpdateContext'
import { buildArchetypeGeometry } from '../DetailedRingStreamingSystem/archetypes/ArchetypeGeometry'
import { SeededRandom } from '../DetailedRingStreamingSystem/SeededRandom'
import { activityAt, tailAt } from './cometActivity'
import { CometStreams } from './CometStreams'
import { CometVolume } from './CometVolume'
import { cometProfileIssues, type CometProfile, DEFAULT_COMET } from './cometProfile'
import { nucleusRadii, nucleusShape } from './nucleus'
import { nucleusFragment, nucleusVertex } from './nucleusShader'

export class Comet extends Mesh<BufferGeometry, ShaderMaterial> {
  private readonly orbit: KeplerianModel
  private readonly inverse = new Quaternion()

  private readonly profile: Readonly<CometProfile>
  private readonly nucleusFadeDistance: number
  private readonly spin: OrientationModel
  private readonly luminosity: number
  private readonly streams: CometStreams
  private readonly plumes: CometVolume
  private readonly coma: CometVolume
  private lastEpoch = NaN

  public constructor(model: Actor, registry: DepthVolumeRegistry) {
    const data = readRenderingData<CometProfile>(model)
    const profile = data && !cometProfileIssues(data).length ? data : DEFAULT_COMET
    const radiusKm = 1.5 * (model.physicalObject?.getAttribute('radius') ?? 5)
    const radius = toThreeJSUnits(radiusKm)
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
    this.profile = profile
    this.nucleusFadeDistance = 8 * radius
    this.spin = new OrientationModel(model)
    const host = model.parent?.physicalObject
    const size = (host?.getAttribute('radius') ?? SolarRadius) / SolarRadius
    const temperature = (host?.getAttribute('temperature') ?? 5778) / 5778
    this.luminosity = size ** 2 * temperature ** 4
    this.streams = new CometStreams(shape, radiusKm)
    this.plumes = new CometVolume(this.streams, radiusKm, registry)
    this.coma = new CometVolume(new BoxGeometry(2, 2, 2), radiusKm, registry)
    this.add(this.plumes, this.coma)
    this.name = model.getAttribute('name', '') + 'Nucleus'
    this.userData.type = 'comet'
    this.userData.clickable = true
  }

  public updateObject({ epoch }: UpdateContext): void {
    if (this.lastEpoch === epoch) return
    this.lastEpoch = epoch
    const { position } = this.orbit.getStateByEpoch(epoch)
    const uniforms = this.material.uniforms
    // Адаптация при облёте позволяет различить рельеф даже в афелии.
    uniforms.uLight.value = 0.105 + 0.095 / (1 + position.lengthSq() / Math.max(this.luminosity, 1e-8))
    uniforms.uSun.value.copy(position).normalize().negate().applyQuaternion(this.inverse.copy(this.quaternion).invert())

    const activity = activityAt(this.orbit, this.profile, epoch, this.luminosity)
    if (!(activity > 0)) {
      this.plumes.visible = this.coma.visible = false
      return
    }
    const frame = tailAt(this.orbit, this.profile, epoch)
    const growth = Math.min(1, Math.sqrt(activity / 0.62))
    const previous = this.spin.getQuaternion(epoch - Math.min(0.08, this.spin.period / 600))
    this.streams.write(frame, this.profile, epoch, this.quaternion, previous, growth)
    this.coma.setActivity(activity, 3 * growth * this.profile.comaKm, frame.antiSun, frame.normal)
    const extent = Math.max(this.profile.ionLengthKm, this.profile.dustLengthKm) * growth
    this.plumes.setActivity(activity, extent, frame.antiSun, frame.normal)
  }

  /** Текущая длина с учётом прогрева. У остывшего ядра остаётся только ближний ракурс. */
  public get tailExtentKm(): number {
    return this.plumes.visible ? this.plumes.boundingRadius / SpaceScale : 0
  }

  public get annotationFadeDistance(): number {
    if (!this.plumes.visible) return this.nucleusFadeDistance
    return Math.max(this.nucleusFadeDistance, 1.6 * this.plumes.boundingRadius, this.coma.boundingRadius)
  }

  public dispose(): void {
    this.material.uniforms.uRadii.value.dispose()
  }
}
