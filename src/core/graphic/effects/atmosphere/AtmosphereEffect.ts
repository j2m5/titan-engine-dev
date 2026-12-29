import { giantExtinctionPerKm } from '@/core/clouds/giantOptics'
import type { GiantView } from '@/core/graphic/clouds/giantView'
import { BlendFunction, Effect, EffectAttribute, EffectPass } from 'postprocessing'
import { DataTexture, PerspectiveCamera, Uniform, Vector2, Vector3, Vector4, WebGLRenderer, WebGLRenderTarget } from 'three'
import { SpaceScale } from '@/core/constants'
import { MAX_OCCLUDERS } from '@/core/eclipse/eclipseMath'
import { applyBinarySunUniforms, createBinarySunUniforms } from '@/core/eclipse/eclipseUniforms'
import { AtmosphereRegistry, AtmosphereEntry } from '@/core/services/AtmosphereRegistry'
import { captureAtmosphereFrame, type AtmosphereFrameSnapshot } from './atmosphereFrame'
import { observerUniforms } from './refractionShader'
import type { SceneCloudOutput } from '@/core/clouds/takram/SceneCloudBackend'
import {
  ATMOSPHERE_SLOTS,
  buildAtmosphereEffectFragment,
  SLOT_PARAM_NAMES,
  slotUniformName
} from '@/core/graphic/effects/atmosphere/atmosphereSlotShader'
import type { AtmosphereConfig, DensityProfileLayer } from '@/core/renderables/Atmosphere/AtmosphereConfig'

/** Параметры слота типа vec3 — юниформы держат один Vector3 на всё время жизни. */
const SLOT_VEC3_PARAMS: readonly string[] = [
  'solar_irradiance',
  'rayleigh_scattering',
  'mie_scattering',
  'mie_extinction',
  'absorption_extinction',
  'ground_albedo'
]

/** Параметры слота типа float[5] (слои профиля плотности). */
const SLOT_LAYER_PARAMS: readonly string[] = [
  'rayleigh_layer0',
  'rayleigh_layer1',
  'mie_layer0',
  'mie_layer1',
  'absorption_layer0',
  'absorption_layer1'
]

/** Кандидат в слот: центр в км уже относительно камеры, направление на звезду — в мировых осях. */
interface SlotItem {
  entry: AtmosphereEntry
  centerKm: Vector3
  sunDir: Vector3
  figure?: Vector4
  hazePole?: Vector4
}

/**
 * Атмосфера Брунетона как полноэкранный эффект по глубине сцены. Луч режется
 * реальной поверхностью (террейн, вода, луна перед планетой), а не
 * аналитическим дном; K оболочек композируются от дальней к ближней.
 * Живёт в СОБСТВЕННОМ EffectPass до HDR-прохода: блум считает яркость по
 * входу своего пасса и должен видеть уже затуманенный кадр.
 *
 * LUT принадлежат узлам BrunetonAtmosphere и лежат только в uniforms:
 * Effect.dispose() обходит поля экземпляра и освободил бы их.
 */
export class AtmosphereEffect extends Effect {
  private readonly camera: PerspectiveCamera
  private readonly registry: AtmosphereRegistry
  private readonly binarySlots: ReturnType<typeof createBinarySunUniforms>[]
  private filled = 0
  private warnedDropped = false

  private frame: AtmosphereFrameSnapshot | null = null
  private cloudOverlay: SceneCloudOutput | null = null
  private readonly neutralOverlay = new DataTexture(new Uint8Array(4), 1, 1)
  private standaloneSerial = 0
  public cloudFallbackReason: string | null = null

