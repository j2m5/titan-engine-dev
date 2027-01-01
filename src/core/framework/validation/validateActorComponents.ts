import type { DatabaseSnapshot, ValidationIssue } from './validationTypes'

/**
 * Как категория получает свою позицию в мире.
 *
 *  - keplerian: DynamicNode пересчитывает position каждый кадр из орбиты;
 *  - attached:  своей позиции нет вообще — узел монтируется в equatorialFrame
 *               родителя и движется вместе с ним (кольца, атмосферы);
 *  - placed:    собственный статический трансформ из placements (туманности).
 */
type Positioning = 'keplerian' | 'attached' | 'placed'

interface CategoryRules {
  positioning: Positioning
  /** Обязательные данные блокируют сохранение; optional rendering и orbit дают предупреждения. */
  expects: { physical: boolean; rendering: false | 'optional' | 'required'; orbit: boolean }
}

const ANCHOR: CategoryRules = {
  positioning: 'keplerian',
  expects: { physical: false, rendering: false, orbit: false }
}

/** Центральное тело системы: физика обязательна, настройки рендеринга имеют дефолты. */
const CENTRAL: CategoryRules = {
  positioning: 'keplerian',
  expects: { physical: true, rendering: 'optional', orbit: false }
}

/**
 * Несамостоятельная сущность: ни своего движения, ни своих массы и радиуса.
 * Её радиусы живут в собственной data, а позицию целиком задаёт родитель.
 */
const ATTACHED: CategoryRules = {
  positioning: 'attached',
  expects: { physical: false, rendering: 'required', orbit: false }
}

const CATEGORY_RULES: Record<string, CategoryRules> = {
  // алиасы-задел: в AllowedCategories их пока нет, поведение сохранено прежним
  universe: ANCHOR,
  starSystem: ANCHOR,
  galaxy: ANCHOR,
  barycenter: ANCHOR,

  star: CENTRAL,
  blackHole: CENTRAL,
  brownDwarf: CENTRAL,
  whiteDwarf: CENTRAL,
  giantStar: CENTRAL,
  pulsar: CENTRAL,
  comet: { positioning: 'keplerian', expects: { physical: true, rendering: 'required', orbit: true } },
  planet: { positioning: 'keplerian', expects: { physical: true, rendering: 'optional', orbit: true } },

  atmosphere: ATTACHED,
  ring: ATTACHED,

  nebula: { positioning: 'placed', expects: { physical: false, rendering: 'required', orbit: false } },
  asteroidBelt: { positioning: 'placed', expects: { physical: false, rendering: 'required', orbit: false } }
}

/** Неизвестная категория трактуется строго: кеплерова и обязана иметь всё */
const DEFAULT_RULES: CategoryRules = {
  positioning: 'keplerian',
  expects: { physical: true, rendering: 'required', orbit: true }
}

function rulesFor(alias: string): CategoryRules {
  return CATEGORY_RULES[alias] ?? DEFAULT_RULES
}

/**
 * Строка позиционирования, несовместимая с режимом категории, — ошибка, а не
 * предупреждение: в рантайме она молча проигрывает (DynamicNode перетирает
 * position, equatorialFrame игнорирует смещение), то есть данные врут о том,
 * где объект находится.
 */
