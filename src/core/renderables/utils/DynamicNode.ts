import { Group } from 'three'
import { Acceptable } from '@/core/services/visitors/Acceptable'
import { IObject3DVisitor } from '@/core/services/visitors/IObject3DVisitor'
import { RenderableObject3D, ShouldRenderOrbitLine } from '@/core/renderables/types'
import { AllowedCategories } from '@/core/models/types'
import { Actor } from '@/core/models/Actor'
import type { Orbit } from '@/core/models/Orbit'
import { OrbitLine } from '@/core/renderables/utils/OrbitLine'
import { KeplerianModel } from '@/core/libs/KeplerianModel'
import { OrientationModel } from '@/core/libs/OrientationModel'
import { AU, SpaceScale } from '@/core/constants'
import { UpdateContext } from '@/core/UpdateContext'

/**
 * Этот объект представляет собой контейнер динамического объекта, который обновляет свою позицию в пространстве
 * на данный момент алгоритм расчета позиции основан на кеплеровской модели орбиты и траектория также расчитывается по этой модели
 * это накладывает ограничение на использование объекта только для тех сущностей, которые имеют орбитальные элементы
 * в дальнейшем если потребуется поддержка других типов движения и траекторий, то необходимо будет доработать функционал данного класса
 * например применить паттерн стратегия для расчета позиции и траектории
 */

/**
 * Категории тел, к чьим мешам применяется ориентация: звезда, планета,
 * коричневый карлик, звезда-гигант, комета. У белого карлика грануляция движется
 * в шейдере. У пульсара и диск, и лучи следуют общей фазе магнитной оси.
 */
const ORIENTED_CATEGORIES: Set<number> = new Set([
  AllowedCategories.star, AllowedCategories.planet, AllowedCategories.brownDwarf,
  AllowedCategories.giantStar, AllowedCategories.comet
])

class DynamicNode extends Group implements Acceptable<IObject3DVisitor>, ShouldRenderOrbitLine {
  private releaseCloudRegistration: (() => void) | null = null
  private cloudReceivers: Array<() => void> = []
  public setCloudRegistration(release: () => void): void {
    this.releaseCloudRegistration?.()
    this.releaseCloudRegistration = release
  }
  public setCloudReceivers(releases: Array<() => void>): void {
    this.clearCloudReceivers()
    this.cloudReceivers = releases
  }
  public clearCloudReceivers(): void {
    for (const release of this.cloudReceivers) release()
    this.cloudReceivers = []
  }
  public dispose(): void {
    this.clearCloudReceivers()
    this.releaseCloudRegistration?.()
    this.releaseCloudRegistration = null
  }
  public model: Actor
  public renderable: RenderableObject3D | null = null
  /** Экваториальная рамка: наклонена по полюсу тела, но не вращается — сюда цепляются кольца и атмосферы */
  public equatorialFrame: Group = new Group()
  private orbitLine: OrbitLine | null = null

  /** Explicit access preserves standalone use without allocating a line for every body. */
  public get orbit(): OrbitLine {
    return this.ensureOrbit(this.model.orbit)
  }

  public get allocatedOrbit(): OrbitLine | null {
    return this.orbitLine
  }

  public ensureOrbit(orbit: Orbit | null): OrbitLine {
    if (!this.orbitLine) {
      this.orbitLine = new OrbitLine(this.model, orbit)
    } else {
      this.orbitLine.syncOrbit(orbit)
    }
    // The parent frame owns the path; a detached standalone node owns it until adopted.
    const owner = this.parent ?? this
    if (this.orbitLine.parent !== owner) owner.add(this.orbitLine)
    return this.orbitLine
  }

  private keplerianModel: KeplerianModel
  private orientationModel: OrientationModel

  public constructor(model: Actor) {
    super()
    this.model = model
    this.keplerianModel = new KeplerianModel(this.model)
    this.orientationModel = new OrientationModel(this.model)
    this.name = this.model.getAttribute('name', '')

    this.__setup()
  }

  __setup(): void {
    this.equatorialFrame.name = this.name + 'EquatorialFrame'
    this.equatorialFrame.quaternion.copy(this.orientationModel.getPoleQuaternion())
    this.add(this.equatorialFrame)
  }

  private get isOriented(): boolean {
    const categoryId: number | undefined = this.model.getAttribute('categoryId')

    return categoryId !== undefined && ORIENTED_CATEGORIES.has(categoryId)
  }

  public updateObject(ctx: UpdateContext): void {
    const { position } = this.keplerianModel.getStateByEpoch(ctx.epoch)
    this.position.copy(position).multiplyScalar(AU * SpaceScale)

    if (this.renderable && this.isOriented) {
      this.renderable.quaternion.copy(this.orientationModel.getQuaternion(ctx.epoch))
    }
  }

  public accept(visitor: IObject3DVisitor): void {
    visitor.visitNode(this)
  }
}

export { DynamicNode }
