import { toThreeJSUnits } from '@/core/helpers/scaling'

export interface BlackHoleRadiusOptions {
  /** Художественный множитель визуального размера, не влияет на массу. По умолчанию 1 */
  visualScale?: number
  /** Внутренний радиус аккреционного диска, км. По умолчанию вычисляется: 3·rsVisual (ISCO) */
  diskInnerRadius?: number
  /** Внешний радиус аккреционного диска, км. По умолчанию вычисляется: 14·rsVisual */
  diskOuterRadius?: number
  /** Радиус зоны симуляции лензирования (bounding-сфера), км. По умолчанию: max(27·rsVisual, 2·diskOuterRadius) */
  simulationRadius?: number
}

/**
 * Меш описан вокруг аналитической сферы зоны: многогранник 64×32 лежит внутри
 * неё до 0.5 % радиуса, и без запаса между гранями и сферой оставалась бы
 * полоска фона без сдвига (снаружи проход сдвигает только при b > R).
 * Лишнее фрагментник режет discard по b > simulationRs
 */
export const MESH_MARGIN: number = 1.008

/** Гравитационная постоянная в СИ, м³/(кг·с²). Проектная G — гауссова и для метрики не годится */
const GRAVITATIONAL_CONSTANT_SI: number = 6.6743e-11
/** Скорость света в СИ, м/с */
const LIGHT_SPEED_SI: number = 2.99792458e8

/** Внутренний радиус диска по умолчанию: ISCO = 3·rs */
const DISK_INNER_FACTOR: number = 3.0
/** Внешний радиус диска по умолчанию: 14·rs */
const DISK_OUTER_FACTOR: number = 14.0
/** Радиус зоны симуляции по умолчанию: 27·rs */
const SIMULATION_FACTOR: number = 27.0
/** Запас зоны симуляции относительно внешнего радиуса диска (касательные лучи изгибаются по дуге) */
export const SIMULATION_DISK_MARGIN: number = 2.0
/** Нижний кламп внутреннего радиуса диска: ниже фотонной сферы (1.5·rs) диск не живёт */
const DISK_INNER_MIN_FACTOR: number = 1.6
/** Радиус тени Шварцшильда: √27/2 ≈ 2.598·rs */
const SHADOW_FACTOR: number = Math.sqrt(27) / 2

/** Радиус Шварцшильда rs = 2GM/c² в километрах из массы в килограммах */
export function schwarzschildRadiusKm(massKg: number): number {
  return (2 * GRAVITATIONAL_CONSTANT_SI * massKg) / (LIGHT_SPEED_SI * LIGHT_SPEED_SI) / 1000
}

/**
 * Общий расчёт для редактора и рендера. Валидация должна учитывать те же
 * значения по умолчанию и ограничения диска, что и при создании меша.
 */
export function resolveBlackHoleRadii(massKg: number, data: BlackHoleRadiusOptions, warn?: (message: string) => void) {
  const schwarzschildRadius = schwarzschildRadiusKm(massKg)
  const visualScale = data.visualScale ?? 1
  const rsVisual = schwarzschildRadius * visualScale
  const shadowRadius = SHADOW_FACTOR * rsVisual

  const innerMin = DISK_INNER_MIN_FACTOR * rsVisual
  let inner = data.diskInnerRadius ?? DISK_INNER_FACTOR * rsVisual
  if (inner < innerMin) {
    warn?.(`diskInnerRadius ${inner} км ниже фотонной сферы, кламп до ${innerMin} км`)
    inner = innerMin
  }
  let outer = data.diskOuterRadius ?? DISK_OUTER_FACTOR * rsVisual
  if (outer <= inner) {
    const fixed = inner * 2
    warn?.(`diskOuterRadius ${outer} км не превышает внутренний радиус, кламп до ${fixed} км`)
    outer = fixed
  }
  const simulationRadius = data.simulationRadius ?? Math.max(SIMULATION_FACTOR * rsVisual, SIMULATION_DISK_MARGIN * outer)
  return {
    schwarzschildRadius, visualScale, rsVisual, shadowRadius,
    diskInnerRadius: inner, diskOuterRadius: outer, simulationRadius
  }
}

export function hasUsableBlackHoleRadii(massKg: number, data: Record<string, unknown> = {}): boolean {
  const options: BlackHoleRadiusOptions = {}
  for (const key of ['visualScale', 'diskInnerRadius', 'diskOuterRadius', 'simulationRadius'] as const) {
    const value = data[key]
    if (value == null) continue
    if (typeof value !== 'number' || !Number.isFinite(value)) return false
    options[key] = value
  }

  // И вершины мешей, и uniforms WebGL получают float32. Проверяем также
  // обратный масштаб, даже если исходный радиус помещается в float32.
  const r = resolveBlackHoleRadii(massKg, options)
  const units = toThreeJSUnits(r.rsVisual)
  return [
    units, 1 / units,
    toThreeJSUnits(r.shadowRadius), toThreeJSUnits(r.diskOuterRadius),
    toThreeJSUnits(r.simulationRadius) * MESH_MARGIN,
    r.diskInnerRadius / r.rsVisual, r.diskOuterRadius / r.rsVisual, r.simulationRadius / r.rsVisual
  ].every(value => {
    const gpu = Math.fround(value)
    return gpu > 0 && Number.isFinite(gpu)
  })
}
