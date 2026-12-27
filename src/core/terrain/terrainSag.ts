import type { HeightMapData } from './heightMapFormat'
import { TERRAIN_MAX_LEVEL_EQUATOR_SEGMENTS } from './terrainHeightModel'
import { clampedTexelY, wrappedTexelX } from './terrainMapSampling'

/** Пролёт хорды сетки по долготе растёт к полюсам, максимум — четверть строки. */
function stepAtRow(map: HeightMapData, y: number): number {
  const cosLat = Math.sin(Math.PI * ((y + 0.5) / map.height))
  return Math.min(Math.max(1, Math.floor(map.width / 4)), map.width / TERRAIN_MAX_LEVEL_EQUATOR_SEGMENTS / cosLat)
}

/** Модуль второй разности по долготе с заворотом на шве. */
function absD2At(data: Uint16Array, row: number, width: number, x: number): number {
  const lo = x === 0 ? width - 1 : x - 1
  const hi = x === width - 1 ? 0 : x + 1
  return Math.abs(data[row + lo] - 2 * data[row + x] + data[row + hi])
}

/** Симметричная пара для целых отсчётов и дробного края окна. */
function pairedD2(data: Uint16Array, row: number, width: number, x: number, offset: number): number {
  const lo = (x - offset + width) % width
  const hi = (x + offset) % width
  return absD2At(data, row, width, lo) + absD2At(data, row, width, hi)
}

/**
 * Хорда пролёта s отклоняется от ломаной не больше чем на s/4 · Σ|Δ²|.
 * Запас ×2 даёт 0.5 · |Δ²| при s ≤ 1. Для широкого окна оценку ограничивает
 * размах высот. Линейный склон сам по себе не должен давать провис.
 */
function eastWestSag(step: number, sum: number, range: number): number {
  return Math.min(0.5 * step * sum, range)
}

/** Единая формула для .aux, полярного кеша и одиночного запроса коллизии. */
function texelSagRaw(
  data: Uint16Array,
  width: number,
  row: number,
  rowLo: number,
  rowHi: number,
  x: number,
  eastWest: number
): number {
  const xHi = x === width - 1 ? 0 : x + 1
  const raw = data[row + x]
  const northSouth = data[rowLo + x] - 2 * raw + data[rowHi + x]
  const cross = raw - data[row + xHi] - data[rowHi + x] + data[rowHi + xHi]
  return Math.max(eastWest, 0.5 * Math.abs(northSouth), 0.5 * Math.abs(cross))
}

/**
 * Одиночная выборка. Окно ±(s − 1) включает крайнюю пару с дробным весом,
 * чтобы пол камеры не менялся скачком на широте, где пролёт пересекает целое.
 */
function localEastWest(data: Uint16Array, row: number, width: number, x: number, step: number): number {
  let sum = absD2At(data, row, width, x)
  if (step <= 1) return 0.5 * sum

  const half = step - 1
  const whole = Math.floor(half)
  for (let i = 1; i <= whole; i++) sum += pairedD2(data, row, width, x, i)
  const fraction = half - whole
  if (fraction > 0) sum += fraction * pairedD2(data, row, width, x, whole + 1)

  const span = Math.ceil(step)
  let lo = 65535
  let hi = 0
  for (let dx = -span; dx <= span; dx++) {
    const value = data[row + ((x + dx + width) % width)]
    if (value < lo) lo = value
    if (value > hi) hi = value
  }
  return eastWestSag(step, sum, hi - lo)
}

/**
 * Пакетный расчёт за O(width). При запекании буферы переиспользуются для всех
 * строк. При запросе у полюса в кеше остаётся только итоговая строка Float64.
 */
export class TerrainSagRow {
  private readonly padded: Uint16Array
  private readonly maxima: Int32Array
  private readonly minima: Int32Array
  private readonly ranges: Float32Array
  private readonly prefix: Float64Array
  private readonly values: Float64Array

  public constructor(private readonly map: HeightMapData) {
    // Самое широкое окно у крайних строк. Учитываем округление на обоих полюсах.
    const maxSpan = Math.ceil(Math.max(stepAtRow(map, 0), stepAtRow(map, map.height - 1)))
    const size = map.width + 2 * maxSpan
    this.padded = new Uint16Array(size)
    this.maxima = new Int32Array(size)
    this.minima = new Int32Array(size)
    this.ranges = new Float32Array(map.width)
    this.prefix = new Float64Array(map.width + 1)
    this.values = new Float64Array(map.width)
  }

