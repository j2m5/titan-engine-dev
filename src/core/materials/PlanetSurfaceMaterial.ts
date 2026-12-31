import { AbstractShaderMaterial } from '@/core/materials/AbstractShaderMaterial'
import { observerUniforms } from '@/core/graphic/effects/atmosphere/refractionShader'
import { Actor } from '@/core/models/Actor'
import type { PlanetSurfaceShader } from '@/core/materials/shaders/PlanetSurfaceShader'
import { Color, Texture, Uniform, Vector3 } from 'three'
import { resourceStorage } from '@/core/services/ResourceStorage'
import { terrainDataOf } from '@/core/terrain/terrainClassPresets'
import { IPlanetRenderingObject } from '@/core/models/types'
import { readRenderingData } from '@/core/helpers/renderingData'
import { proceduralDiffuseKey } from '@/core/services/ProceduralSurfaceGenerator'
import { toThreeJSUnits } from '@/core/helpers/scaling'
import { AtmosphereConfig } from '@/core/renderables/Atmosphere/AtmosphereConfig'
import type { AtmosphereRegistry } from '@/core/services/AtmosphereRegistry'
import { SunTintBinding } from '@/core/materials/SunTintBinding'
import { ATMOSPHERE_CATEGORY_ID } from '@/core/constants'
import { resolveLightTint } from '@/core/helpers/lightSource'
import { applyEclipseUniforms, type EclipseUniformData } from '@/core/eclipse/eclipseUniforms'
import { resolveStarRadiusKm } from '@/core/terrain/starRadius'
import {
  bindSceneCloudReceiver,
  sceneCloudReceiverDefines,
  type SceneCloudReceiver
} from '@/core/clouds/receivers/SceneCloudReceiver'
import { sunTangent } from '@/core/materials/shaders/lib/chunks/terrainShadowMath'
import { createSurfacePreview } from '@/core/textures/surfacePreview'
import { bodyFigureOf, figureAxes, type BodyFigure } from '@/core/renderables/utils/bodyFigure'

// Калибровка привязана к мозаике. Замена текстуры не должна переносить
// на неё старый нулевой меридиан или смягчение пятен художественной карты.
interface DiffuseCorrection {
  meridianTurns?: number
  spotSoftening?: number
  polarSoftening?: number
}

const corrections: ReadonlyMap<string, DiffuseCorrection> = new Map([
  ['planets/moon/moon.jpg', { meridianTurns: 0.5 }],
  ['planets/mars/mars.jpg', { meridianTurns: 0.5 }],
  ['planets/rhea/rhea.jpg', { meridianTurns: 0.5 }],
  ['planets/enceladus/enceladus.jpg', { meridianTurns: 0.01 }],
  ['planets/makemake/makemake.jpg', { spotSoftening: 0.32 }],
  ['planets/sedna/sedna.jpg', { spotSoftening: 0.66 }],
  ['planets/mercury/mercury.jpg', { polarSoftening: 0.88 }]
])

/**
 * Общая база материалов поверхности планеты (сфера и патчи рельефа):
 * атмосфера-ребёнок, радиус, закатный тинт, цвет света звезды, общие карты и дефайны. Свои карты, юниформы и дефайны путь ставит
 * в updatePath / resetPath.
 */
abstract class PlanetSurfaceMaterial extends AbstractShaderMaterial {
  public readonly sceneCloudReceiver: SceneCloudReceiver
  public model: Actor
  private surfacePreview: Texture | undefined
  public readonly figure: BodyFigure | undefined

  /**
   * Снимок дефайнов, поставленных шейдером при конструировании (тень колец,
   * реголит, цвет света).
   *
   * `updateMaterial` пересобирает набор дефайнов от этого снимка, а не поверх
   * прошлого состояния: накопление (`{ ...this.defines, ... }`) не умеет
   * СНИМАТЬ дефайн — карта, вытесненная стримером, оставляла бы свой `#define`
   * включённым, и шейдер сэмплил бы пустую чёрную текстуру three.
   */
  private readonly baseDefines: Record<string, unknown>

  /** Дочерний актор-атмосфера (резолвится один раз); undefined — атмосферы нет. */
  protected readonly atmosphereActor: Actor | undefined

  /** Проводка закатного тинта из реестра атмосфер — общая с водной оболочкой (см. SunTintBinding). */
  private readonly sunTint: SunTintBinding

  /** Подписка светила на цвет света (lightTint) — резолвится один раз, тело не меняет родителя в рантайме. */
  private readonly lightTint: { active: boolean; color: Color }

