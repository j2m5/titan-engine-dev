import type { IRenderingObject } from '@/core/models/types'
import { cometProfileIssues } from '@/core/renderables/Comet/cometProfile'
import { nebulaDataProblems } from '@/core/renderables/Nebula/nebulaDataProblems'
import { isBrownDwarfSpectralType } from '@/core/models/brownDwarfSpectrum'
import { ringMoonletProblems } from '@/core/renderables/DetailedRingStreamingSystem/ringMoonlets'
import { resolveCloudConfig } from '@/core/clouds/validateCloudConfig'
import { validatePlanetSurface } from './validatePlanetSurface'
import { checkAtmosphereShapes, checkAtmosphereAnchoring, checkAtmosphereExtent } from './validateAtmospheres'
import type { DatabaseSnapshot, ValidationIssue } from './validationTypes'

/** Сужение свободного JSON до объекта: null, массивы и примитивы дают undefined */
function asRecord(value: unknown): Record<string, unknown> | undefined {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>) : undefined
}

/**
 * Форма конфига туманности. Диспетчеризация по алиасу категории, а не по
 * утиной типизации: в снимке есть и акторы, и категории, гадать по полям незачем.
 *
 * size обязателен: без него движок подставит дефолт ~0.013 а.е., то есть
 * туманность будет невидима — пропуск поля почти наверняка баг данных.
 */
function checkNebulaShapes(
  rows: IRenderingObject[],
  aliasByActor: Map<number, string>,
  issues: ValidationIssue[]
): void {
  for (const row of rows) {
    if (aliasByActor.get(row.actorId) !== 'nebula') continue

    const data: Record<string, unknown> = asRecord(row.data) ?? {}

    for (const problem of nebulaDataProblems(data)) {
      issues.push({
        level: 'error',
        collection: 'renderingObjects',
        entity: row.id,
        message: `renderingObjects#${row.id} (actor ${row.actorId}) nebula data.${problem}`
      })
    }
  }
}

/**
 * Лунки колец и сила подсветки от кольца (ringMoonletProblems — тот же
 * источник, что у резолвера кольца): радиус орбиты внутри кольца,
 * положительные размер и щель, известная модель формы, не больше 4 лунок.
 */
function checkRingMoonlets(
  rows: IRenderingObject[],
  aliasByActor: Map<number, string>,
  issues: ValidationIssue[]
): void {
  for (const row of rows) {
    if (aliasByActor.get(row.actorId) !== 'ring') continue
    for (const problem of ringMoonletProblems(asRecord(row.data) ?? {})) {
      issues.push({
        level: 'error',
        collection: 'renderingObjects',
        entity: row.id,
        message: `renderingObjects#${row.id} (actor ${row.actorId}) ring data.${problem}`
      })
    }
  }
}

/**
 * Форма конфига пояса астероидов. Радиусы в а.е.: inner < outer, оба
 * положительны — иначе distanceToTorus и профиль плотности делят на ноль.
 * spacingKm и sizeRangeKm — источник плотности/ячеек/порогов LOD (см.
 * deriveCascades), неположительные или невпорядоченные ломают вывод каскадов.
 */
function checkAsteroidBeltShapes(
  rows: IRenderingObject[],
  aliasByActor: Map<number, string>,
  issues: ValidationIssue[]
): void {
  for (const row of rows) {
    if (aliasByActor.get(row.actorId) !== 'asteroidBelt') continue

    const data: Record<string, unknown> = asRecord(row.data) ?? {}

    const bad = (field: string, reason: string): void => {
      issues.push({
        level: 'error',
        collection: 'renderingObjects',
        entity: row.id,
        message: `renderingObjects#${row.id} (actor ${row.actorId}) asteroidBelt data.${field} ${reason}`
      })
    }

    const inner = data.innerRadiusAu
    const outer = data.outerRadiusAu
    const innerValid = typeof inner === 'number' && Number.isFinite(inner) && inner > 0
    const outerValid = typeof outer === 'number' && Number.isFinite(outer) && outer > 0

    if (!innerValid) bad('innerRadiusAu', 'must be a positive number (astronomical units)')
    if (!outerValid) bad('outerRadiusAu', 'must be a positive number (astronomical units)')
    if (innerValid && outerValid && !((inner as number) < (outer as number))) {
      bad('outerRadiusAu', 'must be greater than data.innerRadiusAu')
    }

    const thickness = data.thicknessAu
    if (typeof thickness !== 'number' || !Number.isFinite(thickness) || thickness <= 0) {
      bad('thicknessAu', 'must be a positive number (astronomical units)')
    }

    const spacing = data.spacingKm
    if (typeof spacing !== 'number' || !Number.isFinite(spacing) || spacing <= 0) {
      bad('spacingKm', 'must be a positive number (kilometers)')
    }

    const sizeRange = data.sizeRangeKm
    const sizeMin = Array.isArray(sizeRange) ? sizeRange[0] : undefined
    const sizeMax = Array.isArray(sizeRange) ? sizeRange[1] : undefined
    const sizeMinValid = typeof sizeMin === 'number' && Number.isFinite(sizeMin) && sizeMin > 0

    if (!sizeMinValid) bad('sizeRangeKm[0]', 'must be a positive number (kilometers)')
    if (sizeMinValid && !(typeof sizeMax === 'number' && Number.isFinite(sizeMax) && sizeMax > (sizeMin as number))) {
      bad('sizeRangeKm[1]', 'must be greater than data.sizeRangeKm[0]')
    }
  }
}