export function checkPositioning(db: DatabaseSnapshot, aliasByActor: Map<number, string>, issues: ValidationIssue[]): void {
  for (const actor of db.actors) {
    const alias = aliasByActor.get(actor.id)
    if (alias === undefined || rulesFor(alias).positioning !== 'attached') continue

    const parentAlias = actor.parentId == null ? undefined : aliasByActor.get(actor.parentId)
    // Factory keplerian nodes provide the equatorial frame used by visitComponent.
    // A component nested in another component's LOD would disappear on LOD switches.
    if (parentAlias === undefined || rulesFor(parentAlias).positioning !== 'keplerian') {
      issues.push({
        level: 'error', collection: 'actors', entity: actor.id,
        message: `Actor ${actor.id} (${alias}) requires a parent with keplerian positioning; ` +
          `parentId=${actor.parentId ?? 'null'} has category ${parentAlias ?? 'none'}`
      })
    }
  }

  for (const placement of db.placements) {
    const alias = aliasByActor.get(placement.actorId)
    if (alias === undefined) continue

    const { positioning } = rulesFor(alias)
    if (positioning !== 'placed') {
      issues.push({
        level: 'error',
        collection: 'placements',
        entity: placement.id,
        message:
          `placements#${placement.id} (actor ${placement.actorId}, ${alias}) will never be applied: ` +
          `the category is positioned as "${positioning}", not "placed"`
      })
      continue
    }

    // Точка Лагранжа считается по орбите РОДИТЕЛЯ: без неё узел стоит в нуле.
    if (placement.lagrange !== undefined) {
      const actor = db.actors.find((a) => a.id === placement.actorId)
      const parentHasOrbit = actor?.parentId != null && db.orbits.some((o) => o.actorId === actor.parentId)
      if (placement.lagrange !== 4 && placement.lagrange !== 5) {
        issues.push({
          level: 'error',
          collection: 'placements',
          entity: placement.id,
          message: `placements#${placement.id} (actor ${placement.actorId}) lagrange must be 4 or 5, got ${placement.lagrange}`
        })
      } else if (!parentHasOrbit) {
        issues.push({
          level: 'error',
          collection: 'placements',
          entity: placement.id,
          message:
            `placements#${placement.id} (actor ${placement.actorId}) lagrange ${placement.lagrange} needs a parent with an orbit ` +
            `— the node would stay at the parent's origin`
        })
      }
    }
  }

  for (const orbit of db.orbits) {
    const alias = aliasByActor.get(orbit.actorId)
    if (alias === undefined) continue

    const { positioning } = rulesFor(alias)
    if (positioning !== 'keplerian') {
      issues.push({
        level: 'error',
        collection: 'orbits',
        entity: orbit.id,
        message:
          `orbits#${orbit.id} (actor ${orbit.actorId}, ${alias}) will never be applied: ` +
          `the category is positioned as "${positioning}", not "keplerian"`
      })
    }
  }
}

export function checkActorComponents(db: DatabaseSnapshot, aliasByActor: Map<number, string>, issues: ValidationIssue[]): void {
  const actorsWithPhysical = new Set(db.physicalObjects.map((p) => p.actorId))
  const actorsWithRendering = new Set(db.renderingObjects.map((r) => r.actorId))
  const actorsWithOrbit = new Set(db.orbits.map((o) => o.actorId))

  for (const actor of db.actors) {
    const alias = aliasByActor.get(actor.id)

    if (alias === undefined) continue // битый categoryId уже как error выше

    const { expects } = rulesFor(alias)
    if (alias === 'comet') {
      const host = actor.parentId == null ? undefined : aliasByActor.get(actor.parentId)
      if (host !== 'star' && host !== 'giantStar' && host !== 'whiteDwarf') {
        issues.push({
          level: 'error', collection: 'actors', entity: actor.id,
          message: `Actor ${actor.id} (comet) "${actor.name}" requires a stellar parent`
        })
      }
    }

    if (expects.physical && !actorsWithPhysical.has(actor.id)) {
      issues.push({
        level: 'error',
        collection: 'actors',
        entity: actor.id,
        message: `Actor ${actor.id} (${alias}) "${actor.name}" has no physicalObject`
      })
    }
    if (expects.rendering && !actorsWithRendering.has(actor.id)) {
      issues.push({
        level: expects.rendering === 'required' ? 'error' : 'warning',
        collection: 'actors',
        entity: actor.id,
        message: `Actor ${actor.id} (${alias}) "${actor.name}" has no renderingObject`
      })
    }
    if (expects.orbit && !actorsWithOrbit.has(actor.id)) {
      issues.push({
        level: alias === 'comet' ? 'error' : 'warning',
        collection: 'actors',
        entity: actor.id,
        message: `Actor ${actor.id} (${alias}) "${actor.name}" has no orbit`
      })
    }
  }
}
