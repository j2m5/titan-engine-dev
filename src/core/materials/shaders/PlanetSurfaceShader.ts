import { AbstractShader, ShaderProps } from '@/core/materials/shaders/AbstractShader'
import { Color, IUniform, Texture, Uniform, Vector3, Vector4 } from 'three'
import { createBinarySunUniforms, createEclipseUniforms } from '@/core/eclipse/eclipseUniforms'
import { planetshinePrimaryId } from '@/core/eclipse/planetshine'
import { Actor } from '@/core/models/Actor'
import { IPlanetRenderingObject, IRingRenderingObject } from '@/core/models/types'
import { toThreeJSUnits } from '@/core/helpers/scaling'
import { resourceStorage } from '@/core/services/ResourceStorage'
import { clampSunTintStrength } from '@/core/materials/SunTintBinding'
import { regolithParamsOf } from '@/core/terrain/regolithParams'
import { discMaterialFor } from '@/core/materials/discMaterial'
import { resolveTerrainLightParams, TerrainLightParams } from '@/core/terrain/terrainLightParams'
import { terrainDataOf } from '@/core/terrain/terrainClassPresets'
import { ringGapUniformValues } from '@/core/materials/shaders/lib/chunks/RingGap'
import { resolveRingMoonlets, ringGapsOf } from '@/core/renderables/DetailedRingStreamingSystem/ringMoonlets'

// Ламберт суши: 1 — окклюзия (cavity/AO) живёт внутри mix(…, uTerrainLambert),
// при 0 она исчезла бы; все терраформные тела БД несут 1. 0.15 — пол
// рассеянного света в тени рельефа (0.04 под AgX читался углём).
const DEFAULT_TERRAIN_LAMBERT = 1
const DEFAULT_TERRAIN_AMBIENT = 0.15
// Геометрический N·L полного пола: ниже — пол ∝ солнцу над горизонтом (0 на терминаторе).
const DEFAULT_TERRAIN_AMBIENT_SUN_REF = 0.3

/** Юниформы, общие для сферы и рельефа (объявлены обоими шаблонами). */
export interface PlanetSurfaceUniforms {
  lightPosition: Vector3
  diffuseMap: Texture | null
  uDiffuseCorrection: Vector3
  nightMap: Texture | null
  uRegolithMix: number
  uOppositionSurge: number
  uEclipseCount: number
  uEclipseOccluders: Vector4[]
  uEclipseStar: Vector3
  uEclipseStarRadius: number
  uEclipseUmbra: Vector4[]
  uPlanetshineSource: Vector4
  uPlanetshineLight: Color
  uPlanetshineExposure: number
  emission: number
  uNightThreshold: number
  uNightSoftness: number
  uTerrainLambert: number
  uTerrainAmbient: number
  uTerrainAmbientSunRef: number
  uTerrainOcclusionDirect: number
  uSkyAmbientStrength: number
  shadowRingsInnerRadius: number
  shadowRingsOuterRadius: number
  shadowRingsTexture: Texture | null
  uRingSunTan: number
  uRingGaps: Vector3[]
  uRingGapCount: number
  uAtmoTransmittance: Texture | null
  uAtmoIrradiance: Texture | null
  uAtmoBottomRadius: number
  uAtmoTopRadius: number
  uAtmoSunAngularRadius: number
  uAtmoDatumRadius: number
  uSunTintStrength: number
  uBodyRadiusUnits: number
  uDiscTone: Vector4
  uDiscResponse: Vector4
  uDiscBands: Vector3
  uDiscStorm: Vector3
  uDiscVortex: Vector4
  uZonalFlow: Vector4
}

type PlanetSurfaceUniformKey = keyof PlanetSurfaceUniforms

/**
 * Юниформы поверхности планеты, общие для сферы и патчей рельефа: свет,
 * облака, ночь, кольцо, реголит, оттенок солнца. Наследник собирает свой
 * набор как `{ ...this.surfaceUniforms, …свои }`.
 */
abstract class PlanetSurfaceShader<K extends string> extends AbstractShader<K> {
  protected readonly model: Actor
  /** Данные облика: пресет класса под данными тела (terrainClassPresets.ts). */
  protected readonly planetData: IPlanetRenderingObject
  /**
   * Радиус тела (км). 0 остаётся у стаб-акторов тестов без physicalObject,
   * которые шейдер не компилируют, — отсюда клампы делителей у наследников.
   */
  protected readonly radiusKm: number
  protected readonly light: TerrainLightParams
  protected readonly surfaceUniforms: Record<PlanetSurfaceUniformKey, IUniform>