/** JSON.parse допускает 1e400 → Infinity, а генератор записал бы его как null. */
function checkRenderingNumbers(rows: IRenderingObject[], issues: ValidationIssue[]): void {
  for (const row of rows) {
    const visit = (value: unknown, path: string): void => {
      if (typeof value === 'number' && !Number.isFinite(value)) {
        issues.push({
          level: 'error',
          collection: 'renderingObjects',
          entity: row.id,
          message: `renderingObjects#${row.id} ${path} must be a finite number, got ${String(value)}`
        })
      } else if (Array.isArray(value)) {
        value.forEach((entry, index) => visit(entry, `${path}[${index}]`))
      } else if (typeof value === 'object' && value !== null) {
        for (const [key, entry] of Object.entries(value)) visit(entry, `${path}.${key}`)
      }
    }
    visit(row.data, 'data')
  }
}

export function checkRenderingData(
  db: DatabaseSnapshot,
  aliasByActor: Map<number, string>,
  resourcesByActor: ReadonlyMap<number, ReadonlySet<number>>,
  issues: ValidationIssue[]
): void {
  // Reject invalid input before specialized validators inspect object properties.
  const renderingObjects = db.renderingObjects.filter((row) => {
    if (row.data !== null && typeof row.data === 'object' && !Array.isArray(row.data)) return true
    issues.push({
      level: 'error', collection: 'renderingObjects', entity: row.id,
      message: `renderingObjects#${row.id} data must be a non-null JSON object`
    })
    return false
  })

  // Категория задаёт схему даже без обязательных полей. Сохраняем и старую
  // диагностику atmosphere-подобных данных, записанных в другую категорию.
  const atmospheres = renderingObjects.filter((row) =>
    aliasByActor.get(row.actorId) === 'atmosphere' || 'solarIrradiance' in row.data)
  checkAtmosphereShapes(atmospheres, issues)
  checkAtmosphereAnchoring(atmospheres, db.actors, db.physicalObjects, issues)
  checkAtmosphereExtent(atmospheres, issues)
  checkNebulaShapes(renderingObjects, aliasByActor, issues)

  for (const { id, actorId, data } of renderingObjects) {
    const alias = aliasByActor.get(actorId)
    if (alias === 'comet') {
      for (const problem of cometProfileIssues(data)) {
        issues.push({
          level: 'error', collection: 'renderingObjects', entity: id,
          message: `renderingObjects#${id} (actor ${actorId}) comet data.${problem}`
        })
      }
    }
    if (alias !== 'brownDwarf' || data.spectralType === undefined) continue
    if (!isBrownDwarfSpectralType(data.spectralType)) {
      issues.push({
        level: 'error',
        collection: 'renderingObjects',
        entity: id,
        message: `renderingObjects#${id} (actor ${actorId}) data.spectralType must be L, T or Y with an optional subtype (e.g. L7.5, T8, Y0.5)`
      })
    }
  }

  checkAsteroidBeltShapes(renderingObjects, aliasByActor, issues)
  checkRingMoonlets(renderingObjects, aliasByActor, issues)

  checkRenderingNumbers(renderingObjects, issues)
  const radii = new Map(db.physicalObjects.map(body => [body.actorId, body.radius]))
  const noResources = new Set<number>()
  for (const { id, actorId, data } of renderingObjects) {
    try {
      validatePlanetSurface(data, radii.get(actorId), aliasByActor.get(actorId) === 'planet')
    } catch (error) {
      issues.push({
        level: 'error', collection: 'renderingObjects', entity: id,
        message: `renderingObjects#${id} (actor ${actorId}) ${error instanceof Error ? error.message : String(error)}`
      })
    }
    if (data.clouds === undefined) continue
    const result = resolveCloudConfig(data.clouds, resourcesByActor.get(actorId) ?? noResources)
    if (result.state !== 'invalid') continue
    for (const issue of result.issues) {
      issues.push({
        level: 'error',
        collection: 'renderingObjects',
        entity: actorId,
        message: `Actor ${actorId} clouds.${issue.path}: ${issue.message}`
      })
    }
  }
}
