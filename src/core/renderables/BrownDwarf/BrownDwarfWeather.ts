import { Vector4 } from 'three'
import { getJ2000SecondsFromJD } from '@/core/helpers/jd'
import type { BrownDwarfParameters } from './BrownDwarfParameters'

export const MAX_STORMS = 5
const BELT_LIMIT = 0.85
const TWO_PI = 2 * Math.PI

/** В GLSL уходит одна фаза в радианах. Дробные секунды сохраняются и вдали от J2000. */
export function weatherPhase(epoch: number, periodHours: number): number {
  if (periodHours <= 0) return 0
  const period = periodHours * 3600
  const turns = (getJ2000SecondsFromJD(epoch) % period) / period

  return TWO_PI * (turns - Math.floor(turns))
}

function hash(x: number): number {
  const v = Math.sin(x) * 43758.5453

  return v - Math.floor(v)
}

/**
 * Статические координаты циклонов рассчитываем один раз на тело.
 * Вектор хранит y центра, долготу, обратные полуоси в координатах y и долготы.
 * Знак последней задаёт направление вращения.
 */
export function brownDwarfStorms({
  seed, bandCount, stormRadius
}: Pick<BrownDwarfParameters, 'seed' | 'bandCount' | 'stormRadius'>): Vector4[] {
  const kMax = Math.floor((BELT_LIMIT * bandCount - 0.5) * 0.5)
  const kMin = Math.ceil((-BELT_LIMIT * bandCount - 0.5) * 0.5)

  return Array.from({ length: MAX_STORMS }, (_, i) => {
    // Крупнейший вихрь занимает ближайший к экватору тёмный пояс.
    const k = i === 0 ? 0 : kMin + Math.floor(hash(i * 12.9898 + seed) * Math.max(kMax - kMin + 1, 1))
    const y = Math.max(-BELT_LIMIT, Math.min(BELT_LIMIT, (0.5 + 2 * k) / bandCount))
    const lon = TWO_PI * (hash(i * 78.233 + seed * 1.7) - 0.5)
    const radius = stormRadius * (i === 0 ? 1 : 0.34 + 0.32 * hash(i * 39.425 + seed * 2.3))
    const cosLat = Math.sqrt(1 - y * y)
    const spin = hash(i * 21.7351 + seed * 3.1) > 0.5 ? 1 : -1

    return new Vector4(y, lon, 1 / (radius * cosLat), spin * cosLat / (1.45 * radius))
  })
}
