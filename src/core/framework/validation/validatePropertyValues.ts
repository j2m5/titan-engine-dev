import { LinearSRGBColorSpace, NoColorSpace, SRGBColorSpace } from 'three'
import { CIRCLE, G, SolarMass } from '@/core/constants'
import { hasUsableBlackHoleRadii } from '@/core/renderables/BlackHole/blackHoleRadii'
import type { DatabaseSnapshot, ValidationIssue } from './validationTypes'

/**
 * Обязательные числовые поля строк (необязательные — direction, lagrange — в
 * списке нет). Форма редактора пишет пустое поле как null, мусор — как NaN, а
 * генератор сериализует любое не-конечное число в null: такая строка даёт
 * NaN-позиции и вращение (тело пропадает со сцены) и ломает тип
 * сгенерированного файла. Поэтому ошибка, а не предупреждение — сохранение
 * блокируется.
 */
const REQUIRED_NUMBERS = {
  orbits: [
    'semiMajorAxis',
    'eccentricity',
    'inclination',
    'argOfPeriapsis',
    'ascendingNode',
    'meanAnomalyAtEpoch',
    'epoch',
    'period'
  ],
  rotationObjects: ['meridianAngle', 'ascendingNode', 'inclination', 'period'],
  physicalObjects: ['mass', 'radius', 'axialTilt', 'rotationPeriod', 'temperature'],
  placements: ['x', 'y', 'z']
} as const satisfies { [K in keyof DatabaseSnapshot]?: ReadonlyArray<keyof DatabaseSnapshot[K][number]> }

function checkRequiredNumbers(db: DatabaseSnapshot, issues: ValidationIssue[]): void {
  for (const collection of Object.keys(REQUIRED_NUMBERS) as Array<keyof typeof REQUIRED_NUMBERS>) {
    const fields: readonly string[] = REQUIRED_NUMBERS[collection]

    for (const row of db[collection] as unknown as Array<Record<string, unknown> & { id: number }>) {
      for (const field of fields) {
        const value = row[field]

        if (typeof value === 'number' && Number.isFinite(value)) continue

        issues.push({
          level: 'error',
          collection,
          entity: row.id,
          message: `${collection}#${row.id}.${field} must be a finite number, got ${String(value)}`
        })
      }
    }
  }
}

/** Validate the ellipse/hyperbola domain implemented by KeplerianModel. */
function checkOrbitDomain(db: DatabaseSnapshot, aliasByActor: Map<number, string>, issues: ValidationIssue[]): void {
  for (const orbit of db.orbits) {
    const { semiMajorAxis: a, eccentricity: e } = orbit
    if (!Number.isFinite(a) || !Number.isFinite(e)) continue

    const bad = (field: 'semiMajorAxis' | 'eccentricity', reason: string): void => {
      issues.push({
        level: 'error',
        collection: 'orbits',
        entity: orbit.id,
        message: `orbits#${orbit.id}.${field} ${reason}`
      })
    }

    if (aliasByActor.get(orbit.actorId) === 'comet' && (a <= 0 || e >= 1 || orbit.period < 0)) {
      issues.push({
        level: 'error', collection: 'orbits', entity: orbit.id,
        message: `orbits#${orbit.id} comet requires a bound ellipse and a non-negative period (0 = auto)`
      })
      continue
    }

    if (e < 0) {
      bad('eccentricity', 'must be non-negative')
      continue
    }

    if (e === 1) {
      bad('eccentricity', 'must be less than 1 or greater than 1; parabolic orbits are unsupported')
      continue
    }

    // KeplerianModel intentionally treats the NullOrbit (a=0, e=0) as stationary.
    if (a === 0) {
      if (e !== 0) bad('semiMajorAxis', 'zero semiMajorAxis requires zero eccentricity for a stationary orbit')
      continue
    }

    if (e < 1 && a < 0) {
      bad('semiMajorAxis', 'must be positive for an ellipse (eccentricity < 1)')
    } else if (e > 1 && a > 0) {
      bad('semiMajorAxis', 'must be negative for a hyperbola (eccentricity > 1)')
    }
  }
}

