import { Actor } from '@/core/models/Actor'
import { TerrainShader } from '@/core/materials/shaders/TerrainShader'
import { terrainCoverage } from '@/core/graphic/effects/terrainHorizon'
import { PlanetSurfaceMaterial } from '@/core/materials/PlanetSurfaceMaterial'
import type { IPlanetRenderingObject } from '@/core/models/types'
import { Color, NearestFilter, Texture, Uniform, Vector2, Vector3, Vector4 } from 'three'
import { resourceStorage } from '@/core/services/ResourceStorage'
import { heightFieldStorage } from '@/core/services/HeightFieldStorage'
import { heightPathOf } from '@/core/terrain/heightPath'
import { SLOPE_RANGE, isValidSlopeRange } from '@/core/terrain/slopeMapFormat'
import { steepDetailPathsFor, TALUS_DETAIL_PATHS } from '@/core/terrain/steepDetailPaths'
import { detailTintNorm } from '@/core/terrain/detailTextureStats'
import { resolveSteepZoneParams } from '@/core/terrain/steepZoneParams'
import { resolveFrostParams } from '@/core/terrain/frostParams'
import { midbandParamsOf } from '@/core/terrain/midbandParams'
import { proceduralSurfaceUniforms, surfaceParams } from './proceduralSurfaceUniforms'
import { impactSeeds, landformAxis, landformGain } from '@/core/terrain/landformField'
import { hasTitanDunes } from '@/core/terrain/titanDunes'
import { ICE_BANDS, iceRegion } from '@/core/terrain/iceRelief'
import { LANDFORM_ID, isIceLandform } from '@/core/terrain/landformProfiles'
import { readWaterLevelMeters } from '@/core/terrain/waterLevel'
import { onTerrainShadowMapReady, terrainShadowMapFor, type TerrainShadowMap } from '@/core/terrain/terrainShadowMap'
import { resolveTerrainLightParams } from '@/core/terrain/terrainLightParams'
import type { NearTileState } from '@/core/terrain/NearShadowTile'
import { toThreeJSUnits } from '@/core/helpers/scaling'
import { DETAIL_FADE_START_RATIO, macroFadeMetersFor } from '@/core/materials/shaders/lib/chunks/terrainMacroDetailMath'
import type { AtmosphereRegistry } from '@/core/services/AtmosphereRegistry'
import { TERRAIN_SHADOW_PENUMBRA_FLOOR } from '@/core/materials/shaders/lib/chunks/terrainShadowMath'
import { createBoulderShadowUniforms } from '@/core/materials/shaders/lib/chunks/BoulderShadow'
import { talusDetailFor } from '@/core/terrain/talusDetail'

/**
 * Материал патчей рельефа (TerrainSphere): slope/cavity, детальный слой и
 * steep-зона, средняя полоса, мокрая кромка, тень облаков, собственная тень
 * рельефа (дальняя карта и ближняя плитка), блеск льда, иней.
 */
class TerrainMaterial extends PlanetSurfaceMaterial {
  // Three.js accepts custom attribute names; its base type lists only built-in defaults.
  declare defaultAttributeValues: PlanetSurfaceMaterial['defaultAttributeValues'] & {
    patchCenter: [number, number, number]
    midShade: [number, number]
    morphDelta: [number, number, number]
    patchMorph: [number]
    midShadeParent: [number, number]
    midTilt: [number, number, number]
    midTiltParent: [number, number, number]
  }

  /** Множитель полутени собственной тени рельефа (ручка данных) — читает syncTerrainShadow. */
  private shadowSoftness: number = 1

  /** Сила ближнего слоя тени (ручка данных) — множитель веса в setNearTile. */
  private nearShadowStrength: number = 1

  /** Отписка от готовности карты тени: до неё привязана заглушка, см. terrainShadowMapFor. */
  private unsubscribeShadowReady: (() => void) | null = null

