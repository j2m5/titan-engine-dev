import type { HeightMapData } from '@/core/terrain/heightMapFormat'

interface NodeGrid {
  width: number
  height: number
  data: Int16Array
}

function smooth(x: number): number {
  const t = Math.max(0, Math.min(1, x))
  return t * t * (3 - 2 * t)
}

/**
 * Локальная аппроксимация узлов ETOPO1 Ice_g в Гималаях. Сетка NOAA
 * включает оба меридиана ±180° и оба полюса. TEHM хранит центры ячеек.
 * Минимизируем невязку именно билинейной поверхности, которую читает
 * TerrainHeightField. Размер глобальной сетки и частота выборок не растут.
 */
export function refitHimalayas(map: HeightMapData, nodes: NodeGrid): HeightMapData {
  const { width, height, minMeters } = map
  if (nodes.width !== 2 * nodes.height - 1 || nodes.width <= width || nodes.width * nodes.height !== nodes.data.length
    || width !== height * 2 || width < 360 || map.data.length !== width * height || !(minMeters < 0 && map.maxMeters > 0)) {
    throw new Error('Для участка Гималаев нужны глобальная карта Земли и более частая узловая сетка ETOPO1')
  }

  const step = 360 / width
  const x0 = Math.floor((180 + 74) / step), y0 = Math.floor((90 - 38) / step)
  const w = Math.ceil((180 + 99) / step) - x0, h = Math.ceil((90 - 24) / step) - y0
  const oldScale = (map.maxMeters - minMeters) / 65535
  const base = (raw: number) => minMeters + oldScale * raw
  const index = (i: number) => (y0 + Math.floor(i / w)) * width + x0 + i % w
  const fit = Float64Array.from({ length: w * h }, (_, i) => base(map.data[index(i)]))
  const error = new Float64Array(fit.length), weight = new Float64Array(fit.length)
  const low = new Float64Array(fit.length).fill(Infinity)
  const high = new Float64Array(fit.length).fill(-Infinity)
  const scale = width / (nodes.width - 1)
  const startX = Math.ceil((x0 + 0.5) / scale), startY = Math.ceil((y0 + 0.5) / scale)

  // Обратная проекция ошибки теми же четырьмя весами. Не выходим
  // за диапазон измерений в пределах половины шага центра ячейки.
  function accumulate(i: number, amount: number, residual: number) {
    error[i] += amount * residual
    weight[i] += amount
  }

  for (let iteration = 0; iteration < 8; iteration++) {
    error.fill(0)
    weight.fill(0)
    for (let y = startY; y * scale < y0 + h - 0.5; y++) {
      const row = y * scale - y0 - 0.5, v = row - Math.floor(row)
      for (let x = startX; x * scale < x0 + w - 0.5; x++) {
        const col = x * scale - x0 - 0.5, u = col - Math.floor(col)
        const i = Math.floor(row) * w + Math.floor(col)
        const a = (1 - u) * (1 - v), b = u * (1 - v), c = (1 - u) * v, d = u * v
        const z = nodes.data[y * nodes.width + x]
        const residual = z - (a * fit[i] + b * fit[i + 1] + c * fit[i + w] + d * fit[i + w + 1])
        accumulate(i, a, residual)
        accumulate(i + 1, b, residual)
        accumulate(i + w, c, residual)
        accumulate(i + w + 1, d, residual)
        if (iteration === 0) {
          const j = Math.round(row) * w + Math.round(col)
          low[j] = Math.min(low[j], z)
          high[j] = Math.max(high[j], z)
        }
      }
    }
    for (let i = 0; i < fit.length; i++) {
      if (weight[i] > 0 && low[i] <= high[i]) {
        fit[i] = Math.max(low[i], Math.min(high[i], fit[i] + error[i] / weight[i]))
      }
    }
  }

  let maxMeters = map.maxMeters
  for (let i = 0; i < fit.length; i++) {
    const x = i % w, y = Math.floor(i / w)
    const margin = Math.min(x, w - 1 - x, y, h - 1 - y) * step
    const z = base(map.data[index(i)])
    const blend = smooth(margin / 2) * smooth((Math.min(z, fit[i]) - 1400) / 1000)
    fit[i] = z + blend * (fit[i] - z)
    maxMeters = Math.max(maxMeters, fit[i])
  }

  // При расширении диапазона сохраняем дробную позицию уровня моря
  // между двумя кодами uint16. Ни один сухой узел не должен стать мокрым.
  const sea = -minMeters / oldScale
  if (maxMeters > map.maxMeters) {
    const raw = (-minMeters * 65535) / (maxMeters - minMeters)
    const shifted = sea - Math.ceil(sea - raw)
    maxMeters = Math.fround(minMeters - (minMeters * 65535) / shifted)
  }
  const newScale = (maxMeters - minMeters) / 65535
  const encode = (m: number) => Math.round((m - minMeters) / newScale)
  const table = Uint16Array.from({ length: 65536 }, (_, i) => encode(base(i)))
  const data = new Uint16Array(map.data.length)
  for (let i = 0; i < data.length; i++) data[i] = table[map.data[i]]
  for (let i = 0; i < fit.length; i++) data[index(i)] = encode(fit[i])
  return { width, height, minMeters, maxMeters, data }
}
