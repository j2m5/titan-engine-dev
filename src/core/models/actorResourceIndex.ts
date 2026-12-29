import type { IActorResource, IResource } from '@/core/models/types'
import { scenarioContext } from '@/core/scenario/ScenarioContext'

function buildIndex(links: readonly IActorResource[], resources: readonly IResource[]) {
  const actorsByResource = new Map<number, Set<number>>()
  for (const { actorId, resourceId } of links) {
    let actors = actorsByResource.get(resourceId)
    if (!actors) {
      actors = new Set<number>()
      actorsByResource.set(resourceId, actors)
    }
    actors.add(actorId)
  }

  // Как в belongsToMany, порядок задаёт таблица ресурсов, а повторные связи не дублируют строку.
  const byActor = new Map<number, IResource[]>()
  for (const resource of resources) {
    const actors = actorsByResource.get(resource.id)
    if (!actors) continue
    for (const actorId of actors) {
      let rows = byActor.get(actorId)
      if (!rows) {
        rows = []
        byActor.set(actorId, rows)
      }
      rows.push(resource)
    }
  }

  return {
    links,
    resources,
    linkCount: links.length,
    resourceCount: resources.length,
    scenario: scenarioContext.current,
    byActor
  }
}

// Ключи строк неизменяемы. Редактор публикует новые таблицы целиком.
// Храним только индекс текущего снимка, без изменяемых моделей и коллекций.
let index: ReturnType<typeof buildIndex> | undefined

export function resourceRowsForActor(
  actorId: number,
  links: readonly IActorResource[],
  resources: readonly IResource[]
): readonly IResource[] {
  if (
    !index ||
    index.links !== links ||
    index.resources !== resources ||
    index.linkCount !== links.length ||
    index.resourceCount !== resources.length ||
    index.scenario !== scenarioContext.current
  ) {
    index = buildIndex(links, resources)
  }
  return index.byActor.get(actorId) ?? []
}