  public constructor(camera: PerspectiveCamera, registry: AtmosphereRegistry, options: { debugView?: number } = {}) {
    const uniforms = new Map<string, Uniform>([
      ...Object.entries(observerUniforms),
      ['uCount', new Uniform(0)],
      ['giantCenter', new Uniform(new Vector3())],
      ['giantSun', new Uniform(new Vector3())],
      ['giantTint', new Uniform(new Vector3())],
      ['giantRadius', new Uniform(0)],
      ['giantDeck', new Uniform(0)],
      ['giantDark', new Uniform(0)],
      ['giantDepth', new Uniform(0)],
      ['giantDetail', new Uniform(1)],
      ['giantSlot', new Uniform(-1)],
      ['uCameraWorldMatrix', new Uniform(camera.matrixWorld)],
      ['uProjectionInverse', new Uniform(camera.projectionMatrixInverse)],
      ['uLogFarFactor', new Uniform(Math.log2(camera.far + 1))],
      ['uInverseSpaceScale', new Uniform(1 / SpaceScale)],
      ['uResolveHorizon', new Uniform(false)],
      ['uDebugView', new Uniform(options.debugView ?? 0)]
    ])

    // Значения юниформов создаются здесь и только заполняются в update:
    // fillSlot зовётся каждый кадр, аллокации в нём — мусор на GC
    const binarySlots = Array.from({ length: ATMOSPHERE_SLOTS }, createBinarySunUniforms)
    for (let i = 0; i < ATMOSPHERE_SLOTS; i++) {
      for (const [key, uniform] of Object.entries(binarySlots[i])) {
        uniforms.set(slotUniformName(i, key[1].toLowerCase() + key.slice(2)), uniform)
      }
      for (const name of SLOT_PARAM_NAMES) {
        const value = SLOT_VEC3_PARAMS.includes(name)
          ? new Vector3()
          : SLOT_LAYER_PARAMS.includes(name)
            ? new Float32Array(5)
            : 0
        uniforms.set(slotUniformName(i, name), new Uniform(value))
      }
      uniforms.set(slotUniformName(i, 'transmittance'), new Uniform(null))
      uniforms.set(slotUniformName(i, 'scattering'), new Uniform(null))
      uniforms.set(slotUniformName(i, 'irradiance'), new Uniform(null))
      uniforms.set(slotUniformName(i, 'center'), new Uniform(new Vector3()))
      uniforms.set(slotUniformName(i, 'figure'), new Uniform(new Vector4(0, 0, 0, 1)))
      uniforms.set(slotUniformName(i, 'hazePole'), new Uniform(new Vector4(0, 0, 0, 0)))
      uniforms.set(slotUniformName(i, 'hazeLayers'), new Uniform(new Vector2()))
      uniforms.set(slotUniformName(i, 'sunDir'), new Uniform(new Vector3(0, 0, 1)))
      uniforms.set(slotUniformName(i, 'exposure'), new Uniform(1))
      uniforms.set(slotUniformName(i, 'hdrKnee'), new Uniform(1))
      uniforms.set(slotUniformName(i, 'eclipseCount'), new Uniform(0))
      uniforms.set(
        slotUniformName(i, 'eclipseOcc'),
        new Uniform(Array.from({ length: MAX_OCCLUDERS }, () => new Vector4()))
      )
      uniforms.set(slotUniformName(i, 'eclipseStar'), new Uniform(new Vector3()))
      uniforms.set(slotUniformName(i, 'eclipseStarRadius'), new Uniform(0))
      uniforms.set(
        slotUniformName(i, 'eclipseUmbra'),
        new Uniform(Array.from({ length: MAX_OCCLUDERS }, () => new Vector4()))
      )
    }

    super('AtmosphereEffect', buildAtmosphereEffectFragment(), {
      attributes: EffectAttribute.DEPTH,
      blendFunction: BlendFunction.SRC,
      uniforms
    })

    this.camera = camera
    this.registry = registry
    this.binarySlots = binarySlots
    this.neutralOverlay.needsUpdate = true
    this.uniforms.set('sceneCloudSlot', new Uniform(-1))
    this.uniforms.set('sceneCloudOverlay', new Uniform(this.neutralOverlay))
  }

  public setFrame(snapshot: AtmosphereFrameSnapshot | null): void {
    this.frame = snapshot
  }

  private giant: GiantView | null = null
  public setGiantView(view: GiantView | null, detail = 1): void {
    this.giant = view
    this.uniforms.get('giantRadius')!.value = view ? view.body.datumRadiusMeters * 0.001 : 0
    this.uniforms.get('giantSlot')!.value = -1
    // The volume is composited after the absorbing interior. An upward
    // ray must still cross at least this much dense gas to reach it.
    const pathKm = view ? Math.max(0, view.depthKm - view.profile.deckKm) : 0
    this.uniforms.get('giantDetail')!.value = detail * Math.exp(-giantExtinctionPerKm * pathKm)
    if (!view) return
    this.uniforms.get('giantCenter')!.value.copy(view.centerKm)
    this.uniforms.get('giantDepth')!.value = view.depthKm
    this.uniforms.get('giantDeck')!.value = view.profile.deckKm
    this.uniforms.get('giantDark')!.value = view.profile.darkKm
    const { r, g, b } = view.body.lightColor
    this.uniforms.get('giantTint')!.value.set(r, g, b)
  }

