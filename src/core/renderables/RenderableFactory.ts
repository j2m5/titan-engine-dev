import { CloudRegistry, type CloudBodyEntry } from '@/core/services/CloudRegistry'
import { resolveSceneClouds } from '@/core/clouds/resolveSceneClouds'
import type { SceneCloudReceiver } from '@/core/clouds/receivers/SceneCloudReceiver'
import { resolveLightTint } from '@/core/helpers/lightSource'
import { LOD, Object3D, WebGLRenderer } from 'three'
import { ViewLod } from '@/core/renderables/utils/ViewLod'
import { disposeSceneTree } from '@/core/lifecycle/disposeSceneTree'
import { Actor } from '@/core/models/Actor'
import { AllowedCategories } from '@/core/models/types'
import { Barycenter } from '@/core/renderables/Barycenter'
import { Galaxy } from '@/core/renderables/Galaxy'
import { BlackHole } from '@/core/renderables/BlackHole'
import { BlackHoleImpostor } from '@/core/renderables/BlackHole/BlackHoleImpostor'
import { StaticNode } from '@/core/renderables/utils/StaticNode'
import { DynamicNode } from '@/core/renderables/utils/DynamicNode'
import { Star } from '@/core/renderables/Star'
import { StarOuterLayer } from '@/core/renderables/utils/StarOuterLayer'
import { FakeStar } from '@/core/renderables/utils/FakeStar'
import { StarLod } from '@/core/renderables/utils/StarLod'
import { ApparentSizeLod } from '@/core/renderables/utils/ApparentSizeLod'
import { Planet } from '@/core/renderables/Planet'
import { TerrainSphere, assertProceduralWiring } from '@/core/renderables/TerrainSphere'
import { WaterSphere } from '@/core/renderables/Water/WaterSphere'
import { FakePlanet } from '@/core/renderables/utils/FakePlanet'
import { heightFieldStorage } from '@/core/services/HeightFieldStorage'
import { terrainHeightFieldFor } from '@/core/terrain/TerrainHeightField'
import { midbandParamsOf } from '@/core/terrain/midbandParams'
import { heightPathOf } from '@/core/terrain/heightPath'
import { BrunetonAtmosphere } from '@/core/renderables/Atmosphere/BrunetonAtmosphere'
import { Exosphere } from '@/core/renderables/Atmosphere/Exosphere'
import { resolveExosphere } from '@/core/renderables/Atmosphere/exosphereProfiles'
import { Ring } from '@/core/renderables/Ring'
import { AsteroidRingSystem } from '@/core/renderables/DetailedRingStreamingSystem'
import { shapeModelStorage } from '@/core/renderables/DetailedRingStreamingSystem/archetypes/ShapeModelStorage'
import { config } from '@/core/framework/config'
import { toThreeJSUnits } from '@/core/helpers/scaling'
import { readRenderingData, requireRenderingData } from '@/core/helpers/renderingData'
import { readWaterLevelMeters } from '@/core/terrain/waterLevel'
import {
  BROWN_DWARF_IMPOSTOR_PIXELS,
  GIANT_STAR_IMPOSTOR_PIXELS,
  WHITE_DWARF_IMPOSTOR_PIXELS
} from '@/core/helpers/apparentSize'
import { Nebula } from '@/core/renderables/Nebula'
import { NebulaBakeQueue } from '@/core/renderables/Nebula/volume/NebulaBakeQueue'
import { nebulaParamsFromData } from '@/core/renderables/Nebula/NebulaRenderingData'
import { AsteroidBelt } from '@/core/renderables/AsteroidBelt'
import { PlacedNode } from '@/core/renderables/utils/PlacedNode'
import { BrownDwarf } from '@/core/renderables/BrownDwarf'
import { BrownDwarfImpostor } from '@/core/renderables/BrownDwarf/BrownDwarfImpostor'
import { WhiteDwarf } from '@/core/renderables/WhiteDwarf/WhiteDwarf'
import { WhiteDwarfImpostor } from '@/core/renderables/WhiteDwarf/WhiteDwarfImpostor'
import { Comet } from '@/core/renderables/Comet/Comet'
import { PulsarBeams } from '@/core/renderables/Pulsar/PulsarBeams'
import { OrientationModel } from '@/core/libs/OrientationModel'
import { GiantStar, GiantStarImpostor, GiantStarShell } from '@/core/renderables/GiantStar'
import { INebulaRenderingObject, IPlanetRenderingObject, IRingRenderingObject } from '@/core/models/types'
import { ResourceObserver } from '@/core/services/ResourceObserver'
import { AtmosphereRegistry } from '@/core/services/AtmosphereRegistry'
import type { ProceduralSurfaceGenerator } from '@/core/services/ProceduralSurfaceGenerator'
import { DepthVolumeRegistry } from '@/core/services/DepthVolumeRegistry'
import type { LensRegistry } from '@/core/services/LensRegistry'
import { RenderableObject3D } from '@/core/renderables/types'
import { syncRenderableMaterials } from '@/core/materials/materialSync'
import { EclipseSystem } from '@/core/eclipse/EclipseSystem'
import { SyncTerrainPatchBuilder, type TerrainPatchBuilder } from '@/core/terrain/terrainPatchBuilder'

