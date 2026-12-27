import {
  Actors,
  Categories,
  Orbits,
  PhysicalObjects,
  Placements,
  RenderingObjects,
  Resources,
  RotationObjects,
  ActorResource
} from '@storage/database'
import type { DatabaseSnapshot } from '@/core/framework/validation/validateDatabase'

const tables = {
  categories: Categories,
  actors: Actors,
  physicalObjects: PhysicalObjects,
  renderingObjects: RenderingObjects,
  orbits: Orbits,
  rotationObjects: RotationObjects,
  placements: Placements,
  resources: Resources,
  actorResource: ActorResource
} satisfies DatabaseSnapshot

const database = new Map<string, unknown[]>(Object.entries(tables))

export { database }
