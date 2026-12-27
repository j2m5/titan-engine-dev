import { CUBE_FACES, TERRAIN_PATCH_SEGMENTS } from './cubeSphere'
import type { HeightMapData } from './heightMapFormat'

/** Уровень первого ряда пирамид. Отбор всегда доходит как минимум до него. */
export const TERRAIN_QUADTREE_MIN_LEVEL = 1

/**
 * Калибровка провиса и глубина пирамид .aux. При увеличении глубины
 * отбора файлы остаются валидными. Более мелкие узлы наследуют максимум
 * предка на этом уровне, а ошибку уточняют по terrainLevelScale.
 */
export const TERRAIN_MODEL_LEVEL = 6

/** Спектр процедурного шума фиксирован на L8 независимо от глубины уточнения. */
export const TERRAIN_RELIEF_MODEL_LEVEL = 8

/** Вода и поверхность без геологических форм не требуют дополнительных уровней. */
export const TERRAIN_QUADTREE_MAX_LEVEL = 10
export const TERRAIN_LANDFORM_MAX_LEVEL = 12

/** Дополнительные уровни у камеры дают шаг около 20 м на крупных телах. */
export function landformDetailLevel(stepAtBaseMeters: number): number {
  const extra = Math.max(0, Math.round(Math.log2(stepAtBaseMeters / 20)))
  return Math.min(TERRAIN_LANDFORM_MAX_LEVEL, TERRAIN_QUADTREE_MAX_LEVEL + extra)
}

/**
 * Калибровка данных .aux. При изменении численных правил провиса, ошибок
 * или покрытия узлов нужно поднять версию модели, даже если формат тот же.
 * Глубина отбора видимых узлов не влияет на калибровку.
 */
export const TERRAIN_SAG_MODEL_VERSION = 3
export const CLEARANCE_MARGIN_METERS = 5
export const CLEARANCE_GRID_BASE_SEGMENTS = 1024
export const TERRAIN_MAX_LEVEL_EQUATOR_SEGMENTS = terrainEquatorSegmentsAtLevel(TERRAIN_MODEL_LEVEL)

/** Экватор проходит через четыре грани кубосферы. */
export function terrainEquatorSegmentsAtLevel(level: number, segments = TERRAIN_PATCH_SEGMENTS): number {
  return 4 * 2 ** level * segments
}

/** Размер блока свёртки в текселях. Ширина окна провиса зависит от широты отдельно. */
export function terrainBlockTexels(width: number): number {
  return Math.max(1, Math.round(width / CLEARANCE_GRID_BASE_SEGMENTS))
}

/** Отношение размахов в окнах 2×2 и 1×1 блока даёт 2^H. Для плоской карты берём H = 1. */
export function terrainHurst(p99Wide: number, p99Narrow: number): number {
  if (p99Wide > 0 && p99Narrow > 0) return Math.min(1, Math.max(0.5, Math.log2(p99Wide / p99Narrow)))
  return 1
}

/** До масштаба текселя размах меняется как шаг^H, внутри текселя интерполяция линейна. */
export function terrainLevelScale(width: number, level: number, block: number, hurst: number): number {
  const stepTexels = width / terrainEquatorSegmentsAtLevel(level)

  return Math.min(1, Math.max(stepTexels, 1) / block) ** hurst * Math.min(1, stepTexels)
}

/** Обе пирамиды хранят узлы по граням, внутри грани — по уровням, затем по i и j. */
export function pyramidLevelOffset(level: number): number {
  return (4 ** level - 4 ** TERRAIN_QUADTREE_MIN_LEVEL) / 3
}

export const FACE_NODE_COUNT = pyramidLevelOffset(TERRAIN_MODEL_LEVEL + 1)
export const TERRAIN_PYRAMID_SIZE = CUBE_FACES * FACE_NODE_COUNT

// Индекс запрашивается для каждого видимого узла при каждом обходе дерева.
const PYRAMID_LEVELS = Array.from({ length: TERRAIN_MODEL_LEVEL + 1 }, (_, level) => ({
  offset: pyramidLevelOffset(level),
  side: 2 ** level
}))

/** Глубже запечённого уровня обе оценки читаются из одной ячейки предка. */
export function pyramidNodeIndex(face: number, level: number, i: number, j: number): number {
  const storedLevel = Math.min(level, TERRAIN_MODEL_LEVEL)
  const shift = level - storedLevel
  const { offset, side } = PYRAMID_LEVELS[storedLevel]
  return face * FACE_NODE_COUNT + offset + (i >> shift) * side + (j >> shift)
}

/** Размер резидентных данных с учётом ещё не рассчитанного .aux, без чтения карты и аллокаций. */
export function terrainAuxByteLength(
  map: Pick<HeightMapData, 'width' | 'height' | 'minMeters' | 'maxMeters' | 'aux'>
): number {
  const aux = map.aux
  if (aux) {
    return (
      aux.clearanceGrid.byteLength +
      aux.levelErrorMeters.byteLength +
      (aux.nodeMaxHeightMetersPyramid?.byteLength ?? 0) +
      (aux.nodeErrorMetersPyramid?.byteLength ?? 0)
    )
  }
  const block = terrainBlockTexels(map.width)
  const gridCells = Math.ceil(map.width / block) * Math.ceil(map.height / block)
  const pyramidCells = map.minMeters === map.maxMeters ? 0 : TERRAIN_PYRAMID_SIZE
  return (
    gridCells * Float32Array.BYTES_PER_ELEMENT +
    (TERRAIN_MODEL_LEVEL + 1) * Float64Array.BYTES_PER_ELEMENT +
    2 * pyramidCells * Float32Array.BYTES_PER_ELEMENT
  )
}
