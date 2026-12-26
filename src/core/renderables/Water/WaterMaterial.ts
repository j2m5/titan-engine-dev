import { resolveWaterCaps, type WaterCaps } from '@/core/terrain/waterRegions'
import { ShaderMaterialParameters } from 'three/src/materials/ShaderMaterial'
import { Color, CubeTexture, Texture, Uniform, ShaderMaterial, Vector2, Vector4, NoBlending } from 'three'
import { AbstractShaderMaterial } from '@/core/materials/AbstractShaderMaterial'
import { Actor } from '@/core/models/Actor'
import { WaterShader } from '@/core/materials/shaders/WaterShader'
import { observerUniforms } from '@/core/graphic/effects/atmosphere/refractionShader'
import { resourceStorage } from '@/core/services/ResourceStorage'
import { applyEclipseUniforms, type EclipseUniformData } from '@/core/eclipse/eclipseUniforms'
import { SunTintBinding } from '@/core/materials/SunTintBinding'
import type { AtmosphereRegistry } from '@/core/services/AtmosphereRegistry'
import { ATMOSPHERE_CATEGORY_ID } from '@/core/constants'
import { terrainDataOf } from '@/core/terrain/terrainClassPresets'
import {
  bindSceneCloudReceiver,
  sceneCloudReceiverDefines,
  type SceneCloudReceiver
} from '@/core/clouds/receivers/SceneCloudReceiver'
import { resolveLightTint } from '@/core/helpers/lightSource'
import { WaterSkyBinding } from './WaterSkyBinding'
import { type HeightMapData, rowMeanRaw } from '@/core/terrain/heightMapFormat'
import { createWaterHeightTexture } from './waterHeightTexture'

type WaterMaterialParameters = ShaderMaterialParameters & {
  bathymetry?: { map: HeightMapData; waterLevelMeters: number }
}

/**
 * Отражение фоновой кубмапы в воде — ОТКЛЮЧЕНО РЕШЕНИЕМ ВЛАДЕЛЬЦА
 * (2026-08-19, приёмочная волна 3, №1): ночная кубмапа давала звёздную
 * сыпь — HDR-звёзды кубмапы, размазанные grazing-дисторсией отражённого
 * луча, читались яркими кляксами по тёмному океану. `false` держит гейт
 * USE_WATER_REFLECTION снятым БЕЗУСЛОВНО, независимо от наличия
 * `skyboxTexture` (см. конструктор) — механика (uniform `uSkyboxMap`,
 * `#ifdef USE_WATER_REFLECTION` в `WaterShaderTemplate.ts`, доставка
 * `skyboxTexture` из `RenderableFactory`) НЕ разобрана, вернуть можно одной
 * строкой здесь. Вблизи вода отражает LUT своей атмосферы; вдали и без
 * атмосферы остаётся градиентный `skyColor`, без сэмпла звёздной кубмапы.
 */
// Явная аннотация :boolean (не литерал false) — иначе TS сужает
// useWaterReflection ниже до типа литерала false и spread
// `...(useWaterReflection && {...})` не типизируется (spread не из object).
const WATER_REFLECTION_ENABLED_BY_OWNER: boolean = false

/**
 * Материал водной оболочки — честный шейдер (Task 4): цвет глубокой/мелкой
 * воды, аналитический Френель (нормаль = dir̂, геометрия патча радиальна
 * везде, см. terrainPatchGeometry), мелководье из канала A slope-карты суши
 * ТОГО ЖЕ актора (Task 1 — глубина воды запечена туда отдельно от R/G
 * уклона и B cavity, декод напрямую [0,1]).
 *
 * transparent+depthWrite:false — берег даёт буфер глубины сам (пересечение
 * рельефа и оболочки), без масок и швов; вода не должна перекрывать
 * z-порядок того, что уже нарисовано под ней. depthTest остаётся включённым —
 * вода за рельефом (с обратной стороны тела) не рисуется поверх него.
 */
class WaterMaterial extends AbstractShaderMaterial {
  public readonly sceneCloudReceiver: SceneCloudReceiver
  private sceneCloudDepthMaterial: ShaderMaterial | null = null
  private sceneCloudDepthDefines = ''

