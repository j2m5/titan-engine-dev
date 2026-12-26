import { CubeTexture, Mesh, type Vector3, type WebGLRenderer } from 'three'
import { Actor } from '@/core/models/Actor'
import { TerrainPatchGroup } from '@/core/terrain/TerrainPatchGroup'
import { WATER_DETAIL_WRAP, wrapIndex, wrappedComponent } from '@/core/terrain/detailWrap'
import { constantHeightField } from '@/core/terrain/constantHeightField'
import type { HeightMapData } from '@/core/terrain/heightMapFormat'
import { WaterMaterial } from '@/core/renderables/Water/WaterMaterial'
import type { UpdateContext } from '@/core/UpdateContext'
import type { AtmosphereRegistry } from '@/core/services/AtmosphereRegistry'
import { TerrainSphere } from '@/core/renderables/TerrainSphere'
import { WaterDryLandOcclusion } from './WaterDryLandOcclusion'
import { toThreeJSUnits } from '@/core/helpers/scaling'
import { waterRegion } from '@/core/terrain/waterRegions'
import { WATER_REFLECTION_VIEW_METERS, WaterReflectionBounds } from '@/core/terrain/waterReflectionBounds'
import { createWaterGrid, gridAltitudeLimit } from './WaterGrid'

const METER = toThreeJSUnits(0.001)
const AXES = ['x', 'y', 'z'] as const

/**
 * Отрицательный порядок отдельных патчей оставляет дальний океан за
 * прозрачными телами. У местного горизонта меняется приоритет всей группы.
 * Суша непрозрачна и рисуется первой в обоих случаях.
 */
export const WATER_RENDER_ORDER = -1

/**
 * Потолок живых патчей у водного пула — свой, МЕНЬШЕ террейнового
 * MAX_LIVE_PATCHES (1024): дерево воды делится по кривизне сферы (см.
 * constantHeightField), а не по амплитуде рельефа, и упирается в
 * TERRAIN_QUADTREE_MAX_LEVEL=8 гораздо быстрее настоящего рельефа — там,
 * где террейн на изрезанной карте может уйти вглубь на многих участках сразу,
 * у воды глубина одна и та же везде (кривизна сферы не выделяет «сложных»
 * зон). Замер (юнит `WaterSphere.spec.ts`, полный цикл орбита→посадка,
 * актёр Земли/Луны из БД, реальный пул+updateObject, не голая
 * selectTerrainNodes; фикс-раунд 2 — диагональная ε, см. `constantHeightField`):
 * пик живых патчей 84 (Земля, H=1080 И H=2160 — оба упираются в
 * TERRAIN_QUADTREE_MAX_LEVEL=8, разница в экране больше не даёт разного
 * пика), 72 (Луна, H=1080, до L5) — везде патчи упираются в потолок глубины
 * раньше, чем успевают набрать сотни (в отличие от рельефа, потолок глубины
 * у воды достигается почти сразу у поверхности и дальше не растёт с
 * приближением). 256 — операционный запас (>3× пика при 84) при этом на
 * порядок меньше террейнового потолка.
 */
export const WATER_MAX_LIVE_PATCHES = 256

/**
 * Вдали видна кубосфера радиуса R + уровень. Постоянное поле делит
 * дерево по кривизне шара, юбки закрывают щели между уровнями.
 * Вблизи общим материалом рисуется единственная сетка от точки под
 * камерой до горизонта. Вершины смещаются в метрах вдоль радиуса.
 * Патчи и сетка пропускают клики к грунту под водой.
 */
class WaterSphere extends TerrainPatchGroup {
  public model: Actor
  private readonly sharedMaterial: WaterMaterial
  private readonly dryLandOcclusion = new WaterDryLandOcclusion()
  private readonly hiddenPatches = new Set<Mesh>()
  private grid?: Mesh
  private readonly waterRadiusUnits: number
  private reflectionBounds?: WaterReflectionBounds

