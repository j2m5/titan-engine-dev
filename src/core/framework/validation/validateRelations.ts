import { AllowedCategories } from '@/core/models/types'
import type { IActor } from '@/core/models/types'
import type { DatabaseSnapshot, ScenarioRefs, ValidationIssue } from './validationTypes'

/** Собранные первичные ключи пригодятся и для проверки внешних ссылок. */
function checkUniqueIds(db: DatabaseSnapshot, collection: keyof DatabaseSnapshot, issues: ValidationIssue[]): Set<number> {
  const seen = new Set<number>()

  for (const row of db[collection]) {
    if (seen.has(row.id)) {
      issues.push({
        level: 'error',
        collection,
        entity: row.id,
        message: `Duplicate id ${row.id} in "${collection}"`
      })
    }
    seen.add(row.id)
  }
  return seen
}

/**
 * Проверяет, что значение внешнего ключа указывает на существующую запись.
 * nullable=true допускает null/undefined (например, parentId корня).
 */
function checkForeignKey(
  value: number | null | undefined,
  targetIds: Set<number>,
  opts: { collection: string; entity: number; field: string; nullable: boolean },
  issues: ValidationIssue[]
): void {
  if (value === null || value === undefined) {
    if (!opts.nullable) {
      issues.push({
        level: 'error',
        collection: opts.collection,
        entity: opts.entity,
        message: `${opts.collection}#${opts.entity}.${opts.field} is required but null`
      })
    }
    return
  }

  if (!targetIds.has(value)) {
    issues.push({
      level: 'error',
      collection: opts.collection,
      entity: opts.entity,
      message: `${opts.collection}#${opts.entity}.${opts.field}=${value} references missing record`
    })
  }
}

/**
 * Проверяет кардинальность hasOne: не больше одной записи на одного актора.
 */
function checkHasOneCardinality(
  rows: readonly { id: number; actorId: number }[],
  collection: string,
  issues: ValidationIssue[]
): void {
  const perActor = new Map<number, number[]>()

  for (const row of rows) {
    const list = perActor.get(row.actorId) ?? []
    list.push(row.id)
    perActor.set(row.actorId, list)
  }

  for (const [actorId, ids] of perActor) {
    if (ids.length > 1) {
      issues.push({
        level: 'error',
        collection,
        entity: actorId,
        message: `Actor ${actorId} has ${ids.length} "${collection}" records (ids: ${ids.join(', ')}), expected at most 1`
      })
    }
  }
}

/**
 * Проверяет дерево и возвращает корень каждого актора для проверки ссылок сценариев.
 */
function checkActorTree(actors: IActor[], issues: ValidationIssue[]): Map<number, number> {
  const byId = new Map<number, IActor>()
  const roots = new Map<number, number>()
  for (const a of actors) byId.set(a.id, a)

  for (const actor of actors) {
    if (actor.parentId === actor.id) {
      issues.push({
        level: 'error',
        collection: 'actors',
        entity: actor.id,
        message: `Actor ${actor.id} is its own parent`
      })
      continue
    }

    // идём вверх по родителям, ловим цикл
    const visited = new Set<number>([actor.id])
    let root = actor.id
    let current: number | null = actor.parentId

    while (current !== null && current !== undefined) {
      if (visited.has(current)) {
        issues.push({
          level: 'error',
          collection: 'actors',
          entity: actor.id,
          message: `Cycle in actor tree involving ${actor.id} (revisits ${current})`
        })
        break
      }
      visited.add(current)
      const parent: IActor | undefined = byId.get(current)
      if (!parent) break // висячий parentId уже поймает checkForeignKey
      root = parent.id
      current = parent.parentId
    }
    if (current == null) roots.set(actor.id, root)
  }
  return roots
}

function checkCategories(db: DatabaseSnapshot, issues: ValidationIssue[]): Map<number, string> {
  // ID/alias — контракт встроенных типов; новые или переназначенные ID движок не поддерживает.
  const categoryAliasById = new Map<number, string>()
  for (const category of db.categories) {
    const expectedId = typeof category.alias === 'string' ? AllowedCategories[category.alias] : undefined
    if (typeof expectedId !== 'number' || category.id !== expectedId) {
      issues.push({
        level: 'error',
        collection: 'categories',
        entity: category.id,
        message: typeof expectedId === 'number'
          ? `categories#${category.id} alias "${category.alias}" requires built-in ID ${expectedId}`
          : `categories#${category.id} has unsupported alias (${typeof category.alias === 'string' ? category.alias : typeof category.alias})`
      })
      continue
    }
    categoryAliasById.set(category.id, category.alias)
  }

  // алиас категории по актору — для правил позиционирования и проверок формы
  const aliasByActor = new Map<number, string>()
  for (const actor of db.actors) {
    const alias = categoryAliasById.get(actor.categoryId)
    if (alias !== undefined) aliasByActor.set(actor.id, alias)
  }
  return aliasByActor
}

const ACTOR_COMPONENTS = ['orbits', 'rotationObjects', 'physicalObjects', 'renderingObjects', 'placements'] as const

