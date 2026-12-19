/**
 * Интеграл оптической толщи оболочки на CPU. Всё в единицах радиуса звезды.
 *
 * Двойная роль: считает нормировку ручки atmosphereDensity и служит зеркалом
 * радиального профиля giantStarShell. Локальные потоки считаются только на GPU.
 */

export type Vec3 = [number, number, number]

/** Число проб интеграла, не менее двух для поправки второго момента */
export const SHELL_STEPS: number = 7

/** Шкала высот как доля полной протяжённости оболочки */
export const SHELL_SCALE_FRACTION: number = 0.25

function dot(a: Vec3, b: Vec3): number {
  return a[0] * b[0] + a[1] * b[1] + a[2] * b[2]
}

/**
 * Плотность на расстоянии r от центра, 1 на фотосфере. Экспонента сдвинута так,
 * чтобы на верхней границе был РОВНО ноль: иначе на краю прокси виден обрыв.
 * Предусловие: h > 0 (вызывающий кламп держит atmosphereHeight в [0.01, 2]).
 */
export function shellDensity(r: number, h: number): number {
  const scale: number = h * SHELL_SCALE_FRACTION
  const floor: number = Math.exp(-h / scale)

  return Math.max(Math.exp(-(r - 1) / scale) - floor, 0) / (1 - floor)
}

function perpendicular(origin: Vec3, dir: Vec3, b: number): Vec3 {
  return [origin[0] - dir[0] * b, origin[1] - dir[1] * b, origin[2] - dir[2] * b]
}

/**
 * Толща вдоль луча до нормировки. dir обязан быть единичным.
 * clipCore = false — луч идёт сквозь фотосферу; нужно только для нормировки
 * по касательному лучу, у которого пересечение с ядром вырождено.
 *
 * Дискриминанты — через перпендикуляр к лучу: разность b² - (oo - R²) в сотнях
 * радиусов от центра теряет разряды float32 и дрожит на лимбе.
 */
export function shellOpticalDepth(origin: Vec3, dir: Vec3, h: number, clipCore: boolean = true): number {
  const b: number = dot(origin, dir)
  const outer: number = 1 + h
  const perp: Vec3 = perpendicular(origin, dir, b)
  const p2: number = dot(perp, perp)
  const discOuter: number = outer * outer - p2

  if (discOuter <= 0) return 0

  const rootOuter: number = Math.sqrt(discOuter)
  // Координата на хорде отсчитывается от основания перпендикуляра:
  // камера в b, луч идёт к +rootOuter. Даже вдали r² = p² + s².
  const start: number = Math.max(-rootOuter, b)
  let end: number = rootOuter

  if (clipCore) {
    const discCore: number = 1 - p2

    if (discCore > 0) {
      const core: number = -Math.sqrt(discCore)

      if (core > b) end = core
    }
  }

  if (end <= start) return 0

  // В u = s / sqrt(a² + s²) больше проб попадает в плотную часть слоя.
  // a² >= discOuter/2 держит 1 - u² >= 1/3, в том числе при малой h.
  const a2: number = 0.5 * Math.max(discOuter, outer * outer - 1)
  const a: number = Math.sqrt(a2)
  const lo: number = start / Math.sqrt(a2 + start * start)
  const hi: number = end / Math.sqrt(a2 + end * end)

  // У n равноотстоящих точек дисперсия (n² - 1) / 12 в единицах шага.
  // Шаг 1 / sqrt(n² - 1) даёт дисперсию 1/12, как у отрезка [0, 1].
  // Так при равных весах точно интегрируется и квадратичный член.
  const step: number = 1 / Math.sqrt(SHELL_STEPS ** 2 - 1)
  let sum: number = 0

  for (let i = 0; i < SHELL_STEPS; i++) {
    const q: number = 0.5 + (i + 0.5 - 0.5 * SHELL_STEPS) * step
    const u: number = lo + (hi - lo) * q
    const w: number = 1 / Math.sqrt(1 - u * u)
    const s: number = a * u * w
    const r: number = Math.sqrt(p2 + s * s)

    sum += w ** 3 * shellDensity(r, h)
  }

  return sum * a * (hi - lo) / SHELL_STEPS
}

/** Множитель, при котором касательный луч набирает ровно tangentTau */
export function shellDensityScale(h: number, tangentTau: number): number {
  const tangent: number = shellOpticalDepth([-(2 + h), 1, 0], [1, 0, 0], h, false)

  return tangent > 0 ? tangentTau / tangent : 0
}
