import { Vector2, Vector3 } from 'three'
import { CUBE_FACES, cubeFaceDirection } from './cubeSphere'
import type { HeightMapData } from './heightMapFormat'
import type { TerrainAuxPayload } from './terrainAuxFormat'
import {
  CLEARANCE_MARGIN_METERS,
  FACE_NODE_COUNT,
  TERRAIN_MODEL_LEVEL,
  TERRAIN_PYRAMID_SIZE,
  TERRAIN_QUADTREE_MIN_LEVEL,
  pyramidLevelOffset,
  terrainBlockTexels,
  terrainHurst,
  terrainLevelScale
} from './terrainHeightModel'
import { terrainDirectionToUv } from './terrainMapSampling'
import { TerrainSagRow } from './terrainSag'

interface BlockLayout {
  block: number
  blocksX: number
  blocksY: number
}

/** Временные минимумы и максимумы блоков в единицах Uint16. В .aux они не входят. */
interface BlockGrid extends BlockLayout {
  blockMin: Uint16Array
  blockMax: Uint16Array
}

/**
 * Общий расчёт для офлайн-запекания и загрузки без готового компаньона.
 * Зависит только от карты высот. Радиус и процедурные слои применяются при чтении поля.
 */
export function buildTerrainAux(map: HeightMapData): TerrainAuxPayload {
  const block = terrainBlockTexels(map.width)
  const blocksX = Math.ceil(map.width / block)
  const blocksY = Math.ceil(map.height / block)
  if (map.minMeters === map.maxMeters) {
    // У постоянной высоты нет провиса карты и пирамид. Разность границ
    // сохраняет знак нуля в .aux при диапазоне от +0 до −0.
    const zero = map.maxMeters - map.minMeters
    return {
      blocksX,
      blocksY,
      maxClearanceMeters: CLEARANCE_MARGIN_METERS,
      maxSagMeters: zero,
      clearanceGrid: new Float32Array(blocksX * blocksY).fill(CLEARANCE_MARGIN_METERS),
      levelErrorMeters: new Float64Array(TERRAIN_MODEL_LEVEL + 1).fill(zero, TERRAIN_QUADTREE_MIN_LEVEL),
      nodeMaxHeightMetersPyramid: null,
      nodeErrorMetersPyramid: null
    }
  }

  const metersPerRaw = (map.maxMeters - map.minMeters) / 65535
  const { blocks, clearanceGrid, maxClearanceMeters, maxSagMeters } = buildClearanceGrid(
    map,
    { block, blocksX, blocksY },
    metersPerRaw
  )
  const { levelErrorMeters, wideAnchor } = buildLevelErrors(map.width, blocks, metersPerRaw)
  return {
    blocksX,
    blocksY,
    maxClearanceMeters,
    maxSagMeters,
    clearanceGrid,
    levelErrorMeters,
    ...buildNodePyramids(map, blocks, metersPerRaw, levelErrorMeters, wideAnchor)
  }
}

/** За один обход строк получаем экстремумы высот и максимальный провис каждого блока. */
function buildClearanceGrid(map: HeightMapData, layout: BlockLayout, metersPerRaw: number) {
  const { width, height, data } = map
  const { block, blocksX, blocksY } = layout
  const blockMin = new Uint16Array(blocksX * blocksY).fill(65535)
  const blockMax = new Uint16Array(blocksX * blocksY)
  const pointSag = new Float32Array(blocksX * blocksY)
  const sag = new TerrainSagRow(map)

  for (let y = 0; y < height; y++) {
    const row = y * width
    const base = Math.floor(y / block) * blocksX
    const values = sag.compute(y)
    for (let x = 0; x < width; x++) {
      const index = base + Math.floor(x / block)
      const raw = data[row + x]
      if (raw < blockMin[index]) blockMin[index] = raw
      if (raw > blockMax[index]) blockMax[index] = raw
      if (values[x] > pointSag[index]) pointSag[index] = values[x]
    }
  }

  // Дилатация 3×3 страхует границы блоков при билинейной выборке клиренса.
  // Поточечный максимум берём до добавления запаса и округления сетки в метрах.
  const clearanceGrid = new Float32Array(blocksX * blocksY)
  let maxClearanceMeters = 0
  let maxPointSagRaw = 0
  for (let cy = 0; cy < blocksY; cy++) {
    for (let cx = 0; cx < blocksX; cx++) {
      let value = 0
      for (let dy = -1; dy <= 1; dy++) {
        const ny = Math.min(Math.max(cy + dy, 0), blocksY - 1)
        for (let dx = -1; dx <= 1; dx++) {
          const s = pointSag[ny * blocksX + ((cx + dx + blocksX) % blocksX)]
          if (s > value) value = s
        }
      }
      const c = cy * blocksX + cx
      if (pointSag[c] > maxPointSagRaw) maxPointSagRaw = pointSag[c]
      clearanceGrid[c] = value * metersPerRaw + CLEARANCE_MARGIN_METERS
      if (clearanceGrid[c] > maxClearanceMeters) maxClearanceMeters = clearanceGrid[c]
    }
  }

  return {
    blocks: { ...layout, blockMin, blockMax },
    clearanceGrid,
    maxClearanceMeters,
    maxSagMeters: maxPointSagRaw * metersPerRaw
  }
}

