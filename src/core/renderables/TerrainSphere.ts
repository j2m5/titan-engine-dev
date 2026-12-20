import { MathUtils, type WebGLRenderer, Vector3 } from 'three'
import { Actor } from '@/core/models/Actor'
import { TerrainMaterial } from '@/core/materials/TerrainMaterial'
import { TerrainHeightField } from '@/core/terrain/TerrainHeightField'
import { TerrainPatchGroup } from '@/core/terrain/TerrainPatchGroup'
import type { TerrainPatchBuilder } from '@/core/terrain/terrainPatchBuilder'
import { readWaterLevelMeters } from '@/core/terrain/waterLevel'
import { detailWrapFor } from '@/core/terrain/detailWrap'
import { readRenderingData } from '@/core/helpers/renderingData'
import type { AtmosphereRegistry } from '@/core/services/AtmosphereRegistry'
import type { ProceduralSurfaceGenerator } from '@/core/services/ProceduralSurfaceGenerator'
import type { IPlanetRenderingObject } from '@/core/models/types'
import type { UpdateContext } from '@/core/UpdateContext'
import { requestTerrainShadowMap } from '@/core/terrain/terrainShadowMap'
import { NearShadowTile } from '@/core/terrain/NearShadowTile'
import { nearEdgeWeight } from '@/core/terrain/terrainNearShadowMath'
import { config } from '@/core/framework/config'
import { TerrainBoulders } from '@/core/terrain/TerrainBoulders'
import { resolveBoulderDensity } from '@/core/terrain/boulderScatter'
import { terrainDataOf } from '@/core/terrain/terrainClassPresets'

const NEAR_SHADOW_FADE_SECONDS = 0.35

/**
 * Fail-fast на разрыв DI-цепочки (стиль сообщения — как `requireRenderingData`):
 * тело с `data.proceduralSurface` обязано получить `ProceduralSurfaceGenerator`,
 * иначе `diffuseKey()` материала молча отдаёт `procedural://`-ключ, под
 * который никто не зарегистрировал текстуру, и `getTextureOrMake` тихо
 * садится на плейсхолдер — тело было бы неверным без единого сигнала.
 * Тело БЕЗ `proceduralSurface` генератора не требует — легаси-тесты и тела
 * без процедурной поверхности строят `TerrainSphere` без него, это норма.
 *
 * Вынесена отдельно от конструктора — чистая функция от модели и (опционально)
 * генератора, тестируется без тяжёлой постройки `TerrainSphere`
 * (`TerrainHeightField`/`WebGLRenderer`/квадродерево патчей).
 */
export function assertProceduralWiring(model: Actor, generator: ProceduralSurfaceGenerator | undefined): void {
  if (generator || !readRenderingData<IPlanetRenderingObject>(model)?.proceduralSurface) return

  throw new Error(
    `[TerrainSphere] У тела "${model.getAttribute('name', '?')}" задан data.proceduralSurface, но ` +
      'ProceduralSurfaceGenerator не передан — проверь проводку Tokens.ProceduralSurfaceGenerator'
  )
}

/**
 * Рельеф тела кубосферой из патчей ПЕРЕМЕННОЙ глубины — квадродерево/пул/юбки
 * общие с WaterSphere, вынесены в TerrainPatchGroup (см. её докблок); эта
 * специализация добавляет то, что относится к рельефу конкретно: TerrainMaterial
 * из Actor и контракт снапшота/ResourceObserver (model/type/clickable на
 * группе, .material — TerrainMaterial, единственный на все патчи).
 *
 * Уровень воды (Task 5, water-foundation) читается здесь же и передаётся
 * TerrainPatchGroup только как гейт SSE-потолка подводных патчей —
 * WaterSphere сама висит отдельной оболочкой (RenderableFactory), эта ручка
 * её не строит, только ограничивает глубину дерева РЕЛЬЕФА под водой.
 */
class TerrainSphere extends TerrainPatchGroup {
  public model: Actor
  private readonly sharedMaterial: TerrainMaterial

  // World-space scratch positions used by surface lighting and detail updates.
  private readonly surfaceCameraWorldScratch = new Vector3()
  private readonly selfWorldScratch = new Vector3()
  private readonly cameraLocalScratch = new Vector3()

  /** Плитка ближней тени у камеры: владеет текстурой, материал только читает. */
  private readonly nearTile: NearShadowTile
  private nearCoverage = 1
  private readonly boulders: TerrainBoulders | null

