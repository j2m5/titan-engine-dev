import type { IActor, IPhysicalObject, IRenderingObject } from '@/core/models/types'
import { MAX_HORIZON_SHIMMER } from '@/core/renderables/Atmosphere/AtmosphereConfig'
import type { ValidationIssue } from './validationTypes'

/** Спектральные тройки атмосферы: [R, G, B], конечные числа */
const ATMOSPHERE_TRIPLES = [
  'solarIrradiance',
  'rayleighScattering',
  'mieScattering',
  'mieExtinction',
  'absorptionExtinction',
  'groundAlbedo'
] as const

/** Плотностные профили атмосферы: строго пара слоёв [layer0, layer1] */
const ATMOSPHERE_DENSITY_PAIRS = ['rayleighDensity', 'mieDensity', 'absorptionDensity'] as const

const DENSITY_LAYER_FIELDS = ['width', 'expTerm', 'expScale', 'linearTerm', 'constantTerm'] as const

function isDensityLayer(value: unknown): boolean {
  if (typeof value !== 'object' || value === null) return false
  return DENSITY_LAYER_FIELDS.every((f) => Number.isFinite((value as Record<string, unknown>)[f]))
}

/**
 * Форма данных выбранных атмосфер: битая структура
 * не ловится типами (data — свободный JSON) и роняет LUT-генератор в рантайме.
 */
export function checkAtmosphereShapes(
  rows: IRenderingObject[],
  issues: ValidationIssue[]
): void {
  for (const row of rows) {
    const bad = (field: string, reason: string): void => {
      issues.push({
        level: 'error',
        collection: 'renderingObjects',
        entity: row.id,
        message: `renderingObjects#${row.id} (actor ${row.actorId}) atmosphere data.${field} ${reason}`
      })
    }

    for (const field of ATMOSPHERE_TRIPLES) {
      const v = row.data[field]
      if (!Array.isArray(v) || v.length !== 3 || !v.every((x: unknown) => Number.isFinite(x))) {
        bad(field, 'must be a [R, G, B] triple of finite numbers')
      }
    }

    for (const field of ATMOSPHERE_DENSITY_PAIRS) {
      const v = row.data[field]
      if (!Array.isArray(v) || v.length !== 2 || !v.every(isDensityLayer)) {
        bad(field, 'must be a pair of density layers [layer0, layer1]')
      }
    }

    for (const field of ['sunAngularRadius', 'miePhaseFunctionG', 'muSMin']) {
      if (typeof row.data[field] !== 'number' || !Number.isFinite(row.data[field])) {
        bad(field, 'must be a finite number')
      }
    }

    for (const field of ['refractivity', 'horizonShimmer']) {
      const value = row.data[field]
      if (value === undefined) continue
      if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) {
        bad(field, 'must be a non-negative finite number')
      } else if (field === 'horizonShimmer' && value > MAX_HORIZON_SHIMMER) {
        bad(field, `must not exceed ${MAX_HORIZON_SHIMMER}`)
      }
    }

    const spacing = row.data.hazeLayerSpacingKm
    if (spacing !== undefined) {
      const { bottomRadius, topRadius } = row.data
      if (typeof spacing !== 'number' || !Number.isFinite(spacing) || spacing <= 0 ||
          (typeof topRadius === 'number' && typeof bottomRadius === 'number' && spacing > topRadius - bottomRadius)) {
        bad('hazeLayerSpacingKm', 'must be positive and fit within the atmosphere')
      }
    }

    const scat = row.data.mieScattering
    const ext = row.data.mieExtinction
    if (Array.isArray(scat) && Array.isArray(ext) && scat.length === 3 && ext.length === 3) {
      if (scat.some((s: number, i: number) => Number.isFinite(s) && Number.isFinite(ext[i]) && s > ext[i] + 1e-12)) {
        issues.push({
          level: 'warning',
          collection: 'renderingObjects',
          entity: row.id,
          message: `renderingObjects#${row.id} (actor ${row.actorId}) mie extinction is below scattering (unphysical: extinction = scattering + absorption)`
        })
      }
    }
  }
}

/**
 * Якорь атмосферы: bottomRadius обязан совпадать с радиусом родительской
 * планеты. Аналитическая «земля» шейдера Брунетона и меш планеты — две
 * независимые сферы; рассогласование даёт видимый шов на горизонте —
 * атмосфера «отлипает» от поверхности (кейс Yavin Prime: 195550 vs 195500).
 * Заодно: bottom < top, иначе LUT-генератор молча производит NaN
 * (H = √(top² − bottom²)).
 */