  public constructor(model: Actor, atmosphereRegistry?: AtmosphereRegistry) {
    super(model, atmosphereRegistry, new TerrainShader(model))
    this.uniforms.uTerrainCoverage = terrainCoverage

    // Страховка атрибутов патча: без явного дефолта three не биндит ничего, и
    // значение приходит из общего generic-слота GL. Нули — своя форма патча:
    // patchCenter 0 даёт вершиннику normalize(position), midShade.y 0 — доля
    // октав полосы нулевая, морф-атрибуты (только у морф-пула) — без морфа.
    this.defaultAttributeValues = {
      ...this.defaultAttributeValues,
      patchCenter: [0, 0, 0],
      midShade: [0, 0],
      morphDelta: [0, 0, 0],
      patchMorph: [0],
      midShadeParent: [0, 0],
      midTilt: [0, 0, 0],
      midTiltParent: [0, 0, 0]
    }

    // Класс породы меняет текстуры в тех же трёх слотах TerrainDetail.
    this.uniforms.uSteepNorMap = new Uniform(null)
    Object.assign(this.uniforms, createBoulderShadowUniforms())
    this.uniforms.uSteepArmMap = new Uniform(null)
    this.uniforms.uSteepDiffMap = new Uniform(null)
    this.uniforms.uSteepGate = new Uniform(0)
    this.uniforms.uSteepMask = new Uniform(new Vector3(0.35, 0.55, 0.15))
    this.uniforms.uSteepTint = new Uniform(new Color(0xe7e7e7))
    // Иней (frostParams.ts): значения ставит updateMaterial, здесь — дефолты
    this.uniforms.uFrostStrength = new Uniform(0)
    this.uniforms.uFrostLine = new Uniform(new Vector4(0, 500, 0, 0))
    this.uniforms.uFrostSlopeMax = new Uniform(0.6)
    this.uniforms.uFrostColor = new Uniform(new Color(0xf0f2f5))
    // Нормировка детальных наборов к их средним (detailTextureStats.ts), 1 = нет
    this.uniforms.uDetailTintNorm = new Uniform(new Vector2(1, 1))
    this.uniforms.uSteepTintNorm = new Uniform(new Vector2(1, 1))
    this.uniforms.uTalusDiffMap = new Uniform(null)
    this.uniforms.uTalusGate = new Uniform(0)
    this.uniforms.uTalusTintNorm = new Uniform(detailTintNorm(TALUS_DETAIL_PATHS.diffuse, undefined).x)

    // Альбедо полосы B от её геометрии: гребни светлее, лощины темнее (ручка
    // пиксельная, в ключ кеша поля высот не входит). Гейт наклона fbm —
    // не юниформ, а доля октав уровня в атрибуте midShade.y.
    const bedrock = midbandParamsOf(model)
    if (bedrock.waterCaps) this.uniforms.uWaterCaps = new Uniform(bedrock.waterCaps.map(c => new Vector4(...c)))
    this.uniforms.uMidbandShade = new Uniform(bedrock.midbandShade)
    if (bedrock.bedrockStrength > 0 && hasTitanDunes(bedrock)) {
      this.uniforms.uDuneGain = new Uniform(landformGain(bedrock))
    }
    const axis = landformAxis(bedrock.landformSeed)
    const profile = LANDFORM_ID[bedrock.landform]
    this.uniforms.uLandformAxis = new Uniform(
      new Vector4(axis.x, axis.y, axis.z, bedrock.bedrockStrength > 0 ? profile : 0)
    )
    this.uniforms.uLandformMeters = new Uniform(1 / toThreeJSUnits(0.001))
    if (bedrock.bedrockStrength > 0 && isIceLandform(bedrock.landform)) {
      const cross = landformAxis(bedrock.landformSeed, 1)
      const [a, b] = ICE_BANDS[bedrock.landform]
      const region = iceRegion(bedrock.landform, bedrock.landformSeed)
      this.uniforms.uIceAxis = new Uniform(new Vector4(cross.x, cross.y, cross.z, region))
      this.uniforms.uIcePeriods = new Uniform(new Vector2(a[0], b[0]))
    }
    if ((profile === LANDFORM_ID.impact || this.uniforms.uIceAxis) && bedrock.bedrockStrength > 0) {
      this.uniforms.uImpactSeeds = new Uniform(impactSeeds(bedrock.landformSeed))
      this.uniforms.uImpactGain = new Uniform(landformGain(bedrock))
    }
    // Минералогия относится к самой карте. Копии тела с другим id и
    // локализованным именем получают ту же отделку выходов породы.
    const surface = profile === LANDFORM_ID.impact ? heightPathOf(model) : undefined
    this.uniforms.uImpactMinerals = new Uniform(
      new Vector2(
        surface === 'planets/moon/moon_height.raw' ? 1 : 0,
        surface === 'planets/mercury/mercury_height.raw' ? 1 : 0
      )
    )
    this.uniforms.uBedrockShape = new Uniform(
      new Vector4(
        bedrock.bedrockStrength,
        bedrock.bedrockStepMeters,
        bedrock.bedrockWeathering,
        this.uniforms.uBodyRadiusMeters.value
      )
    )
    this.uniforms.uBedrockWater = new Uniform(
      new Vector2(bedrock.waterLevelMeters ?? 0, bedrock.waterLevelMeters === null ? 0 : 1)
    )
    this.uniforms.uBedrockFade = new Uniform(new Vector2(toThreeJSUnits(1.5), toThreeJSUnits(4)))
  }

