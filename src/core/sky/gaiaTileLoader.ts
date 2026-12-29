import { GAIA_LAST_FILE_LEVEL, gaiaTileByteLength, type GaiaTile } from '@/core/sky/gaiaTiles'

export type GaiaTileFetcher = (tile: GaiaTile, signal?: AbortSignal) => Promise<ArrayBuffer>

export interface GaiaLoadResult {
  loaded: number
  failed: GaiaTile[]
  /** Пробный запрос не прошёл, остальные тайлы не запрашивались */
  aborted: boolean
  /** Владелец отменил загрузку; это не ошибка доступности тайлов */
  cancelled: boolean
}

/**
 * Сначала проба доступности архива, затем базовые грани и только после них детали.
 * При дозагрузке известного архива проба не нужна — проверяем все пропуски.
 * Тайл неверной длины (HTML-заглушка dev-сервера) — отказ.
 * Разбор — без копии: платформы WebGL little-endian, как и данные.
 * Отмена останавливает запросы, повторы и очередь; поздние ответы отбрасываются.
 */
export async function loadGaiaTiles(
  tiles: readonly GaiaTile[],
  fetchTile: GaiaTileFetcher,
  onTile: (tile: GaiaTile, data: Uint32Array) => void,
  { concurrency = 6, retries = 2, probeFirst = true, signal }: {
    concurrency?: number
    retries?: number
    probeFirst?: boolean
    signal?: AbortSignal
  } = {}
): Promise<GaiaLoadResult> {
  const failed: GaiaTile[] = []
  let loaded = 0
  const result = (): GaiaLoadResult => ({ loaded, failed, aborted: false, cancelled: signal?.aborted ?? false })

  const attempt = async (tile: GaiaTile): Promise<boolean> => {
    for (let i = 0; i <= retries; i++) {
      if (signal?.aborted) return false
      try {
        const buffer = await fetchTile(tile, signal)
        if (signal?.aborted) return false
        if (buffer.byteLength !== gaiaTileByteLength(tile)) {
          throw new Error(`${tile.name}: ${buffer.byteLength} байт`)
        }
        onTile(tile, new Uint32Array(buffer))
        if (signal?.aborted) return false
        loaded++
        return true
      } catch {
        if (signal?.aborted) return false
        // следующая попытка
      }
    }
    failed.push(tile)
    return false
  }

  const base = tiles.filter(tile => tile.level === GAIA_LAST_FILE_LEVEL)
  const details = tiles.filter(tile => tile.level !== GAIA_LAST_FILE_LEVEL)
  if (probeFirst) {
    const probe = (base.length ? base : details).shift()
    if (probe && !(await attempt(probe))) {
      return signal?.aborted ? result() : { ...result(), failed: [...tiles], aborted: true }
    }
  }

  const loadGroup = async (group: GaiaTile[]): Promise<void> => {
    let next = 0
    const worker = async (): Promise<void> => {
      while (next < group.length && !signal?.aborted) {
        await attempt(group[next++])
      }
    }
    await Promise.all(Array.from({ length: Math.min(concurrency, group.length) }, worker))
  }
  await loadGroup(base)
  if (!failed.length && !signal?.aborted) await loadGroup(details)
  return result()
}
