import { Vector2, Vector3 } from 'three'
import { toThreeJSUnits } from '@/core/helpers/scaling'
import { BedrockField } from './bedrockField'
import { BedrockSlope } from './bedrockSlope'
import { TERRAIN_PATCH_SEGMENTS } from './cubeSphere'
import { type HeightMapData, rowMeanRaw } from './heightMapFormat'
import { MidbandEnvelopeGrid } from './midbandEnvelopeGrid'
import { MidbandField, type MidbandEnvelope, type MidbandSample } from './midbandField'
import { MIDBAND_DEFAULTS, midbandCacheKey, midbandWavelengthMeters, type MidbandParams } from './midbandParams'
import { buildTerrainAux } from './terrainAuxBuilder'
import type { TerrainAuxPayload } from './terrainAuxFormat'
import { TerrainCollisionBounds } from './terrainCollisionBounds'
import {
  CLEARANCE_MARGIN_METERS,
  TERRAIN_MODEL_LEVEL,
  TERRAIN_QUADTREE_MAX_LEVEL,
  TERRAIN_QUADTREE_MIN_LEVEL,
  TERRAIN_RELIEF_MODEL_LEVEL,
  landformDetailLevel,
  pyramidNodeIndex,
  terrainBlockTexels,
  terrainEquatorSegmentsAtLevel,
  terrainHurst,
  terrainLevelScale
} from './terrainHeightModel'
import { sampleTerrainGrid, terrainDirectionToUv } from './terrainMapSampling'
import { TerrainSagSampler } from './terrainSag'
import { waterRegion } from './waterRegions'

export {
  CLEARANCE_GRID_BASE_SEGMENTS,
  CLEARANCE_MARGIN_METERS,
  TERRAIN_MAX_LEVEL_EQUATOR_SEGMENTS,
  TERRAIN_SAG_MODEL_VERSION,
  terrainAuxByteLength,
  terrainBlockTexels,
  terrainHurst,
  terrainLevelScale
} from './terrainHeightModel'

const TWO_PI = 2 * Math.PI
/** Метровый шаг градиента сохраняет узкую полосу затухания у крутого берега. */
const ENVELOPE_GRAD_STEP_METERS = 1
// У полюса вырождается базис E/N. Уступы сохраняют локальный уклон ближе к полюсу.
const MIDBAND_MIN_COS_LAT = 1e-4
const BEDROCK_MIN_COS_LAT = 1e-8

// Один набор массивов на карту, даже если у тел разные радиусы и слои рельефа.
// Не присваиваем результат map.aux — этот признак зарезервирован для готового файла.
const computedAuxByMap = new WeakMap<HeightMapData, TerrainAuxPayload>()

function terrainAuxFor(map: HeightMapData): TerrainAuxPayload {
  if (map.aux) {
    // Фиксируем размеры и ссылки на массивы. У загруженного файла есть ещё
    // fingerprint и calibration, которые не входят в данные поля и воркера.
    const aux = map.aux
    return {
      blocksX: aux.blocksX,
      blocksY: aux.blocksY,
      maxClearanceMeters: aux.maxClearanceMeters,
      maxSagMeters: aux.maxSagMeters,
      clearanceGrid: aux.clearanceGrid,
      levelErrorMeters: aux.levelErrorMeters,
      nodeMaxHeightMetersPyramid: aux.nodeMaxHeightMetersPyramid,
      nodeErrorMetersPyramid: aux.nodeErrorMetersPyramid
    }
  }
  let aux = computedAuxByMap.get(map)
  if (!aux) {
    aux = buildTerrainAux(map)
    computedAuxByMap.set(map, aux)
  }
  return aux
}

function clearMidbandSample(out: MidbandSample): void {
  out.heightMeters = 0
  out.tiltE = 0
  out.tiltN = 0
  out.octaveWeightSum = 0
  out.envelope = 0
}

/** Опорная точка карты и её соседи в одном метре к востоку и к северу. */
interface ReliefPoint {
  u: number
  v: number
  height: number
  wet: boolean
  cosLat: number
  withTilt: boolean
  uEast: number
  vNorth: number
  heightE: number
  heightN: number
}

interface TerrainLodErrors {
  mapScale: Float64Array
  residual: Float64Array
  selection: Float64Array
}