/** Размах в окне 2×2 блока. Долгота заворачивается, последняя строка повторяется. */
function wideRange(blocks: BlockGrid, row: number, col: number): number {
  const { blocksX, blocksY, blockMin, blockMax } = blocks
  const nextRow = Math.min(row + 1, blocksY - 1)
  const nextCol = (col + 1) % blocksX
  const a = row * blocksX + col
  const b = row * blocksX + nextCol
  const c = nextRow * blocksX + col
  const d = nextRow * blocksX + nextCol

  return (
    Math.max(blockMax[a], blockMax[b], blockMax[c], blockMax[d]) -
    Math.min(blockMin[a], blockMin[b], blockMin[c], blockMin[d])
  )
}

/**
 * Размах целочисленной карты лежит в диапазоне Uint16. Накопленные частоты
 * дают тот же ранг, что и полная сортировка. Переводим в метры только результат.
 */
function percentile99Meters(counts: Uint32Array, total: number, metersPerRaw: number): number {
  const rank = Math.floor(0.99 * (total - 1))
  // При обратной шкале высот порядок значений в метрах меняется.
  let remaining = metersPerRaw < 0 ? total - 1 - rank : rank
  for (let raw = 0; raw < counts.length; raw++) {
    remaining -= counts[raw]
    if (remaining < 0) return raw * metersPerRaw
  }
  throw new Error('В гистограмме размахов не хватает блоков карты высот')
}

/**
 * Первые два уровня калибруются по p99 размахов в окнах 2×2 и 1×1 блока.
 * Глубже используем измеренный показатель Хёрста до масштаба одного текселя.
 */
function buildLevelErrors(width: number, blocks: BlockGrid, metersPerRaw: number) {
  const { block, blocksX, blocksY, blockMin, blockMax } = blocks
  const total = blocksX * blocksY
  const counts = new Uint32Array(65536)
  let narrow = 0
  if (block > 1) {
    for (let i = 0; i < total; i++) counts[blockMax[i] - blockMin[i]]++
    narrow = percentile99Meters(counts, total, metersPerRaw)
    counts.fill(0)
  }
  for (let y = 0; y < blocksY; y++) {
    for (let x = 0; x < blocksX; x++) counts[wideRange(blocks, y, x)]++
  }
  const wide = percentile99Meters(counts, total, metersPerRaw)

  // При блоке из одного текселя узкое окно всегда даёт ноль. И глобальная,
  // и локальная оценка тогда используют один и тот же размах 2×2.
  const wideAnchor = narrow <= 0
  const anchor = wideAnchor ? wide : narrow
  const hurst = terrainHurst(wide, anchor)
  const levelErrorMeters = new Float64Array(TERRAIN_MODEL_LEVEL + 1)
  levelErrorMeters[TERRAIN_QUADTREE_MIN_LEVEL] = wide
  levelErrorMeters[TERRAIN_QUADTREE_MIN_LEVEL + 1] = anchor
  for (let level = TERRAIN_QUADTREE_MIN_LEVEL + 2; level <= TERRAIN_MODEL_LEVEL; level++) {
    levelErrorMeters[level] = anchor * terrainLevelScale(width, level, block, hurst)
  }

  return { levelErrorMeters, wideAnchor }
}

/**
 * Границы листа по девяти точкам кубосферы. Соседи делят углы и середины
 * рёбер, поэтому проецируем одну сетку с половинным шагом на всю грань.
 * Долготу разворачиваем относительно центра листа до перевода в блоки.
 */