  protected constructor(model: Actor, template: ShaderProps, name: string) {
    super(template)
    this.model = model
    this.planetData = terrainDataOf(this.model)
    const planetData = this.planetData
    const binary = (planetData.secondarySunExposure ?? 0) > 0

    const ringData: IRingRenderingObject = (this.model.children
      .where('categoryId', 6)
      .first()
      ?.renderingObject?.getAttribute('data') as IRingRenderingObject | undefined) ?? {
      innerRadius: 0,
      outerRadius: 0,
      alphaTest: 0,
      asteroidDensityScale: 1
    }
    const ringName: string = this.model.children.where('categoryId', 6).first()?.getAttribute('name', '') ?? ''
    const ringMap: Texture = resourceStorage.getTextureOrMake(
      this.model.children.where('categoryId', 6).first()?.resources.first()?.getAttribute('path') ?? ''
    )

    const USE_RING: boolean = this.model.children.where('categoryId', 6).isNotEmpty()

    this.radiusKm = this.model.physicalObject?.getAttribute('radius') ?? 0
    this.light = resolveTerrainLightParams(planetData, this.model.getAttribute?.('name', '?') ?? '?')
    const light = this.light
    // Закон реголита: доля по атмосфере (ручка данных перекрывает), всплеск — общий резолвер с точкой-импостором
    const regolith = regolithParamsOf(this.model)
    const disc = planetData.proceduralSurface ? undefined : discMaterialFor(model.getAttribute?.('id', -1))
    const bands = disc?.bands

    this.surfaceUniforms = {
      lightPosition: new Uniform(new Vector3()),
      diffuseMap: new Uniform(resourceStorage.getTextureOrMake('default.png')),
      uDiffuseCorrection: new Uniform(new Vector3()),
      nightMap: new Uniform(resourceStorage.getTextureOrMake('night.jpg')),
      uRegolithMix: new Uniform(regolith.regolithMix),
      uOppositionSurge: new Uniform(regolith.oppositionSurge),
      uDiscTone: new Uniform(new Vector4(disc?.pivot, disc?.contrast, disc?.detail, disc?.saturation)),
      uDiscResponse: new Uniform(new Vector4(disc?.brightness, disc?.diffuse, disc?.frost, disc?.gloss)),
      uDiscBands: new Uniform(new Vector3(bands?.strength, bands?.stretch, bands?.seed)),
      uDiscStorm: new Uniform(bands?.storm ? new Vector3(...bands.storm) : new Vector3()),
      uZonalFlow: new Uniform(bands?.zonalFlow ? new Vector4(...bands.zonalFlow) : new Vector4(0, 0, 0, 0)),
      uDiscVortex: new Uniform(bands?.vortex ? new Vector4(...bands.vortex) : new Vector4(0, 0, 0, 0)),
      // Затмения: без тел — 0, данные кладёт EclipseSystem (setEclipse материала)
      ...createEclipseUniforms(),
      ...(binary && createBinarySunUniforms()),
      emission: new Uniform(planetData.emission),
      uNightThreshold: new Uniform(0.06),
      uNightSoftness: new Uniform(0.18),
      uTerrainLambert: new Uniform(planetData.terrainLambert ?? DEFAULT_TERRAIN_LAMBERT),
      uTerrainAmbient: new Uniform(planetData.terrainAmbient ?? DEFAULT_TERRAIN_AMBIENT),
      uTerrainAmbientSunRef: new Uniform(
        Math.max(planetData.terrainAmbientSunRef ?? DEFAULT_TERRAIN_AMBIENT_SUN_REF, 1e-3)
      ),
      uTerrainOcclusionDirect: new Uniform(light.terrainOcclusionDirect),
      uSkyAmbientStrength: new Uniform(light.skyAmbientStrength),
      shadowRingsInnerRadius: new Uniform(toThreeJSUnits(ringData.innerRadius)),
      shadowRingsOuterRadius: new Uniform(toThreeJSUnits(ringData.outerRadius)),
      shadowRingsTexture: new Uniform(ringMap),
      // Полутень тени кольца: кадровое значение ставит материал (syncRingShadow)
      uRingSunTan: new Uniform(0),
      // Щели лунок в тени кольца — те же, что у меша кольца (RingShader)
      ...ringGapUniformValues(ringGapsOf(resolveRingMoonlets(ringData, ringName), toThreeJSUnits)),
      uAtmoTransmittance: new Uniform(null),
      uAtmoIrradiance: new Uniform(null),
      uAtmoBottomRadius: new Uniform(0),
      uAtmoTopRadius: new Uniform(0),
      uAtmoSunAngularRadius: new Uniform(0),
      uAtmoDatumRadius: new Uniform(0),
      // Дефолт и кламп ручки — ОБЩИЕ с водной оболочкой (clampSunTintStrength):
      // разъехавшись, суша и вода дали бы тональный шов на берегу.
      uSunTintStrength: new Uniform(clampSunTintStrength(planetData.sunTintStrength)),
      uBodyRadiusUnits: new Uniform(toThreeJSUnits(this.radiusKm))
    }
    this.defines = {
      ...(binary && { USE_BINARY_SUN: '1' }),
      ...(planetshinePrimaryId(model) !== undefined && { USE_PLANETSHINE: '1' }),
      ...(disc && { USE_DISC_MATERIAL: '1' }),
      ...(disc?.landCover === 'rainforest' && { USE_RAINFOREST: '1' }),
      ...(bands?.zonalFlow && { USE_ZONAL_FLOW: '1' }),
      ...(bands && { USE_DISC_BANDS: '1' }),
      ...(USE_RING && { USE_RING: '1' }),
      ...(regolith.regolithMix > 0 && { USE_REGOLITH: '1' })
    }
    this.name = name
  }
}

export { PlanetSurfaceShader }