/** Mirror KeplerianModel's gravity and period defaults before saving an unusable orbit. */
function checkOrbitGravity(db: DatabaseSnapshot, issues: ValidationIssue[]): void {
  const actors = new Map(db.actors.map(actor => [actor.id, actor]))
  const physical = new Map(db.physicalObjects.map(row => [row.actorId, row]))
  const stationary = new Map<number, string>()
  for (const orbit of db.orbits) {
    const a = Math.abs(orbit.semiMajorAxis)
    // NullOrbit returns a zero state without evaluating gravity or mean motion.
    if (!Number.isFinite(a) || !Number.isFinite(orbit.period)) continue
    if (a === 0) {
      if (orbit.eccentricity === 0) stationary.set(orbit.actorId, `orbits#${orbit.id} has zero semiMajorAxis`)
      continue
    }
    const actor = actors.get(orbit.actorId)
    const parentId = actor?.parentId
    const parent = parentId === null || parentId === undefined ? undefined : physical.get(parentId)
    const self = physical.get(orbit.actorId)
    if ((parent && !Number.isFinite(parent.mass)) || (self && !Number.isFinite(self.mass))) continue
    // Missing physical models intentionally mean zero gravity in KeplerianModel.
    const mu = parent && self ? (G * (parent.mass + self.mass)) / SolarMass : 0
    const bad = (reason: string): void => {
      issues.push({
        level: 'error', collection: 'orbits', entity: orbit.id,
        message: `orbits#${orbit.id} (actor ${orbit.actorId}, parent ${parentId ?? 'none'}) ${reason}`
      })
    }
    // Velocity still uses mu with an explicit period (including L4/L5 placements).
    if (!Number.isFinite(mu) || mu < 0) {
      bad('requires a finite non-negative gravitational parameter from actor and parent masses')
      continue
    }
    if (mu === 0) stationary.set(orbit.actorId, `orbits#${orbit.id} has zero velocity (check both masses)`)
    const meanMotion = orbit.period > 0 ? CIRCLE / orbit.period : Math.sqrt(mu / (a * a * a))
    if (!Number.isFinite(meanMotion)) bad('requires finite mean motion from period, masses and semiMajorAxis')
  }

  // PlacedNode needs both position and velocity to compute the orbital plane.
  // Either zero vector is valid for an ordinary node, but leaves L4/L5 at its origin.
  for (const placement of db.placements) {
    if (placement.lagrange !== 4 && placement.lagrange !== 5) continue
    const parentId = actors.get(placement.actorId)?.parentId
    const reason = parentId == null ? undefined : stationary.get(parentId)
    if (reason) {
      issues.push({
        level: 'error', collection: 'placements', entity: placement.id,
        message: `placements#${placement.id} (actor ${placement.actorId}) lagrange ${placement.lagrange} needs a moving parent: ${reason}`
      })
    }
  }
}

export function checkPropertyValues(db: DatabaseSnapshot, aliasByActor: Map<number, string>, issues: ValidationIssue[]): void {
  checkRequiredNumbers(db, issues)
  checkOrbitDomain(db, aliasByActor, issues)
  checkOrbitGravity(db, issues)

  for (const resource of db.resources) {
    const value = resource.colorSpace
    if (value !== undefined && value !== NoColorSpace && value !== SRGBColorSpace && value !== LinearSRGBColorSpace) {
      issues.push({
        level: 'error', collection: 'resources', entity: resource.id,
        message: `resources#${resource.id} colorSpace must be omitted, "", "srgb" or "srgb-linear"`
      })
    }
  }

  for (const rotation of db.rotationObjects) {
    if (rotation.direction !== undefined && rotation.direction !== 1 && rotation.direction !== -1) {
      issues.push({
        level: 'error', collection: 'rotationObjects', entity: rotation.id,
        message: `rotationObjects#${rotation.id} direction must be 1 or -1, got ${rotation.direction}`
      })
    }
  }

  // У чёрной дыры радиус горизонта выводится из массы, а не из хранимого radius.
  for (const phys of db.physicalObjects) {
    const alias = aliasByActor.get(phys.actorId)
    const isComet = alias === 'comet'
    if (phys.mass <= 0) {
      issues.push({
        level: isComet || alias === 'blackHole' ? 'error' : 'warning',
        collection: 'physicalObjects',
        entity: phys.id,
        message: `physicalObjects#${phys.id} (actor ${phys.actorId}) has non-positive mass: ${phys.mass}`
      })
    } else if (alias === 'blackHole' && Number.isFinite(phys.mass)) {
      const rendering = db.renderingObjects.find(row => row.actorId === phys.actorId)
      if (!hasUsableBlackHoleRadii(phys.mass, rendering?.data ?? {})) {
        const override = rendering && hasUsableBlackHoleRadii(phys.mass)
        const collection = override ? 'renderingObjects' : 'physicalObjects'
        const entity = override ? rendering.id : phys.id
        issues.push({
          level: 'error', collection, entity,
          message: `${collection}#${entity} (actor ${phys.actorId}) black hole radius or inverse scale is outside the positive WebGL range. ` +
            (override ? 'Check visualScale and disk and simulation radii.' : 'Check mass.')
        })
      }
    }
    if (phys.radius <= 0) {
      issues.push({
        level: isComet ? 'error' : 'warning',
        collection: 'physicalObjects',
        entity: phys.id,
        message: `physicalObjects#${phys.id} (actor ${phys.actorId}) has non-positive radius: ${phys.radius}`
      })
    }
    if (phys.rotationPeriod < 0) {
      issues.push({
        level: 'warning',
        collection: 'physicalObjects',
        entity: phys.id,
        message: `physicalObjects#${phys.id} (actor ${phys.actorId}) has negative rotation period`
      })
    }
  }

  for (const orbit of db.orbits) {
    // JD 2000000–3000000 покрывает годы ~763–2739; значения вне — скорее всего
    // в поле записан календарный год или секунды вместо юлианской даты
    if (!Number.isFinite(orbit.epoch) || orbit.epoch < 2000000 || orbit.epoch > 3000000) {
      issues.push({
        level: 'warning',
        collection: 'orbits',
        entity: orbit.id,
        message: `orbits#${orbit.id} (actor ${orbit.actorId}) has implausible elements epoch (expected Julian Date): ${orbit.epoch}`
      })
    }
    if (!Number.isFinite(orbit.period) || orbit.period < 0) {
      issues.push({
        level: 'warning',
        collection: 'orbits',
        entity: orbit.id,
        message: `orbits#${orbit.id} (actor ${orbit.actorId}) has invalid period (days, 0=auto): ${orbit.period}`
      })
    }
  }
}
