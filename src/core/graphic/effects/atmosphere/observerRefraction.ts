import { MathUtils, Vector3 } from 'three'
import {
  type AtmosphereConfig,
  DEFAULT_HORIZON_SHIMMER,
  EARTH_REFRACTIVITY,
  MAX_HORIZON_SHIMMER
} from '@/core/renderables/Atmosphere/AtmosphereConfig'
import type { AtmosphereEntry } from '@/core/services/AtmosphereRegistry'
import { SpaceScale } from '@/core/constants'

/** Параметры углового преобразования. В пределе малых углов наклон равен углу в радианах. */
export interface ObserverRefraction {
  readonly up: Vector3
  readonly topKm: number
  readonly rise: number
  readonly width: number
  readonly shimmer: number
  readonly phase: number
}

/** Верхняя граница столба на лучах ниже касательной, общая с вершинником. */
export const MAX_COLUMN = 3

// Два фронта в мировых осях. У прицела и у вершин один спектр и одна фаза.
export const SKY_WAVES = [
  { axis: new Vector3(741, -536, 659), speed: 7, weight: 0.56 },
  { axis: new Vector3(-922, 1203, 537), speed: -11, weight: 0.44 }
] as const

/** Парное преобразование для подписей (вперёд) и кликов (назад). Меняет единичный луч на месте. */
export function bendDirection(ray: Vector3, view: ObserverRefraction, toApparent: boolean): Vector3 {
  const { up, width, shimmer, phase } = view
  const vertical = up.dot(ray)
  const span = Math.sqrt(Math.max(0, 1 - vertical * vertical))
  if (span < 1e-5) return ray
  let rise = view.rise
  if (shimmer) {
    let wave = 0
    for (const { axis, speed, weight } of SKY_WAVES) {
      const azimuth = (axis.dot(ray) - vertical * axis.dot(up)) / span
      wave += weight * Math.sin(azimuth + speed * phase)
    }
    rise *= 1 + shimmer * wave
  }
  const x = vertical / (span * width)
  const c = toApparent ? 1 + (2 * rise) / width : 1
  const root = Math.sqrt(x * x + c)
  const column = x >= 0 ? 1 / (root + x) : (root - x) / c
  const shift = Math.min(MAX_COLUMN, column) * rise
  return ray.addScaledVector(up, span * (toApparent ? shift : -shift)).normalize()
}

export function refractionAtCamera(
  entries: readonly AtmosphereEntry[],
  cameraWorld: Vector3,
  phase = 0
): ObserverRefraction | undefined {
  const center = new Vector3()
  for (const entry of entries) {
    if (!entry.ready) continue
    center.setFromMatrixPosition(entry.object.matrixWorld).sub(cameraWorld)
    if (center.lengthSq() >= (SpaceScale * entry.config.topRadius) ** 2) continue
    const view = observerRefraction(entry.config, center.multiplyScalar(1 / SpaceScale), phase)
    if (view) return view
  }
}

export function maxRefraction(view: ObserverRefraction): number {
  return MAX_COLUMN * view.rise * (1 + view.shimmer)
}

/**
 * Вдоль горизонтального луча высота растёт как s²/(2R). Интеграл градиента
 * показателя преломления ν exp(−h/H) даёт ν sqrt(πR/(2H)) в первом порядке.
 * Масштаб изменения по углу задаёт √(2H/R). Локальное приближение для
 * наблюдателя в оболочке, без трассировки каустик и температурных инверсий.
 */
export function observerRefraction(
  config: AtmosphereConfig,
  centerKm: Vector3,
  phase = 0
): ObserverRefraction | undefined {
  const radius = centerKm.length()
  const top = config.topRadius
  if (!(radius > 0 && radius >= config.bottomRadius - 1e-6 && radius < top)) return

  // Старые и новые конфиги без n − 1 получают оценку по молекулярному
  // рассеянию. Пыль (Mie), экспозиция и цвет звезды в неё не входят.
  const nu = config.refractivity ?? EARTH_REFRACTIVITY * (config.rayleighScattering[1] / 0.013558)
  const [base, gas] = config.rayleighDensity
  const height = -1 / gas.expScale
  if (!(nu > 0 && Number.isFinite(nu) && height > 0 && Number.isFinite(height))) return

  // У рельефа adjustAtmosphereForTerrainFloor добавляет нижний слой
  // постоянной плотности, у гигантов withGiantFloor смещает начало отсчёта.
  const datum = config.bottomRadius + (config.densityOriginKm ?? 0) + base.width
  const altitude = Math.max(0, radius - datum)
  const width = Math.sqrt((2 * height) / radius)
  const taper = MathUtils.smoothstep(top - radius, 0, height)
  const rise = ((nu * Math.sqrt(Math.PI)) / width) * Math.exp(-altitude / height) * taper
  if (!(rise > 0 && Number.isFinite(rise))) return
  const shimmer = config.horizonShimmer ?? DEFAULT_HORIZON_SHIMMER
  return Object.freeze({
    up: Object.freeze(centerKm.clone().multiplyScalar(-1 / radius)),
    topKm: top,
    // Глубокие непрозрачные слои выходят за пределы слабой рефракции.
    rise: Math.min(rise, 0.022, 0.44 * width),
    width,
    phase,
    shimmer: Number.isFinite(shimmer)
      ? MathUtils.clamp(shimmer, 0, MAX_HORIZON_SHIMMER) * Math.exp((-3 * altitude) / height)
      : 0
  })
}