  /**
   * `skyboxTexture` — кубмапа фона сценария (арка water-shader, Task 2),
   * см. докблок `WaterMaterial` конструктора: прокидывается насквозь до
   * материала, сама WaterSphere её не читает. `= null` по умолчанию —
   * существующие вызовы (тесты) без 4-го аргумента остаются валидны,
   * отражение просто не включается (без кубмапы гейт не ставится).
   */
  public constructor(
    model: Actor,
    waterLevelMeters: number,
    renderer: WebGLRenderer,
    skyboxTexture: CubeTexture | null = null,
    atmosphereRegistry?: AtmosphereRegistry,
    heightMap?: HeightMapData
  ) {
    const radiusKm: number = model.physicalObject!.getAttribute('radius')!
    const field = constantHeightField(radiusKm, waterLevelMeters)
    const sharedMaterial = new WaterMaterial(model, skyboxTexture, atmosphereRegistry, {
      bathymetry: heightMap && { map: heightMap, waterLevelMeters }
    })

    super(field, sharedMaterial, renderer, WATER_MAX_LIVE_PATCHES, undefined, WATER_DETAIL_WRAP)
    this.model = model
    this.sharedMaterial = sharedMaterial
    this.waterRadiusUnits = toThreeJSUnits(radiusKm + waterLevelMeters / 1000)
    if (heightMap) this.reflectionBounds = new WaterReflectionBounds(heightMap, this.waterRadiusUnits / METER, waterLevelMeters)

    this.name = this.model.getAttribute('name', '') + 'Water'
    this.userData.type = 'water'
    this.userData.clickable = false
  }

  /** Симметрично TerrainSphere.material — не адресуется ResourceObserver напрямую (WaterSphere не .renderable узла). */
  public get material(): WaterMaterial {
    return this.sharedMaterial
  }

  public override get settled(): boolean {
    return this.grid?.visible ? this.ready && !this.disposed : super.settled
  }

  protected override updatePatchTree(ctx: UpdateContext, cameraLocal: Vector3): void {
    const radius = this.waterRadiusUnits / METER
    const distance = cameraLocal.length()
    const altitude = (distance - this.waterRadiusUnits) / METER
    // В пределах одного радиуса над морем вода закрывает дальнее небо.
    // Она не пишет глубину, поэтому протуберанцы и импосторы должны быть
    // уже в кадре. Three сортирует Group раньше renderOrder самих патчей.
    this.renderOrder = altitude < radius ? 1 : 0
    const limit = gridAltitudeLimit(radius)
    const useGrid = altitude > 0 && altitude < limit && this.sharedMaterial.defines.USE_WATER_GRID !== undefined
    if (this.grid) this.grid.visible = false
    this.sharedMaterial.uniforms.uWaterTerrainMap.value =
      this.parent instanceof TerrainSphere ? this.parent.material.uniforms.diffuseMap.value : null
    this.sharedMaterial.uniforms.uWaterGrid.value.w = 0

    // Keep the last complete shell. Resume refinement while it is still
    // hidden on ascent, so an ordinary transition already has a warm LOD.
    if (!useGrid || altitude > 0.72 * limit) {
      for (const mesh of this.hiddenPatches) if (mesh.parent === this) mesh.visible = true
      this.hiddenPatches.clear()
      super.updatePatchTree(ctx, cameraLocal)
    }
    if (distance <= 0) return
    const up = cameraLocal.divideScalar(distance)
    const chord = Math.sqrt(Math.max(0, 2 * altitude / (radius + altitude)))
    // An entire hemisphere of dry valleys can be lower than the lake level.
    const outside = waterRegion(this.sharedMaterial.waterCaps, up, chord + 1e-5) < 0
    const covered = outside || (this.parent instanceof TerrainSphere &&
      this.position.lengthSq() === 0 && this.quaternion.x === 0 && this.quaternion.y === 0 &&
      this.quaternion.z === 0 && this.quaternion.w === 1 && this.scale.x === 1 && this.scale.y === 1 && this.scale.z === 1 &&
      this.dryLandOcclusion.covers(this.parent, ctx.camera, this.waterRadiusUnits))
    if (!covered && this.sharedMaterial.defines.USE_WATER_GRID !== undefined) {
      this.setWaterFrame(up, useGrid ? radius : 0, altitude)
    }
    if (!covered && !useGrid) return
    if (!this.hiddenPatches.size) {
      for (const child of this.children) {
        if (child instanceof Mesh && child.visible) {
          child.visible = false
          this.hiddenPatches.add(child)
        }
      }
    }
    if (covered) return
    if (!this.grid) {
      this.grid = new Mesh(createWaterGrid(radius), this.sharedMaterial)
      this.grid.frustumCulled = false // tangent coordinates are projected in the vertex shader
      this.configurePatchMesh(this.grid)
      this.add(this.grid)
    }
    this.grid.visible = true
    this.grid.position.copy(up).multiplyScalar(this.waterRadiusUnits)
    const u = this.sharedMaterial.uniforms
    // Subtract whole wrap periods in double precision before upload. Detail
    // stays fixed to the planet while the sampling grid follows the observer.
    const origin = u.uWaterGridOrigin.value as Vector3
    origin.copy(this.grid.position)
    for (const axis of AXES) {
      const period = WATER_DETAIL_WRAP.w1
      origin[axis] = wrappedComponent(origin[axis], wrapIndex(origin[axis], period), period) / METER
    }
  }