function forEachLeafBlockBounds(
  map: HeightMapData,
  blocks: BlockGrid,
  visit: (leaf: number, colLo: number, colHi: number, rowLo: number, rowHi: number) => void
): void {
  const { width, height } = map
  const { block, blocksY } = blocks
  const side = 2 ** TERRAIN_MODEL_LEVEL
  const stride = 2 * side + 1
  const u = new Float64Array(stride * stride)
  const v = new Float64Array(stride * stride)
  const dir = new Vector3()
  const uv = new Vector2()
  const leafOffset = pyramidLevelOffset(TERRAIN_MODEL_LEVEL)

  for (let face = 0; face < CUBE_FACES; face++) {
    for (let s = 0; s < stride; s++) {
      for (let t = 0; t < stride; t++) {
        cubeFaceDirection(face, -1 + s / side, -1 + t / side, dir)
        terrainDirectionToUv(dir, uv)
        u[s * stride + t] = uv.x
        v[s * stride + t] = uv.y
      }
    }

    for (let i = 0; i < side; i++) {
      for (let j = 0; j < side; j++) {
        const corner = 2 * (i * stride + j)
        const centerU = u[corner + stride + 1]
        let uLo = Infinity
        let uHi = -Infinity
        let vLo = Infinity
        let vHi = -Infinity
        for (let di = 0; di < 3; di++) {
          for (let dj = 0; dj < 3; dj++) {
            const index = corner + di * stride + dj
            let longitude = u[index]
            const delta = longitude - centerU
            if (delta > 0.5) longitude -= 1
            else if (delta < -0.5) longitude += 1
            if (longitude < uLo) uLo = longitude
            if (longitude > uHi) uHi = longitude
            if (v[index] < vLo) vLo = v[index]
            if (v[index] > vHi) vHi = v[index]
          }
        }

        // Запас в один блок покрывает изгиб проекции между точками листа.
        visit(
          face * FACE_NODE_COUNT + leafOffset + i * side + j,
          Math.floor((uLo * width) / block) - 1,
          Math.floor((uHi * width) / block) + 1,
          Math.max(0, Math.floor((vLo * height) / block) - 1),
          Math.min(blocksY - 1, Math.floor((vHi * height) / block) + 1)
        )
      }
    }
  }
}

/** Каждый родитель получает максимум четырёх детей на той же грани. */
function raiseNodePyramid(pyramid: Float32Array): void {
  for (let level = TERRAIN_MODEL_LEVEL - 1; level >= TERRAIN_QUADTREE_MIN_LEVEL; level--) {
    const side = 2 ** level
    const childSide = side * 2
    for (let face = 0; face < CUBE_FACES; face++) {
      const base = face * FACE_NODE_COUNT + pyramidLevelOffset(level)
      const childBase = face * FACE_NODE_COUNT + pyramidLevelOffset(level + 1)
      for (let i = 0; i < side; i++) {
        for (let j = 0; j < side; j++) {
          const child = childBase + 2 * (i * childSide + j)
          pyramid[base + i * side + j] = Math.max(
            pyramid[child],
            pyramid[child + 1],
            pyramid[child + childSide],
            pyramid[child + childSide + 1]
          )
        }
      }
    }
  }
}

/**
 * Для отсечения подводных патчей нужен настоящий пик, включая остров у края.
 * Для детализации берём второй по величине размах, чтобы одиночный выброс DEM
 * не поднимал ошибку всех предков. Обе оценки используют одни границы листа.
 */
function buildNodePyramids(
  map: HeightMapData,
  blocks: BlockGrid,
  metersPerRaw: number,
  levelErrorMeters: Float64Array,
  wideAnchor: boolean
) {
  const { blocksX, blockMin, blockMax } = blocks
  const nodeMaxHeightMetersPyramid = new Float32Array(TERRAIN_PYRAMID_SIZE)
  const nodeErrorMetersPyramid = new Float32Array(TERRAIN_PYRAMID_SIZE)

  forEachLeafBlockBounds(map, blocks, (leaf, colLo, colHi, rowLo, rowHi) => {
    let peak = 0
    let first = 0
    let second = 0
    for (let row = rowLo; row <= rowHi; row++) {
      for (let colRaw = colLo; colRaw <= colHi; colRaw++) {
        const col = ((colRaw % blocksX) + blocksX) % blocksX
        const index = row * blocksX + col
        if (blockMax[index] > peak) peak = blockMax[index]
        const range = wideAnchor ? wideRange(blocks, row, col) : blockMax[index] - blockMin[index]
        if (range > first) {
          second = first
          first = range
        } else if (range > second) {
          second = range
        }
      }
    }
    nodeMaxHeightMetersPyramid[leaf] = map.minMeters + (peak / 65535) * (map.maxMeters - map.minMeters)
    nodeErrorMetersPyramid[leaf] = second * metersPerRaw
  })

  raiseNodePyramid(nodeMaxHeightMetersPyramid)
  raiseNodePyramid(nodeErrorMetersPyramid)

  // Сначала поднимаем шероховатость, затем масштабируем её по общему профилю уровней.
  const anchor = levelErrorMeters[TERRAIN_QUADTREE_MIN_LEVEL + 1]
  for (let level = TERRAIN_QUADTREE_MIN_LEVEL; level <= TERRAIN_MODEL_LEVEL; level++) {
    const scale = anchor > 0 ? levelErrorMeters[level] / anchor : 0
    const offset = pyramidLevelOffset(level)
    const count = 4 ** level
    for (let face = 0; face < CUBE_FACES; face++) {
      const base = face * FACE_NODE_COUNT + offset
      for (let n = 0; n < count; n++) nodeErrorMetersPyramid[base + n] *= scale
    }
  }

  return { nodeMaxHeightMetersPyramid, nodeErrorMetersPyramid }
}
