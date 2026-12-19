import { waterRegion } from './waterRegions'
import { Vector2, Vector3 } from 'three'
import type { HeightMapData } from './heightMapFormat'
import type { MidbandParams } from './midbandParams'
import type { BedrockField } from './bedrockField'
import { BEDROCK_MODEL_LEVEL, cubeFaceCoordinates, cubeFaceDirection, TERRAIN_PATCH_SEGMENTS } from './cubeSphere'
import type { BedrockSlope } from './bedrockSlope'
import { ENVELOPE_GRID_HEIGHT, ENVELOPE_GRID_WIDTH, type MidbandEnvelopeGrid } from './midbandEnvelopeGrid'
import {
  MIDBAND_ENVELOPE_MAX,
  MIDBAND_POLAR_COS,
  MIDBAND_RIDGE_MEAN,
  midbandPolarWeight,
  WARP_FREQUENCY,
  WARP_OFFSET,
  type MidbandEnvelope,
  type MidbandField
} from './midbandField'
import {
  bilinearRange,
  BilinearRowRanges,
  roundedFloat32UpperBound,
  type UvBounds,
  type ValueRange
} from './terrainRange'
import { simplexNoise3Bounds } from './simplexNoise3Bounds'

interface CollisionBoundsSource {
  map: HeightMapData
  maxDetailLevel: number
  radiusMeters: number
  maxSagMeters: number
  marginMeters: number
  sampleMap: (u: number, v: number) => number
  sampleSag: (u: number, v: number) => number
  midband: MidbandField | null
  bedrock: BedrockField | null
  bedrockSlope: BedrockSlope | null
  envelope: MidbandEnvelopeGrid | null
  params: MidbandParams
}

const range = (min: number, max: number): ValueRange => ({ min, max })
const product = (a: ValueRange, b: ValueRange): ValueRange => {
  const values = [a.min * b.min, a.min * b.max, a.max * b.min, a.max * b.max]
  const lo = Math.min(...values),
    hi = Math.max(...values)
  const pad = 16 * Number.EPSILON * (1 + Math.max(Math.abs(lo), Math.abs(hi)))
  return range(lo - pad, hi + pad)
}
const add = (a: ValueRange, b: ValueRange): ValueRange => range(a.min + b.min, a.max + b.max)
const negative = (a: ValueRange): ValueRange => range(-a.max, -a.min)
const scale = (a: ValueRange, b: number): ValueRange => product(a, range(b, b))
const absMin = (a: ValueRange): number => (a.min > 0 ? a.min : a.max < 0 ? -a.max : 0)
const smooth = (value: number, width: number): number => {
  const t = Math.max(0, Math.min(1, value / width))
  return t * t * (3 - 2 * t)
}

/** Triangles meet on the diagonal from corner 0 to corner 3. */
function cellHeight(h: Float64Array, x: number, y: number): number {
  return x >= y ? (1 - x) * h[0] + (x - y) * h[1] + y * h[3] : (1 - y) * h[0] + (y - x) * h[2] + x * h[3]
}

function cellUpper(h: Float64Array, x0: number, y0: number, x1: number, y1: number): number {
  // Linear on each side, so extrema are at corners or at either end of
  // the diagonal segment clipped by this rectangle.
  const corners = Math.max(cellHeight(h, x0, y0), cellHeight(h, x1, y0), cellHeight(h, x0, y1), cellHeight(h, x1, y1))
  const lo = Math.max(x0, y0),
    hi = Math.min(x1, y1)
  return lo > hi ? corners : Math.max(corners, cellHeight(h, lo, lo), cellHeight(h, hi, hi))
}

/** Верхняя граница существующего пола, без предположения о непрерывности шума или sag. */
export class TerrainCollisionBounds {
  private readonly center = new Vector3()
  private readonly uv: UvBounds = { u0: 0, u1: 1, v0: 0, v1: 1 }
  private readonly envScratch: MidbandEnvelope = { slopeTan: 0, curvature: 0, downE: 0, downN: 0 }
  private readonly mapRows: BilinearRowRanges
  private readonly sagRows: BilinearRowRanges
  private readonly envelopeRows = new Map<keyof MidbandEnvelope, BilinearRowRanges>()
  private readonly cellUv = new Vector2()
  private readonly vertex = new Vector3()
  private readonly cells: { key: number; corners: Float64Array }[]