  /** Separate program; uniforms are borrowed from the current color material. */
  public getSceneCloudDepthMaterial(opaqueDepth: Texture, viewport: Vector2): ShaderMaterial {
    if (!this.sceneCloudDepthMaterial) {
      // ShaderMaterial.copy clones Texture uniforms and advances their shared Source version.
      // Copy the program/state without uniforms; below we explicitly borrow the owner's uniforms.
      const source: ShaderMaterial = Object.create(this)
      Object.defineProperties(source, {
        uniforms: { value: {} },
        uniformsGroups: { value: [] },
        userData: { value: {} }
      })
      this.sceneCloudDepthMaterial = new ShaderMaterial().copy(source)
      this.sceneCloudDepthMaterial.uniformsGroups = this.uniformsGroups
      this.sceneCloudDepthMaterial.transparent = false
      this.sceneCloudDepthMaterial.depthWrite = true
      this.sceneCloudDepthMaterial.colorWrite = false
      this.sceneCloudDepthMaterial.blending = NoBlending
    }
    const depth = this.sceneCloudDepthMaterial
    depth.visible = this.visible
    const signature = JSON.stringify(this.defines)
    if (signature !== this.sceneCloudDepthDefines) {
      depth.defines = { ...this.defines, SCENE_CLOUD_WATER_DEPTH: 1 }
      depth.needsUpdate = true
      this.sceneCloudDepthDefines = signature
    }
    depth.uniforms = {
      ...this.uniforms,
      sceneCloudOpaqueDepth: new Uniform(opaqueDepth),
      sceneCloudViewport: new Uniform(viewport)
    }
    return depth
  }

  public override dispose(): void {
    this.uniforms.uWaterHeightMap.value?.dispose()
    this.uniforms.uWaterHeightMap.value = null
    this.sceneCloudReceiver.dispose()
    this.sceneCloudDepthMaterial?.dispose()
    this.sceneCloudDepthMaterial = null
    this.sceneCloudDepthDefines = ''
    super.dispose()
  }
  public model: Actor

  /** Области жидкости в локальных координатах тела. */
  public readonly waterCaps?: WaterCaps
  /** Снимок дефайнов конструирования — см. PlanetSurfaceMaterial.baseDefines. */
  private readonly baseDefines: Record<string, unknown>

  /** Гейт стриминговой slope-карты. Родная карта высот задаёт глубину на весь срок жизни материала. */
  private hasSlopeDepth = false

  /**
   * slope-путь актора — резолвится ОДИН раз (конструктор, освежается в
   * resetMaterial), не на каждый кадр. `resources.where(...).first()` —
   * ORM-джойн belongsToMany (actorResource × resources, фильтр по сотням
   * строк + аллокации моделей/коллекций на каждый вызов), а updateMaterial
   * зовётся КАЖДЫЙ активный кадр (WaterSphere.onVisibleUpdate) — гонять
   * полный джойн ради значения, которое для одного актора не меняется
   * (строки БД статичны), было бы платить его за каждое видимое водное тело
   * каждый кадр впустую (находка ревью Task 4, фикс-раунд 1, №1). resetMaterial
   * — редкий путь (ResourceObserver.evictPath зовёт его только при вытеснении
   * диффуза, не каждый кадр) — там передержка джойна безвредна и держит
   * инвариант «путь в памяти = путь в БД» на случай будущей смены набора
   * ресурсов актора в рантайме (сейчас такого не бывает).
   */
  private slopePath: string | undefined

  /** Необязательная карта ряби. Путь сохраняется до следующей смены ресурсов. */
  private waterNormalPath: string | undefined

  /** Только для старого материала без карты высот. */
  private hasMappedWaves = false

  /**
   * Проводка закатного тинта из реестра атмосфер — ТА ЖЕ, что у палубы
   * (SunTintBinding): вода и суша тела красятся одной LUT и одной ручкой
   * данных, иначе на берегу у терминатора был бы тональный шов.
   */
  private readonly sunTint: SunTintBinding
  private readonly waterSky: WaterSkyBinding