  /** Полутень тени рельефа (пол и ручка мягкости) и тени кольца (честный тангенс) — один тангенс солнца. */
  public syncTerrainShadow(modelWorldPosition: Vector3): void {
    const tan = this.sunTangentAt(modelWorldPosition)

    this.uniforms.uShadowPenumbraTan.value = Math.max(tan, TERRAIN_SHADOW_PENUMBRA_FLOOR) * this.shadowSoftness
    this.uniforms.uRingSunTan.value = tan
  }

  /** Нужна ли плитка ближней тени: слой живёт внутри USE_TERRAIN_SHADOW и гаснет при силе 0. */
  public get nearShadowActive(): boolean {
    return this.defines.USE_TERRAIN_SHADOW !== undefined && this.nearShadowStrength > 0
  }

  /** Плитка ближней тени (NearShadowTile); null — вес 0, вывод шейдера прежний. Текстурой владеет плитка. */
  public setNearTile(state: NearTileState | null, coverage = 1): void {
    const u = this.uniforms
    if (!state) {
      u.uNearTile.value = null
      u.uNearTileManualFilter.value = true
      u.uNearTileWeight.value = 0
      ;(u.uNearCameraXY.value as Vector2).set(0, 0)

      return
    }
    u.uNearTile.value = state.texture
    u.uNearTileManualFilter.value = state.texture.magFilter === NearestFilter
    ;(u.uNearTileCenter.value as Vector3).fromArray(state.center)
    ;(u.uNearTileEast.value as Vector3).fromArray(state.east)
    ;(u.uNearTileNorth.value as Vector3).fromArray(state.north)
    u.uNearTileTexelMeters.value = state.texelMeters
    u.uNearTileTexels.value = state.texels
    u.uNearTileWeight.value = state.altitudeWeight * this.nearShadowStrength * coverage
    // каждый кадр: окно веса едет с камерой между перепечками
    ;(u.uNearCameraXY.value as Vector2).fromArray(state.cameraXY)
  }