/**
 * Общее поле поверхности для мешера, столкновений и теней. Размеры карты,
 * провис и пирамиды узлов не зависят от радиуса и процедурного рельефа.
 * Слои добавляются при выборке высоты и при расчёте ошибок детализации.
 *
 * Для широкой фазы столкновений clearanceMeters использует максимумы блоков
 * с запасом. У поверхности камера опирается на поточечный sagMeters и свой
 * запас. Подмена этой выборки сеткой подняла бы камеру над целыми блоками.
 */
class TerrainHeightField {
  private readonly uvScratch = new Vector2()
  private readonly eastScratch = new Vector3()
  private readonly northScratch = new Vector3()
  private static readonly UP = new Vector3(0, 1, 0)
  // Мешер читает высоту и наклон на каждой вершине без выделения объектов.
  private readonly pointScratch: ReliefPoint = {
    u: 0,
    v: 0,
    height: 0,
    wet: false,
    cosLat: 0,
    withTilt: false,
    uEast: 0,
    vNorth: 0,
    heightE: 0,
    heightN: 0
  }
  private readonly midbandEnvScratch: MidbandEnvelope = { slopeTan: 0, curvature: 0, downE: 1, downN: 0 }
  private readonly envGradScratch: MidbandEnvelope = { slopeTan: 0, curvature: 0, downE: 1, downN: 0 }
  private readonly midbandSampleScratch: MidbandSample = {
    heightMeters: 0,
    tiltE: 0,
    tiltN: 0,
    octaveWeightSum: 0,
    envelope: 0
  }

  private readonly aux: TerrainAuxPayload
  private readonly poles: { north: number; south: number }
  private readonly sag: TerrainSagSampler
  private readonly errors: TerrainLodErrors
  private readonly bedrockSlope: BedrockSlope | null
  private readonly envelopeGrid: MidbandEnvelopeGrid | null
  private readonly collisionBounds: TerrainCollisionBounds

  public readonly usedBakedAux: boolean
  public readonly maxClearanceMeters: number
  public readonly maxSagMeters: number
  public readonly equatorTexelMeters: number
  public readonly clearanceCellEquatorArcMeters: number
  public readonly midband: MidbandField | null
  public readonly bedrock: BedrockField | null
  public readonly maxDetailLevel: number
  public readonly maxHeightWithMidbandMeters: number

  public constructor(
    private readonly map: HeightMapData,
    public readonly radiusKm: number,
    /** Ссылка на переданные параметры — воркер строит по ним копию поля. */
    public readonly midbandParams: MidbandParams = MIDBAND_DEFAULTS
  ) {
    const radiusMeters = radiusKm * 1000
    const circumference = TWO_PI * radiusKm * 1000
    const sampleMap = (u: number, v: number) => this.sampleMeters(u, v)
    this.poles = { north: rowMeanRaw(map, 0), south: rowMeanRaw(map, map.height - 1) }
    this.sag = new TerrainSagSampler(map)
    this.usedBakedAux = map.aux !== undefined
    this.aux = terrainAuxFor(map)
    this.equatorTexelMeters = circumference / map.width
    this.clearanceCellEquatorArcMeters = circumference / this.aux.blocksX

    this.bedrock = midbandParams.bedrockStrength > 0 ? new BedrockField(midbandParams, radiusMeters) : null
    this.maxDetailLevel = this.bedrock?.landforms
      ? landformDetailLevel(this.bedrock.canonicalStepMeters)
      : TERRAIN_QUADTREE_MAX_LEVEL
    this.bedrockSlope = this.bedrock
      ? new BedrockSlope(sampleMap, map.width, map.height, radiusMeters, { min: map.minMeters, max: map.maxMeters })
      : null
    // Уточнение меша не добавляет октав к спектру, заданному на уровне модели рельефа.
    this.midband =
      midbandParams.midbandStrength > 0
        ? new MidbandField(
            midbandParams,
            midbandWavelengthMeters(this.equatorTexelMeters, midbandParams),
            radiusMeters,
            (2 * circumference) / terrainEquatorSegmentsAtLevel(TERRAIN_RELIEF_MODEL_LEVEL)
          )
        : null
    this.envelopeGrid = this.midband ? new MidbandEnvelopeGrid(sampleMap, map.width, map.height, radiusMeters) : null

    const reliefRange =
      2 * ((this.bedrock?.maxAmplitudeMeters ?? 0) + (this.bedrock?.landforms?.maxAmplitudeMeters ?? 0))
    this.maxClearanceMeters = this.aux.maxClearanceMeters + reliefRange
    this.maxSagMeters = this.aux.maxSagMeters + reliefRange
    this.maxHeightWithMidbandMeters = map.maxMeters + this.midbandMaxAmplitudeMeters
    this.collisionBounds = new TerrainCollisionBounds({
      map,
      maxDetailLevel: this.maxDetailLevel,
      radiusMeters,
      // Границы добавляют вклад уступов отдельно, здесь нужен только провис карты.
      maxSagMeters: this.aux.maxSagMeters,
      marginMeters: CLEARANCE_MARGIN_METERS,
      sampleMap,
      sampleSag: (u, v) => this.sag.sampleMeters(u, v),
      midband: this.midband,
      bedrock: this.bedrock,
      bedrockSlope: this.bedrockSlope,
      envelope: this.envelopeGrid,
      params: midbandParams
    })
    this.errors = this.buildLodErrors(circumference)
  }