  /**
   * `skyboxTexture` — кубмапа фона сценария (арка water-shader, Task 2),
   * доставляется РОВНО ОДИН РАЗ здесь, не через updateMaterial: в отличие от
   * slope/waterNormal (асинхронный стрим текстур ТЕЛА, догоняются в любой
   * момент жизни оболочки — updateMaterial перечитывает resourceStorage
   * каждый кадр), фон СЦЕНАРИЯ грузится ДО построения графа сцены
   * (`Application.run` ждёт `loadPrimaryTextures`, только потом
   * `Engine.start` → `SceneManager.initialize` строит акторов, см. цепочку
   * вызовов) — WaterSphere физически не может родиться раньше, чем фон уже
   * лежит в `ResourceObserver.sceneBackground`. Смены сценария посреди жизни
   * оболочки не бывает: `SceneManager.dispose` разбирает граф целиком перед
   * повторной сборкой — тот же инвариант, на который опирается докблок
   * `BlackHole.__setup` (там кубмапа читается покадрово, но по причине
   * унификации с остальными per-frame uniforms того шейдера, не из-за
   * динамики фона — см. её комментарий). Гейт USE_WATER_REFLECTION поэтому
   * СТАТИЧЕН на весь срок жизни материала и живёт в baseDefines (не
   * пересчитывается updateMaterial/resetMaterial, как USE_WATER_DEPTH/
   * USE_WATER_WAVES) — resetMaterial ниже его не снимает.
   *
   * Отражение кубмапы ОТКЛЮЧЕНО РЕШЕНИЕМ ВЛАДЕЛЬЦА (2026-08-19, приёмочная
   * волна 3, №1): ночная кубмапа давала звёздную сыпь — HDR-звёзды,
   * размазанные grazing-дисторсией отражённого луча, читались яркими
   * кляксами по тёмному океану. `WATER_REFLECTION_ENABLED_BY_OWNER = false`
   * держит гейт снятым БЕЗУСЛОВНО (не зависит от `skyboxTexture` вовсе) —
   * механика (`uSkyboxMap`, `#ifdef USE_WATER_REFLECTION` в
   * `WaterShaderTemplate.ts`, доставка `skyboxTexture` из
   * `RenderableFactory`) НЕ разобрана, вернуть можно одной строкой здесь.
   * Ближнее отражение атмосферы проводит WaterSkyBinding; дальний градиент
   * и фолбэк без атмосферы не читают кубмапу.
   */
  public constructor(
    model: Actor,
    skyboxTexture: CubeTexture | null = null,
    atmosphereRegistry?: AtmosphereRegistry,
    { bathymetry, ...parameters }: WaterMaterialParameters = {}
  ) {
    super({
      transparent: true,
      depthWrite: false,
      depthTest: true,
      ...parameters
    })
    this.model = model
    this.slopePath = WaterMaterial.resolveSlopePath(model)
    this.waterNormalPath = WaterMaterial.resolveWaterNormalPath(model)
    // Дочерняя атмосфера и радиус датума — разовый резолв ORM, тот же паттерн,
    // что у PlanetSurfaceMaterial (строки БД статичны, а sync зовётся каждый кадр).
    const atmosphereActorId = model.children.where('categoryId', ATMOSPHERE_CATEGORY_ID).first()?.getAttribute('id') as number | undefined
    const datumRadiusKm = model.physicalObject?.getAttribute('radius') ?? 0
    this.sunTint = new SunTintBinding(
      this,
      atmosphereRegistry,
      atmosphereActorId,
      datumRadiusKm
    )
    this.waterSky = new WaterSkyBinding(this, atmosphereRegistry, atmosphereActorId, datumRadiusKm)

    const data = terrainDataOf(model)
    const { uniforms, defines, vertexShader, fragmentShader } = new WaterShader(this.model, bathymetry?.waterLevelMeters, data)

    this.uniforms = { ...uniforms, ...observerUniforms }
    if (bathymetry) {
      const { map, waterLevelMeters } = bathymetry
      this.uniforms.uWaterHeightMap.value = createWaterHeightTexture(map)
      this.uniforms.uWaterHeightSize.value.set(map.width, map.height)
      this.uniforms.uWaterHeightDecode.value.set(
        waterLevelMeters - map.minMeters, (map.maxMeters - map.minMeters) / 65535,
        rowMeanRaw(map, 0), rowMeanRaw(map, map.height - 1)
      )
      this.setTexelSize(map.width, map.height)
    }
    this.vertexShader = vertexShader
    this.fragmentShader = fragmentShader
    this.uniforms.uSkyboxMap.value = skyboxTexture

    // Цвет света звезды (lightTint) — юниформ материала (WaterShader его не
    // несёт), резолвится один раз: тело не меняет родителя в рантайме.
    this.uniforms.uLightColor = new Uniform(new Color(1, 1, 1))
    const lightTint = resolveLightTint(model)
    ;(this.uniforms.uLightColor.value as Color).copy(lightTint.color)

    const useWaterReflection = skyboxTexture !== null && WATER_REFLECTION_ENABLED_BY_OWNER

    const caps = resolveWaterCaps(data.waterRegions, this.model.getAttribute?.('name', '?') ?? '?')
    this.waterCaps = caps
    if (caps) this.uniforms.uWaterCaps = new Uniform(caps.map(c => new Vector4(...c)))
    this.baseDefines = {
      ...(caps && { WATER_REGION_COUNT: String(caps.length) }),
      ...defines,
      ...(bathymetry && { USE_WATER_DEPTH: '1', USE_WATER_HEIGHT: '1', USE_WATER_WAVES: '1', USE_WATER_GRID: '1' }),
      ...(useWaterReflection && { USE_WATER_REFLECTION: '1' }),
      ...(lightTint.active && { USE_LIGHT_TINT: '1' })
    }
    this.defines = { ...this.baseDefines }
    this.sceneCloudReceiver = bindSceneCloudReceiver(this, 'water')
    this.uniforms.sceneCloudAmbient.value = data.terrainAmbient ?? 0.15
    this.uniforms.sceneCloudAmbientSunRef.value = data.terrainAmbientSunRef ?? 0.3
  }