  /** Буфер результата перезаписывается при следующем вызове. */
  public compute(y: number): Float64Array {
    const step = stepAtRow(this.map, y)
    const { width, height, data } = this.map
    const { prefix, values, ranges } = this
    const row = y * width
    const rowLo = Math.max(0, y - 1) * width
    const rowHi = Math.min(height - 1, y + 1) * width

    // До пролёта в один тексель окно состоит из единственного излома.
    if (step <= 1) {
      for (let x = 0; x < width; x++) {
        values[x] = texelSagRaw(data, width, row, rowLo, rowHi, x, 0.5 * absD2At(data, row, width, x))
      }
      return values
    }

    slidingRangeWrap(data, row, width, Math.ceil(step), this.padded, this.maxima, this.minima, ranges)
    // Все слагаемые целые Uint16-разности. Вычитание префиксов сохраняет точную сумму.
    for (let x = 0; x < width; x++) prefix[x + 1] = prefix[x] + absD2At(data, row, width, x)

    const half = step - 1
    const whole = Math.floor(half)
    const fraction = half - whole
    for (let x = 0; x < width; x++) {
      let sum = circularSum(prefix, prefix[width], width, x - whole, 2 * whole + 1)
      if (fraction > 0) sum += fraction * pairedD2(data, row, width, x, whole + 1)
      values[x] = texelSagRaw(data, width, row, rowLo, rowHi, x, eastWestSag(step, sum, ranges[x]))
    }
    return values
  }
}

// Для короткой хорды дешевле проверить её окно на месте. У полюсов
// переиспользуем несколько полных строк, не удерживая рабочие буферы.
const DIRECT_SAG_MAX_STEP = 8
const POLAR_ROW_CACHE_SIZE = 8

/** Поточечный провис без дилатации и запаса широкой фазы столкновений. */
export class TerrainSagSampler {
  private readonly rows = new Map<number, Float64Array>()
  private readonly metersPerRaw: number

  public constructor(private readonly map: HeightMapData) {
    this.metersPerRaw = (map.maxMeters - map.minMeters) / 65535
  }

  public sampleMeters(u: number, v: number): number {
    const { width, height } = this.map
    const x = wrappedTexelX(u, width)
    const x0 = Math.min(Math.floor(x), width - 1)
    const x1 = (x0 + 1) % width
    const fx = x - x0
    const y = clampedTexelY(Math.min(Math.max(v, 0), 1) * height, height)
    const y0 = Math.floor(y)
    const y1 = Math.min(y0 + 1, height - 1)
    const fy = y - y0

    const a = this.sampleRow(y0, x0, x1, fx)
    if (fy === 0) return a * this.metersPerRaw
    const b = this.sampleRow(y1, x0, x1, fx)
    return (a * (1 - fy) + b * fy) * this.metersPerRaw
  }

  private sampleRow(y: number, x0: number, x1: number, fx: number): number {
    const step = stepAtRow(this.map, y)
    if (step > DIRECT_SAG_MAX_STEP) {
      const row = this.polarRow(y)
      return row[x0] * (1 - fx) + row[x1] * fx
    }

    const { width, height, data } = this.map
    const row = y * width
    const rowLo = Math.max(0, y - 1) * width
    const rowHi = Math.min(height - 1, y + 1) * width
    const left = texelSagRaw(data, width, row, rowLo, rowHi, x0, localEastWest(data, row, width, x0, step))
    if (fx === 0) return left
    const right = texelSagRaw(data, width, row, rowLo, rowHi, x1, localEastWest(data, row, width, x1, step))
    return left * (1 - fx) + right * fx
  }

  private polarRow(y: number): Float64Array {
    let values = this.rows.get(y)
    if (values) {
      this.rows.delete(y)
    } else {
      values = new TerrainSagRow(this.map).compute(y)
      if (this.rows.size >= POLAR_ROW_CACHE_SIZE) this.rows.delete(this.rows.keys().next().value!)
    }
    this.rows.set(y, values)
    return values
  }
}

/** Циклическое окно короче строки, так что достаточно двух отрезков. */
function circularSum(prefix: Float64Array, total: number, width: number, from: number, length: number): number {
  const start = ((from % width) + width) % width
  const end = start + length

  return end <= width ? prefix[end] - prefix[start] : total - prefix[start] + prefix[end - width]
}

/** Размах в окне ±span для каждого x. Две монотонные очереди дают O(width) даже у полюсов. */
function slidingRangeWrap(
  data: Uint16Array,
  row: number,
  width: number,
  span: number,
  padded: Uint16Array,
  maxDequeIdx: Int32Array,
  minDequeIdx: Int32Array,
  out: Float32Array
): void {
  const len = width + 2 * span
  for (let j = 0; j < len; j++) {
    const wrapped = (((j - span) % width) + width) % width
    padded[j] = data[row + wrapped]
  }

  const windowSize = 2 * span + 1
  let maxHead = 0
  let maxTail = 0
  let minHead = 0
  let minTail = 0

  for (let j = 0; j < len; j++) {
    const value = padded[j]

    while (maxTail > maxHead && padded[maxDequeIdx[maxTail - 1]] <= value) maxTail--
    maxDequeIdx[maxTail++] = j
    while (maxDequeIdx[maxHead] <= j - windowSize) maxHead++

    while (minTail > minHead && padded[minDequeIdx[minTail - 1]] >= value) minTail--
    minDequeIdx[minTail++] = j
    while (minDequeIdx[minHead] <= j - windowSize) minHead++

    if (j >= windowSize - 1) {
      const outX = j - windowSize + 1
      out[outX] = padded[maxDequeIdx[maxHead]] - padded[minDequeIdx[minHead]]
    }
  }
}