  /** Возвращает новый объект с общими массивами. Воркер копирует их перед передачей. */
  public exportAux(): TerrainAuxPayload {
    return { ...this.aux }
  }

  /** Ссылка на переданную карту — воркер получает её копию. */
  public get heightMap(): HeightMapData {
    return this.map
  }

  public get minMeters(): number {
    return this.map.minMeters
  }

  public get maxMeters(): number {
    return this.map.maxMeters
  }

  /** Единичное направление в UV карты. У SphereGeometry вертикальная координата равна 1 − v. */
  public dirToUv(dir: Vector3, out: Vector2): Vector2 {
    return terrainDirectionToUv(dir, out)
  }

  /** Только карта высот. Координаты u и v соответствуют развёртке dirToUv. */
  public sampleMeters(u: number, v: number): number {
    const { width, height, minMeters, maxMeters, data } = this.map
    const raw = sampleTerrainGrid(data, width, height, u, v, this.poles)
    return minMeters + (raw / 65535) * (maxMeters - minMeters)
  }

  /** Расстояние между вершинами сетки на экваторе. */
  public vertexStepMeters(level: number, segments: number = TERRAIN_PATCH_SEGMENTS): number {
    return (TWO_PI * this.radiusKm * 1000) / terrainEquatorSegmentsAtLevel(level, segments)
  }

  /** Есть ли вклад поверх карты высот. Мешер проверяет это один раз на весь патч. */
  public get hasProceduralRelief(): boolean {
    return this.midband !== null || this.bedrock !== null
  }

  /** Полная амплитуда полосы, метры (0 без полосы). */
  public get midbandMaxAmplitudeMeters(): number {
    return (
      (this.midband?.maxAmplitudeMeters ?? 0) +
      (this.bedrock?.maxAmplitudeMeters ?? 0) +
      (this.bedrock?.landforms?.maxAmplitudeMeters ?? 0)
    )
  }

  /** Для цвета локальных выходов и осыпей исключаем орбитальный масштаб. */
  public get midbandShadeAmplitudeMeters(): number {
    return this.midbandMaxAmplitudeMeters - (this.bedrock?.landforms?.basinAmplitudeMeters ?? 0)
  }