import type { AsteroidImpostorLibrary } from '@/core/renderables/DetailedRingStreamingSystem/impostors/AsteroidImpostorLibrary'

class RenderableFactory {
  /** Затмения: тела регистрируются в createPlanet, раздача — SceneManager.update */
  public readonly eclipses: EclipseSystem

  public constructor(
    private readonly renderer: WebGLRenderer,
    private readonly resourceObserver: ResourceObserver,
    private readonly atmosphereRegistry: AtmosphereRegistry,
    private readonly depthVolumeRegistry: DepthVolumeRegistry,
    // Опционален: тестовые сборки фабрики без процедурных тел его не заводят
    // (см. TerrainSphere — тот же гейт по data.proceduralSurface, no-op без него).
    private readonly proceduralSurfaceGenerator?: ProceduralSurfaceGenerator,
    /** Строитель патчей рельефа: дефолт синхронный (постройка внутри запроса), воркерный — от контейнера. */
    private readonly terrainPatchBuilder: TerrainPatchBuilder = new SyncTerrainPatchBuilder(),
    /**
     * Пересбор снимка наблюдения после свапа ВНЕ тика гейта (свап по
     * готовности начального набора). Свапы внутри тика пересобирает сам
     * HeightFieldGate по возврату true — здесь возврата нет, звать некому.
     */
    private readonly refreshObservation: () => void = () => {},
    /** Реестр гравитационных линз для экранного прохода дальнего поля; без него дыра лензирует только внутри меша */
    private readonly lensRegistry: LensRegistry | null = null,
    private readonly asteroidImpostors: AsteroidImpostorLibrary | null = null,
    public readonly cloudRegistry: CloudRegistry = new CloudRegistry(),
    private readonly nebulaBakes = new NebulaBakeQueue()
  ) {
    this.eclipses = new EclipseSystem(this.atmosphereRegistry)
  }