  public constructor(private readonly source: CollisionBoundsSource) {
    this.cells = Array.from({ length: 4 * (source.maxDetailLevel - BEDROCK_MODEL_LEVEL + 1) }, () => ({
      key: -1,
      corners: new Float64Array(4)
    }))
    this.mapRows = new BilinearRowRanges(source.sampleMap, source.map.width, source.map.height)
    this.sagRows = new BilinearRowRanges(source.sampleSag, source.map.width, source.map.height)
  }

  public heightUpperMeters(a: Vector3, b: Vector3): number {
    const { source, uv } = this
    const { map, midband, params } = source
    const center = this.center.copy(a).add(b)
    const positiveBand =
      midband === null
        ? 0
        : params.midbandStrength *
          MIDBAND_ENVELOPE_MAX *
          (1 - MIDBAND_RIDGE_MEAN) *
          midband.amplitudesMeters.reduce((sum, value) => sum + value, 0)
    // Aux records the maximum after Float32 pointSag aggregation, which may round down.
    const maxSag = roundedFloat32UpperBound(source.maxSagMeters)
    const globalUpper =
      map.maxMeters +
      positiveBand +
      3 * (source.bedrock?.maxAmplitudeMeters ?? 0) +
      (source.bedrock?.landforms?.maxAmplitudeMeters ?? 0) +
      maxSag +
      source.marginMeters
    if (center.lengthSq() < 1e-20) return globalUpper
    center.normalize()
    const chord = Math.max(center.distanceTo(a), center.distanceTo(b)) + 1e-12
    const angle = 2 * Math.asin(Math.min(1, chord / 2))
    const colat = Math.atan2(Math.hypot(center.x, center.z), center.y)
    const lo = Math.max(0, colat - angle),
      hi = Math.min(Math.PI, colat + angle)
    // Сам runtime берёт acos(dir.y). Его потерю точности около полюса
    // включаем в UV-область через расширение y, а не малый фиксированный dv.
    uv.v0 = Math.acos(Math.min(1, Math.cos(lo) + 4 * Number.EPSILON)) / Math.PI
    uv.v1 = Math.acos(Math.max(-1, Math.cos(hi) - 4 * Number.EPSILON)) / Math.PI
    const minCos = Math.max(0, Math.min(Math.sin(lo), Math.sin(hi)))
    const maxCos = lo <= Math.PI / 2 && hi >= Math.PI / 2 ? 1 : Math.max(Math.sin(lo), Math.sin(hi))
    const longitude = Math.atan2(center.z, -center.x) / (2 * Math.PI)
    const du = minCos <= 1e-12 ? 0.5 : Math.min(0.5, angle / (2 * Math.PI * minCos) + 1e-12)
    uv.u0 = longitude - du
    uv.u1 = longitude + du
    const mapRange = bilinearRange(
      source.sampleMap,
      map.width,
      map.height,
      uv,
      range(map.minMeters, map.maxMeters),
      range(0, 0),
      this.mapRows
    )
    const sagRange = bilinearRange(
      source.sampleSag,
      map.width,
      map.height,
      uv,
      range(0, maxSag),
      range(0, 0),
      this.sagRows
    )
    let band = 0
    if (midband !== null && midband.octaveCount > 0 && source.envelope !== null) {
      band = this.midbandUpper(mapRange, center, chord, minCos, maxCos)
    }
    let bedrock = 0
    if (source.bedrock) {
      const slope = source.bedrockSlope!.range(uv, minCos, maxCos)
      bedrock = source.bedrock.range(mapRange, slope, center, chord, minCos, maxCos, range(0, 0)).max
      const forms = source.bedrock.landforms
      if (forms) {
        const smallestStep = forms.step / 2 ** (source.maxDetailLevel - BEDROCK_MODEL_LEVEL)
        const extent = (Math.sqrt(3) * angle * source.radiusMeters) / smallestStep
        bedrock +=
          extent >= 0.5
            ? forms.maxAmplitudeMeters
            : Math.max(
                forms.upperMeters(center, chord, mapRange, slope),
                Math.min(forms.maxAmplitudeMeters, this.landformMeshMeters(center, extent))
              )
      }
    }
    const bedrockSag = source.bedrock === null ? 0 : this.bedrockSagUpper(center, chord)
    const upper = mapRange.max + band + bedrock + sagRange.max + bedrockSag + source.marginMeters
    return upper + 1e-8 + 1e-10 * (Math.abs(mapRange.max) + Math.abs(band) + sagRange.max)
  }

