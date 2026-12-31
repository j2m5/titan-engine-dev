import { createHash } from 'node:crypto'
import { MathUtils } from 'three'
import { readRawInt16Dem, resampleDemGrid } from './rawDem'
import { blurSpherical, taperPolarRows } from './sphericalBandFilter'

export const PLUTO_DEM_NAME = 'Pluto_NewHorizons_Global_DEM_300m_Jul2017_16bit.tif'
const radiusMeters = 1_188_300
const edgeMeters = 65_000
const detailEdgeMeters = 450_000
const baseOffsetMeters = 380

/**
 * Только 16-битная редакция USGS за июль 2017 года. Отпечаток фиксирует
 * проекцию, порядок строк с севера, непрерывные полосы int16 LE и NoData.
 * https://astrogeology.usgs.gov/search/map/pluto_new_horizons_lorri_mvic_global_dem_300m
 */
export function decodePlutoStereo(source: Buffer, width: number, height: number): Float32Array {
  const hash = createHash('sha256').update(source).digest('hex')
  if (hash !== '259b3e962540285f9833b13b4ad28c6b38aadb68300a52d733990b4b8870a640') {
    throw new Error(`Проверьте редакцию ${PLUTO_DEM_NAME} (SHA-256 ${hash})`)
  }

  const cols = 24_888
  const rows = 12_444
  const raster = readRawInt16Dem(source.subarray(100_199), cols, rows, 1)
  for (let i = 0; i < raster.length; i++) {
    if (raster[i] === -32768) raster[i] = NaN
  }
  // 180° в центре. Из-за округления размера файла окружность Плутона
  // занимает чуть меньше 24 888 исходных пикселей по 300 м.
  const sourcePixelsPerCell = (2 * Math.PI * radiusMeters) / (width * 300)
  return resampleDemGrid(raster, cols, rows, width, height, sourcePixelsPerCell)
}

/** Расстояние до пропуска вдоль параллели и меридиана, с замыканием долготы.
 * Проходы ограничены шириной перехода. Одиночные дырки учитываются наравне с краем съёмки. */
function distanceToGap(stereo: Float32Array, width: number, height: number, step: number): Float32Array {
  const distance = new Float32Array(stereo.length).fill(detailEdgeMeters)
  for (let y = 0; y < height; y++) {
    const row = y * width
    let gap = -1
    for (let x = 0; x < width; x++) {
      if (!Number.isFinite(stereo[row + x])) {
        distance[row + x] = 0
        gap = x
      }
    }
    if (gap < 0) continue
    const east = step * Math.sin(((y + 0.5) * Math.PI) / height)
    // Начинаем в пропуске, поэтому достаточно одного круга в каждую сторону.
    for (const dir of [-1, 1]) {
      let d = 0
      for (let k = 1; k < width; k++) {
        const i = row + (gap + width + k * dir) % width
        d = Math.min(d + east, distance[i])
        distance[i] = d
      }
    }
  }

  for (let i = width; i < distance.length; ++i) {
    distance[i] = Math.min(distance[i], distance[i - width] + step)
  }
  for (let i = distance.length - width - 1; i >= 0; --i) {
    distance[i] = Math.min(distance[i], distance[i + width] + step)
  }
  return distance
}

/**
 * На периферии мозаики встречаются дуги с низким разрешением. Там берём
 * из стереосъёмки крупные формы, а мелкие оставляем от подложки.
 * Мера детализации — модуль второй разности по меридиану, где шаг везде
 * одинаковый. Пороги подобраны для сетки 8K, это не оценка точности USGS.
 */
