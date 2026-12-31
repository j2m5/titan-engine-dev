import { waterRegion, type WaterCaps } from './waterRegions'
import { Vector3 } from 'three'
import { boulderRandom as random } from './boulderScatter'
import { IMPACT_BAND_CELLS, IMPACT_DENSITY, impactCraters } from './impactCraters'
import { blendTitanDunes, hasTitanDunes } from './titanDunes'
import { ShoreRelief } from './shoreRelief'
import { IceRelief } from './iceRelief'
import { BASIN_HEADROOM, BASIN_SOFT_LIMIT, basinBands, sampleBasins, type BasinBands } from './proceduralBasins'
import { isIceLandform, LANDFORM_BAND_CELLS } from './landformProfiles'
import { smooth, derivative, mix, fieldNoise } from './landformNoise'
import { midbandOctaveWeight, type MidbandSample } from './midbandField'
import type { MidbandParams } from './midbandParams'
import type { ValueRange } from './terrainRange'

const clamp = (x: number) => Math.min(1, Math.max(0, x))

type Profile = MidbandParams['landform']

const bandSeed = (id: number, band: number) => Math.imul(id + 1, 0x45d9f3b) ^ Math.imul(band + 1, 0x119de1f3)
const provinceSeed = (id: number) => bandSeed(id, 7)

/** Передаём хеши двух старших полос и провинций без потери точности float32. */
export function impactSeeds(id: number): Int32Array {
  return new Int32Array([bandSeed(id, 0), bandSeed(id, 1), provinceSeed(id)])
}

export function landformGain(params: MidbandParams): number {
  return Math.min(1, params.bedrockStrength / 0.28)
}

/** У геометрии и материала один ветер в системе тела, независимо от патча и положения камеры. */
export function landformAxis(id: number, band = 0): Vector3 {
  const seed = bandSeed(id, band)
  return new Vector3(random(seed) - 0.5, random(seed + 1) - 0.5, random(seed + 2) - 0.5).normalize()
}

interface Band {
  length: number
  wavelength: number
  seed: number
  axis: Vector3
  density: number
}

/**
 * Three bands expressed in metres at the fixed bedrock resolution. The coarsest
 * carries the silhouette through descent. All use the same physical field at
 * every level, including worker builds, near shadows and the camera.
 */
export class LandformField {
  public readonly maxAmplitudeMeters: number
  public readonly basinAmplitudeMeters: number
  /** Approximate p99 for screen-space refinement only. Measured on 45k
   * directions per profile for both plains and walls, rounded up. */
  public readonly selectionWeight: number
  private readonly ice: IceRelief | null
  private readonly profile: Profile
  private readonly provinceSeed: number
  private readonly bands: readonly Band[]
  private readonly basins: BasinBands | null
  private readonly water: number | null
  private readonly caps?: WaterCaps
  private readonly coastWidth: number
  private readonly shore: ShoreRelief | null
  private readonly scarpHeight: number
  private readonly roundedHeight: number
  private readonly slopeStart: number
  private readonly slopeWidth: number
  private readonly gain: number
  private readonly bend = new Vector3()
  private readonly noise = new Vector3()
  private readonly gradient = new Vector3()
  private readonly duneSlope?: Vector3
  private readonly sum = new Vector3()
  private bandDelta = 0
  private basinHeight = 0
  private slopeDerivative = 0