  /**
   * Высота и наклон относительно карты по готовым UV. Нулевой шаг берёт все октавы.
   * При parentStepMeters >= 0 за один проход получаем результат и для родительской сетки.
   * При splitMapSlope мешер передаёт отклик уступов на уклон карты отдельно в шейдер.
   */
  public midbandSample(
    dir: Vector3,
    u: number,
    v: number,
    mapMeters: number,
    out: MidbandSample,
    stepMeters: number = 0,
    withTilt: boolean = true,
    parentStepMeters: number = -1,
    parentOut: MidbandSample | null = null,
    splitMapSlope = false
  ): MidbandSample {
    if (out.basinHeightMeters !== undefined) out.basinHeightMeters = 0
    if (parentOut?.basinHeightMeters !== undefined) parentOut.basinHeightMeters = 0
    if (splitMapSlope) {
      out.mapSlopeScale = 0
      if (parentOut !== null) parentOut.mapSlopeScale = 0
    }
    if (!this.midband) {
      clearMidbandSample(out)
      if (parentOut) clearMidbandSample(parentOut)
      if (!this.bedrock) return out
    }

    const point = this.reliefPoint(dir, u, v, mapMeters, withTilt)
    if (this.midband && this.envelopeGrid) {
      const coastHeight = point.wet ? mapMeters : null
      const env = this.envelopeGrid.sample(u, v, this.midbandEnvScratch)
      let gradE = 0
      let gradN = 0
      if (withTilt && point.cosLat > MIDBAND_MIN_COS_LAT) {
        const env0 = this.midband.envelope(env, coastHeight)
        const east = this.envelopeGrid.sample(point.uEast, v, this.envGradScratch)
        gradE = (this.midband.envelope(east, point.wet ? point.heightE : null) - env0) / ENVELOPE_GRAD_STEP_METERS
        const north = this.envelopeGrid.sample(u, point.vNorth, this.envGradScratch)
        gradN = (this.midband.envelope(north, point.wet ? point.heightN : null) - env0) / ENVELOPE_GRAD_STEP_METERS
      }

      // Совпадающие вершины уточняющих сеток должны иметь общий наклон.
      const filter = splitMapSlope && this.bedrock?.landforms ? this.bedrock.canonicalStepMeters : 0
      this.midband.sample(
        dir.x,
        dir.y,
        dir.z,
        env,
        coastHeight,
        out,
        stepMeters,
        gradE,
        gradN,
        parentStepMeters,
        parentOut,
        filter
      )
    }
    if (this.bedrock) this.addBedrockSample(dir, point, out, stepMeters, parentStepMeters, parentOut, splitMapSlope)
    return out
  }

  /** Шум и уступы используют общие пробы высоты. Без воды шуму достаточно сетки огибающей. */
  private reliefPoint(dir: Vector3, u: number, v: number, height: number, withTilt: boolean): ReliefPoint {
    const p = this.pointScratch
    p.u = u
    p.v = v
    p.height = height
    p.withTilt = withTilt
    p.wet = this.midbandParams.waterLevelMeters !== null && waterRegion(this.midbandParams.waterCaps, dir) > 0
    p.cosLat = withTilt || this.bedrock ? Math.hypot(dir.x, dir.z) : 0
    p.heightE = p.heightN = height
    if (withTilt && p.cosLat > (this.bedrock ? BEDROCK_MIN_COS_LAT : MIDBAND_MIN_COS_LAT)) {
      const radius = this.radiusKm * 1000
      p.uEast = u + ENVELOPE_GRAD_STEP_METERS / (TWO_PI * radius * p.cosLat)
      p.vNorth = v - ENVELOPE_GRAD_STEP_METERS / (Math.PI * radius)
      if (this.bedrock || p.wet) {
        p.heightE = this.sampleMeters(p.uEast, v)
        p.heightN = this.sampleMeters(u, p.vNorth)
      }
    }
    return p
  }

  private addBedrockSample(
    dir: Vector3,
    point: ReliefPoint,
    out: MidbandSample,
    stepMeters: number,
    parentStepMeters = -1,
    parentOut: MidbandSample | null = null,
    splitMapSlope = false
  ): void {
    const layer = this.bedrock
    const slopes = this.bedrockSlope
    if (!layer || !slopes) return
    const { u, v, height: mapMeters, cosLat, wet, withTilt, heightE, heightN } = point
    const slope = slopes.sample(u, v, cosLat)
    const withParent = parentOut !== null && parentStepMeters >= 0
    const ownEnvelope = layer.envelope(slope, mapMeters, cosLat, stepMeters, wet)
    const parentEnvelope = withParent ? layer.envelope(slope, mapMeters, cosLat, parentStepMeters, wet) : 0
    // На равнине оба уровня часто обходятся без уступов. Геологическим
    // формам уклон нужен независимо от амплитуды уступов.
    if (!layer.landforms && ownEnvelope === 0 && parentEnvelope === 0) return

    const mapE = (heightE - mapMeters) / ENVELOPE_GRAD_STEP_METERS
    const mapN = (heightN - mapMeters) / ENVELOPE_GRAD_STEP_METERS
    let slopeE = slope
    let slopeN = slope
    let cosN = cosLat
    if (withTilt && cosLat > BEDROCK_MIN_COS_LAT) {
      const angle = ENVELOPE_GRAD_STEP_METERS / (this.radiusKm * 1000)
      cosN = Math.max(0, cosLat * Math.cos(angle) - dir.y * Math.sin(angle))
      slopeE = slopes.sample(point.uEast, v, cosLat)
      slopeN = slopes.sample(u, point.vNorth, cosN)
    }
    const count = withParent ? 2 : 1
    for (let sampleIndex = 0; sampleIndex < count; sampleIndex++) {
      const target = sampleIndex === 0 ? out : parentOut!
      const step = sampleIndex === 0 ? stepMeters : parentStepMeters
      const envelope = sampleIndex === 0 ? ownEnvelope : parentEnvelope
      const gradE = withTilt
        ? (layer.envelope(slopeE, heightE, cosLat, step, wet) - envelope) / ENVELOPE_GRAD_STEP_METERS
        : 0
      const gradN = withTilt
        ? (layer.envelope(slopeN, heightN, cosN, step, wet) - envelope) / ENVELOPE_GRAD_STEP_METERS
        : 0
      layer.addSample(dir, mapMeters, envelope, mapE, mapN, gradE, gradN, target, withTilt, splitMapSlope)
      layer.landforms?.addSample(
        dir,
        mapMeters,
        slope,
        step,
        target,
        withTilt,
        mapE,
        mapN,
        (slopeE - slope) / ENVELOPE_GRAD_STEP_METERS,
        (slopeN - slope) / ENVELOPE_GRAD_STEP_METERS
      )
      if (envelope > 0) {
        target.envelope = Math.max(target.envelope, envelope)
        target.octaveWeightSum = Math.max(target.octaveWeightSum, 1)
      }
    }
  }