function stereoCorrection(
  base: Float64Array,
  stereo: Float32Array,
  distance: Float32Array,
  width: number,
  height: number,
  step: number
): Float64Array {
  const delta = new Float64Array(stereo.length)
  const detail = new Float64Array(stereo.length)
  for (let i = 0; i < stereo.length; i++) {
    if (!Number.isFinite(stereo[i])) continue
    delta[i] = stereo[i] - (base[i] + baseOffsetMeters)
    if (i < width || i >= stereo.length - width) continue
    const curvature = Math.abs(stereo[i - width] + stereo[i + width] - 2 * stereo[i])
    if (Number.isFinite(curvature)) detail[i] = Math.min(150, curvature)
  }
  const regional = blurSpherical(delta, width, height, 32_000 / step)
  const texture = blurSpherical(detail, width, height, 28_000 / step)
  for (let i = 0; i < delta.length; i++) {
    const edge = 1 - MathUtils.smoothstep(distance[i], 240_000, detailEdgeMeters)
    const coarse = 1 - MathUtils.smoothstep(texture[i], 14, 30)
    delta[i] += edge * coarse * (regional[i] - delta[i])
  }
  return delta
}

/**
 * На севере у исходного GeoTIFF ступень до 700 м на нулевом меридиане.
 * Сохраняем средний уклон соседних пар и поровну распределяем поправку
 * между краями, плавно сводя её к нулю за 8 км с каждой стороны.
 */
function joinStereoMeridian(
  heights: Float64Array,
  stereo: Float32Array,
  width: number,
  height: number,
  step: number
): void {
  for (let y = 0; y < height; y++) {
    const east = y * width
    const west = east + width - 1
    if (!Number.isFinite(stereo[east]) || !Number.isFinite(stereo[west])) continue
    const expected = (heights[west] - heights[west - 1] + heights[east + 1] - heights[east]) / 2
    const shift = (heights[east] - heights[west] - expected) / 2
    const spacing = step * Math.sin(((y + 0.5) * Math.PI) / height)
    for (let x = 0; x < width / 2 && x * spacing < 8000; x++) {
      const correction = shift * (1 - MathUtils.smoothstep(x * spacing, 0, 8000))
      heights[east + x] -= correction
      heights[west - x] += correction
    }
  }
}

/**
 * Убираем короткую рябь стереореконструкции на низком дне равнины.
 * К югу поле льда сужается. Длинноволновая форма бассейна остаётся,
 * а рисунок ячеек и ямки добавляет штатный IceRelief.
 */
function softenSputnik(heights: Float64Array, width: number, height: number, step: number) {
  const floor = blurSpherical(heights, width, height, 14_000 / step)
  for (let y = 0; y < height; y++) {
    const latitude = 90 - ((y + 0.5) * 180) / height
    const v = (latitude - 17) / 24
    if (Math.abs(v) >= 1) continue
    for (let x = 0; x < width; x++) {
      const longitude = ((x + 0.5) * 360) / width
      const u = (longitude - (178 - 2 * v)) / (12 + 3 * v)
      const core = 1 - MathUtils.smoothstep(u * u + v * v, 0.36, 1)
      if (!core) continue
      const i = y * width + x
      const low = 1 - MathUtils.smoothstep(floor[i], -750, -150)
      heights[i] += 0.82 * core * low * (floor[i] - heights[i])
    }
  }
}

export function combinePlutoHeights(
  base: Float64Array,
  stereo: Float32Array,
  width: number,
  height: number
): Float64Array {
  if (width !== height * 2 || base.length !== width * height || stereo.length !== base.length) {
    throw new Error('Плутон требует совпадающие сетки высот 2×1')
  }
  if (!stereo.some(Number.isFinite)) throw new Error('В стереомодели Плутона нет измерений')

  const step = (2 * Math.PI * radiusMeters) / width
  const distance = distanceToGap(stereo, width, height, step)
  const heights = stereoCorrection(base, stereo, distance, width, height, step)
  for (let i = 0; i < heights.length; i++) {
    // Отметки PNG отцентрированы по среднему. Медианная поправка к ним
    // в области пересечения с New Horizons около +380 м.
    const weight = MathUtils.smoothstep(distance[i], 0, edgeMeters)
    heights[i] = base[i] + baseOffsetMeters + weight * heights[i]
  }

  softenSputnik(heights, width, height, step)
  joinStereoMeridian(heights, stereo, width, height, step)
  taperPolarRows(heights, width, height, 9000 / step)
  return heights
}