  private static resolveSlopePath(model: Actor): string | undefined {
    const path = model.resources.where('resourceType', 'slope').first()?.getAttribute('path')

    return typeof path === 'string' ? path : undefined
  }

  private static resolveWaterNormalPath(model: Actor): string | undefined {
    const path = model.resources.where('resourceType', 'waterNormal').first()?.getAttribute('path')

    return typeof path === 'string' ? path : undefined
  }

  /**
   * Обновляет стриминговые текстуры и время волн. Материал с родной картой высот
   * получает глубину и шаг сетки при создании. Автономный материал читает глубину
   * из альфа-канала slope-текстуры по мере её загрузки. События стримера без
   * времени симуляции сохраняют последнюю фазу волн.
   */
  public updateMaterial(elapsed?: number): void {
    const nativeDepth = this.uniforms.uWaterHeightMap.value !== null
    const slopeMap = !nativeDepth && this.slopePath ? resourceStorage.getTexture(this.slopePath) : undefined

    this.uniforms.uSlopeMap.value = slopeMap ?? null

    // Тексель slope-карты для градиента глубины (пена): от фактического
    // размера загруженной текстуры, не от строки БД; без карты — нули.
    // uSlopeTexelMeters — vec2: экваториальный u-тексель (2πR/width) и
    // v-тексель (πR/height, широты не касается) — равнопрямоугольная сетка
    // несёт разные метры на тексель по осям (см. блок пены в шейдере).
    const image = slopeMap?.image as { width?: number; height?: number } | undefined
    if (!nativeDepth) this.setTexelSize(image?.width ?? 0, image?.height ?? 0)

    const useSlopeDepth = Boolean(slopeMap)

    // С картой высот сетка, зыбь и прибой существуют с первого кадра.
    // Доставка текстуры ряби меняет только юниформ, без новой компиляции.
    const waterNormalMap: Texture | undefined = this.waterNormalPath
      ? resourceStorage.getTexture(this.waterNormalPath)
      : undefined

    this.uniforms.uWaterNormalMap.value = waterNormalMap ?? null

    this.uniforms.uWaterMappedWaves.value = Boolean(waterNormalMap)
    const useMappedWaves = !nativeDepth && Boolean(waterNormalMap)

    // uTime — только от кадрового вызова (WaterSphere.onVisibleUpdate).
    // materialSync зовёт updateMaterial() без аргумента на событиях стримера —
    // время там неизвестно, писать 0 значило бы рвать фазу волн на кадр.
    if (elapsed !== undefined) this.uniforms.uTime.value = elapsed

    if (useSlopeDepth === this.hasSlopeDepth && useMappedWaves === this.hasMappedWaves) return

    this.hasSlopeDepth = useSlopeDepth
    this.hasMappedWaves = useMappedWaves
    this.rebuildDefines()
  }

