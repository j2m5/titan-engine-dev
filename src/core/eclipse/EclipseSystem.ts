import { Color, LOD, Object3D, Quaternion, Vector3 } from 'three'
import type { Actor } from '@/core/models/Actor'
import type { AtmosphereRegistry } from '@/core/services/AtmosphereRegistry'
import { ATMOSPHERE_CATEGORY_ID, SpaceScale } from '@/core/constants'
import { toThreeJSUnits } from '@/core/helpers/scaling'
import { readRenderingData } from '@/core/helpers/renderingData'
import { resolveStarRadiusKm } from '@/core/terrain/starRadius'
import type { AtmosphereConfig } from '@/core/renderables/Atmosphere/AtmosphereConfig'
import type { IPlanetRenderingObject } from '@/core/models/types'
import { eclipseLightCpu, selectOccluders, type Candidate, type Occluder, type Vec3 } from '@/core/eclipse/eclipseMath'
import { umbraTintFromAtmosphere } from '@/core/eclipse/umbraTint'
import { resolveUmbraGlow } from '@/core/eclipse/umbraGlow'
import { emptyEclipseData, type EclipseSource, type EclipseUniformData } from '@/core/eclipse/eclipseUniforms'
import { BinarySun, binaryStars, type BinaryStars } from './binarySun'
import { Planetshine, planetReflectance, planetshinePrimaryId } from './planetshine'

/** Узел тела: DynamicNode (модель + поверхность); в тестах — любой Object3D с этими полями. */
export type EclipseBodyNode = Object3D & { model: Actor; renderable: Object3D | null }

interface Body {
  node: EclipseBodyNode
  actorId: number
  planetshine?: Planetshine
  binary?: BinarySun
  reflectance?: Color
  radiusUnits: number
  starRadiusUnits: number | undefined
  umbra?: { tint: Vec3; glow: number }
  center: Vector3
}

/**
 * Затмения: раз в кадр (SceneManager.update после обхода сцены) выбирает для каждого тела
 * до четырёх затеняющих соседей и раздаёт данные материалам поверхности и воды (система тела,
 * юниты), точке-импостору (CPU-свет в центре) и записи атмосферы (мировые оси, км).
 */
export class EclipseSystem {
  private readonly bodies: Body[] = []
  private readonly byId = new Map<number, Body>()
  private readonly local = emptyEclipseData()
  private readonly secondary = emptyEclipseData()
  private stars?: BinaryStars
  private readonly rotation = new Quaternion()
  private readonly scratch = new Vector3()

  public constructor(
    private readonly atmosphereRegistry?: AtmosphereRegistry,
    private readonly starRadiusKmOf: (model: Actor) => number | undefined = resolveStarRadiusKm
  ) {}

  public setBinaryStars(primary: EclipseBodyNode, secondary: EclipseBodyNode): void {
    this.stars = binaryStars(primary, secondary)
  }

  public register(node: EclipseBodyNode): void {
    const model = node.model
    const name = String(model.getAttribute?.('name', '?') ?? '?')
    const radiusKm = Number(model.physicalObject?.getAttribute('radius') ?? 0)
    const starKm = this.starRadiusKmOf(model)
    const atmActor = model.children.where('categoryId', ATMOSPHERE_CATEGORY_ID).first() as Actor | undefined
    const atmConfig = atmActor ? readRenderingData<AtmosphereConfig>(atmActor) : undefined
    const umbra = atmConfig
      ? { tint: umbraTintFromAtmosphere(atmConfig), glow: resolveUmbraGlow(readRenderingData<IPlanetRenderingObject>(model), name) }
      : undefined
    const primaryId = planetshinePrimaryId(model)
    const exposure = readRenderingData<IPlanetRenderingObject>(model)?.secondarySunExposure ?? 0
    const body: Body = {
      node,
      actorId: Number(model.getAttribute('id', -1)),
      planetshine: primaryId === undefined ? undefined : new Planetshine(primaryId, model),
      binary: exposure > 0 && Number.isFinite(exposure) ? new BinarySun(exposure) : undefined,
      radiusUnits: toThreeJSUnits(radiusKm),
      starRadiusUnits: starKm === undefined ? undefined : toThreeJSUnits(starKm),
      umbra,
      center: new Vector3()
    }
    this.bodies.push(body)
    this.byId.set(body.actorId, body)
  }

  public clear(): void {
    this.stars = undefined
    this.bodies.length = 0
    this.byId.clear()
  }

  public update(): void {
    for (const b of this.bodies) {
      b.node.updateWorldMatrix(true, false)
      b.node.getWorldPosition(b.center)
    }
    const candidates: Candidate[] = this.bodies.map((b) => ({
      center: b.center.toArray(), radius: b.radiusUnits, actorId: b.actorId, umbra: b.umbra
    }))
    const pair = this.stars
    if (pair) {
      for (const star of [pair.primary, pair.secondary]) {
        star.node.getWorldPosition(star.position).toArray(star.disc.center)
      }
    }
    for (const b of this.bodies) {
      this.applyTo(b, candidates, pair && b.binary?.sample(pair, b.center) ? pair : undefined)
    }
  }

  private shadows(b: Body, candidates: Candidate[], radius: number, position?: Vec3): Occluder[] {
    if (radius <= 0) return []
    const picked = selectOccluders(b.center.toArray(), b.radiusUnits, radius, candidates, b.actorId, position)
    return picked.map((i) => ({
      center: this.scratch.fromArray(candidates[i].center).sub(b.center).toArray(),
      radius: candidates[i].radius,
      umbra: candidates[i].umbra
    }))
  }

