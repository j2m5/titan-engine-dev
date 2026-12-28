import type {
  IActor,
  ICategory,
  IOrbit,
  IPhysicalObject,
  IPlacement,
  IRenderingObject,
  IResource,
  IRotationObject,
  IActorResource
} from '@/core/models/types'

export type IssueLevel = 'error' | 'warning'

export interface ValidationIssue {
  level: IssueLevel
  collection: string
  /** id или индекс проблемной записи, если применимо */
  entity?: number | string
  message: string
}

export interface DatabaseSnapshot {
  categories: ICategory[]
  actors: IActor[]
  orbits: IOrbit[]
  rotationObjects: IRotationObject[]
  physicalObjects: IPhysicalObject[]
  renderingObjects: IRenderingObject[]
  placements: IPlacement[]
  resources: IResource[]
  actorResource: IActorResource[]
}

/** Ссылки сценариев на сущности БД — проверяются отдельно (живут в config) */
export interface ScenarioRefs {
  id: number
  rootId: number
  initialTargetId?: number
  lightSources: number[]
  skybox: number[]
}

export interface ValidationResult {
  issues: ValidationIssue[]
  errors: ValidationIssue[]
  warnings: ValidationIssue[]
  ok: boolean
}