  /** Радиус звезды системы (юниты сцены) для полутени тел без атмосферы; undefined — фолбэк. */
  private readonly starRadiusUnits: number | undefined

  /** Угловой радиус солнца из данных атмосферы тела; undefined — нет атмосферы. */
  private readonly atmosphereSunAngularRadius: number | undefined

  protected constructor(
    model: Actor,
    atmosphereRegistry: AtmosphereRegistry | undefined,
    shader: PlanetSurfaceShader<string>
  ) {
    super()
    this.model = model
    // Дочерняя атмосфера резолвится один раз — толщина и actorId читаются из одного актора
    this.atmosphereActor = model.children.where('categoryId', ATMOSPHERE_CATEGORY_ID).first()
    const radiusKm: number = this.model.physicalObject?.getAttribute('radius') ?? 0
    this.sunTint = new SunTintBinding(
      this,
      atmosphereRegistry,
      this.atmosphereActor?.getAttribute('id') as number | undefined,
      radiusKm
    )
    this.lightTint = resolveLightTint(model)
    const starRadiusKm = resolveStarRadiusKm(model)
    this.starRadiusUnits = starRadiusKm === undefined ? undefined : toThreeJSUnits(starRadiusKm)
    this.atmosphereSunAngularRadius = this.atmosphereActor
      ? readRenderingData<AtmosphereConfig>(this.atmosphereActor)?.sunAngularRadius
      : undefined

    const { uniforms, defines, vertexShader, fragmentShader } = shader

    this.uniforms = { ...uniforms, ...observerUniforms }
    this.figure = bodyFigureOf(model)
    if (this.figure) this.uniforms.uBodyAxes = new Uniform(new Vector3(1, 1, 1))
    // У стримера ещё не было кадра на синхронизацию, а сфера уже может попасть в кадр.
    if (!readRenderingData<IPlanetRenderingObject>(model)?.proceduralSurface) {
      const key = this.diffuseKey()
      this.bindDiffuse(key, this.surfaceDiffuse(key))
    }
    this.vertexShader = vertexShader
    this.fragmentShader = fragmentShader
    // lightTint статичен — живёт в снимке, как USE_WATER_REFLECTION у воды:
    // переживает и updateMaterial(), и resetMaterial() без досборки
    this.baseDefines = {
      ...defines,
      ...(this.figure && { USE_BODY_FIGURE: '1' }),
      ...(model.getAttribute?.('id', -1) === 6 && { VENUS_CLOUD_TOPS: '1' }),
      ...(this.lightTint.active && { USE_LIGHT_TINT: '1' })
    }
    this.defines = { ...this.baseDefines }
    this.sceneCloudReceiver = bindSceneCloudReceiver(this, 'bumpMap' in uniforms ? 'terrain' : 'sphere')

    // Цвет света звезды — юниформ материала, не шейдера: дефолт белый, значение копируется один раз
    this.uniforms.uLightColor = new Uniform(new Color(1, 1, 1))
    ;(this.uniforms.uLightColor.value as Color).copy(this.lightTint.color)
  }

  public syncFigure(scale: Vector3, distance: number): void {
    if (!this.figure) return
    figureAxes(this.figure, distance / this.uniforms.uBodyRadiusUnits.value, scale)
    this.uniforms.uBodyAxes.value.copy(scale)
  }

  public syncSunTint(): void {
    this.sunTint.sync()
  }

  /** Затмение: данные кладёт EclipseSystem каждый кадр (центры тел и звезда — в системе тела, юниты). */
  public setEclipse(data: EclipseUniformData): void {
    applyEclipseUniforms(this.uniforms, data)
  }

  /** Тангенс углового радиуса солнца: из атмосферы или R★/дистанция; звезда в нуле сцены. Без пола и мягкости. */
  protected sunTangentAt(modelWorldPosition: Vector3): number {
    return sunTangent(this.atmosphereSunAngularRadius, this.starRadiusUnits, modelWorldPosition.length())
  }

  /** Полутень тени кольца — честный тангенс солнца: без пола и без ручки мягкости рельефа. */
  public syncRingShadow(modelWorldPosition: Vector3): void {
    this.uniforms.uRingSunTan.value = this.sunTangentAt(modelWorldPosition)
  }

  private bindDiffuse(key: string, texture: Texture): void {
    const correction = corrections.get(key)
    this.uniforms.diffuseMap.value = texture
    this.uniforms.uDiffuseCorrection.value.set(
      correction?.meridianTurns ?? 0,
      correction?.spotSoftening ?? 0,
      correction?.polarSoftening ?? 0
    )
  }