  /** Узлы, чей рельеф построен не до конца: легаси-сфера на экране, свап ждёт готовности. */
  private readonly pendingUpgrades = new Map<DynamicNode, TerrainSphere>()
  private readonly cloudBodies = new Map<DynamicNode, { entry: CloudBodyEntry; signature: string }>()
  private bindCloudReceivers(node: DynamicNode): void {
    const releases: Array<() => void> = []
    node.renderable?.traverse((object) => {
      const receiver = (object as Object3D & { sceneCloudReceiver?: SceneCloudReceiver }).sceneCloudReceiver
      if (receiver) releases.push(this.cloudRegistry.bindReceiver(node.model.getAttribute('id')!, receiver))
    })
    node.setCloudReceivers(releases)
  }
  public syncCloudRegistrations(): void {
    for (const [node, record] of this.cloudBodies) {
      const data = readRenderingData<IPlanetRenderingObject>(node.model)
      const paths = new Map<number, string>()
      for (const resource of node.model.resources)
        paths.set(resource.getAttribute('id')!, resource.getAttribute('path')!)
      const descriptor = resolveSceneClouds(node.model.getAttribute('id')!, data?.clouds, new Set(paths.keys()))
      const signature = JSON.stringify([descriptor, [...paths]])
      record.entry.lightColor.copy(resolveLightTint(node.model).color)
      record.entry.lambert = data?.terrainLambert ?? 1
      if (signature === record.signature) continue
      record.entry.descriptor = descriptor
      record.signature = signature
      if (JSON.stringify([...record.entry.resourcePaths]) !== JSON.stringify([...paths])) {
        node.clearCloudReceivers()
        record.entry = { ...record.entry, resourcePaths: paths }
        const release = this.cloudRegistry.register(record.entry)
        node.setCloudRegistration(() => {
          release()
          this.cloudBodies.delete(node)
        })
        this.cloudBodies.set(node, record)
        this.bindCloudReceivers(node)
      }
    }
  }

  public make(actor: Actor): Object3D {
    switch (actor.getAttribute('categoryId', -1)) {
      case AllowedCategories.barycenter:
        return this.createBarycenter(actor)
      case AllowedCategories.galaxy:
        return new Galaxy(actor)
      case AllowedCategories.blackHole:
        return this.createBlackHole(actor)
      case AllowedCategories.star:
        return this.createStar(actor)
      case AllowedCategories.planet:
        return this.createPlanet(actor)
      case AllowedCategories.atmosphere:
        return this.createAtmosphere(actor)
      case AllowedCategories.ring:
        return this.createRing(actor)
      case AllowedCategories.nebula:
        return this.createNebula(actor)
      case AllowedCategories.brownDwarf:
        return this.createBrownDwarf(actor)
      case AllowedCategories.whiteDwarf:
        return this.createWhiteDwarf(actor)
      case AllowedCategories.giantStar:
        return this.createGiantStar(actor)
      case AllowedCategories.asteroidBelt:
        return this.createAsteroidBelt(actor)
      case AllowedCategories.comet:
        return this.createComet(actor)
      case AllowedCategories.pulsar:
        return this.createPulsar(actor)
      default:
        throw new Error("Couldn't resolve actor")
    }
  }

  private createBarycenter(actor: Actor): Object3D {
    return new Barycenter(actor)
  }

  private createBlackHole(actor: Actor): Object3D {
    const node = new DynamicNode(actor)
    const lodl1 = new BlackHole(actor, this.resourceObserver, this.lensRegistry)
    const lodl2 = new BlackHoleImpostor(actor, lodl1.parameters, this.renderer)
    const lod = new ApparentSizeLod(lodl1.parameters.simulationRadius, this.renderer, config('blackHole.lodPixels'))

    node.name = actor.getAttribute('name', '')
    node.renderable = lodl1

    lod.name = actor.getAttribute('name', '') + 'LOD'

    // Стартовое значение: дальше ApparentSizeLod пересчитывает дистанцию каждый
    // кадр — порог задан в пикселях и обязан переживать ресайз и смену fov
    lod.addLevel(lodl1)
    lod.addLevel(lodl2, lod.switchDistance(config('camera.fov')), config('blackHole.lodHysteresis'))

    node.add(lod)

    return node
  }