  protected updatePath(planetData: IPlanetRenderingObject): Record<string, string> {
    if (planetData.proceduralSurface) {
      Object.assign(this.uniforms, proceduralSurfaceUniforms(surfaceParams(this.model, planetData.proceduralSurface)))
    }
    // Рельефный шейдинг сверяется с фактически загруженной картой высот — тем
    // же реестром, по которому строилась геометрия. Строка БД тут не
    // авторитет: если карты нет, рельефные дефайны молчат целиком.
    const heightPath: string | undefined = heightPathOf(this.model)
    const heightMap = heightPath === undefined ? undefined : heightFieldStorage.get(heightPath)
    const hasHeightField = heightMap !== undefined
    const hasWaterShell = readWaterLevelMeters(this.model) !== undefined

    // slope-карта — уклоны из той же карты высот (см. slopeMapFormat): шейдит
    // попиксельно то, что не влезло в вершинную сетку, мипы фильтруют издалека.
    //
    // Нет строки ресурса — нет и запроса: пустой путь ключом карты не является.
    const textureOf = (type: 'detailDiffuse' | 'detailNormal' | 'detailArm' | 'detailNormal2'): Texture | undefined => {
      const path = this.model.resources.where('resourceType', type).first()?.getAttribute('path')

      return typeof path === 'string' ? resourceStorage.getTexture(path) : undefined
    }
    const slopeResource = this.model.resources.where('resourceType', 'slope').first()
    const slopePath = slopeResource?.getAttribute('path')
    const slopeMap = typeof slopePath === 'string' ? resourceStorage.getTexture(slopePath) : undefined
    // Под USE_SLOPE в сэмплер bumpMap кладётся slope-карта
    const bumpMap: Texture | undefined = hasHeightField ? slopeMap : undefined
    const useSlope = hasHeightField && Boolean(slopeMap)

    // Диапазон декода — per-map поле ресурса (см. slopeMapFormat); отсутствие
    // или невалидное значение (грид степеней двойки) — дефолт SLOPE_RANGE.
    const slopeRange = slopeResource?.getAttribute('slopeRange')
    this.uniforms.uSlopeRange.value = isValidSlopeRange(slopeRange) ? slopeRange : SLOPE_RANGE

    // Cavity-затемнение (канал B slope-карты) — ручка тела, отсутствие поля = 0.
    // Форвардится без гейта: шейдер читает её только под USE_CAVITY.
    const cavityStrength = planetData.cavityStrength ?? 0
    this.uniforms.uCavityStrength.value = cavityStrength

    // Собственная тень рельефа: карта тени — по карте высот, не по полю (от
    // радиуса и полосы не зависит). Сила — ручка данных, 0 держит шейдер
    // бит-в-бит прежним; юниформ форвардится независимо от гейта.
    const bodyName = this.model.getAttribute?.('name', '?') ?? '?'
    const light = resolveTerrainLightParams(planetData, bodyName)
    this.shadowSoftness = light.terrainShadowSoftness
    this.nearShadowStrength = light.nearShadowStrength
    const useTerrainShadow = hasHeightField && light.terrainShadowStrength > 0
    const shadowMap = useTerrainShadow ? terrainShadowMapFor(heightMap) : undefined
    this.uniforms.uTerrainShadowStrength.value = light.terrainShadowStrength
    this.uniforms.uIceGlintStrength.value = light.iceGlintStrength
    this.bindShadowMap(shadowMap)
    this.unsubscribeShadowReady?.()
    this.unsubscribeShadowReady =
      shadowMap && heightMap && !shadowMap.ready
        ? onTerrainShadowMapReady(heightMap, (ready) => this.bindShadowMap(ready))
        : null

    // Детальный слой (чанк TerrainDetail): крупная нормаль — база слоя, её
    // наличие и есть условие USE_TERRAIN_DETAIL. AO/diffuse/мелкая нормаль
    // опциональны — гейтятся рантайм-юниформом uDetailLayerGates, а не
    // #ifdef, чтобы догрузка отдельной карты не требовала перекомпиляции.
    const detailNorMap = textureOf('detailNormal')
    const detailDiffMap = textureOf('detailDiffuse')
    const detailArmMap = textureOf('detailArm')
    const talus = talusDetailFor(this.model)
    const detailNor2Map = talus ? resourceStorage.getTexture(talus.normal) : textureOf('detailNormal2')
    const USE_TERRAIN_DETAIL = hasHeightField && Boolean(detailNorMap)

    this.uniforms.bumpMap.value = bumpMap

    this.uniforms.uDetailNorMap.value = detailNorMap ?? null
    this.uniforms.uDetailDiffMap.value = detailDiffMap ?? null
    this.uniforms.uDetailArmMap.value = detailArmMap ?? null
    this.uniforms.uDetailNor2Map.value = detailNor2Map ?? null
    this.uniforms.uDetailLayerGates.value.set(detailArmMap ? 1 : 0, detailDiffMap ? 1 : 0, detailNor2Map ? 1 : 0)
    const talusDiffuse = resourceStorage.getTexture(TALUS_DETAIL_PATHS.diffuse)
    const talusConfigured = talus !== null
    this.uniforms.uTalusDiffMap.value = talusDiffuse ?? null
    this.uniforms.uTalusGate.value = talusConfigured && detailNor2Map && talusDiffuse ? 1 : 0

    // Нормировка к средним файлов: деталь модулирует альбедо вокруг 1, а не
    // умножает на среднюю яркость набора (иначе тело темнеет по мере fade-in)
    const nativeNorm = detailTintNorm(
      this.model.resources.where('resourceType', 'detailDiffuse').first()?.getAttribute('path'),
      this.model.resources.where('resourceType', 'detailArm').first()?.getAttribute('path')
    )
    const steep = steepDetailPathsFor(planetData.cliffMaterial)
    const steepNorm = detailTintNorm(steep.diffuse, steep.arm)
    ;(this.uniforms.uDetailTintNorm.value as Vector2).set(nativeNorm.x, nativeNorm.y)
    ;(this.uniforms.uSteepTintNorm.value as Vector2).set(steepNorm.x, steepNorm.y)

    // Открываем скальный слой целиком после загрузки всех трёх карт одной породы.
    const steepNorMap = resourceStorage.getTexture(steep.normal)
    const steepArmMap = resourceStorage.getTexture(steep.arm)
    const steepDiffMap = resourceStorage.getTexture(steep.diffuse)
    const nativeDetailDiffusePath = this.model.resources
      .where('resourceType', 'detailDiffuse')
      .first()
      ?.getAttribute('path')
    const steepSetComplete = Boolean(steepNorMap) && Boolean(steepArmMap) && Boolean(steepDiffMap)

    this.uniforms.uSteepNorMap.value = steepNorMap ?? null
    this.uniforms.uSteepArmMap.value = steepArmMap ?? null
    this.uniforms.uSteepDiffMap.value = steepDiffMap ?? null
    this.uniforms.uSteepGate.value = steepSetComplete && nativeDetailDiffusePath !== steep.diffuse ? 1 : 0

    // Маска зависит только от ручек данных (context = имя тела) — резолвится
    // безусловно, независимо от гейта. Опциональный getAttribute: стаб-акторы
    // спеков не несут его на верхнем уровне.
    const steepZoneParams = resolveSteepZoneParams(planetData, bodyName)
    ;(this.uniforms.uSteepMask.value as Vector3).set(
      steepZoneParams.steepStart,
      steepZoneParams.steepFull,
      steepZoneParams.steepBreakup
    )
    ;(this.uniforms.uSteepTint.value as Color).copy(steepZoneParams.steepTint)

    // Иней (frostParams.ts): та же безусловная резолвка ручек данных, гейт
    // ниже требует ещё slope-карту (terrainMapSlopeVec экспозиции).
    const frost = resolveFrostParams(planetData, bodyName)
    this.uniforms.uFrostStrength.value = frost.frostStrength
    ;(this.uniforms.uFrostLine.value as Vector4).set(
      frost.frostLineMeters,
      frost.frostLineWidthMeters,
      frost.frostPolarDropMeters,
      frost.frostAspectMeters
    )
    this.uniforms.uFrostSlopeMax.value = frost.frostSlopeMax
    ;(this.uniforms.uFrostColor.value as Color).copy(frost.frostColor)

    // Тексель диффуза для варпа средней полосы — только у ЗАГРУЖЕННОЙ карты
    // (плейсхолдер размером не является): нули выключают варп, а не врут.
    const loadedDiffuse = resourceStorage.getTexture(this.diffuseKey())?.image as
      | { width?: number; height?: number }
      | undefined
    this.uniforms.uDiffuseTexelSize.value.set(
      loadedDiffuse?.width ? 1 / loadedDiffuse.width : 0,
      loadedDiffuse?.height ? 1 / loadedDiffuse.height : 0
    )

    // Конец fade полосы по умолчанию считается от ширины диффуза, а диффуз
    // приезжает сюда, а не в конструктор шейдера (там ширина ещё 0). Явная
    // ручка macroFadeMeters расчёт перекрывает и от загрузки карты не зависит.
    const radiusKm: number = this.model.physicalObject?.getAttribute('radius') ?? 0
    const macroFadeEndUnits = Math.max(
      toThreeJSUnits((planetData.macroFadeMeters ?? macroFadeMetersFor(radiusKm, loadedDiffuse?.width ?? 0)) / 1000),
      1e-6
    )
    this.uniforms.uMacroFadeRange.value.set(macroFadeEndUnits * DETAIL_FADE_START_RATIO, macroFadeEndUnits)

    const macroStrength = planetData.macroStrength ?? 0
    const icy = USE_TERRAIN_DETAIL && Boolean(this.uniforms.uIceAxis)

    // USE_SPECULAR (блик воды по specular-карте) — только у сферы: у рельефа блик даёт водная оболочка
    const caps = this.uniforms.uWaterCaps?.value
    return {
      ...(caps && { WATER_REGION_COUNT: String(caps.length) }),
      ...(hasHeightField && (planetData.boulderDensity ?? 0) > 0 && { USE_BOULDER_SHADOW: '1' }),
      // The rock shadow takes the slot otherwise used only to jitter cloud cascade transitions.
      ...(USE_TERRAIN_DETAIL &&
        talusConfigured &&
        (planetData.boulderDensity ?? 0) > 0 && {
          USE_TERRAIN_CLOUD_JITTER: '1'
        }),
      ...(useSlope && { USE_SLOPE: '1' }),
      ...(USE_TERRAIN_DETAIL && { USE_TERRAIN_DETAIL: '1' }),
      ...(USE_TERRAIN_DETAIL && this.uniforms.uLandformAxis.value.w > 0 && { USE_ROCK_DETAIL: '1' }),
      // Specialize by landform, never by actor. The compiler can discard the
      // other five ice families while all maps of one kind share the program.
      ...(icy && { USE_TERRAIN_ICE: '1', TERRAIN_ICE_PROFILE: String(this.uniforms.uLandformAxis.value.w) }),
      ...(USE_TERRAIN_DETAIL && this.uniforms.uDuneGain && { USE_TITAN_DUNES: '1' }),
      ...(USE_TERRAIN_DETAIL && useSlope && macroStrength > 0 && !icy && this.uniforms.uImpactSeeds && {
        USE_TERRAIN_IMPACTS: '1'
      }),
      ...(USE_TERRAIN_DETAIL && talusConfigured && { USE_TERRAIN_TALUS: '1' }),
      // Shared assets need one sampler even when sampled at different physical scales.
      // This leaves room for atmosphere LUTs and both cloud-shadow samplers on Earth.
      ...(USE_TERRAIN_DETAIL && detailNor2Map === detailNorMap && { USE_SHARED_DETAIL_NORMAL: '1' }),
      // Keep the alias while this shared resource is loading or evicted.
      ...(USE_TERRAIN_DETAIL &&
        talusConfigured &&
        this.model.resources.where('resourceType', 'detailDiffuse').first()?.getAttribute('path') === talus.diffuse && {
          USE_SHARED_TALUS_DIFFUSE: '1'
        }),
      // Гейт: тот же slope, что USE_SLOPE (без него канал B недоступен), И
      // ненулевая ручка — при cavityStrength 0 путь бит-в-бит прежним.
      ...(useSlope && cavityStrength > 0 && { USE_CAVITY: '1' }),
      // Средняя полоса детали: тот же slope-гейт (амплитуда подчинена уклону
      // и cavity) И ненулевая ручка — при macroStrength 0 путь бит-в-бит прежним.
      ...(useSlope && macroStrength > 0 && { USE_TERRAIN_MACRO_DETAIL: '1' }),
      // Мокрая кромка берега: fade кромки читает uMacroFadeRange чанка полосы —
      // при macroStrength 0 кромка выключается вместе с полосой.
      ...(useSlope && macroStrength > 0 && hasWaterShell && { USE_WATER_EDGE: '1' }),
      // Тень рельефа: карта высот есть И ручка ненулевая — при 0 шейдер бит-в-бит прежний
      ...(useTerrainShadow && { USE_TERRAIN_SHADOW: '1' }),
      // Блеск льда: слой детали даёт шероховатость; на телах с водой блик суши под водой был бы вторым бликом
      ...(USE_TERRAIN_DETAIL && light.iceGlintStrength > 0 && !hasWaterShell && { USE_TERRAIN_GLINT: '1' }),
      // Иней: нужны высота карты и её уклон (slope-карта); сила 0 держит шейдер прежним
      ...(hasHeightField && useSlope && frost.frostStrength > 0 && { USE_TERRAIN_FROST: '1' })
    }
  }

