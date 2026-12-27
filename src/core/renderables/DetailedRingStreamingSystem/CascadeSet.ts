import { type Matrix4, Vector3 } from 'three'
import type { SectorManager } from './SectorManager'

/** Запас под новые ячейки и два уровня LOD во время перехода, как у буфера билбордов. */
const CASCADE_RECLAIM_THRESHOLD = 0.7

/**
 * Список каскадов заселения над одним пулом. Каскад — это SectorManager со
 * своей сеткой, генератором и порогами: у каждого класса размеров свой шаг
 * ячейки и свой радиус, поэтому сетки разные, а буфер инстансов общий.
 *
 * Кольцо — набор из одного каскада: порядок вызовов и побочных эффектов
 * совпадает с прежним прямым обращением к менеджеру.
 */
class CascadeSet {
  private readonly camera = new Vector3()
  private hasCamera = false

  public constructor(
    private readonly managers: SectorManager[],
    private readonly offscreenMargins?: readonly number[]
  ) {}

  /** Первый каскад — точка доступа тестов к внутренностям одиночного менеджера кольца */
  public get first(): SectorManager {
    return this.managers[0]
  }

  public update(
    cameraAngle: number,
    cameraRadius: number,
    cameraY: number,
    viewProjectionMatrix: Matrix4,
    localToWorldMatrix: Matrix4,
    delta: number
  ): void {
    // У каскадов общий пул, но лимит на число экземпляров у каждого свой.
    let travel = 0
    if (this.offscreenMargins) {
      const x = Math.cos(cameraAngle) * cameraRadius
      const z = Math.sin(cameraAngle) * cameraRadius
      let reclaim = this.needsRoom()
      if (this.hasCamera && reclaim) travel = Math.hypot(x - this.camera.x, cameraY - this.camera.y, z - this.camera.z)
      this.camera.set(x, cameraY, z)
      this.hasCamera = true
      for (let i = 0; i < this.managers.length; i++) {
        const manager = this.managers[i]
        if (!reclaim && manager.usedInstances < manager.capacityShare * CASCADE_RECLAIM_THRESHOLD) continue
        manager.releaseOutsideView(viewProjectionMatrix, localToWorldMatrix, this.camera, this.offscreenMargins[i])
        // Если места уже достаточно, оставшиеся каскады могут завершить
        // переходы в обычном темпе, сохраняя запас за краем кадра.
        if (reclaim) reclaim = this.needsRoom()
      }
      if (!reclaim) travel = 0
    }
    for (const manager of this.managers) {
      const dt = travel > 0 ? manager.transitionDelta(delta, travel) : delta
      manager.update(cameraAngle, cameraRadius, cameraY, viewProjectionMatrix, localToWorldMatrix, dt)
    }
  }

  private needsRoom(): boolean {
    // За время fade при резком развороте могут одновременно жить два поля.
    let used = 0, capacity = 0
    for (const manager of this.managers) {
      used += manager.usedInstances
      capacity += manager.capacityShare
    }
    return 2 * used > capacity || this.first.hasPoolPressure
  }

  public rebaseOrigins(shift: Vector3): void {
    for (const manager of this.managers) manager.rebaseOrigins(shift)
  }

  public deactivateAll(): void {
    this.hasCamera = false
    for (const manager of this.managers) manager.deactivateAll()
  }

  public get activeCount(): number {
    return this.managers.reduce((sum, manager) => sum + manager.activeCount, 0)
  }

  public getDebugInfo(): {
    perCascade: Array<ReturnType<SectorManager['getDebugInfo']>>
    activeSectors: number
  } {
    const perCascade = this.managers.map((manager) => manager.getDebugInfo())

    return { perCascade, activeSectors: perCascade.reduce((sum, info) => sum + info.activeSectors, 0) }
  }
}

export { CascadeSet }
