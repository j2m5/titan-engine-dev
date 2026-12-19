import { type Matrix4, Vector3 } from 'three'
import type { SectorManager } from './SectorManager'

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
    // Сначала возвращаем место во всех каскадах. Пул общий, в том числе
    // для дальних импосторов, которых особенно много при развороте.
    let travel = 0
    if (this.offscreenMargins) {
      const x = Math.cos(cameraAngle) * cameraRadius
      const z = Math.sin(cameraAngle) * cameraRadius
      const reclaim = this.needsRoom()
      if (this.hasCamera && reclaim) travel = Math.hypot(x - this.camera.x, cameraY - this.camera.y, z - this.camera.z)
      this.camera.set(x, cameraY, z)
      this.hasCamera = true
      if (reclaim) {
        for (let i = 0; i < this.managers.length; i++) {
          this.managers[i].releaseOutsideView(viewProjectionMatrix, localToWorldMatrix, this.camera, this.offscreenMargins[i])
        }
      }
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
