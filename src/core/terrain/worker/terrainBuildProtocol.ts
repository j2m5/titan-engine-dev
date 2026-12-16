import type { DetailWrap } from '../detailWrap'
import type { MidbandParams } from '../midbandParams'
import type { TerrainAuxPayload } from '../terrainAuxFormat'
import type { NearTileParams } from '../nearTileBake'
import type { PatchBounds } from '../terrainPatchGeometry'

/**
 * Протокол воркера постройки патчей. Всё в сообщениях переживает structured
 * clone: карта и компаньон — копии главного потока (буферы в transfer),
 * результат — свежие буферы воркера (тоже в transfer). Регистрация приходит
 * раньше первого build. Ответы сопоставляются по requestId, геометрия может
 * обогнать плитку ближней тени.
 */
export type ToWorkerMessage =
  | {
      type: 'registerField'
      fieldId: number
      width: number
      height: number
      minMeters: number
      maxMeters: number
      /** Тело карты Uint16. */
      data: ArrayBuffer
      /** Payload компаньона главного поля (запечённый или посчитанный) — воркер не пересчитывает. */
      aux: TerrainAuxPayload
      radiusKm: number
      midbandParams: MidbandParams
    }
  | { type: 'releaseField'; fieldId: number }
  | { type: 'buildShadow'; requestId: number; fieldId: number }
  | { type: 'buildNearTile'; requestId: number; fieldId: number; params: NearTileParams }
  | {
      type: 'build'
      requestId: number
      fieldId: number
      face: number
      i: number
      j: number
      level: number
      segments: number
      skirtDepthUnits: number
      wrap: DetailWrap
      /** null — раскладка воды (только positions); true — рельеф, родительская форма; false — рельеф, нулевые дельты и копии (корень). */
      morph: boolean | null
    }

export type FromWorkerMessage =
  | {
      type: 'built'
      requestId: number
      /** Буферы PatchArrays (Float32), раскладка как у allocateJobPatchArrays. */
      positions: ArrayBuffer
      /** Полоса (heights, midTilts, midShades): null — задание воды (morph null). */
      heights: ArrayBuffer | null
      midTilts: ArrayBuffer | null
      midShades: ArrayBuffer | null
      /** Морф-тройка (deltas vec3, midTilts vec3, midShades vec2); null — задание без морфа. */
      morph: { deltas: ArrayBuffer; midTilts: ArrayBuffer; midShades: ArrayBuffer } | null
      center: [number, number, number]
      /** Смещения домена детали на патч (center − k·W), double. */
      detailOrigin: [number, number, number]
      detailOrigin2: [number, number, number]
      bounds: PatchBounds
    }
  | {
      type: 'shadowBuilt'
      requestId: number
      /** Uint16 half-float биты низкой карты тени (terrainShadowBits). */
      bits: ArrayBuffer
      width: number
      height: number
    }
  | {
      type: 'nearTileBuilt'
      requestId: number
      /** Float32 texels², метры относительно центра плитки (nearTileBake). */
      heights: ArrayBuffer
    }
  | { type: 'nearTileCancelled'; requestId: number }
  | { type: 'fieldReady'; fieldId: number }
  | { type: 'error'; requestId: number | null; message: string }