  /** Высота карты с шумом средней полосы и уступами в полном разрешении. */
  public heightMeters(dir: Vector3): number {
    const uv = this.dirToUv(dir, this.uvScratch)
    const base = this.sampleMeters(uv.x, uv.y)
    if (!this.hasProceduralRelief) return base
    const sample = this.midbandSample(dir, uv.x, uv.y, base, this.midbandSampleScratch, 0, false)

    return base + sample.heightMeters
  }

  /** Центр сферы отсечения уже расширен на амплитуду слоёв. Здесь нужна только карта. */
  public mapHeightMeters(dir: Vector3): number {
    const uv = this.dirToUv(dir, this.uvScratch)

    return this.sampleMeters(uv.x, uv.y)
  }

  public bedrockTalusCoverage(dir: Vector3): number {
    return this.bedrockCoverage(dir, 'talusCoverage')
  }

  public bedrockLedgeCoverage(dir: Vector3): number {
    return this.bedrockCoverage(dir, 'ledgeCoverage')
  }

  private bedrockCoverage(dir: Vector3, kind: 'talusCoverage' | 'ledgeCoverage'): number {
    if (!this.bedrock || !this.bedrockSlope) return 0
    const uv = this.dirToUv(dir, this.uvScratch)
    return this.bedrock[kind](
      dir,
      this.sampleMeters(uv.x, uv.y),
      this.bedrockSlope.sample(uv.x, uv.y, Math.hypot(dir.x, dir.z))
    )
  }

  public debrisCoverage(dir: Vector3, slope: number): number {
    const forms = this.bedrock?.landforms
    if (!forms) return 0
    const map = this.midbandParams.waterLevelMeters === null ? 0 : this.mapHeightMeters(dir)
    return forms.debrisCoverage(dir, map, slope)
  }

  /** Наклон рельефа в базисе восток/север. Нулевой шаг берёт все октавы. */
  public midbandTilt(dir: Vector3, out: Vector2, stepMeters: number = 0): Vector2 {
    if (!this.hasProceduralRelief) return out.set(0, 0)
    const uv = this.dirToUv(dir, this.uvScratch)
    const mapMeters = this.sampleMeters(uv.x, uv.y)
    const sample = this.midbandSample(dir, uv.x, uv.y, mapMeters, this.midbandSampleScratch, stepMeters)

    return out.set(sample.tiltE, sample.tiltN)
  }

  public surfaceRadiusUnits(dir: Vector3): number {
    return toThreeJSUnits(this.radiusKm + this.heightMeters(dir) / 1000)
  }

  /** Оболочка воды находится на постоянной высоте над опорной сферой. */
  public waterSurfaceRadiusUnits(waterLevelMeters: number): number {
    return toThreeJSUnits(this.radiusKm + waterLevelMeters / 1000)
  }