  public bedrockSagMeters(dir: Vector3): number {
    if (!this.source.bedrock) return 0
    const sag = this.bedrockSagUpper(dir, 1e-12)
    if (!this.source.bedrock.landforms) return sag
    return sag + Math.max(0, this.landformMeshMeters(dir) - this.landformMeters(dir))
  }

  private landformMeters(dir: Vector3): number {
    const u = Math.atan2(dir.z, -dir.x) / (2 * Math.PI)
    const v = Math.acos(Math.min(1, Math.max(-1, dir.y))) / Math.PI
    const slope = this.source.bedrockSlope!.sample(u, v, Math.hypot(dir.x, dir.z))
    return this.source.bedrock!.landforms!.heightMeters(dir, this.source.sampleMap(u, v), slope)
  }

  /** The inverse equiangular projection stretches arc length by at most
   * sqrt(3) per coordinate. A cap of radius < 0.5 cells at the finest
   * level touches at most 2 x 2 cells on each possible near mesh. */
  private landformMeshMeters(dir: Vector3, finestExtent = 0): number {
    const face = cubeFaceCoordinates(dir, this.cellUv)
    let highest = -Infinity
    for (let level = BEDROCK_MODEL_LEVEL; level <= this.source.maxDetailLevel; level++) {
      const n = TERRAIN_PATCH_SEGMENTS * 2 ** level
      const x = ((1 + this.cellUv.x) * n) / 2,
        y = ((1 + this.cellUv.y) * n) / 2
      const extent = finestExtent / 2 ** (this.source.maxDetailLevel - level)
      if (extent === 0 || x < extent || y < extent || x + extent > n || y + extent > n) {
        const i = Math.max(0, Math.min(n - 1, Math.floor(x))),
          j = Math.max(0, Math.min(n - 1, Math.floor(y)))
        const value = cellHeight(this.corners(face, level, n, i, j), x - i, y - j)
        // The cap may cross a cube edge. The mesh agrees on the edge
        // and changes by at most 2A per coordinate per cell on either face.
        highest = Math.max(highest, value + 4 * extent * this.source.bedrock!.landforms!.maxAmplitudeMeters)
        continue
      }
      for (let j = Math.floor(y - extent); j <= Math.min(n - 1, Math.floor(y + extent)); ++j) {
        for (let i = Math.floor(x - extent); i <= Math.min(n - 1, Math.floor(x + extent)); ++i) {
          const h = this.corners(face, level, n, i, j)
          const upper = cellUpper(
            h,
            Math.max(0, x - extent - i),
            Math.max(0, y - extent - j),
            Math.min(1, x + extent - i),
            Math.min(1, y + extent - j)
          )
          highest = Math.max(highest, upper)
        }
      }
    }
    return highest
  }

  private corners(face: number, level: number, n: number, i: number, j: number): Float64Array {
    const key = (face * n + j) * n + i
    // Adjacent cells have distinct slots, even for a query at a four-way corner.
    const cell = this.cells[4 * (level - BEDROCK_MODEL_LEVEL) + 2 * (j & 1) + (i & 1)]
    if (key !== cell.key) {
      for (let k = 0; k < 4; k++) {
        const s = (2 * (i + (k & 1))) / n - 1,
          t = (2 * (j + (k >> 1))) / n - 1
        cell.corners[k] = this.landformMeters(cubeFaceDirection(face, s, t, this.vertex))
      }
      cell.key = key
    }
    return cell.corners
  }