  public override dispose(): void {
    this.unsubscribeShadowReady?.()
    this.unsubscribeShadowReady = null
    super.dispose()
  }

  private bindShadowMap(shadowMap: TerrainShadowMap | undefined): void {
    this.uniforms.uShadowHeightMap.value = shadowMap?.texture ?? null
    this.uniforms.uShadowHeightMin.value = shadowMap?.heightMinUnits ?? 0
    this.uniforms.uShadowHeightRange.value = shadowMap?.heightRangeUnits ?? 0
    this.uniforms.uShadowTexelAngle.value = shadowMap?.texelAngle ?? 0
  }

  protected resetPath(): void {
    this.uniforms.uBoulderShadowStrength.value = 0
    this.uniforms.uSecondaryBoulderStrength.value = 0
    this.uniforms.uBoulderShadowMap.value = null
    this.uniforms.bumpMap.value = null
    this.uniforms.uCavityStrength.value = 0
    this.uniforms.uDiffuseTexelSize.value.set(0, 0)
    this.uniforms.uSlopeRange.value = SLOPE_RANGE

    this.uniforms.uDetailNorMap.value = null
    this.uniforms.uDetailDiffMap.value = null
    this.uniforms.uDetailArmMap.value = null
    this.uniforms.uDetailNor2Map.value = null
    this.uniforms.uDetailLayerGates.value.set(0, 0, 0)

    this.uniforms.uSteepNorMap.value = null
    this.uniforms.uSteepArmMap.value = null
    this.uniforms.uSteepDiffMap.value = null
    this.uniforms.uSteepGate.value = 0
    this.uniforms.uTalusDiffMap.value = null
    this.uniforms.uTalusGate.value = 0

    this.unsubscribeShadowReady?.()
    this.unsubscribeShadowReady = null
    this.bindShadowMap(undefined)
    this.setNearTile(null)
    ;(this.uniforms.uDetailTintNorm.value as Vector2).set(1, 1)
    ;(this.uniforms.uSteepTintNorm.value as Vector2).set(1, 1)
  }
}

export { TerrainMaterial }