  /** Запас широкой фазы включает дилатацию 3×3 и CLEARANCE_MARGIN_METERS. */
  public clearanceMeters(dir: Vector3): number {
    const uv = this.dirToUv(dir, this.uvScratch)
    const { clearanceGrid, blocksX, blocksY } = this.aux
    return sampleTerrainGrid(clearanceGrid, blocksX, blocksY, uv.x, uv.y) + this.collisionBounds.bedrockSagMeters(dir)
  }

  /** Радиус поверхности с запасом широкой фазы в единицах Three.js. */
  public collisionRadiusUnits(dir: Vector3): number {
    return this.surfaceRadiusUnits(dir) + toThreeJSUnits(this.clearanceMeters(dir) / 1000)
  }

  /** Верхняя граница поточечного пола на всей малой дуге, без воды. */
  public collisionRadiusUpperBoundUnits(fromDir: Vector3, toDir: Vector3): number {
    return toThreeJSUnits(this.radiusKm + this.collisionBounds.heightUpperMeters(fromDir, toDir) / 1000)
  }

  /** Провис в направлении камеры, без запаса и свёртки по соседним блокам. */
  public sagMeters(dir: Vector3): number {
    const uv = this.dirToUv(dir, this.uvScratch)
    return this.sag.sampleMeters(uv.x, uv.y) + this.collisionBounds.bedrockSagMeters(dir)
  }

  /**
   * Нормаль поверхности для скольжения камеры. У полюсов расширяем окно
   * по долготе, чтобы не усиливать шум квантования высот в 1/cos раз.
   */
  public surfaceNormalLocal(dir: Vector3, out: Vector3): Vector3 {
    const east = this.eastScratch.copy(TerrainHeightField.UP).cross(dir)
    const cosLat = east.length()

    if (cosLat < MIDBAND_MIN_COS_LAT) return out.copy(dir) // полюс: тангенс вырожден

    east.divideScalar(cosLat)
    const north = this.northScratch.copy(dir).cross(east)

    const { x: u, y: v } = this.dirToUv(dir, this.uvScratch)
    const radiusMeters = this.radiusKm * 1000
    let gradEast: number
    let gradNorth: number
    if (this.bedrock) {
      // Уступы деформируют местный уклон. Сглаживание на целый тексель
      // может развернуть нормаль на границе равнины и крутого склона.
      const map = this.sampleMeters(u, v)
      const point = this.reliefPoint(dir, u, v, map, true)
      const bed = this.midbandSampleScratch
      clearMidbandSample(bed)
      this.addBedrockSample(dir, point, bed, 0)
      // Длина векторного базиса и Math.hypot могут различаться на единицу
      // последнего разряда. Для нормали сохраняем шаг именно в этом базисе.
      const eastU = u + ENVELOPE_GRAD_STEP_METERS / (TWO_PI * radiusMeters * cosLat)
      const heightE = eastU === point.uEast ? point.heightE : this.sampleMeters(eastU, v)
      gradEast = (heightE - map) / ENVELOPE_GRAD_STEP_METERS + bed.tiltE
      gradNorth = (point.heightN - map) / ENVELOPE_GRAD_STEP_METERS + bed.tiltN
    } else {
      const { width, height } = this.map
      const span = Math.max(1, Math.min(Math.floor(width / 4), Math.round(1 / cosLat)))
      const texelArc = (TWO_PI * radiusMeters * cosLat) / width
      const northArc = (Math.PI * radiusMeters) / height
      gradEast =
        (this.sampleMeters(u + span / width, v) - this.sampleMeters(u - span / width, v)) / (2 * span * texelArc)
      gradNorth = (this.sampleMeters(u, v - 1 / height) - this.sampleMeters(u, v + 1 / height)) / (2 * northArc)
    }
    return out.copy(dir).addScaledVector(east, -gradEast).addScaledVector(north, -gradNorth).normalize()
  }