  public setCloudOverlay(output: SceneCloudOutput | null): void {
    this.cloudOverlay = output
  }

  public get slotCount(): number {
    return this.filled
  }

  public override update(_renderer: WebGLRenderer, inputBuffer: WebGLRenderTarget, _deltaTime?: number): void {
    const camera = this.camera
    this.uniforms.get('uResolveHorizon')!.value = inputBuffer.samples > 1
    this.uniforms.get('uCameraWorldMatrix')!.value = camera.matrixWorld
    this.uniforms.get('uProjectionInverse')!.value = camera.projectionMatrixInverse
    this.uniforms.get('uLogFarFactor')!.value = Math.log2(camera.far + 1)

    const snapshot = this.frame ?? captureAtmosphereFrame(camera, this.registry, ++this.standaloneSerial, 0, inputBuffer.height)
    const valid = snapshot.slots.every(
      (slot) =>
        slot.entry.ready &&
        slot.generation === slot.entry.generation &&
        this.registry.get(slot.entry.actorId) === slot.entry
    )
    const chosen = valid ? snapshot.slots : []
    const dropped = snapshot.dropped
    if (dropped.length > 0 && !this.warnedDropped) {
      console.warn(
        `AtmosphereEffect: видимых атмосфер больше, чем слотов (${ATMOSPHERE_SLOTS}) — не рисуются: ${dropped.map((e) => e.name).join(', ')}`
      )
      this.warnedDropped = true
    }

    chosen.forEach((slot) =>
      this.fillSlot(slot.index, {
        entry: slot.entry,
        centerKm: slot.centerKm,
        sunDir: slot.sunDirection,
        figure: slot.figure,
        hazePole: slot.hazePole
      })
    )
    this.clearSlotsFrom(chosen.length)
    this.filled = chosen.length
    this.uniforms.get('uCount')!.value = chosen.length
    if (this.giant) {
      const host = chosen.find((s) => s.entry.bodyActorId === this.giant!.body.actorId)
      this.uniforms.get('giantSlot')!.value = host?.index ?? -1
      const sun = this.uniforms.get('giantSun')!.value as Vector3
      if (host) sun.copy(host.sunDirection)
      else {
        this.giant.body.object.getWorldPosition(sun).negate().normalize()
        if (sun.lengthSq() === 0) sun.set(0, 0, 1)
      }
    }
    const cloud = this.cloudOverlay
    const cloudSlot =
      cloud && cloud.frame.serial === snapshot.serial
        ? chosen.find(
            (slot) => slot.entry.actorId === cloud.atmosphereActorId && slot.generation === cloud.atmosphereGeneration
          )
        : undefined
    const debug = this.uniforms.get('uDebugView')!.value > 0
    this.cloudFallbackReason =
      cloud && debug ? 'atmosphere-debug-view' : cloud && !cloudSlot ? 'stale-atmosphere-frame' : null
    this.uniforms.get('sceneCloudSlot')!.value = cloudSlot && !debug ? cloudSlot.index : -1
    this.uniforms.get('sceneCloudOverlay')!.value = cloudSlot && !debug ? cloud!.overlay : this.neutralOverlay
  }

  /** Пустые слоты не держат LUT ушедшего сценария живыми до смерти композера. */
  private clearSlotsFrom(from: number): void {
    for (let i = from; i < ATMOSPHERE_SLOTS; i++) {
      this.uniforms.get(slotUniformName(i, 'transmittance'))!.value = null
      this.uniforms.get(slotUniformName(i, 'scattering'))!.value = null
      this.uniforms.get(slotUniformName(i, 'irradiance'))!.value = null
    }
  }