  private rebuildDefines(): void {
    this.defines = {
      ...this.baseDefines,
      ...sceneCloudReceiverDefines(this),
      ...(this.hasSlopeDepth && { USE_WATER_DEPTH: '1' }),
      ...(this.hasMappedWaves && { USE_WATER_WAVES: '1' }),
      // Пересборка от снимка стирает и дефайн тинта — он не про карты и живёт
      // своей синхронизацией (см. syncSunTint), поэтому восстанавливается
      // здесь же по текущей записи реестра.
      // Пара USE_SUN_TINT / USE_SKY_AMBIENT неразрывна (см. SunTintBinding):
      // обе таблицы приходят одной записью реестра.
      ...(this.sunTint.active && { USE_SUN_TINT: '1', USE_SKY_AMBIENT: '1' }),
      ...(this.waterSky.active && { USE_WATER_SKY: '1' })
    }
    this.needsUpdate = true
  }

  private setTexelSize(width: number, height: number): void {
    const du = width > 0 ? 1 / width : 0
    const dv = height > 0 ? 1 / height : 0
    const halfCircumference = Math.PI * this.uniforms.uFoamRadiusMeters.value
    this.uniforms.uSlopeTexel.value.set(du, dv)
    this.uniforms.uSlopeTexelMeters.value.set(2 * halfCircumference * du, halfCircumference * dv)
  }

  /** Затмение: данные кладёт EclipseSystem каждый кадр (центры тел и звезда — в системе тела, юниты). */
  public setEclipse(data: EclipseUniformData): void {
    applyEclipseUniforms(this.uniforms, data)
  }

  /**
   * Закатный тинт воды — вызывается КАЖДЫЙ видимый кадр (WaterSphere.
   * onVisibleUpdate): узел атмосферы мог появиться или уйти после
   * конструирования материала, а на кадрах без смены записи вызов пустой
   * (сравнение по ссылке внутри SunTintBinding).
   */
  public syncSunTint(): void {
    this.sunTint.sync()
    this.waterSky.sync()
  }

  /** Угол пикселя, рад: 2·tan(fov/2)/высота буфера — вход футпринта весов октав волн; буфер 0 px не даёт ∞. */
  public setPixelAngle(fovDegrees: number, viewportHeight: number): void {
    this.uniforms.uWaterPixelAngle.value = (2 * Math.tan((fovDegrees * Math.PI) / 360)) / Math.max(viewportHeight, 1)
  }

  public resetMaterial(): void {
    this.slopePath = WaterMaterial.resolveSlopePath(this.model)
    this.waterNormalPath = WaterMaterial.resolveWaterNormalPath(this.model)
    this.uniforms.uSlopeMap.value = null
    if (!this.uniforms.uWaterHeightMap.value) this.setTexelSize(0, 0)
    this.uniforms.uWaterNormalMap.value = null
    this.hasSlopeDepth = false
    this.uniforms.uWaterMappedWaves.value = false
    this.hasMappedWaves = false
    this.defines = { ...this.baseDefines, ...sceneCloudReceiverDefines(this) }
    // Снимок конструирования тинта не знает — проводка забывает запись, чтобы
    // ближайший syncSunTint увидел смену и вернул дефайн одним рекомпилом.
    this.sunTint.reset()
    this.waterSky.reset()
    this.needsUpdate = true
  }
}

export { WaterMaterial }
