import type { IResource } from '@/core/models/types'
import { isValidSlopeRange } from '@/core/terrain/slopeMapFormat'

export interface SlopeInput {
  readonly actorId: number
  readonly heightPath: string
  readonly slopePath: string
  readonly radiusMeters: number
  readonly cavity: boolean
  /** Глобальный уровень для канала A. Региональные озёра берут глубину из карты высот. */
  readonly waterLevelMeters: number | undefined
}

/** Общий ресурс можно собрать один раз, если совпадают все параметры его кодирования. */
export function uniqueSlopeJobs<T extends SlopeInput>(jobs: readonly T[]): T[] {
  const uniq = new Map<string, T>()
  for (const job of jobs) {
    const previous = uniq.get(job.slopePath)
    if (!previous) uniq.set(job.slopePath, job)
    else if (
      previous.heightPath !== job.heightPath || previous.radiusMeters !== job.radiusMeters ||
      previous.cavity !== job.cavity || previous.waterLevelMeters !== job.waterLevelMeters
    ) {
      throw new Error(`У ${job.slopePath} разные параметры для акторов ${previous.actorId} и ${job.actorId}`)
    }
  }
  return [...uniq.values()]
}

/** Каждая карта из БД имеет ровно одного автора при полной перезаписи набора. */
export function assertSlopeCoverage(jobs: readonly { slopePath: string }[], resources: readonly IResource[]): void {
  const missing = new Set(resources.filter(r => r.resourceType === 'slope').map(r => r.path))
  if (!missing.size) throw new Error('В БД нет карт уклонов')
  for (const { slopePath } of jobs) {
    if (!missing.delete(slopePath)) throw new Error(`Повторная запись или неизвестная slope-карта: ${slopePath}`)
  }
  if (missing.size) throw new Error(`Пропущены slope-карты из БД: ${[...missing].join(', ')}`)
}

/** Диапазон slope-карты из строки ресурса по пути; отсутствие — ошибка (не подгонять молча). */
export function slopeRangeForPath(path: string, resources: readonly IResource[]): number {
  const row = resources.find((r) => r.resourceType === 'slope' && r.path === path)
  if (!row) throw new Error(`slope-ресурс не найден в БД: ${path}`)
  if (row.slopeRange === undefined) {
    throw new Error(`у ${path} не объявлен slopeRange — запустить rebuild-slopemaps --recommend и перенести значения в resources.ts`)
  }
  if (!isValidSlopeRange(row.slopeRange)) throw new Error(`slopeRange у ${path} вне сетки: ${row.slopeRange}`)
  return row.slopeRange
}

/**
 * Диапазоны ВСЕХ карт разом, пред-пасс перед записью файлов: первая же карта
 * без объявленного slopeRange останавливает всех — без него запись успела бы
 * перезаписать часть набора до падения на более поздней карте (полупересобранный
 * набор). Бросает как slopeRangeForPath, ничего не пишет.
 */
export function resolveSlopeRanges(
  jobs: readonly { slopePath: string }[],
  resources: readonly IResource[]
): Map<string, number> {
  const rangeByPath = new Map<string, number>()
  for (const job of jobs) {
    rangeByPath.set(job.slopePath, slopeRangeForPath(job.slopePath, resources))
  }
  return rangeByPath
}
