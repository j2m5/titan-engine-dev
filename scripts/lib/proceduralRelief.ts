import { Vector3 } from 'three'
import { Actor } from '@/core/models/Actor'
import { midbandParamsOf, type MidbandParams } from '@/core/terrain/midbandParams'
import { seedOffset } from '@/core/terrain/proceduralSurfaceParams'
import { fieldNoise, smooth } from '@/core/terrain/landformNoise'
import { landformGain } from '@/core/terrain/landformField'
import { isIceLandform } from '@/core/terrain/landformProfiles'
import { basinBands, sampleBasins, type BasinBands } from '@/core/terrain/proceduralBasins'
import { breakScarps, settleBasins } from './basinTerrain'
import { iceTectonics } from './iceTectonics'
import { buildElevationHeightField, rangeOf } from './synthHeightMap'
import { sculptHeightField } from './sculptHeightMap'
import { taperPolarRows } from './sphericalBandFilter'

export interface ProceduralRelief {
  actorId: number
  width: number
  height: number
  radiusMeters: number
  peakMeters: number
}

interface Province {
  /** Asymmetric gain of regional crests and troughs in the 2–15 km band. */
  sculpt: [convex: number, concave: number]
  /** Regional contrast of terrain in lowlands and old crust. */
  contrast?: [low: number, high: number]
  /** Total relief of large impacts, including the runtime contribution. */
  impact?: number
  /** Fraction of the radius in the wide valleys of the ice. */
  rift?: number
  /** Smooth edges of uplifted blocks. Height in body radii, width in noise units. */
  scarps?: [height: number, width: number, frequency: number]
  /** Proportion of the space below the local drift level filled by sediment. */
  infill?: number
}

const provinces: Readonly<Partial<Record<number, Province>>> = {
  65: { sculpt: [1.5, 0.5] }, // Ghomrassen
  66: { sculpt: [0.64, 0.2], infill: 0.81 }, // Guermessa
  67: { sculpt: [1.21, 0.55], contrast: [0.73, 1.17], impact: 2.45 }, // Chenini
  68: { sculpt: [0.78, 0.23], contrast: [0.75, 1.19] }, // Ohann I
  69: { sculpt: [1.3, 0.48], rift: 0.0012 },
  70: { sculpt: [1.36, 0.72], contrast: [0.84, 1.27], impact: 1.92 },
  71: { sculpt: [1.43, 0.57], contrast: [0.82, 1.16] }, // Adriana I
  72: { sculpt: [0.91, 0.34], contrast: [0.81, 1.1], impact: 1.32 },
  74: { sculpt: [1.06, 0.32], infill: 0.72 },
  93: { sculpt: [1.5, 0.5] }, // Korriban I
  94: { sculpt: [0.91, 0.24], contrast: [0.61, 0.93], scarps: [0.0028, 0.13, 3.8] },
  95: { sculpt: [1.39, 0.57], contrast: [0.88, 1.2] },
  96: { sculpt: [1.07, 0.38], contrast: [0.95, 1.25], impact: 1.75 },
  97: { sculpt: [0.94, 0.3], contrast: [0.64, 1.04] },
  98: { sculpt: [1.28, 0.65], contrast: [0.86, 1.25], impact: 2.62 },
  99: { sculpt: [1.5, 0.5] },
  150: { sculpt: [1.12, 0.62], contrast: [0.83, 1.33], impact: 2.9 }, // Skell
  151: { sculpt: [0.67, 0.25], contrast: [0.75, 1.08], rift: 0.00155 }, // Vesper
  152: { sculpt: [0.71, 0.26], contrast: [0.75, 1.17] }, // Kharos
  153: { sculpt: [0.5, 0.21], contrast: [0.82, 1.35], rift: 0.00285 }, // Nacre
  154: { sculpt: [1.36, 0.54], contrast: [0.82, 1.16], impact: 1.56 }, // Rime
  155: { sculpt: [1.19, 0.4], contrast: [0.72, 1.15], scarps: [0.0026, 0.17, 7] }, // Orphne
  156: { sculpt: [1.32, 0.28], contrast: [0.9, 1.25], rift: 0.0023 }, // Veyra
  157: { sculpt: [0.48, 0.21], contrast: [0.62, 1.02], rift: 0.00094 }, // Pallid
  158: { sculpt: [1.45, 0.59], contrast: [0.91, 1.57], scarps: [0.0046, 0.067, 7] }, // Sable
  159: { sculpt: [0.94, 0.47], contrast: [0.88, 1.45], rift: 0.00355 }, // Threnody
  160: { sculpt: [0.88, 0.46], contrast: [0.92, 1.14], scarps: [0.004, 0.115, 7], impact: 1.8 }, // Morrow
  161: { sculpt: [0.49, 0.24], contrast: [1.26, 1.92], impact: 4.85 } // Nadir
}

/** Long basalt tongues from the same elongated coordinates as the
 * volcanic branch of ProceduralSurface. Suppress roughness under fresh lava. */
function basaltFlows(seed: number) {
  const offset = seedOffset(seed)
  const axis = new Vector3(offset.z, offset.x, offset.y).normalize()
  const scratch = new Vector3()
  const p = new Vector3()
  return (d: Vector3, elevation: number, height: number) => {
    p.copy(d).addScaledVector(axis, -0.81 * d.dot(axis))
    const bend = fieldNoise(4 * d.x, 4 * d.y, 4 * d.z, 211, scratch)
    const sheet = fieldNoise(12 * p.x + 0.47 * bend, 12 * p.y - bend, 12 * p.z + 0.73 * bend, 5603, scratch)
    const finger = fieldNoise(29 * p.x + sheet, 29 * p.y - bend, 29 * p.z + bend, 6599, scratch)
    const bed = 0.52 * elevation + 0.28 * sheet + 0.07 * finger
    const lava = smooth(Math.min(1, Math.max(0, (bed + 0.086) / 0.096)))
    const ledge = smooth(Math.min(1, Math.max(0, (bed - 0.053) / 0.079)))
    return height * (0.63 + 0.37 * lava) + 0.0007 * (lava - 0.62) + 0.00038 * (ledge - 0.27)
  }
}