  /**
   * Ключ диффуза тела: у процедурного (`data.proceduralSurface`) — синтетический
   * ключ рантайм-генератора (текстуру под ним регистрирует
   * `ProceduralSurfaceGenerator.ensureDiffuse` до постройки материала), у
   * обычного — путь ресурса из БД. Пустой путь даёт одноцветную миниатюру.
   */
  protected diffuseKey(): string {
    const proceduralSurface = readRenderingData<IPlanetRenderingObject>(this.model)?.proceduralSurface

    if (proceduralSurface) return proceduralDiffuseKey(this.model.getAttribute('id', -1))

    return this.model.resources.where('resourceType', 'diffuse').first()?.getAttribute('path') ?? ''
  }

  /** Карты, юниформы и дефайны пути; возвращает дефайны пути поверх общих. */
  protected abstract updatePath(planetData: IPlanetRenderingObject): Record<string, string>

  /** Возврат к встроенным миниатюрам после выгрузки карт. */
  protected abstract resetPath(): Record<string, string> | void

  private previewFor(key: string): Texture {
    if (this.surfacePreview?.name !== `preview:${key}`) {
      this.surfacePreview?.dispose()
      this.surfacePreview = createSurfacePreview(key)
    }
    return this.surfacePreview
  }

  private surfaceDiffuse(key: string): Texture {
    const loaded = key && key !== 'default.png' ? resourceStorage.getTexture(key) : undefined
    return loaded ?? this.previewFor(key)
  }

  public updateMaterial(): void {
    const key = this.diffuseKey()
    const planetData = terrainDataOf(this.model)
    const diffuseMap = planetData.proceduralSurface ? resourceStorage.getTextureOrMake(key) : this.surfaceDiffuse(key)
    const nightMap: Texture | undefined = resourceStorage.getTexture(
      this.model.resources.where('resourceType', 'night').first()?.getAttribute('path') ?? ''
    )

    this.bindDiffuse(key, diffuseMap)
    this.uniforms.nightMap.value = nightMap

    const pathDefines = this.updatePath(planetData)

    // Набор собирается от снимка конструирования, а не поверх прошлого: только
    // так дефайн ушедшей карты исчезает вместе с ней (см. baseDefines).
    this.defines = {
      ...this.baseDefines,
      ...sceneCloudReceiverDefines(this),
      ...pathDefines,
      ...(planetData.proceduralSurface && diffuseMap.name === key && { USE_BASIN_RELIEF: '1' }),
      ...(nightMap && { USE_NIGHT: '1' }),
      // Пересборка от снимка стирает и дефайны атмосферных LUT — они не про
      // карты и живут своей синхронизацией, поэтому восстанавливаются здесь же
      // по текущей записи реестра (иначе стриминг карт гасил бы тинт до
      // следующей смены записи). Пара USE_SUN_TINT / USE_SKY_AMBIENT
      // неразрывна: обе таблицы приходят одной записью реестра.
      // USE_LIGHT_TINT статичен и уже в baseDefines.
      ...(this.sunTint.active && { USE_SUN_TINT: '1', USE_SKY_AMBIENT: '1' })
    }

    this.needsUpdate = true
  }

  public resetMaterial(): void {
    const key = this.diffuseKey()
    const diffuse = readRenderingData<IPlanetRenderingObject>(this.model)?.proceduralSurface
      ? resourceStorage.getTextureOrMake('default.png')
      : this.previewFor(key)
    this.bindDiffuse(key, diffuse)
    this.uniforms.nightMap.value = resourceStorage.getTextureOrMake('night.jpg')

    const resetDefines = this.resetPath()

    // Возврат к состоянию «карт нет» — это и есть снимок конструирования:
    // поимённый список дефайнов пришлось бы держать в синхроне вручную
    this.defines = { ...this.baseDefines, ...sceneCloudReceiverDefines(this), ...resetDefines }
    // Снимок конструирования тинта не знает — проводка забывает запись, чтобы
    // ближайший syncSunTint увидел смену и вернул дефайн одним рекомпилом.
    this.sunTint.reset()

    this.needsUpdate = true
  }
  public override dispose(): void {
    this.surfacePreview?.dispose()
    this.surfacePreview = undefined
    this.sceneCloudReceiver.dispose()
    super.dispose()
  }
}

export { PlanetSurfaceMaterial }
