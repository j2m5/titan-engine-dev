import type { GeoTiffInt16 } from './geoTiffInt16'
import { taperPolarRows } from './sphericalBandFilter'

/** Fill only missing samples. A coarse solution carries broad slopes across
 * swath gaps. Each finer grid holds its own observations fixed. */
function interpolate(z: Float64Array, width: number, height: number): void {
  let count = 0, sum = 0
  for (const v of z) {
    if (Number.isNaN(v)) count++
    else sum += v
  }
  if (!count) return
  if (count === z.length) throw new Error('В карте Magellan нет измерений')

  const holes = new Uint32Array(count)
  let n = 0
  for (let i = 0; i < z.length; i++) if (Number.isNaN(z[i])) holes[n++] = i
  if (height % 2 === 0) {
    const w = width / 2, h = height / 2
    const coarse = new Float64Array(w * h)
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const i = 2 * (y * width + x)
        let total = 0, valid = 0
        for (let j = 0; j < 4; j++) {
          const v = z[i + (j & 1) + (j >> 1) * width]
          if (Number.isNaN(v)) continue
          total += v
          valid++
        }
        coarse[y * w + x] = valid ? total / valid : NaN
      }
    }
    interpolate(coarse, w, h)
    for (const i of holes) {
      const x = i % width, y = Math.floor(i / width)
      const u = x >> 1, v = y >> 1
      const next = (u + (x % 2 ? 1 : -1) + w) % w
      const a = v * w, b = Math.max(0, Math.min(h - 1, v + (y % 2 ? 1 : -1))) * w
      // Cell centres are 1/4 of a coarse step from their parent.
      z[i] = (9 * coarse[a + u] + 3 * (coarse[a + next] + coarse[b + u]) + coarse[b + next]) / 16
    }
  } else {
    for (const i of holes) z[i] = sum / (z.length - count)
  }

  // Harmonic extension. The parallel spacing shrinks by cos(latitude).
  // Sweep in both directions so the wrap receives the same treatment.
  const latitudeWeight = Float64Array.from({ length: height }, (_, y) => Math.sin((y + 0.5) * Math.PI / height) ** 2)
  for (let pass = 0; pass < 16; pass++) {
    for (let j = 0; j < count; j++) {
      const i = holes[pass % 2 ? count - 1 - j : j]
      const x = i % width, y = Math.floor(i / width)
      const west = z[x === 0 ? i + width - 1 : i - 1]
      const east = z[x === width - 1 ? i - width + 1 : i + 1]
      const north = z[y ? i - width : i]
      const south = z[y + 1 < height ? i + width : i]
      const weight = latitudeWeight[y]
      z[i] = (west + east + weight * (north + south)) / (2 + 2 * weight)
    }
  }
}

/** Magellan GTDR v2 contains both true zeroes and missing coverage.
 * The previous TEHM had already mapped both values to the same code. */
export function fillMagellanVoids(source: GeoTiffInt16): Float64Array {
  const { width, height, nodata, scale, offset, data } = source
  if (nodata === undefined || width !== 2 * height || height < 2 || data.length !== width * height) {
    throw new Error('Нужен GeoTIFF Magellan 2:1 с маской NODATA')
  }
  const meters = new Float64Array(data.length)
  let first = height, last = -1
  for (let i = 0; i < data.length; i++) {
    if (data[i] === nodata) {
      meters[i] = NaN
    } else {
      first = Math.min(first, Math.floor(i / width))
      last = Math.floor(i / width)
      meters[i] = data[i] * scale + offset
    }
  }
  interpolate(meters, width, height)
  taperPolarRows(meters, width, height, Math.min(first, height - 1 - last))
  return meters
}
