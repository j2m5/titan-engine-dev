import { blurSpherical, taperPolarRows } from './sphericalBandFilter'

/**
 * Относительные карты владельца, без метрической калибровки DEM.
 * Нормируем по фактическому экстремуму. Отсечка по квантилю срезала
 * дно Гершеля и превращала вершины на Ио в плоские столбы.
 */
export const reliefProfiles = {
  io: { radiusMeters: 1_821_500, smoothSigmaTexels: 2, highPassKm: 600, peakMeters: 14_500 },
  ganymede: { radiusMeters: 2_631_200, smoothSigmaTexels: 1.15, highPassKm: 540, peakMeters: 2800 },
  callisto: { radiusMeters: 2_410_300, smoothSigmaTexels: 0.75, highPassKm: 185, peakMeters: 3200 },
  // Превышение центральной горки над дном ~6 км. После нормировки восстанавливаем глубину чаши.
  mimas: { radiusMeters: 198_800, ceilingWidth: 4096, smoothSigmaTexels: 1.5, highPassKm: 80, peakMeters: 4700 },
  triton: { radiusMeters: 1_352_600, ceilingWidth: 8192, smoothSigmaTexels: 1.9, highPassKm: 400, peakMeters: 950 },
  makemake: { radiusMeters: 739_000, smoothSigmaTexels: 3, highPassKm: 300, peakMeters: 2800 },
  // Диаметр 995 ± 80 км (Pál et al., 2012). При смене радиуса сохраняем прежнее разрешение.
  sedna: { radiusMeters: 497_500, ceilingWidth: 4096, smoothSigmaTexels: 2.5, peakMeters: 3100 }
} as const

/** У callisto_bump и callisto.jpg противоположное направление долготы.
 * По Вальхалле и Асгарду λ_bump = 90° − λ_diffuse. Вычитаем единицу,
 * поскольку центр текселя x лежит на x + 0.5. */
export function registerCallisto(source: Float64Array, width: number, height: number): Float64Array {
  if (width % 4 !== 0 || width !== 2 * height || source.length !== width * height) {
    throw new Error('Для совмещения Каллисто нужна сетка 2:1 с целой четвертью оборота')
  }
  const aligned = new Float64Array(source.length)
  for (let row = 0; row < source.length; row += width) {
    for (let x = 0; x < width; x++) aligned[row + x] = source[row + ((width + width / 4 - 1 - x) % width)]
  }
  return aligned
}

/**
 * В mimas_bump.jpg видимые вал и центральная горка почти равны по высоте.
 * Опускаем внутреннюю часть чаши целиком, сохраняя асимметрию дна и
 * превышение горки. Между дном и гребнем добавка плавно сходит на нет.
 * Центр взят с самой карты. Масштаб глубины по Schenk & McKinnon,
 * LPSC 2025, 2435. Это приближение для местного растра.
 */
function lowerHerschelFloor(heights: Float64Array, width: number, height: number) {
  const rad = Math.PI / 180
  const lat = -1.19 * rad, lon = 62.97 * rad
  const radius = reliefProfiles.mimas.radiusMeters
  const floor = 38_000 / radius, rim = 72_000 / radius
  const limit = Math.cos(rim)
  const meridians = Float64Array.from({ length: width }, (_, x) => Math.cos(2 * Math.PI * (x + 0.5) / width - lon))
  for (let y = 0; y < height; y++) {
    const phi = Math.PI * (0.5 - (y + 0.5) / height)
    if (Math.abs(phi - lat) >= rim) continue
    const a = Math.sin(phi) * Math.sin(lat), b = Math.cos(phi) * Math.cos(lat)
    for (let x = 0; x < width; x++) {
      const cosArc = a + b * meridians[x]
      if (cosArc <= limit) continue
      const t = Math.max(0, (Math.acos(Math.min(1, cosArc)) - floor) / (rim - floor))
      heights[y * width + x] -= 3500 * (1 - t * t * (3 - 2 * t))
    }
  }
}

/** Коррекция в метрах на сетке будущего TEHM до квантования. */
export function calibrateRelativeTerrain(
  name: keyof typeof reliefProfiles,
  heights: Float64Array,
  width: number,
  height: number,
  texelMeters: number
): Float64Array {
  const out = name === 'callisto' ? registerCallisto(heights, width, height) : heights
  if (name === 'mimas') {
    lowerHerschelFloor(out, width, height)
  } else if (name === 'io') {
    // Масштаб горного блока задают его окрестности. Отдельная яркая
    // точка на равнине не должна иметь силуэт протяжённого массива.
    const base = blurSpherical(out, width, height, 6500 / texelMeters)
    for (let i = 0; i < out.length; i++) {
      const t = Math.max(0, Math.min(1, (base[i] - 1000) / 5500))
      const block = t * t * (3 - 2 * t)
      const h = 0.83 * out[i] + 0.17 * base[i]
      const plain = 2400 * Math.tanh((0.55 * h) / 2400)
      out[i] = plain + block * (h - plain)
    }
  } else if (name === 'triton' || name === 'callisto') {
    // Тёмные ямки и перемычки сохраняют контраст. Убираем часть
    // широкого подъёма на светлых полях обоих растров.
    const triton = name === 'triton'
    const regional = blurSpherical(out, width, height, (triton ? 14000 : 45000) / texelMeters)
    for (let i = 0; i < out.length; i++) out[i] -= (triton ? 0.48 : 0.68) * regional[i]
  }
  taperPolarRows(out, width, height, Math.max(5, 8000 / texelMeters))
  return out
}