export function checkRelations(db: DatabaseSnapshot, issues: ValidationIssue[]) {
  const aliasByActor = checkCategories(db, issues)
  const categoryIds = checkUniqueIds(db, 'categories', issues)
  const actorIds = checkUniqueIds(db, 'actors', issues)
  checkUniqueIds(db, 'orbits', issues)
  checkUniqueIds(db, 'rotationObjects', issues)
  const physicalIds = checkUniqueIds(db, 'physicalObjects', issues)
  checkUniqueIds(db, 'renderingObjects', issues)
  checkUniqueIds(db, 'placements', issues)
  const resourceIds = checkUniqueIds(db, 'resources', issues)
  checkUniqueIds(db, 'actorResource', issues)

  for (const actor of db.actors) {
    // Проверяем и runtime-вход: старый JSON может содержать alias вместо FK.
    if (typeof actor.categoryId === 'number') {
      checkForeignKey(
        actor.categoryId,
        categoryIds,
        { collection: 'actors', entity: actor.id, field: 'categoryId', nullable: false },
        issues
      )
    } else {
      issues.push({
        level: 'error',
        collection: 'actors',
        entity: actor.id,
        message: `actors#${actor.id}.categoryId must be a numeric category ID`
      })
    }

    checkForeignKey(
      actor.parentId,
      actorIds,
      { collection: 'actors', entity: actor.id, field: 'parentId', nullable: true },
      issues
    )
    if (actor.parentId != null && (aliasByActor.get(actor.id) === 'galaxy' || aliasByActor.get(actor.parentId) === 'galaxy')) {
      issues.push({
        level: 'error', collection: 'actors', entity: actor.id,
        message: `Actor ${actor.id} cannot have parentId=${actor.parentId}. A galaxy must be a standalone root`
      })
    }
  }
  const rootByActor = checkActorTree(db.actors, issues)

  for (const name of ACTOR_COMPONENTS) {
    for (const row of db[name]) {
      checkForeignKey(
        row.actorId,
        actorIds,
        { collection: name, entity: row.id, field: 'actorId', nullable: false },
        issues
      )
    }
  }

  // physicalObjects.parentId ссылается на другой physicalObject (по данным SgrA/Solar)
  for (const phys of db.physicalObjects) {
    checkForeignKey(
      phys.parentId,
      physicalIds,
      { collection: 'physicalObjects', entity: phys.id, field: 'parentId', nullable: true },
      issues
    )
  }

  // Индекс нужен для проверки карт облаков. Ссылка на отсутствующий ресурс не даёт доступа к карте.
  const resourcesByActor = new Map<number, Set<number>>()
  for (const { id, actorId, resourceId } of db.actorResource) {
    checkForeignKey(actorId, actorIds, { collection: 'actorResource', entity: id, field: 'actorId', nullable: false }, issues)
    checkForeignKey(resourceId, resourceIds, { collection: 'actorResource', entity: id, field: 'resourceId', nullable: false }, issues)
    // Map считает два NaN одним ключом. В черновике это две отсутствующие ссылки.
    if (Number.isNaN(actorId) || !resourceIds.has(resourceId)) continue
    let ids = resourcesByActor.get(actorId)
    if (!ids) {
      ids = new Set<number>()
      resourcesByActor.set(actorId, ids)
    }
    ids.add(resourceId)
  }

  for (const name of ACTOR_COMPONENTS) checkHasOneCardinality(db[name], name, issues)
  return { aliasByActor, rootByActor, actorIds, resourceIds, resourcesByActor }
}

export function checkScenarioReferences(
  actors: IActor[],
  scenarios: ScenarioRefs[],
  { actorIds, resourceIds, rootByActor, aliasByActor }: ReturnType<typeof checkRelations>,
  issues: ValidationIssue[]
): void {
  for (const sc of scenarios) {
    checkForeignKey(
      sc.rootId,
      actorIds,
      { collection: 'scenarios', entity: sc.id, field: 'rootId', nullable: false },
      issues
    )
    const root = actors.find(actor => actor.id === sc.rootId)
    // The scene visitor only attaches a database root directly to the scene.
    if (root && root.parentId !== null && root.parentId !== undefined) {
      issues.push({
        level: 'error', collection: 'actors', entity: root.id,
        message: `Actor ${root.id} is scenario ${sc.id} root and must not have parentId=${root.parentId}`
      })
    }
    const category = aliasByActor.get(sc.rootId)
    if (root && category !== 'barycenter' && category !== 'galaxy') {
      issues.push({
        level: 'error', collection: 'actors', entity: root.id,
        message: `Actor ${root.id} is scenario ${sc.id} root and must have category barycenter or galaxy`
      })
    }
    if (category === 'galaxy' && (sc.initialTargetId !== undefined || sc.skybox.length || sc.lightSources.length)) {
      issues.push({
        level: 'error', collection: 'scenarios', entity: sc.id,
        message: `Galaxy scenario ${sc.id} cannot have a system skybox, light sources or initial target`
      })
    }
    if (sc.initialTargetId !== undefined && rootByActor.get(sc.initialTargetId) !== sc.rootId) {
      issues.push({
        level: 'error', collection: 'scenarios', entity: sc.id,
        message: `scenarios#${sc.id}.initialTargetId=${sc.initialTargetId} must reference an actor in this system`
      })
    }
    for (const lightId of sc.lightSources) {
      checkForeignKey(
        lightId,
        actorIds,
        { collection: 'scenarios', entity: sc.id, field: 'lightSources[]', nullable: false },
        issues
      )
    }
    for (const resId of sc.skybox) {
      checkForeignKey(
        resId,
        resourceIds,
        { collection: 'scenarios', entity: sc.id, field: 'skybox[]', nullable: false },
        issues
      )
    }
  }
}
