import { CubeTexture, Mesh, type PerspectiveCamera, type WebGLRenderer } from 'three'
import { Actor } from '@/core/models/Actor'
import { TerrainPatchGroup } from '@/core/terrain/TerrainPatchGroup'
import { WATER_DETAIL_WRAP } from '@/core/terrain/detailWrap'
import { constantHeightField } from '@/core/terrain/constantHeightField'
import type { HeightMapData } from '@/core/terrain/heightMapFormat'
import { WaterMaterial } from '@/core/renderables/Water/WaterMaterial'
import type { UpdateContext } from '@/core/UpdateContext'
import type { AtmosphereRegistry } from '@/core/services/AtmosphereRegistry'
import { TerrainSphere } from '@/core/renderables/TerrainSphere'
import { WaterDryLandOcclusion } from './WaterDryLandOcclusion'
import { toThreeJSUnits } from '@/core/helpers/scaling'

/**
 * Вода прозрачна и живёт в прозрачной очереди; отрицательный renderOrder
 * держит её раньше прочих прозрачных тел. Суша (TerrainSphere) непрозрачна и
 * рисуется раньше воды в любом случае — opaque/transparent разделение three.js
 * само разводит очереди.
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
 * Водная оболочка — кубосфера БЕЗ смещения (константное поле «уровень»),
 * радиуса R+уровень (уровень может быть отрицательным — например, Явин IV
 * −667.2 м, см. измерение Task 2). Квадродерево/пул/юбки — TerrainPatchGroup,
 * общая база с TerrainSphere (см. её докблок про инвариант «без дыр» и
 * владение пулом); здесь только то, что отличает воду: свой материал
 * (WaterMaterial — цвет/Френель/мелководье, см. её докблок), renderOrder до
 * атмосферы (см. WATER_RENDER_ORDER), свой
 * (меньший) потолок пула (см. WATER_MAX_LIVE_PATCHES), патчи некликабельны
 * (вода не должна перехватывать выбор актора у рельефа под ней —
 * resolveCrosshairAnchor и клик-рейкаст собирают кандидатов по
 * userData.clickable===true, патч воды в эту выборку не попадает вовсе,
 * клик проходит сквозь него к рельефу).
 *
 * Дерево у константного поля делится ПО КРИВИЗНЕ СФЕРЫ, не по амплитуде
 * рельефа (которой у воды нет): `constantHeightField` возвращает провис
 * хорды ДИАГОНАЛИ мешевой ячейки уровня (не осевого шага — см. её докблок,
 * фикс-раунд 2) вместо честного p99 размаха высот — числитель SSE ненулевой
 * и убывает с глубиной уровня, отбор самотерминируется в фактической
 * SSE-метрике selectTerrainNodes БЕЗ отдельной ручки (крупное тело делит
 * глубже, мелкое — мельче, из космоса везде 24 листа — SSE MIN_LEVEL уже
 * ниже порога). До фикс-раунда 1 ε константного поля был тождественно 0 —
 * SSE не пробивал порог НИКОГДА, дерево оставалось на MIN_LEVEL везде:
 * посадка на воду видела гранёную поверхность в сотни метров провиса вместо
 * аналитического пола коллизии. Фикс-раунд 1 брал только осевой шаг ячейки,
 * что занижало провис вдвое против фактического худшего ребра (диагонали,
 * по которой триангулируется квад) — фикс-раунд 2 это закрыл.
 *
 * Юбки при этом не лишние: щели уровней у кубосферы дают сами стыки граней
 * куба даже на одном уровне (тесселяция соседних патчей не обязана совпадать
 * через угол грани), плюс теперь и реальные split/merge переходы между
 * уровнями (см. выше) — юбка закрывает и то, и другое как обычно.
 */
class WaterSphere extends TerrainPatchGroup {
  public model: Actor
  private readonly sharedMaterial: WaterMaterial
  private readonly dryLandOcclusion = new WaterDryLandOcclusion()
  private readonly dryHidden = new Set<Mesh>()
  private readonly waterRadiusUnits: number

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

    this.name = this.model.getAttribute('name', '') + 'Water'
    this.userData.type = 'water'
    this.userData.clickable = false
  }

  /** Симметрично TerrainSphere.material — не адресуется ResourceObserver напрямую (WaterSphere не .renderable узла). */
  public get material(): WaterMaterial {
    return this.sharedMaterial
  }

  public override updateView(camera: PerspectiveCamera): void {
    // Restore only the patches this optimisation hid. The normal LOD update
    // then performs its swaps/morphs before the next independent certificate.
    for (const mesh of this.dryHidden) if (mesh.parent === this) mesh.visible = true
    this.dryHidden.clear()
    super.updateView(camera)
    if (!(this.parent instanceof TerrainSphere) || !this.visible ||
      this.position.lengthSq() !== 0 || this.quaternion.x !== 0 || this.quaternion.y !== 0 ||
      this.quaternion.z !== 0 || this.quaternion.w !== 1 || this.scale.x !== 1 || this.scale.y !== 1 || this.scale.z !== 1 ||
      !this.dryLandOcclusion.covers(this.parent, camera, this.waterRadiusUnits)) return
    for (const child of this.children) {
      if (child instanceof Mesh && child.visible) {
        child.visible = false
        this.dryHidden.add(child)
      }
    }
  }

  public get sceneCloudReceiver() {
    return this.sharedMaterial.sceneCloudReceiver
  }

  public override dispose(): void {
    this.dryHidden.clear()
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