export function checkAtmosphereAnchoring(
  renderingObjects: IRenderingObject[],
  actors: IActor[],
  physicalObjects: IPhysicalObject[],
  issues: ValidationIssue[]
): void {
  const parentIdByActor = new Map<number, number | null>()
  for (const a of actors) parentIdByActor.set(a.id, a.parentId)

  const physByActor = new Map<number, IPhysicalObject>()
  for (const p of physicalObjects) physByActor.set(p.actorId, p)

  for (const row of renderingObjects) {
    const bottom: unknown = row.data.bottomRadius
    const top: unknown = row.data.topRadius

    if (
      typeof bottom !== 'number' ||
      typeof top !== 'number' ||
      !Number.isFinite(bottom) ||
      !Number.isFinite(top) ||
      bottom <= 0 ||
      top <= bottom
    ) {
      issues.push({
        level: 'error',
        collection: 'renderingObjects',
        entity: row.id,
        message:
          `renderingObjects#${row.id} (actor ${row.actorId}) atmosphere radii invalid: ` +
          `bottomRadius=${bottom}, topRadius=${top} (expected 0 < bottom < top)`
      })
      continue
    }

    const parentId = parentIdByActor.get(row.actorId)
    const parentPhys = parentId !== null && parentId !== undefined ? physByActor.get(parentId) : undefined
    if (!parentPhys || !Number.isFinite(parentPhys.radius)) continue

    if (Math.abs(bottom - parentPhys.radius) > Math.abs(parentPhys.radius) * 1e-9) {
      issues.push({
        level: 'error',
        collection: 'renderingObjects',
        entity: row.id,
        message:
          `renderingObjects#${row.id} (actor ${row.actorId}) atmosphere bottomRadius=${bottom} ` +
          `!= parent planet radius=${parentPhys.radius} — atmosphere will visually detach from the surface`
      })
    }
  }
}

/**
 * Протяжённость атмосферы задаёт ШКАЛА ВЫСОТ, а не topRadius.
 *
 * Плотность вещества — exp(−h/H), где H = −1/expScale. Видимая на лимбе
 * полоса набирается за первые ~7 шкал: выше оптическая толща падает ниже
 * порога, и оболочка там пуста. topRadius — только внешняя граница меша и
 * области определения LUT, собственной толщины он не даёт. Отсюда ловушка,
 * ради которой заведено правило: у тела с земной H (8–25 км) и большим
 * радиусом атмосфера выходит волосяной линией (Явин Прайм: 7H = 0.09% R,
 * доли пикселя на диске), а попытка «раздуть» её ростом topRadius не меняет
 * ничего — растёт только пустая оболочка. Толстая атмосфера газового
 * гиганта делается ростом H с пропорциональным ростом оболочки.
 *
 * Отсюда обе границы отношения оболочка/H:
 *   > MAX — за 20 шкал плотность 2·10⁻⁹, дальше оболочка пуста: topRadius
 *           тут можно только уменьшить, видимую атмосферу растит H;
 *   < MIN — профиль обрезан на плотности e⁻⁵ ≈ 7·10⁻³, на границе меша
 *           виден жёсткий край вместо плавного схода в вакуум.
 *
 * Вещество с нулевыми коэффициентами (у половины базы это озоновый слой)
 * в счёт не идёт: его профиль на картинку не влияет.
 */
const SHELL_SCALE_HEIGHTS_MIN = 5
const SHELL_SCALE_HEIGHTS_MAX = 20

/** Шкала высот exp-профиля идиомы expLayer() в км; 0 — профиль не экспоненциальный. */
function exponentialScaleHeight(profile: unknown): number {
  if (!Array.isArray(profile) || profile.length !== 2) return 0

  const top: unknown = profile[1]
  if (typeof top !== 'object' || top === null) return 0

  const { expScale, expTerm } = top as { expScale?: unknown; expTerm?: unknown }
  if (typeof expScale !== 'number' || typeof expTerm !== 'number') return 0
  if (!Number.isFinite(expScale) || expScale >= 0 || expTerm === 0) return 0

  return -1 / expScale
}

/** Вещество влияет на картинку, только если хоть один его коэффициент положителен. */
function isActiveSpecies(coefficients: unknown): boolean {
  return Array.isArray(coefficients) && coefficients.some((x: unknown) => typeof x === 'number' && x > 0)
}

export function checkAtmosphereExtent(
  rows: IRenderingObject[],
  issues: ValidationIssue[]
): void {
  for (const row of rows) {
    const bottom: unknown = row.data.bottomRadius
    const top: unknown = row.data.topRadius

    // Битые радиусы уже отчитаны якорем — здесь молча пропускаем
    if (typeof bottom !== 'number' || typeof top !== 'number' || !(top > bottom)) continue

    const scaleHeights: number[] = []
    if (isActiveSpecies(row.data.rayleighScattering)) {
      scaleHeights.push(exponentialScaleHeight(row.data.rayleighDensity))
    }
    if (isActiveSpecies(row.data.mieExtinction)) {
      scaleHeights.push(exponentialScaleHeight(row.data.mieDensity))
    }
    if (isActiveSpecies(row.data.absorptionExtinction)) {
      scaleHeights.push(exponentialScaleHeight(row.data.absorptionDensity))
    }

    const scaleHeight = Math.max(0, ...scaleHeights)
    if (scaleHeight <= 0) continue

    const shell = top - bottom
    const shells = shell / scaleHeight

    const head =
      `renderingObjects#${row.id} (actor ${row.actorId}) atmosphere shell ${shell.toFixed(0)} km ` +
      `= ${shells.toFixed(1)} scale heights (H=${scaleHeight.toFixed(1)} km)`

    if (shells > SHELL_SCALE_HEIGHTS_MAX) {
      issues.push({
        level: 'warning',
        collection: 'renderingObjects',
        entity: row.id,
        message:
          `${head}: above ${SHELL_SCALE_HEIGHTS_MAX} the shell is vacuum — raising topRadius ` +
          `adds nothing, visible thickness grows with the density scale height`
      })
    } else if (shells < SHELL_SCALE_HEIGHTS_MIN) {
      issues.push({
        level: 'warning',
        collection: 'renderingObjects',
        entity: row.id,
        message:
          `${head}: the profile is cut at density ${Math.exp(-shells).toExponential(1)} — ` +
          `a hard edge shows at the shell boundary`
      })
    }
  }
}