  private bedrockSagUpper(center: Vector3, queryChord: number): number {
    const { source, uv } = this
    const layer = source.bedrock!
    const footprint = (2 * layer.canonicalStepMeters) / source.radiusMeters
    const chord = Math.min(2, queryChord + footprint)
    const angle = 2 * Math.asin(Math.min(1, chord / 2))
    const colat = Math.atan2(Math.hypot(center.x, center.z), center.y)
    const lo = Math.max(0, colat - angle),
      hi = Math.min(Math.PI, colat + angle)
    uv.v0 = Math.acos(Math.min(1, Math.cos(lo) + 4 * Number.EPSILON)) / Math.PI
    uv.v1 = Math.acos(Math.max(-1, Math.cos(hi) - 4 * Number.EPSILON)) / Math.PI
    const minCos = Math.max(0, Math.min(Math.sin(lo), Math.sin(hi)))
    const maxCos = lo <= Math.PI / 2 && hi >= Math.PI / 2 ? 1 : Math.max(Math.sin(lo), Math.sin(hi))
    const longitude = Math.atan2(center.z, -center.x) / (2 * Math.PI)
    const du = minCos <= 1e-12 ? 0.5 : Math.min(0.5, angle / (2 * Math.PI * minCos) + 1e-12)
    uv.u0 = longitude - du
    uv.u1 = longitude + du
    const map = bilinearRange(
      source.sampleMap,
      source.map.width,
      source.map.height,
      uv,
      range(source.map.minMeters, source.map.maxMeters),
      range(0, 0),
      this.mapRows
    )
    const sag = bilinearRange(
      source.sampleSag,
      source.map.width,
      source.map.height,
      uv,
      range(0, roundedFloat32UpperBound(source.maxSagMeters)),
      range(0, 0),
      this.sagRows
    )
    return layer.sagAllowance(
      map,
      source.bedrockSlope!.range(uv, minCos, maxCos),
      center,
      chord,
      minCos,
      maxCos,
      this.mapSlopeUpper(minCos),
      sag.max
    )
  }

  /** Exact bilinear derivative extrema over the touched DEM cells; large caps use the amplitude fallback. */
  private mapSlopeUpper(minCos: number): number {
    const { map, radiusMeters } = this.source
    const { width: w, height: h, data } = map
    const x0 = Math.floor(this.uv.u0 * w - 0.5),
      x1 = Math.floor(this.uv.u1 * w - 0.5)
    const y0 = Math.max(0, Math.min(h - 1, Math.floor(this.uv.v0 * h - 0.5)))
    const y1 = Math.max(0, Math.min(h - 1, Math.floor(this.uv.v1 * h - 0.5)))
    // The pole row is blended toward its mean by sampleMeters, not ordinary bilinear data.
    if (minCos <= 1e-12 || y0 === 0 || y1 === h - 1 || (x1 - x0 + 1) * (y1 - y0 + 1) > 64) return Infinity
    let dx = 0,
      dy = 0
    for (let y = y0; y <= y1; y++) {
      const nextY = Math.min(h - 1, y + 1)
      for (let x = x0; x <= x1; x++) {
        const col = ((x % w) + w) % w,
          nextX = (col + 1) % w
        const a = data[y * w + col],
          b = data[y * w + nextX],
          c = data[nextY * w + col],
          d = data[nextY * w + nextX]
        dx = Math.max(dx, Math.abs(b - a), Math.abs(d - c))
        dy = Math.max(dy, Math.abs(c - a), Math.abs(d - b))
      }
    }
    const metersPerRaw = (map.maxMeters - map.minMeters) / 65535
    return (
      metersPerRaw * Math.hypot((dx * w) / (2 * Math.PI * radiusMeters * minCos), (dy * h) / (Math.PI * radiusMeters))
    )
  }

  private channel(key: keyof MidbandEnvelope, fallback: ValueRange): ValueRange {
    let rows = this.envelopeRows.get(key)
    if (rows === undefined) {
      rows = new BilinearRowRanges(
        (u, v) => this.source.envelope!.sample(u, v, this.envScratch)[key],
        ENVELOPE_GRID_WIDTH,
        ENVELOPE_GRID_HEIGHT
      )
      this.envelopeRows.set(key, rows)
    }
    return bilinearRange(
      (u, v) => this.source.envelope!.sample(u, v, this.envScratch)[key],
      ENVELOPE_GRID_WIDTH,
      ENVELOPE_GRID_HEIGHT,
      this.uv,
      fallback,
      range(0, 0),
      rows
    )
  }