  private createStar(actor: Actor): Object3D {
    const node = new DynamicNode(actor)
    const lod = new StarLod(actor.physicalObject!.getAttribute('radius')!, this.renderer)
    // Один объект усиления на оба уровня: стык LOD по яркости сведён
    const lodl1 = new Star(actor, lod.glowGain)
    const lodl2 = new FakeStar(actor, this.renderer, lod.glowGain)
    const starOuterLayer = new StarOuterLayer(actor, this.renderer)

    lodl1.add(starOuterLayer)

    node.name = actor.getAttribute('name', '')
    node.renderable = lodl1

    lod.name = actor.getAttribute('name', '') + 'LOD'

    // Стартовое значение: дальше StarLod пересчитывает дистанцию каждый кадр,
    // потому что билборд меряет свой размер живой высотой вьюпорта
    lod.addLevel(lodl1)
    // Гистерезис против мигания на границе: обратное переключение на
    // d·(1−h), диск возвращается на ~12.6px вместо 12 (см. config/star.ts)
    lod.addLevel(lodl2, lod.switchDistance(config('camera.fov')), config('star.lodHysteresis'))

    node.add(lod)

    return node
  }

  private createBrownDwarf(actor: Actor): Object3D {
    const node = new DynamicNode(actor)
    const lod = new ApparentSizeLod(
      actor.physicalObject!.getAttribute('radius')!,
      this.renderer,
      BROWN_DWARF_IMPOSTOR_PIXELS
    )
    const body = new BrownDwarf(actor)
    const impostor = new BrownDwarfImpostor(body, this.renderer)

    node.name = actor.getAttribute('name', '')
    node.renderable = body

    lod.name = actor.getAttribute('name', '') + 'LOD'
    lod.addLevel(body)
    lod.addLevel(impostor, lod.switchDistance(config('camera.fov')), config('brownDwarf.lodHysteresis'))

    node.add(lod)

    return node
  }

  private createWhiteDwarf(actor: Actor): Object3D {
    const node = new DynamicNode(actor)
    const lod = new ApparentSizeLod(
      actor.physicalObject!.getAttribute('radius')!,
      this.renderer,
      WHITE_DWARF_IMPOSTOR_PIXELS
    )
    const body = new WhiteDwarf(actor)
    const impostor = new WhiteDwarfImpostor(body, this.renderer)

    node.name = actor.getAttribute('name', '')
    node.renderable = body

    lod.name = actor.getAttribute('name', '') + 'LOD'
    lod.addLevel(body)
    lod.addLevel(impostor, lod.switchDistance(config('camera.fov')), config('whiteDwarf.lodHysteresis'))

    node.add(lod)

    return node
  }

  /** Диск и лучи пульсара находятся в одной экваториальной системе координат. */
  private createComet(actor: Actor): Object3D {
    const node = new DynamicNode(actor)
    node.renderable = new Comet(actor, this.depthVolumeRegistry)
    node.add(node.renderable)
    return node
  }

  private createPulsar(actor: Actor): Object3D {
    const node = new DynamicNode(actor)
    const lod = new ApparentSizeLod(
      actor.physicalObject!.getAttribute('radius')!,
      this.renderer,
      WHITE_DWARF_IMPOSTOR_PIXELS
    )
    const body = new WhiteDwarf(actor)
    const impostor = new WhiteDwarfImpostor(body, this.renderer)

    node.name = actor.getAttribute('name', '')
    node.renderable = body

    lod.name = actor.getAttribute('name', '') + 'LOD'
    lod.addLevel(body)
    lod.addLevel(impostor, lod.switchDistance(config('camera.fov')), config('pulsar.lodHysteresis'))
    node.add(lod)

    body.quaternion.copy(new OrientationModel(actor).getPoleQuaternion())
    const params = body.pulsar
    if (params && params.beamIntensity > 0) {
      const beams = new PulsarBeams(params, this.depthVolumeRegistry)
      beams.name = actor.getAttribute('name', '') + 'Beams'
      beams.quaternion.copy(body.quaternion)
      node.add(beams)
    }

    return node
  }

  private createGiantStar(actor: Actor): Object3D {
    const node = new DynamicNode(actor)
    const lod = new ApparentSizeLod(
      actor.physicalObject!.getAttribute('radius')!,
      this.renderer,
      GIANT_STAR_IMPOSTOR_PIXELS
    )
    const body = new GiantStar(actor)
    const shell = new GiantStarShell(body)
    const impostor = new GiantStarImpostor(body, shell, this.renderer)

    // Оболочка — дочь тела: переключается LOD'ом вместе с ним. Протуберанцев
    // (StarOuterLayer) нет намеренно — гиганту они не свойственны
    body.add(shell)

    node.name = actor.getAttribute('name', '')
    node.renderable = body

    lod.name = actor.getAttribute('name', '') + 'LOD'
    lod.addLevel(body)
    lod.addLevel(impostor, lod.switchDistance(config('camera.fov')), config('giantStar.lodHysteresis'))

    node.add(lod)

    return node
  }