  public constructor(
    params: MidbandParams,
    private readonly radius: number,
    public readonly step: number
  ) {
    this.profile = params.landform
    if (hasTitanDunes(params)) this.duneSlope = new Vector3()
    this.provinceSeed = provinceSeed(params.landformSeed)
    this.gain = landformGain(params)
    this.water = params.waterLevelMeters
    this.caps = params.waterCaps
    const impact = this.profile === 'impact'
    this.ice = isIceLandform(this.profile) ? new IceRelief(this.profile, params.landformSeed) : null
    this.selectionWeight = this.ice?.selectionWeight ?? (impact ? 0.36 : 0.89)
    const wear = params.scarpWeathering ?? 0
    this.scarpHeight = (this.profile === 'volcanic' ? -0.098 : 0.098) * (1 - wear)
    this.roundedHeight = 0.036 * wear
    this.slopeStart = impact ? 0.14 : 0.035
    this.slopeWidth = impact ? 0.38 : 0.21
    const periods = this.ice?.bands.map(([cells]) => cells) ?? (impact ? IMPACT_BAND_CELLS : LANDFORM_BAND_CELLS)
    this.bands = periods.map((cells, i) => {
      const seed = bandSeed(params.landformSeed, i)
      const length = cells * step
      const axis = landformAxis(params.landformSeed, i)
      const wavelength = this.ice ? this.ice.bands[i][1] * step : length * (impact ? 0.108 : 0.32)
      return { length, seed, axis, density: IMPACT_DENSITY[i], wavelength }
    })
    this.basins = params.basinSeed === undefined ? null : basinBands(params.basinSeed, this.profile, params.surfaceAge)
    this.basinAmplitudeMeters = this.basins ? (BASIN_SOFT_LIMIT + BASIN_HEADROOM) * radius * this.gain : 0
    this.maxAmplitudeMeters = this.bands.reduce((sum, b, i) => sum + this.amplitude(b, i), 0) + this.basinAmplitudeMeters
    this.coastWidth = Math.max(1, 2.5 * this.maxAmplitudeMeters)
    this.shore = params.shoreReliefMeters && this.water !== null
      ? new ShoreRelief(radius, this.water, params.shoreReliefMeters)
      : null
    if (this.shore) this.maxAmplitudeMeters += this.shore.amplitude
  }

  private amplitude(band: Band, index: number): number {
    const peak = this.ice?.bands[index][2] ?? (this.profile === 'impact' ? 0.28 * 0.18 : 0.065)
    return this.gain * band.length * peak
  }

  private basinResidual(stepMeters: number): number {
    let residual = 0
    if (this.basins) {
      for (const b of this.basins) {
        residual += (1 - midbandOctaveWeight(stepMeters / this.radius, b.wavelength)) * b.amplitude * this.radius * this.gain
      }
    }
    return residual
  }

  private localResidual(stepMeters: number): number {
    let residual = this.shore?.residual(stepMeters) ?? 0
    for (let i = 0; i < this.bands.length; ++i) {
      const band = this.bands[i]
      residual += (1 - midbandOctaveWeight(stepMeters, band.wavelength)) * this.amplitude(band, i)
    }
    return residual
  }

  public residualAmplitudeMeters(stepMeters: number): number {
    return this.localResidual(stepMeters) + this.basinResidual(stepMeters)
  }

  /** The 95th percentile of each sparse band is at most ~11% of its
   * amplitude on the impact worlds. Bounds and skirts use the full sum. */
  public selectionErrorMeters(stepMeters: number): number {
    return this.localResidual(stepMeters) * this.selectionWeight + this.basinResidual(stepMeters) * 0.12
  }

  private coverage(map: number, region: number): number {
    return region < 0 || this.water === null ? 1 : smooth(clamp((map - this.water) / this.coastWidth))
  }

  private slopeWeight(slope: number): number {
    return clamp((slope - this.slopeStart) / this.slopeWidth)
  }

  /** Warped contours make incised divides, asymmetric sand crests or broken lava fronts. */
  private rock(dir: Vector3, b: Band, steep: number): number {
    // On airless walls impact basins give way to fractured substrate. The
    // shorter rock wavelength still fits the band filter (0.30 * 0.36).
    const scale = this.profile === 'impact' ? 0.3 : 1
    const k = this.radius / (b.length * scale)
    const x = dir.x * k,
      y = dir.y * k,
      z = dir.z * k
    const bend = fieldNoise(0.68 * x, 0.68 * y, 0.68 * z, b.seed, this.bend)
    this.bend.multiplyScalar(0.68)
    const n = fieldNoise(x + 0.38 * bend, y - 0.24 * bend, z + 0.15 * bend, b.seed + 101, this.noise)
    const g = this.noise,
      grad = this.gradient
    g.addScaledVector(this.bend, 0.38 * g.x - 0.24 * g.y + 0.15 * g.z)
    let low: number
    if (this.profile === 'impact') {
      low = steep < 1 ? impactCraters(dir, this.radius / b.length, b.seed, this.provinceSeed, b.density, grad) : 0
    } else if (this.profile === 'volcanic') {
      // A low bench and a steeper flow margin, broken up by the broad province.
      const t = clamp((n + 0.25) / 0.48)
      low = 0.052 * (smooth(t) - 0.5) + 0.013 * bend
      grad
        .copy(g)
        .multiplyScalar((0.052 * derivative(t)) / 0.48)
        .addScaledVector(this.bend, 0.013)
    } else if (this.profile === 'aeolian') {
      const phase = 2 * Math.PI * (x * b.axis.x + y * b.axis.y + z * b.axis.z + 0.31 * bend + 0.12 * n)
      const wave = 0.8 * Math.sin(phase) + 0.2 * Math.sin(2 * phase - 0.8)
      const slope = 0.8 * Math.cos(phase) + 0.4 * Math.cos(2 * phase - 0.8)
      const amplitude = 0.017 + 0.009 * bend
      low = amplitude * wave
      grad
        .copy(b.axis)
        .addScaledVector(this.bend, 0.31)
        .addScaledVector(g, 0.12)
        .multiplyScalar(2 * Math.PI * amplitude * slope)
        .addScaledVector(this.bend, 0.009 * wave)
      if (this.duneSlope && b === this.bands[0]) low = blendTitanDunes(dir, low, grad, this.duneSlope)
    } else {
      low = 0.026 * n + 0.011 * bend
      grad.copy(g).multiplyScalar(0.026).addScaledVector(this.bend, 0.011)
    }
    const cut = clamp((Math.abs(n) - 0.025) / 0.52)
    // Eroded walls lose the paired outlines of |n| but retain the wider
    // rock mass. Blend heights and derivatives before applying slope weight.
    const high = scale * (this.scarpHeight * (smooth(cut) - 0.45) + this.roundedHeight * n + 0.01 * bend)
    grad
      .multiplyScalar(1 - steep)
      .addScaledVector(g, (steep * this.scarpHeight * derivative(cut) * Math.sign(n)) / 0.52 + steep * this.roundedHeight)
      .addScaledVector(this.bend, steep * 0.01)
    this.bandDelta = high - low
    return mix(low, high, steep)
  }