function shapeProvinces(
  heights: Float64Array, luminance: Float64Array, options: ProceduralRelief,
  province: Province, params: MidbandParams & { basinSeed: number }, basins: BasinBands
) {
  const { width, height, radiusMeters } = options
  const { landform, basinSeed: seed } = params
  const { contrast, scarps, impact, rift, infill } = province
  const basalt = landform === 'volcanic' ? basaltFlows(seed) : undefined
  const displacement = isIceLandform(landform) && rift ? iceTectonics(seed, landform, rift) : undefined
  const bands = impact ? basins.slice(0, 3) : undefined
  if (!contrast && !scarps && !displacement && !basalt && !bands && !infill) return
  const offset = seedOffset(seed)
  const wind = new Vector3(offset.z + 17, offset.x + 8, offset.y + 4).normalize()
  const gain = landformGain(params) * ((impact ?? 1) - 1)
  const steps = scarps ? new Float32Array(heights.length) : undefined
  const d = new Vector3(), gradient = new Vector3(), total = new Vector3()
  const longitude = (x: number) => 2 * Math.PI * (x + 0.5) / width
  const xAxis = Float64Array.from({ length: width }, (_, x) => -Math.cos(longitude(x)))
  const zAxis = Float64Array.from({ length: width }, (_, x) => Math.sin(longitude(x)))
  for (let y = 0; y < height; y++) {
    const theta = (y + 0.5) * Math.PI / height
    const latitude = Math.cos(theta), parallel = Math.sin(theta)
    for (let x = 0; x < width; x++) {
      d.set(xAxis[x] * parallel, latitude, zAxis[x] * parallel)
      const i = y * width + x
      const region = fieldNoise(3.2 * d.x, 3.2 * d.y, 3.2 * d.z, seed, gradient)
      const old = smooth(Math.min(1, Math.max(0, 0.5 + region)))
      if (contrast) heights[i] *= contrast[0] + old * (contrast[1] - contrast[0])
      if (scarps && steps) {
        const [rise, edgeWidth, frequency] = scarps
        const blocks = fieldNoise(frequency * d.x, frequency * d.y, frequency * d.z, seed + 8, gradient)
        const edges = fieldNoise(32 * d.x, 32 * d.y, 32 * d.z, seed + 9, gradient)
        const t = (blocks + 0.27 * region + 0.053 * edges - 0.12) / edgeWidth
        const uplift = smooth(Math.min(1, Math.max(0, 0.5 + 0.5 * t)))
        steps[i] = radiusMeters * rise * (uplift - 0.36)
      }
      if (infill) {
        // Elongate drifts along the same axis as uSand. A smooth maximum
        // fills the low ground without drawing a contour at the edge.
        const along = 0.79 * d.dot(wind)
        const drift = fieldNoise(17 * (d.x - wind.x * along), 17 * (d.y - wind.y * along),
          17 * (d.z - wind.z * along), 719, gradient)
        const level = options.peakMeters * (-0.12 + 0.12 * region + 0.044 * drift)
        const gap = level - heights[i]
        heights[i] += 0.5 * infill * (gap + Math.sqrt(gap * gap + (0.07 * options.peakMeters) ** 2))
      }
      if (basalt) heights[i] = radiusMeters * basalt(d, luminance[i] * 2 - 1, heights[i] / radiusMeters)
      if (displacement) heights[i] += radiusMeters * displacement(d)
      // Only the extra regional relief goes into the map. The material and
      // the mesh still supply the original five bands exactly once.
      if (bands) heights[i] += radiusMeters * gain * sampleBasins(bands, d, 0, gradient, total)
    }
  }
  if (steps) {
    breakScarps(steps, width, height, basins[0])
    for (let i = 0; i < heights.length; ++i) heights[i] += steps[i]
  }
}

export function buildProceduralRelief(luminance: Float64Array, options: ProceduralRelief) {
  const { actorId, width, height, radiusMeters } = options
  const actor = Actor.find(actorId)
  if (!actor) throw new Error(`Не найдено тело с actorId ${actorId}`)
  const params = midbandParamsOf(actor)
  const { landform, basinSeed } = params
  if (basinSeed === undefined) throw new Error(`Нет процедурного поля у actorId ${actorId}`)
  const grid = { widthTexels: width, heightTexels: height }
  const base = buildElevationHeightField(luminance, { ...grid, peakMeters: options.peakMeters, smoothSigmaTexels: 0 })
  const province = provinces[actorId]
  const heights = province ? sculptHeightField(base.heights, {
    ...grid, radiusMeters, bandLowKm: 15, bandHighKm: 2,
    gainConvex: province.sculpt[0], gainConcave: province.sculpt[1]
  }).heights : base.heights
  const bands = basinBands(basinSeed, landform, params.surfaceAge)
  if (province) shapeProvinces(heights, luminance, options, province, { ...params, basinSeed }, bands)
  settleBasins(heights, width, height, radiusMeters, bands)
  taperPolarRows(heights, width, height, 4)
  return { heights, ...rangeOf(heights) }
}