  private midbandUpper(map: ValueRange, center: Vector3, chord: number, minCos: number, maxCos: number): number {
    const { params, midband, radiusMeters } = this.source
    const field = midband!
    const slope = this.channel('slopeTan', range(0, Infinity))
    const curvature = this.channel('curvature', range(-1, 1))
    const envelopeAt = (s: number, c: number): number =>
      Math.min(
        MIDBAND_ENVELOPE_MAX,
        Math.max(
          0,
          params.midbandFlat +
            Math.min(1, Math.max(0, s / params.midbandSlopeRef)) +
            params.midbandRidge * Math.max(0, c)
        )
      )
    let envelope = range(envelopeAt(slope.min, curvature.min), envelopeAt(slope.max, curvature.max))
    const region = waterRegion(params.waterCaps, center, chord)
    if (params.waterLevelMeters !== null && region >= 0) {
      const depth = range(map.min - params.waterLevelMeters, map.max - params.waterLevelMeters)
      envelope = product(
        envelope,
        range(
          smooth(absMin(depth), field.waterFadeMeters),
          region > 0 ? smooth(Math.max(Math.abs(depth.min), Math.abs(depth.max)), field.waterFadeMeters) : 1
        )
      )
    }
    envelope = product(envelope, range(midbandPolarWeight(minCos), midbandPolarWeight(maxCos)))
    // Пад product может дать -epsilon у нулевой огибающей; физический интервал неотрицателен.
    envelope.min = Math.max(0, envelope.min)
    envelope.max = Math.max(0, envelope.max)
    if (envelope.max === 0) return 0
    const k = radiusMeters / field.wavelengthsMeters[0]
    const dx = range(center.x - chord, center.x + chord)
    const dy = range(center.y - chord, center.y + chord)
    const dz = range(center.z - chord, center.z + chord)
    const downE = this.channel('downE', range(-1, 1)),
      downN = this.channel('downN', range(-1, 1))
    // weight/cosLat без сингулярного деления: внутри cap это парабола,
    // с максимумом при cosLat=.75c, снаружи — 1/cosLat.
    const ratioAt = (r: number): number =>
      r >= MIDBAND_POLAR_COS
        ? 1 / r
        : ((3 * r) / MIDBAND_POLAR_COS - 2 * (r / MIDBAND_POLAR_COS) ** 2) / MIDBAND_POLAR_COS
    const ratioLo = ratioAt(minCos),
      ratioHi = ratioAt(maxCos)
    const ratio = range(
      Math.min(ratioLo, ratioHi),
      minCos <= 0.75 * MIDBAND_POLAR_COS && maxCos >= 0.75 * MIDBAND_POLAR_COS
        ? 1.125 / MIDBAND_POLAR_COS
        : Math.max(ratioLo, ratioHi)
    )
    const wx = product(ratio, add(product(downE, dz), negative(product(downN, product(dy, dx)))))
    const wy = product(downN, range(midbandPolarWeight(minCos) * minCos, midbandPolarWeight(maxCos) * maxCos))
    const wz = product(ratio, negative(add(product(downE, dx), product(downN, product(dy, dz)))))
    const warpNoise = simplexNoise3Bounds(
      center.x * k * WARP_FREQUENCY + WARP_OFFSET,
      center.y * k * WARP_FREQUENCY,
      center.z * k * WARP_FREQUENCY,
      chord * k * WARP_FREQUENCY,
      range(0, 0)
    )
    const warp = scale(warpNoise, params.midbandWarp)
    const domain = [
      add(scale(dx, k), product(wx, warp)),
      add(scale(dy, k), product(wy, warp)),
      add(scale(dz, k), product(wz, warp))
    ]
    const cx = (domain[0].min + domain[0].max) / 2
    const cy = (domain[1].min + domain[1].max) / 2
    const cz = (domain[2].min + domain[2].max) / 2
    const radius =
      Math.hypot(domain[0].max - domain[0].min, domain[1].max - domain[1].min, domain[2].max - domain[2].min) / 2
    let upper = 0
    for (let i = 0; i < field.octaveCount; i++) {
      const frequency = 2 ** i
      const noise = simplexNoise3Bounds(cx * frequency, cy * frequency, cz * frequency, radius * frequency, range(0, 0))
      upper += field.amplitudesMeters[i] * (1 - MIDBAND_RIDGE_MEAN - absMin(noise))
    }
    return params.midbandStrength * upper * (upper >= 0 ? envelope.max : envelope.min)
  }
}