  private evaluate(dir: Vector3, slope: number, stepMeters: number, localOnly = false): number {
    const steep = smooth(this.slopeWeight(slope))
    this.sum.set(0, 0, 0)
    let height = 0,
      slopeResponse = 0
    if (this.basins && !localOnly) {
      height = sampleBasins(this.basins, dir, stepMeters / this.radius, this.gradient, this.sum) * this.radius * this.gain
      this.basinHeight = height
      this.sum.multiplyScalar(this.gain)
    }
    for (let i = 0; i < this.bands.length; ++i) {
      const band = this.bands[i]
      const w = this.gain * midbandOctaveWeight(stepMeters, band.wavelength)
      if (w === 0) continue
      let value: number
      if (this.ice) {
        const h = this.ice.sample(dir, i, this.radius / band.length, band.seed, this.provinceSeed, band.axis, this.gradient)
        // Old bowls and pressure lanes soften on broken walls. Small angular
        // fragments do the opposite. Both depend affinely on the same weight.
        const change = i === 2 ? 0.48 : -this.ice.wallAttenuation
        const scale = (i === 2 ? 0.52 : 1) + change * steep
        this.gradient.multiplyScalar(scale)
        this.bandDelta = change * h
        value = scale * h
      } else if (this.profile === 'impact' && steep === 0) {
        value = impactCraters(dir, this.radius / band.length, band.seed, this.provinceSeed, band.density, this.gradient)
      } else {
        value = this.rock(dir, band, steep)
      }
      this.sum.addScaledVector(this.gradient, w)
      height += w * band.length * value
      if (steep > 0 && steep < 1) slopeResponse += w * band.length * this.bandDelta
    }
    this.slopeDerivative = (slopeResponse * derivative(this.slopeWeight(slope))) / this.slopeWidth
    return height
  }

  public heightMeters(dir: Vector3, map: number, slope: number): number {
    const region = waterRegion(this.caps, dir)
    const beach = this.shore && region > 0 ? this.shore.height(dir, map) : 0
    return beach + this.coverage(map, region) * this.evaluate(dir, slope, 0)
  }