  /**
   * Нулевой уровень LOD планеты: рельеф, если карта высот уже в реестре,
   * иначе легаси-сфера. Общий для createPlanet и апгрейда/даунгрейда —
   * иначе связка «рельеф + водная оболочка» существовала бы в двух копиях
   * и разъехалась бы на первой же правке.
   */
  private buildPlanetSurface(actor: Actor): RenderableObject3D {
    const heightPath: string | undefined = heightPathOf(actor)
    const heightMap = heightPath ? heightFieldStorage.get(heightPath) : undefined

    if (!heightMap) {
      // легаси-сфера живёт до прихода карты высот (и навсегда, если карта не пришла):
      // процедурный диффуз нужен ей так же, как TerrainSphere
      assertProceduralWiring(actor, this.proceduralSurfaceGenerator)
      if (this.proceduralSurfaceGenerator && readRenderingData<IPlanetRenderingObject>(actor)?.proceduralSurface) {
        this.proceduralSurfaceGenerator.ensureDiffuse(actor)
      }

      return new Planet(actor, this.atmosphereRegistry)
    }

    const terrain = new TerrainSphere(
      actor,
      // одна функция чтения параметров полосы с CameraCollision — иначе
      // кеш terrainHeightFieldFor разойдётся на два поля одной карты и
      // мешер с коллизией разъедутся (урок архива этапа 5)
      terrainHeightFieldFor(heightMap, actor.physicalObject!.getAttribute('radius')!, midbandParamsOf(actor)),
      this.renderer,
      this.atmosphereRegistry,
      this.proceduralSurfaceGenerator,
      undefined,
      this.terrainPatchBuilder
    )

    // Гейт водной оболочки: обе ручки разом — карта высот (без неё нет
    // рельефа, отделять воду не от чего) И waterLevelMeters в data. Вода
    // висит на TerrainSphere ребёнком, не отдельным уровнем LOD: делит с ней
    // видимость (LOD прячет и рельеф, и воду одним переключением), см.
    // докблок WaterSphere. Предикат валидности ручки — readWaterLevelMeters,
    // единый на все места чтения, включая коллизию и SSE-отбор.
    const waterLevelMeters = readWaterLevelMeters(actor)

    // Кубмапа фона (арка water-shader, Task 2) — та же текстура, что рисует
    // SkyboxBackground/BlackHole, ЖЕ доступна фабрике (resourceObserver уже
    // конструкторный аргумент, отдельного реестра заводить не нужно): к
    // моменту создания WaterSphere сценарий уже прогрузился (Application.run
    // ждёт loadPrimaryTextures до SceneManager.initialize, см. докблок
    // WaterMaterial конструктора) — sceneBackground либо готов, либо честно
    // null (сценарий без фона).
    if (waterLevelMeters !== undefined) {
      terrain.add(
        new WaterSphere(
          actor,
          waterLevelMeters,
          this.renderer,
          this.resourceObserver.sceneBackground,
          this.atmosphereRegistry,
          heightMap
        )
      )
    }

    return terrain
  }

