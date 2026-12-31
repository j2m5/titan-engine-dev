import { enhanceHeightField } from './enhanceHeightMap'
import { blurSpherical } from './sphericalBandFilter'

export type SurveyedBody = 'mercury' | 'venus' | 'moon' | 'ceres'

// Километры задают σ фильтра, метры — предел поправки к измеренным высотам.
// Только Меркурий и Венера используют дополнительный растр яркости.
const detail = {
  mercury: { sigmaKm: 5, gain: 0.28, limit: 50, image: { bandLowKm: 13, bandHighKm: 1.6, amplitudeMeters: 150 } },
  venus: { sigmaKm: 12, gain: 0.22, limit: 30, image: { bandLowKm: 26, bandHighKm: 4.6, amplitudeMeters: 90 } },
  moon: { sigmaKm: 1.7, gain: 0.18, limit: 35 },
  ceres: { sigmaKm: 1.2, gain: 0.14, limit: 25 }
}

/**
 * Единственный проход от исходной DEM. Вершины и чаши сохраняют масштаб
 * даже при сильных выбросах фотометрии. На плоском участке без измеренного
 * рельефа яркость не создаёт гор. Долгота циклическая, крайние строки
 * сохраняют исходные значения DEM.
 */
export function refineSurveyedTerrain(
  body: SurveyedBody,
  dem: Float64Array,
  width: number,
  height: number,
  radiusMeters: number,
  brightness?: Float64Array
): Float64Array {
  const profile = detail[body]
  if (!Number.isInteger(height) || height < 2 || width !== height * 2 || dem.length !== width * height
    || !Number.isFinite(radiusMeters) || radiusMeters <= 0) {
    throw new Error('Нужна сферическая DEM 2:1 с известным радиусом')
  }
  const image = 'image' in profile ? profile.image : undefined
  if (image && brightness?.length !== dem.length) throw new Error('Яркость должна быть на сетке DEM')

  const sigma = (profile.sigmaKm * 1000 * width) / (2 * Math.PI * radiusMeters)
  const mean = blurSpherical(dem, width, height, sigma)
  let relief: Float64Array | undefined
  let guide: Float64Array | undefined
  if (image && brightness) {
    // Среднее |h − <h>| не меняет знак на склоне и не обнуляется при
    // пересечении среднего уровня. Ограничиваем добавку ДО сложения с DEM.
    relief = blurSpherical(dem.map((h, i) => Math.abs(h - mean[i])), width, height, sigma)
    guide = enhanceHeightField(dem, brightness, {
      widthTexels: width,
      heightTexels: height,
      radiusMeters,
      normalizeBelt: true,
      ...image
    }).heights
  }

  const out = dem.slice()
  for (let y = 1; y < height - 1; y++) {
    const latitudeWeight = Math.sin((Math.PI * y) / (height - 1)) ** 2
    for (let i = y * width; i < (y + 1) * width; i++) {
      const high = dem[i] - mean[i]
      const sharpen = profile.limit * Math.tanh((profile.gain * high) / profile.limit)
      let extra = 0
      if (guide && relief && image) {
        const cap = Math.min(image.amplitudeMeters, 0.65 * relief[i])
        if (cap > 0) extra = cap * Math.tanh((guide[i] - dem[i]) / cap)
      }
      out[i] = dem[i] + latitudeWeight * (sharpen + extra)
    }
  }
  return out
}