  private applyTo(b: Body, candidates: Candidate[], pair?: BinaryStars): void {
    const binary = pair && b.binary
    const starRel = binary?.primaryDirection ?? b.center.clone().negate()
    const starRadius = pair?.primary.disc.radius ?? b.starRadiusUnits ?? 0
    // Каждое светило может закрывать другое. Отбор по расстоянию исключает дальний диск.
    const occluders = pair
      ? this.shadows(b, [...candidates, pair.secondary.disc], starRadius, pair.primary.disc.center)
      : this.shadows(b, candidates, starRadius)
    const secondRadius = pair?.secondary.disc.radius ?? 0
    const other = pair && this.shadows(b, [...candidates, pair.primary.disc], secondRadius, pair.secondary.disc.center)

    // Поверхность и вода: система тела (обратный мировой поворот поверхности), юниты
    const surface = b.node.renderable
    this.local.planetshine = undefined
    this.local.binary = undefined
    if (surface) {
      surface.getWorldQuaternion(this.rotation).invert()
      this.fill(this.local, occluders, starRel, starRadius, (v) => v.applyQuaternion(this.rotation))
      if (binary && other) {
        this.fill(this.secondary, other, binary.secondaryDirection, secondRadius, (v) => v.applyQuaternion(this.rotation))
        this.local.binary = { sun: binary, secondary: this.secondary }
      }
      // В полную фазу планета вообще не попадает в список затмевающих тел.
      const shine = b.planetshine
      const primary = shine && this.byId.get(shine.primaryId)
      if (shine && primary) {
        primary.reflectance ??= planetReflectance(primary.node.model)
        shine.sample(b.center, primary.center, primary.radiusUnits, primary.reflectance, this.rotation)
        this.local.planetshine = shine
      }
      type EclipseMaterial = { setEclipse?: (d: EclipseUniformData) => void }
      const surfaceMaterial = (surface as unknown as { material?: EclipseMaterial }).material
      surfaceMaterial?.setEclipse?.(this.local)
      for (const child of surface.children) {
        const material = (child as unknown as { material?: EclipseMaterial }).material
        // Патчи TerrainSphere делят материал с поверхностью — один вызов на материал
        if (material === surfaceMaterial) continue
        material?.setEclipse?.(this.local)
      }
    }

    // Атмосфера тела: мировые оси, км
    if (this.atmosphereRegistry) {
      for (const entry of this.atmosphereRegistry.entries()) {
        if (entry.bodyActorId !== b.actorId) continue
        entry.eclipse ??= emptyEclipseData()
        this.fill(entry.eclipse, occluders, starRel, starRadius, (v) => v.multiplyScalar(1 / SpaceScale), 1 / SpaceScale)
        if (binary && other) {
          const second = entry.eclipse.binary?.secondary ?? emptyEclipseData()
          this.fill(second, other, binary.secondaryDirection, secondRadius, (v) => v.multiplyScalar(1 / SpaceScale), 1 / SpaceScale)
          entry.eclipse.binary = { sun: binary, secondary: second }
        } else entry.eclipse.binary = undefined
      }
    }

    // Точка-импостор: CPU-свет в центре тела
    const lod = b.node.children.find((c): c is LOD => c instanceof LOD)
    const fake = lod?.levels.map((l) => l.object).find((o) => (o as { isFakePlanet?: boolean }).isFakePlanet) as
      | (Object3D & { eclipseLight: Color; planetshine?: Planetshine; binarySun?: BinarySun })
      | undefined
    if (fake) {
      const light = starRadius > 0 ? eclipseLightCpu([0, 0, 0], starRel.toArray() as Vec3, starRadius, occluders) : [1, 1, 1]
      fake.eclipseLight.setRGB(light[0], light[1], light[2])
      fake.planetshine = this.local.planetshine
      fake.binarySun = binary
      if (binary && other) {
        const second = eclipseLightCpu([0, 0, 0], binary.secondaryDirection.toArray(), secondRadius, other)
        binary.secondaryEclipse.setRGB(...second).multiply(binary.secondaryLight)
        fake.eclipseLight.multiply(binary.primaryLight)
      }
    }
  }

  // Центры и радиусы в данные шейдера; transform переводит вектор в целевую систему, scale — радиусы
  private fill(
    out: EclipseSource,
    occluders: Occluder[],
    starRel: Vector3,
    starRadius: number,
    transform: (v: Vector3) => Vector3,
    scale = 1
  ): void {
    out.count = starRadius > 0 ? occluders.length : 0
    for (let i = 0; i < out.occluders.length; i++) {
      const o = occluders[i]
      if (o) {
        transform(this.scratch.fromArray(o.center))
        out.occluders[i].set(this.scratch.x, this.scratch.y, this.scratch.z, o.radius * scale)
        out.umbra[i].set(o.umbra?.tint[0] ?? 0, o.umbra?.tint[1] ?? 0, o.umbra?.tint[2] ?? 0, o.umbra?.glow ?? 0)
      } else {
        out.occluders[i].set(0, 0, 0, 0)
        out.umbra[i].set(0, 0, 0, 0)
      }
    }
    out.star.copy(transform(this.scratch.copy(starRel)))
    out.starRadius = starRadius * scale
  }
}