  /**
   * Меняет нулевой уровень LOD на месте. Уровень, а не весь узел: пересоздание
   * DynamicNode оборвало бы орбитальную линию, экваториальную рамку с кольцами
   * и атмосферой и ссылки наблюдателей по имени.
   *
   * addLevel здесь непригоден — он добавил бы ВТОРОЙ уровень с той же
   * дистанцией; правится сам элемент levels[0].
   *
   * Конструктор поверхности сразу выбирает доступный диффуз или миниатюру.
   * Остальные карты, дефайны и дочерние материалы восстанавливаются в конце
   * через syncRenderableMaterials. При замене поверхности владелец и пути
   * остаются прежними, поэтому ResourceObserver может не прислать обновление.
   *
   * Порядок в гейте на даунгрейде — сначала свап, потом
   * heightFieldStorage.release: синхронизация видит карту высот ещё в реестре,
   * но материал сферы (SphereSurfaceMaterial) карту высот не спрашивает —
   * рельефных дефайнов и атрибутов патча у легаси-сферы нет и в этом тике.
   * Менять порядок в гейте нельзя — узел обязан отцепиться от поля высот
   * раньше, чем данные уйдут из реестра.
   */
  private swapSurface(node: DynamicNode, next: RenderableObject3D): void {
    const lod = node.children.find((child): child is LOD => child instanceof LOD)

    if (!lod || !lod.levels.length) return

    const previous: Object3D = lod.levels[0].object

    // Ориентацию тела пишет DynamicNode.updateObject, а гейт свапает из тика
    // наблюдателя — ПОСЛЕ него в том же кадре: без копии новая поверхность
    // кадр рисовалась бы неповёрнутой
    next.quaternion.copy(previous.quaternion)
    // Сохраняем единственный объём и его регистрацию при смене геометрии.
    const exosphere = previous.children.find(child => child instanceof Exosphere)
    if (exosphere) next.add(exosphere)
    lod.remove(previous)
    lod.levels[0].object = next
    lod.add(next)
    node.renderable = next

    node.clearCloudReceivers()
    disposeSceneTree(previous)
    syncRenderableMaterials(next)
    if (this.cloudBodies.has(node)) this.bindCloudReceivers(node)
  }

  /**
   * Карта высот доехала — тело переходит с легаси-сферы на рельеф.
   * Идемпотентен: гейт (Task 5) зовёт его на каждом пересчёте, пока тело
   * близко, но только когда карта уже лежит в реестре — холостых вызовов
   * без карты в горячем пути сегодня нет.
   *
   * Наличие карты проверяется ДО постройки поверхности: без карты
   * buildPlanetSurface всё равно вернул бы легаси Planet (грубая сфера +
   * SphereSurfaceMaterial с текстурами), который тут же ушёл бы в мусор проверкой
   * ниже — аллокация ради значения, которое немедленно выбрасывается.
   *
   * Возвращает true ТОЛЬКО если свап случился в этом вызове. При асинхронном
   * строителе начальный набор патчей строится вне кадра, и до его готовности
   * возврат false: легаси-сфера остаётся на экране (подлёт без заминки и без
   * дыр), свап делает whenReady. Повторный вызов на ждущем узле — no-op,
   * второй поверхности не строит.
   */
  public upgradePlanetToTerrain(node: DynamicNode): boolean {
    const lod = node.children.find((child): child is LOD => child instanceof LOD)

    if (!lod || !lod.levels.length) return false
    if (lod.levels[0].object instanceof TerrainSphere) return false
    if (this.pendingUpgrades.has(node)) return false

    const heightPath: string | undefined = heightPathOf(node.model)
    // идентичность, а не наличие: поздняя готовность сверяет с ней карту в реестре
    const heightMap = heightPath ? heightFieldStorage.get(heightPath) : undefined

    if (!heightPath || !heightMap) return false

    // Карта в реестре подтверждена выше — buildPlanetSurface заведомо
    // вернёт TerrainSphere.
    const surface: RenderableObject3D = this.buildPlanetSurface(node.model)

    if (!(surface instanceof TerrainSphere) || surface.ready) {
      this.swapSurface(node, surface)

      return true
    }

    const legacy: Object3D = lod.levels[0].object

    this.pendingUpgrades.set(node, surface)
    surface.whenReady((): void => {
      // страховка: отменённый апгрейд (даунгрейд, разборка сценария) сюда не
      // доходит — задиспоженная группа готовность не объявляет
      if (this.pendingUpgrades.get(node) !== surface) return

      this.pendingUpgrades.delete(node)

      // уровень заменён мимо фабрики или карта выгружена либо перезагружена без
      // даунгрейда: свап попал бы в разобранный LOD или на поле чужой карты
      if (lod.levels.at(0)?.object !== legacy || heightFieldStorage.get(heightPath) !== heightMap) {
        disposeSceneTree(surface)

        return
      }

      this.swapSurface(node, surface)
      this.refreshObservation()
    })

    return false
  }