  /** Broken rock collects on flow fronts and ejecta. The mesh supplies the
   * local slope so even relief smaller than a DEM texel can expose stones. */
  public debrisCoverage(dir: Vector3, map: number, slope: number): number {
    const cover = this.coverage(map, waterRegion(this.caps, dir))
    if (!cover) return 0
    const k = this.radius / (this.step * 5)
    const n = fieldNoise(dir.x * k, dir.y * k, dir.z * k, this.bands[0].seed + 239, this.noise)
    const deposits = smooth(clamp((n + 0.26) / 0.84))
    const broken = smooth(clamp((slope - 0.06) / 0.38))
    if (this.ice) {
      const scars = smooth(clamp(Math.abs(this.evaluate(dir, slope, 0, true)) / (this.step * 0.65)))
      const rubble = 0.08 + 0.43 * scars + 0.54 * broken
      return this.gain * cover * clamp(0.026 + (0.25 + 0.75 * deposits) * rubble)
    }
    let weight: number
    switch (this.profile) {
      case 'impact': {
        const rim = smooth(clamp(this.evaluate(dir, slope, 0, true) / (this.step * 0.26)))
        weight = 0.055 + 0.42 * deposits + 0.54 * rim + 0.23 * broken
        break
      }
      case 'aeolian':
        weight = 0.04 + 0.36 * deposits + 0.45 * broken
        break
      case 'volcanic':
        weight = 0.14 + 0.61 * deposits + 0.28 * broken
        break
      default:
        weight = 0.035 + 0.36 * deposits + 0.37 * broken
    }
    return this.gain * cover * clamp(weight)
  }

  public addSample(
    dir: Vector3,
    map: number,
    slope: number,
    stepMeters: number,
    target: MidbandSample,
    withTilt: boolean,
    mapE: number,
    mapN: number,
    slopeE: number,
    slopeN: number
  ): void {
    const region = waterRegion(this.caps, dir)
    const cover = this.coverage(map, region)
    if (this.shore && region > 0)
      target.heightMeters += this.shore.height(dir, map, stepMeters, withTilt ? target : undefined, mapE, mapN)
    if (!cover || (!this.basins && stepMeters >= this.bands[0].wavelength)) return
    const height = this.evaluate(dir, slope, stepMeters)
    target.heightMeters += cover * height
    if (this.basins) target.basinHeightMeters = cover * this.basinHeight
    if (!withTilt) return
    const c = Math.hypot(dir.x, dir.z)
    if (c < 1e-8) return
    const g = this.sum
    const east = (g.x * dir.z - g.z * dir.x) / c
    const north = c * g.y - (dir.y * (dir.x * g.x + dir.z * g.z)) / c
    const coast = region < 0 || this.water === null ? 0 : derivative(clamp((map - this.water) / this.coastWidth)) / this.coastWidth
    target.tiltE += cover * (east + this.slopeDerivative * slopeE) + height * coast * mapE
    target.tiltN += cover * (north + this.slopeDerivative * slopeN) + height * coast * mapN
  }

  /** Endpoints suffice for the monotone coverage and the affine blend of the two slope profiles. */
  public upperMeters(dir: Vector3, chord: number, map: ValueRange, slope: ValueRange): number {
    // At fixed slope each bowl and rim has radial |gradient| < 0.65
    // combined, plus at most 0.055 * 1.44 * sqrt(3) along the rim.
    // For rock, |grad noise| <= 3 sqrt(3), |grad bend| < 3.54,
    // |grad warped noise| < 15 and the steepest cut has derivative < 0.283.
    // Ice bands are bounded together. Europa: |grad phase| < 4.60,
    // |dH/dq| < .84, width >= .94. Regional faults: |grad phase| < 3.6,
    // |dH/dq| < .86 including the branch, width >= .68. With wear, masks
    // and drift each stays below 5.5. Chips add < 2.9. The slab mixture
    // is gentler (maximum frequency .93, minimum trench width .077).
    const onlyBowls = this.profile === 'impact' && slope.max <= this.slopeStart
    // The additional five bands have combined gain < 1.6. A collapsed
    // floor has radial gradient <= 1.5 * .18 / .48, its rim adds < .49.
    const delta = chord * this.radius * this.gain * ((onlyBowls ? 2.4 : 14) + (this.basins ? 2 : 0))
    const region = waterRegion(this.caps, dir, chord)
    const beach = this.shore && region >= 0 ? this.shore.upper(dir, chord, map) : 0
    const shoreUpper = region === 0 ? Math.max(0, beach) : beach
    const limit = this.maxAmplitudeMeters - (this.shore?.amplitude ?? 0)
    if (delta >= 2 * limit) return shoreUpper + (region > 0 ? limit * this.coverage(map.max, region) : limit)
    const low = this.evaluate(dir, slope.min, 0)
    const high = this.slopeWeight(slope.min) === this.slopeWeight(slope.max) ? low : this.evaluate(dir, slope.max, 0)
    const upper = Math.min(limit, Math.max(low, high) + delta)
    if (region === 0 && upper >= 0) return shoreUpper + upper
    return shoreUpper + upper * this.coverage(upper >= 0 ? map.max : map.min, region)
  }
}