  private fillSlot(i: number, item: SlotItem): void {
    const u = (name: string): Uniform => this.uniforms.get(slotUniformName(i, name))!
    const setVec3 = (name: string, v: readonly [number, number, number]): void => {
      ;(u(name).value as Vector3).set(v[0], v[1], v[2])
    }
    const setLayer = (name: string, layer: DensityProfileLayer): void => {
      const a = u(name).value as Float32Array
      a[0] = layer.width
      a[1] = layer.expTerm
      a[2] = layer.expScale
      a[3] = layer.linearTerm
      a[4] = layer.constantTerm
    }
    const entry = item.entry
    const c: AtmosphereConfig = entry.config

    setVec3('solar_irradiance', c.solarIrradiance)
    u('sun_angular_radius').value = c.sunAngularRadius
    u('bottom_radius').value = c.bottomRadius
    u('top_radius').value = c.topRadius
    u('density_origin').value = c.densityOriginKm ?? 0
    setLayer('rayleigh_layer0', c.rayleighDensity[0])
    setLayer('rayleigh_layer1', c.rayleighDensity[1])
    setVec3('rayleigh_scattering', c.rayleighScattering)
    setLayer('mie_layer0', c.mieDensity[0])
    setLayer('mie_layer1', c.mieDensity[1])
    setVec3('mie_scattering', c.mieScattering)
    setVec3('mie_extinction', c.mieExtinction)
    u('mie_phase_function_g').value = c.miePhaseFunctionG
    setLayer('absorption_layer0', c.absorptionDensity[0])
    setLayer('absorption_layer1', c.absorptionDensity[1])
    setVec3('absorption_extinction', c.absorptionExtinction)
    setVec3('ground_albedo', c.groundAlbedo)
    u('mu_s_min').value = c.muSMin

    u('transmittance').value = entry.lut.transmittance
    u('scattering').value = entry.lut.scattering
    u('irradiance').value = entry.lut.irradiance
    ;(u('center').value as Vector3).copy(item.centerKm)
    ;(u('sunDir').value as Vector3).copy(item.sunDir)
    const figure = u('figure').value as Vector4
    if (item.figure) figure.copy(item.figure)
    else figure.set(0, 0, 0, 1)
    const hazePole = u('hazePole').value as Vector4
    if (item.hazePole) hazePole.copy(item.hazePole)
    else hazePole.set(0, 0, 0, 0)
    const layers = u('hazeLayers').value as Vector2
    // У рельефа bottomRadius уже опущен до дна впадин. Высоты слоёв отсчитываем от среднего радиуса.
    if (c.hazeLayerSpacingKm) layers.set(c.bottomRadius - Math.min(c.terrainFloorMeters ?? 0, 0) / 1000, c.hazeLayerSpacingKm)
    else layers.set(0, 0)
    u('exposure').value = c.exposure ?? 10
    // Колено ниже нуля инвертировало бы избыток над 1.0 (потемнение вместо сжатия)
    u('hdrKnee').value = Math.max(0, c.hdrKnee ?? 1)

    // Затмение оболочки: пишет EclipseSystem; нет данных — без затмения
    const eclipse = entry.eclipse
    applyBinarySunUniforms(this.binarySlots[i], eclipse?.binary)
    u('eclipseCount').value = eclipse ? Math.min(eclipse.count, MAX_OCCLUDERS) : 0
    const occ = u('eclipseOcc').value as Vector4[]
    const umbra = u('eclipseUmbra').value as Vector4[]
    for (let k = 0; k < MAX_OCCLUDERS; k++) {
      if (eclipse) {
        occ[k].copy(eclipse.occluders[k])
        umbra[k].copy(eclipse.umbra[k])
      } else {
        occ[k].set(0, 0, 0, 0)
        umbra[k].set(0, 0, 0, 0)
      }
    }
    const starU = u('eclipseStar').value as Vector3
    if (eclipse) starU.copy(eclipse.star)
    else starU.set(0, 0, 0)
    u('eclipseStarRadius').value = eclipse ? eclipse.starRadius : 0
  }
}

/** Пасс атмосферы: отдельный от HDR-прохода, см. докблок AtmosphereEffect. */
export function createAtmospherePass(
  camera: PerspectiveCamera,
  registry: AtmosphereRegistry,
  debugView: number
): EffectPass {
  return new EffectPass(camera, new AtmosphereEffect(camera, registry, { debugView }))
}
