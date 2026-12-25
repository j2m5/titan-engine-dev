import { clamp, smoothstep } from 'three/src/math/MathUtils'
import { Actor } from '@/core/models/Actor'
import { readRenderingData } from '@/core/helpers/renderingData'
import { IWhiteDwarfRenderingObject } from '@/core/models/types'

export const WHITE_DWARF_DEFAULT_TEMPERATURE_K = 15000
/** Общая калибровка видимой яркости относительно обычных звёзд. */
export const WHITE_DWARF_DISPLAY_SCALE = 0.5

export interface WhiteDwarfParameters {
  temperature: number
  exposureBias: number
  /** Барометрическая высота в радиусах звезды. */
  scaleHeight: number
  /** Число гранул на радиус и амплитуда в линейном свете. */
  granulation: { frequency: number, contrast: number } | null
}

/** H/R = kT/(m g R). Состав и степень ионизации приближённые. */
function pressureScaleHeight(temperature: number, helium: boolean, radiusKm: number, massKg: number): number {
  if (!Number.isFinite(radiusKm) || radiusKm <= 0) return 0

  const radius = radiusKm * 1000
  // При неизвестной массе используем характерную для карликов log g = 8 (СГС).
  const gravity = Number.isFinite(massKg) && massKg > 0 ? 6.6743e-11 * massKg / (radius * radius) : 1e6
  const electrons = helium ? 2 * smoothstep(temperature, 18000, 50000) : smoothstep(temperature, 9000, 20000)
  const particleMass = (helium ? 4 : 1) / (1 + electrons)

  return 8314 * temperature / (particleMass * gravity * radius)
}

/**
 * Приближение характера конвекции для визуализации по моделям DA и DB
 * (Tremblay et al. 2013, Cukanovaite et al. 2018, табл. 1 и рис. 8).
 * У He максимум контраста смещён к более высоким температурам.
 */
function granulation(
  temperature: number,
  helium: boolean,
  scaleHeight: number
): WhiteDwarfParameters['granulation'] {
  const convection = 1 - (helium
    ? smoothstep(temperature, 30000, 38000)
    : smoothstep(temperature, 12000, 16000))
  if (!convection || !scaleHeight) return null

  const activity = helium
    ? smoothstep(temperature, 11000, 23000)
    : smoothstep(temperature, 6000, 11500)

  return {
    // Характерный диаметр ячейки порядка десяти шкал высоты.
    frequency: clamp(0.1 / scaleHeight, 100, 100000),
    // Экранный контраст усилен для чтения мелких деталей после тонмаппинга.
    contrast: convection * (0.25 + 0.14 * activity)
  }
}

export function whiteDwarfParameters(actor: Actor): WhiteDwarfParameters {
  const data = readRenderingData<IWhiteDwarfRenderingObject>(actor)
  const physical = actor.physicalObject
  const value = physical?.getAttribute('temperature')
  const temperature = typeof value === 'number' && Number.isFinite(value) && value > 0
    ? value
    : WHITE_DWARF_DEFAULT_TEMPERATURE_K
  const bias = data?.exposureBias ?? 1
  const helium = data?.atmosphere === 'helium'
  const scaleHeight = pressureScaleHeight(
    temperature, helium, physical?.getAttribute('radius') ?? 0, physical?.getAttribute('mass') ?? 0
  )

  return {
    temperature,
    exposureBias: Number.isFinite(bias) ? Math.max(bias, 0) : 1,
    scaleHeight,
    granulation: granulation(temperature, helium, scaleHeight)
  }
}