  /**
   * Разборка ждущих апгрейдов при смене сценария. Отсоединённые сферы не входят
   * в граф сцены, и engine.dispose() их не разбирает: слоты пула и регистрацию
   * поля у строителя отпускает только их собственный dispose.
   */
  public clearPendingUpgrades(): void {
    const surfaces: TerrainSphere[] = [...this.pendingUpgrades.values()]

    this.pendingUpgrades.clear()

    for (const surface of surfaces) disposeSceneTree(surface)
  }

  /** Узел ждёт готовности начального набора: апгрейд запрошен, свапа ещё не было. */
  public hasPendingUpgrade(node: DynamicNode): boolean {
    return this.pendingUpgrades.has(node)
  }

  /**
   * Повторная синхронизация материалов текущей поверхности узла — гейт зовёт
   * её на узлах пути сразу ПОСЛЕ heightFieldStorage.release: материалы видят
   * реестр уже без карты. Рельефный материал держал бы в юниформе GL-текстуру
   * тени, которую release диспозит; материал легаси-сферы карту высот не
   * читает: для него проход лишь перезовёт updateMaterial и выставит needsUpdate
   * (программа берётся из кэша). Повторных загрузок не вызывает.
   */
  public resyncSurfaceMaterials(node: DynamicNode): void {
    if (node.renderable) syncRenderableMaterials(node.renderable)
  }

  /**
   * Карта отпущена — тело возвращается на легаси-сферу. Идемпотентен.
   *
   * Ждущий апгрейд отменяется здесь же: свапа ещё не было, легаси-сфера и так
   * на экране, поэтому возврат false (менять в снимке наблюдения нечего).
   * Недостроенная TerrainSphere разбирается — pending-слоты пула и ссылку на
   * поле высот отпускает её dispose (TerrainPatchGroup), приходы патчей после
   * него тихо отбрасываются.
   */
  public downgradeTerrainToPlanet(node: DynamicNode): boolean {
    const pendingSurface: TerrainSphere | undefined = this.pendingUpgrades.get(node)

    if (pendingSurface) {
      this.pendingUpgrades.delete(node)
      disposeSceneTree(pendingSurface)

      return false
    }

    const lod = node.children.find((child): child is LOD => child instanceof LOD)

    if (!lod || !lod.levels.length) return false
    if (!(lod.levels[0].object instanceof TerrainSphere)) return false

    this.swapSurface(node, new Planet(node.model, this.atmosphereRegistry))

    return true
  }