  public constructor(
    model: Actor,
    field: TerrainHeightField,
    renderer: WebGLRenderer,
    atmosphereRegistry?: AtmosphereRegistry,
    proceduralSurfaceGenerator?: ProceduralSurfaceGenerator,
    // инъекция часов бюджета построек (тест) — прокидка до TerrainPatchGroup.nowMs
    nowMs?: () => number,
    // строитель патчей: дефолт синхронный, воркерный приходит от RenderableFactory
    builder?: TerrainPatchBuilder
  ) {
    assertProceduralWiring(model, proceduralSurfaceGenerator)
    const density = resolveBoulderDensity(terrainDataOf(model).boulderDensity)

    // Диффуз процедурного тела обязан лежать в resourceStorage ДО постройки
    // материала: диффуз в юниформ сажает updateMaterial (см. diffuseKey в
    // PlanetSurfaceMaterial) — без этого шага тело схлопывается на плейсхолдер.
    // Тела без ручки — no-op здесь и в самом ensureDiffuse (гейт по
    // data.proceduralSurface совпадает).
    if (proceduralSurfaceGenerator && readRenderingData<IPlanetRenderingObject>(model)?.proceduralSurface) {
      proceduralSurfaceGenerator.ensureDiffuse(model)
    }

    const sharedMaterial = new TerrainMaterial(model, atmosphereRegistry)
    // Ограничение LOD дна во всём мире безопасно только для глобального океана.
    const waterLevelMeters = field.midbandParams.waterCaps ? undefined : readWaterLevelMeters(model)
    const detailWrap = detailWrapFor(readRenderingData<IPlanetRenderingObject>(model))
    super(field, sharedMaterial, renderer, undefined, waterLevelMeters, detailWrap, nowMs, builder, true)
    this.model = model
    this.sharedMaterial = sharedMaterial
    // карта тени строится у строителя (воркер держит копию карты); до прихода
    // материал держит заглушку — ровную сферу на датуме
    requestTerrainShadowMap(field, this.builder)
    this.nearTile = new NearShadowTile(
      field,
      this.builder,
      config('terrain.nearShadow'),
      renderer.extensions.has('OES_texture_float_linear')
    )
    this.boulders = density > 0 ? new TerrainBoulders(this, model, field, sharedMaterial, density, renderer) : null

    this.name = this.model.getAttribute('name', '') + 'Planet'
    this.userData.type = 'planet'
    this.userData.clickable = true
  }

  /** Контракт ResourceObserver: у renderable один материал на все патчи. */
  public get sceneCloudReceiver() {
    return this.sharedMaterial.sceneCloudReceiver
  }

  public get material(): TerrainMaterial {
    return this.sharedMaterial
  }

  /**
   * Высотный fade облаков (приёмочная волна 4, №3) — каждый активный кадр
   * (тот же паттерн, что WaterSphere.onVisibleUpdate/uTime): дистанция
   * камера-тело меняется с каждым кадром, а формула/резолв толщины
   * атмосферы живут в PlanetSurfaceMaterial (см. её докблок) — здесь только мировые
   * позиции, дешёвые и без аллокаций (скретчи выше).
   *
   * Тинт солнца синхронизируется здесь же: узел атмосферы мог появиться или
   * уйти после конструирования материала, а сам вызов на кадрах без смены
   * записи пустой (сравнение по ссылке внутри).
   */
  protected onVisibleUpdate(ctx: UpdateContext): void {
    ctx.camera.getWorldPosition(this.surfaceCameraWorldScratch)
    this.getWorldPosition(this.selfWorldScratch)
    this.sharedMaterial.syncFigure(this.scale, this.selfWorldScratch.distanceTo(this.surfaceCameraWorldScratch))
    this.sharedMaterial.syncSunTint()
    this.sharedMaterial.syncTerrainShadow(this.selfWorldScratch)
    this.syncNearTile(ctx.delta)
  }

  /** Скрытое тело плитку не держит: текстура освобождена, ответ в полёте устареет. */
  protected override onHiddenUpdate(): void {
    this.releaseNearTile()
    this.boulders?.hide()
  }

  protected override onSurfaceUpdated(ctx: UpdateContext, cameraLocal: Vector3): void {
    this.boulders?.update(this.surfacePatches, cameraLocal, ctx.elapsed, ctx.camera)
  }

  public override dispose(): void {
    if (this.disposed) return
    this.boulders?.dispose()
    this.nearTile.dispose()
    this.sharedMaterial.setNearTile(null)
    super.dispose()
  }

  private releaseNearTile(): void {
    this.nearTile.release()
    this.nearCoverage = 0
    this.sharedMaterial.setNearTile(null)
  }

  /** Камера в системе тела (тело вращается); matrixWorld свеж — getWorldPosition выше его обновил. */
  private syncNearTile(delta: number): void {
    // без воркера слой выключен: синхронный бейк 512² фризит главный поток
    if (!this.sharedMaterial.nearShadowActive || !this.builder.offThread) {
      this.releaseNearTile()

      return
    }
    const cameraLocal = this.worldToLocal(this.cameraLocalScratch.copy(this.surfaceCameraWorldScratch))
    const tile = this.nearTile.update(cameraLocal)
    if (!tile) {
      this.nearCoverage = 0
      this.sharedMaterial.setNearTile(null)
      return
    }

    // A fast descent can outrun the worker by several tile widths. Fade back
    // in only after losing coverage. Overlapping swaps keep their full weight.
    const edge = nearEdgeWeight(tile.cameraXY[0], tile.cameraXY[1], 0.5 * tile.texels * tile.texelMeters)
    const step = MathUtils.clamp(delta, 0, 1 / 30) / NEAR_SHADOW_FADE_SECONDS
    this.nearCoverage = Math.min(edge, this.nearCoverage + step)
    this.sharedMaterial.setNearTile(tile, MathUtils.smoothstep(this.nearCoverage, 0, 1))
  }
}

export { TerrainSphere }
