import type { DatabaseSnapshot, ScenarioRefs, ValidationIssue, ValidationResult } from './validationTypes'
import { checkRelations, checkScenarioReferences } from './validateRelations'
import { checkPropertyValues } from './validatePropertyValues'
import { checkRenderingData } from './validateRenderingData'
import { checkPositioning, checkActorComponents } from './validateActorComponents'

export type { IssueLevel, ValidationIssue, DatabaseSnapshot, ScenarioRefs, ValidationResult } from './validationTypes'

/**
 * Валидатор целостности данных приложения.
 *
 * Чистая функция над снимком всех коллекций: не читает database напрямую,
 * а принимает данные аргументом. Благодаря этому переиспользуется в двух местах:
 *  - как vitest-тест над реальным database (страховка от рассинхрона ID);
 *  - как движок проверок внутри будущего CRUD-редактора (валидация на лету).
 *
 * Уровни:
 *  - error: ломает рантайм или семантику FK. Сборка данных невалидна.
 *  - warning: подозрительно (неполнота контента), но рантайм переживёт.
 */

export function validateDatabase(db: DatabaseSnapshot, scenarios: ScenarioRefs[] = []): ValidationResult {
  const issues: ValidationIssue[] = []
  const relations = checkRelations(db, issues)
  const { aliasByActor, resourcesByActor } = relations
  checkPropertyValues(db, aliasByActor, issues)
  checkRenderingData(db, aliasByActor, resourcesByActor, issues)
  checkPositioning(db, aliasByActor, issues)
  checkActorComponents(db, aliasByActor, issues)
  checkScenarioReferences(db.actors, scenarios, relations, issues)

  const errors = issues.filter((i) => i.level === 'error')
  const warnings = issues.filter((i) => i.level === 'warning')

  return { issues, errors, warnings, ok: errors.length === 0 }
}