  private createPlanet(actor: Actor): Object3D {
    const node = new DynamicNode(actor)
    // Порог в пикселях (planetImpostor.lodPixels — прежний фактический порог):
    // дистанцию ApparentSizeLod пересчитывает каждый кадр по живым fov и
    // высоте вьюпорта
    const lod = new ApparentSizeLod(
      actor.physicalObject!.getAttribute('radius')!,
      this.renderer,
      config('planetImpostor.lodPixels')
    )
    const lodl1: RenderableObject3D = this.buildPlanetSurface(actor)
    const lodl2 = new FakePlanet(actor, this.renderer.domElement)

    node.name = actor.getAttribute('name', '')
    node.renderable = lodl1

    lod.name = actor.getAttribute('name', '') + 'LOD'

    lod.addLevel(lodl1)
    lod.addLevel(lodl2, lod.switchDistance(config('camera.fov')))

    node.add(lod)
    this.eclipses.register(node)

    const paths = new Map<number, string>()
    for (const resource of actor.resources) paths.set(resource.getAttribute('id')!, resource.getAttribute('path')!)
    const data = readRenderingData<IPlanetRenderingObject>(actor)
    const exosphere = resolveExosphere(data?.exosphere)
    if (exosphere) {
      lodl1.add(new Exosphere(actor.physicalObject!.getAttribute('radius')!, exosphere, this.depthVolumeRegistry))
    }
    const descriptor = resolveSceneClouds(actor.getAttribute('id')!, data?.clouds, new Set(paths.keys()))
    if (
      descriptor.far !== null ||
      descriptor.volume !== null ||
      descriptor.state === 'off' ||
      descriptor.state === 'invalid'
    ) {
      const entry: CloudBodyEntry = {
        actorId: actor.getAttribute('id')!,
        object: node,
        surfaceLod: lod,
        getSurface: () => node.renderable,
        datumRadiusMeters: actor.physicalObject!.getAttribute('radius')! * 1000,
        descriptor,
        resourcePaths: paths,
        lightColor: resolveLightTint(actor).color,
        lambert: data?.terrainLambert ?? 1
      }
      this.cloudBodies.set(node, { entry, signature: JSON.stringify([descriptor, [...paths]]) })
      const release = this.cloudRegistry.register(entry)
      node.setCloudRegistration(() => {
        release()
        this.cloudBodies.delete(node)
      })
      this.bindCloudReceivers(node)
    }

    return node
  }

  private createAtmosphere(actor: Actor): Object3D {
    return new BrunetonAtmosphere(actor, this.renderer, this.atmosphereRegistry)
  }

  private createRing(actor: Actor): Object3D {
    // Проверка стоит до конструирования: кольцо без конфига не построить, и отказ здесь
    // ничего не аллоцирует, а сужение дальше доказывает сам tsc
    const ringData: IRingRenderingObject = requireRenderingData<IRingRenderingObject>(
      actor,
      'RenderableFactory',
      'кольца'
    )

    const node = new StaticNode(actor)
    const lod = new ViewLod()
    const base = new Ring(actor)
    const detailed = new Ring(actor)
    const registration = this.asteroidImpostors
      ? AsteroidRingSystem.registerImpostors(actor, {}, this.asteroidImpostors, true)
      : null
    detailed.add(new AsteroidRingSystem(actor, {}, this.depthVolumeRegistry, shapeModelStorage, registration, this.renderer))

    const distanceLod = toThreeJSUnits(ringData.outerRadius * 2)

    node.name = actor.getAttribute('name', '') + 'Ring'
    lod.name = actor.getAttribute('name', '') + 'Ring'
    node.renderable = base

    lod.addLevel(detailed)
    lod.addLevel(base, distanceLod)

    node.add(lod)

    return node
  }

  private createNebula(actor: Actor): Object3D {
    // Как и у кольца: проверка до конструирования — туманность без конфига
    // не построить, отказ здесь ничего не аллоцирует
    const data: INebulaRenderingObject = requireRenderingData<INebulaRenderingObject>(
      actor,
      'RenderableFactory',
      'туманности'
    )

    const node = new PlacedNode(actor)

    node.name = actor.getAttribute('name', '')
    // renderable намеренно остаётся null: Nebula — контейнер без собственных
    // geometry/material, а RenderableObject3D требует оба. Следствие —
    // у туманности нет маркера и прицела, она не навигационное тело.
    node.add(new Nebula(this.renderer, nebulaParamsFromData(data), this.depthVolumeRegistry, this.nebulaBakes))

    return node
  }

  private createAsteroidBelt(actor: Actor): Object3D {
    const node = new PlacedNode(actor)

    node.name = actor.getAttribute('name', '')
    // renderable намеренно null: как у туманности, пояс — Group-контейнер без
    // собственных geometry/material, маркера и прицела у него нет
    node.add(new AsteroidBelt(actor, this.depthVolumeRegistry, this.asteroidImpostors, this.renderer))

    return node
  }
}

export { RenderableFactory }
