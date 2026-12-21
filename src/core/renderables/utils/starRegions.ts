import { Vector4 } from 'three'
import type { Actor } from '@/core/models/Actor'
import { SeededRandom } from '@/core/renderables/DetailedRingStreamingSystem/SeededRandom'

/** Общая раскладка для фотосферы и оснований петель. У каждой области два полюса. */
export const STAR_REGION_COUNT = 8

/** Число гранул вдоль радиуса. Для Солнца одна гранула занимает около 1000 км.
 * Для других звёзд это визуальная оценка, у холодных звёзд зерно мельче. */
export function starGranuleScale(temperatureK: number): number {
  const relative = (5778 / Math.max(temperatureK, 1)) ** 1.17
  return Math.min(1300, Math.max(374, 696 * relative))
}

export function starSeed(model: Actor): number {
  return model.getAttribute?.('id', 0) ?? 0
}

/** xyz — направление в локальных координатах звезды, w — радиус пятна
 * в долях радиуса звезды. Генератор не зависит от порядка загрузки тел. */
export function starSpots(seed: number): Vector4[] {
  const rng = new SeededRandom(seed ^ 0x53ad2b1)
  const offset = rng.range(0, 2 * Math.PI)
  const spots: Vector4[] = []
  function pole(lon: number, lat: number, radius: number): Vector4 {
    return new Vector4(Math.cos(lat) * Math.sin(lon), Math.sin(lat), Math.cos(lat) * Math.cos(lon), radius)
  }
  for (let i = 0; i < STAR_REGION_COUNT; ++i) {
    const lon = offset + (i + rng.range(-0.31, 0.31)) * 2 * Math.PI / STAR_REGION_COUNT
    const lat = (i % 2 ? -1 : 1) * rng.range(0.10, 0.57)
    const span = rng.range(0.09, 0.23)
    const tilt = rng.range(-0.45, 0.45) * span
    const radius = 0.011 + 0.027 * rng.next() ** 1.7
    spots.push(pole(lon, lat, radius), pole(lon + span, lat + tilt, radius * rng.range(0.43, 0.83)))
  }
  return spots
}