  /** Both meshes trace reflected shores in this camera-relative frame. */
  private setWaterFrame(up: Vector3, gridRadius: number, altitude: number): void {
    const u = this.sharedMaterial.uniforms
    u.uWaterGrid.value.set(up.x, up.y, up.z, gridRadius)
    // At a pole atan2(0, -0) can pick the meridian opposite our east vector.
    // Use the tangent frame itself to anchor the DEM, including that fallback.
    const east = u.uWaterGridEast.value as Vector3
    east.set(up.z, 0, -up.x)
    if (east.lengthSq() < 1e-20) east.set(0, 0, 1)
    else east.normalize()
    const size = u.uWaterHeightSize.value
    const longitude = Math.atan2(east.x, east.z) / (Math.PI * 2)
    const col = (longitude - Math.floor(longitude)) * size.x - 0.5
    const row = (0.5 - Math.atan2(up.y, Math.hypot(up.x, up.z)) / Math.PI) * size.y - 0.5
    u.uWaterGridCell.value.set(Math.floor(col), Math.floor(row), col - Math.floor(col), row - Math.floor(row))
    if (this.reflectionBounds && altitude >= 0 && altitude <= WATER_REFLECTION_VIEW_METERS) {
      u.uWaterReflectionCeiling.value = this.reflectionBounds.ceiling(up, col, row)
    } else {
      u.uWaterReflectionCeiling.value = 1e30
    }
  }

  public get sceneCloudReceiver() {
    return this.sharedMaterial.sceneCloudReceiver
  }

  public override dispose(): void {
    if (this.grid) {
      this.remove(this.grid)
      this.grid.geometry.dispose()
      this.grid = undefined
    }
    this.hiddenPatches.clear()
    this.reflectionBounds = undefined
    super.dispose()
  }

  protected configurePatchMesh(mesh: Mesh): void {
    mesh.renderOrder = WATER_RENDER_ORDER
    mesh.userData.clickable = false
  }

  /**
   * Освежает гейт USE_WATER_DEPTH/USE_WATER_WAVES материала каждый раз, когда
   * дерево реально просыпается (см. TerrainPatchGroup.onVisibleUpdate) —
   * slope/waterNormal текстуры актора стримятся асинхронно (ResourceObserver
   * их не видит здесь, см. докблок класса и WaterMaterial.updateMaterial),
   * поэтому на момент конструктора их почти наверняка ещё нет. Дешёвый
   * lookup по хранилищу (см. WaterMaterial) — перекомпиляция шейдера
   * случается только на фактической смене гейта, не на каждом кадре.
   *
   * `ctx.elapsed` — единственный источник uTime волн (фикс-раунд 1, №3):
   * секунды с запуска часов рендера, тот же `UpdateContext`, что и весь
   * остальной движок (не `performance.now()` напрямую — её докблок прямо
   * запрещает материалам брать время в обход контекста).
   *
   * Закатный тинт синхронизируется здесь же (тот же хук, что у палубы в
   * TerrainSphere.onVisibleUpdate): узел атмосферы мог появиться или уйти
   * после конструирования материала, вызов на кадрах без смены записи пустой.
   */
  protected onVisibleUpdate(ctx: UpdateContext): void {
    this.sharedMaterial.updateMaterial(ctx.elapsed)
    this.sharedMaterial.syncSunTint()
    // высота буфера, не CSS: футпринт считается в пикселях рендера
    this.sharedMaterial.setPixelAngle(ctx.camera.fov, this.renderer.domElement.height)
  }
}

export { WaterSphere }