  /**
   * Все узлы уровня используют один шаг сетки и один масштаб экстраполяции.
   * Для юбок нужен полный остаток рельефа, для отбора — характерная ошибка форм.
   */
  private buildLodErrors(circumference: number): TerrainLodErrors {
    const size = this.maxDetailLevel + 1
    const mapScale = new Float64Array(size)
    const residual = new Float64Array(size)
    const selection = new Float64Array(size)
    const forms = this.bedrock?.landforms
    const { levelErrorMeters } = this.aux
    const block = terrainBlockTexels(this.map.width)
    const hurst = terrainHurst(
      levelErrorMeters[TERRAIN_QUADTREE_MIN_LEVEL],
      levelErrorMeters[TERRAIN_QUADTREE_MIN_LEVEL + 1]
    )

    for (let level = TERRAIN_QUADTREE_MIN_LEVEL; level <= this.maxDetailLevel; level++) {
      if (level > TERRAIN_MODEL_LEVEL) mapScale[level] = terrainLevelScale(this.map.width, level, block, hurst)
      const step = circumference / terrainEquatorSegmentsAtLevel(level)
      const base =
        (this.midband?.residualAmplitudeMeters(step) ?? 0) + (this.bedrock?.residualAmplitudeMeters(step) ?? 0)
      residual[level] = base + (forms?.residualAmplitudeMeters(step) ?? 0)
      selection[level] = base + (forms?.selectionErrorMeters(step) ?? 0)
    }
    return { mapScale, residual, selection }
  }

  private clampLevel(level: number): number {
    return Math.min(Math.max(level, TERRAIN_QUADTREE_MIN_LEVEL), this.maxDetailLevel)
  }

  private mapErrorMeters(level: number): number {
    const errors = this.aux.levelErrorMeters
    return level <= TERRAIN_MODEL_LEVEL
      ? errors[level]
      : errors[TERRAIN_QUADTREE_MIN_LEVEL + 1] * this.errors.mapScale[level]
  }

  /** Локальная ошибка для SSE. Глубже пирамиды масштабируем ошибку ближайшего предка. */
  public nodeGeometricErrorMeters(face: number, level: number, i: number, j: number): number {
    const clamped = this.clampLevel(level)
    const error = this.errors.selection[clamped]
    const pyramid = this.aux.nodeErrorMetersPyramid
    // Вода переопределяет geometricErrorMeters по кривизне сферы.
    if (pyramid === null) return this.geometricErrorMeters(level) - this.midbandErrorMeters(level) + error

    const value = pyramid[pyramidNodeIndex(face, clamped, i, j)]
    if (clamped <= TERRAIN_MODEL_LEVEL) return value + error

    const atModel = this.aux.levelErrorMeters[TERRAIN_MODEL_LEVEL]
    const scale = atModel > 0 ? this.mapErrorMeters(clamped) / atModel : 0
    return value * scale + error
  }

  /** Юбка закрывает стык с более грубым соседом и использует общую ошибку уровня. */
  public geometricErrorMeters(level: number): number {
    const clamped = this.clampLevel(level)
    return this.mapErrorMeters(clamped) + this.midbandErrorMeters(clamped)
  }

  public midbandErrorMeters(level: number): number {
    return this.errors.residual[this.clampLevel(level)]
  }

  /** Для отсечения под водой берём максимум листа или его предка без уменьшения с глубиной. */
  public nodeMaxHeightMeters(face: number, level: number, i: number, j: number): number {
    const pyramid = this.aux.nodeMaxHeightMetersPyramid
    if (pyramid === null) return this.map.minMeters
    return pyramid[pyramidNodeIndex(face, this.clampLevel(level), i, j)]
  }
}

/**
 * Мешер и коллизии делят поле. У разных тел на одной карте могут различаться
 * радиус и параметры слоёв. Объекты с одинаковыми значениями дают один ключ.
 */
const cache = new WeakMap<HeightMapData, Map<string, TerrainHeightField>>()

/** Общий ключ кеша поля и учёта памяти воркера. */
function terrainHeightFieldKey(radiusKm: number, midbandParams: MidbandParams = MIDBAND_DEFAULTS): string {
  return `${radiusKm}|${midbandCacheKey(midbandParams)}`
}

function terrainHeightFieldFor(
  map: HeightMapData,
  radiusKm: number,
  midbandParams: MidbandParams = MIDBAND_DEFAULTS
): TerrainHeightField {
  let byKey = cache.get(map)
  if (!byKey) {
    byKey = new Map()
    cache.set(map, byKey)
  }

  const key = terrainHeightFieldKey(radiusKm, midbandParams)
  let field = byKey.get(key)
  if (!field) {
    field = new TerrainHeightField(map, radiusKm, midbandParams)
    byKey.set(key, field)
  }

  return field
}

export { TerrainHeightField, terrainHeightFieldFor, terrainHeightFieldKey }
