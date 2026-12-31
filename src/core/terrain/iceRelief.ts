import { Vector3 } from 'three'
import { boulderRandom as random } from './boulderScatter'
import { ICE_CRATER_FEATHER, impactCraters } from './impactCraters'
import { derivative, fieldNoise, smooth } from './landformNoise'
import { ICE_SURFACES, ICE_WORLD, type IceLandform } from './landformProfiles'
import { beltCoverage, ICE_PROVINCES } from './iceProvinces'

const regionalWorlds = new Set<number>(Object.values(ICE_WORLD))

/** Owner tag stored in uIceAxis.w. Only the matching map and profile
 * may use a geographic mask, even after an explicit profile override. */
export function iceRegion(profile: IceLandform, owner: number) {
  return regionalWorlds.has(owner) && ICE_SURFACES[owner] === profile ? owner : 0
}

type IceBand = readonly [period: number, wavelength: number, peak: number]
type IceBands = readonly [IceBand, IceBand, IceBand]

/** Period and resolvable wavelength in L10 steps. Peak is a hard bound
 * in fractions of the period, including the wall response. */
const shards: IceBand = [16, 2.12, 0.036]
export const ICE_BANDS: Record<IceLandform, IceBands> = {
  'ice-ridges': [[192, 13, 0.019], [89, 6, 0.019], shards],
  'ice-faults': [[227, 15, 0.026], [87, 5.8, 0.026], shards],
  'ice-grooves': [[235, 13, 0.015], [96, 5.3, 0.015], shards],
  'ice-craters': [[121, 13, 0.038], [46, 4.9, 0.038], shards],
  'ice-plains': [[880, 40, 0.0026], [48, 6, 0.019], shards],
  'ice-pits': [[162, 16, 0.018], [50, 6, 0.019], shards]
}

// High-percentile displacement / hard bound. Rounded up over the 31
// catalogue seeds, sampled at 45,000 points on flats and steep walls.
const ICE_SELECTION: Record<IceLandform, number> = {
  'ice-ridges': 0.51,
  'ice-faults': 0.45,
  'ice-grooves': 0.41,
  'ice-craters': 0.25,
  'ice-plains': 0.51,
  'ice-pits': 0.74
}

const clamp = (x: number) => Math.min(1, Math.max(0, x))

/** Reusable scratch space for one field. Gradients are derivatives with
 * respect to sphere position in cells, never with respect to patch UV. */
export class IceRelief {
  private readonly region: number
  private readonly belt: (typeof ICE_PROVINCES)[number]
  public readonly wallAttenuation: number
  public readonly selectionWeight: number
  public readonly bands: IceBands
  private readonly bend = new Vector3()
  private readonly noise = new Vector3()
  private readonly province = new Vector3()
  private readonly drift = new Vector3()
  private readonly floes = new Vector3()
  private readonly first = new Vector3()
  private readonly second = new Vector3()
  private derivative = 0

  public constructor(
    private readonly profile: IceLandform,
    owner: number
  ) {
    this.bands = ICE_BANDS[profile]
    this.selectionWeight = ICE_SELECTION[profile]
    this.region = iceRegion(profile, owner)
    this.belt = ICE_PROVINCES[this.region]
    this.wallAttenuation = this.region === ICE_WORLD.GANYMEDE ? 0.98 : profile === 'ice-craters' ? 0.82 : 0.54
  }

  /** Compact C1 pulse. The derivative accumulates for an entire cross section. */
  private pulse(q: number, width: number, peak: number): number {
    const t = Math.abs(q) / width
    if (t >= 1) return 0
    this.derivative -= (peak * Math.sign(q) * derivative(t)) / width
    return peak * (1 - smooth(t))
  }

  private section(q: number, flank: number): number {
    this.derivative = 0
    if (this.profile === 'ice-ridges') {
      // Paired pressure ridges on a low apron, separated by a narrow fissure.
      return this.pulse(q - 0.057, 0.066, 0.0157 * (1 - Math.max(0, flank)))
        + this.pulse(q + 0.057, 0.066, 0.0157 * (1 + Math.min(0, flank)))
        + this.pulse(q, 0.174, 0.003) + this.pulse(q, 0.033, -0.006)
    }
    if (this.region === ICE_WORLD.MIRANDA) {
      // Asymmetric steps along the edges of the coronae, not sinusoidal furrows.
      return this.pulse(q + 0.106, 0.126, 0.012) + this.pulse(q + 0.017, 0.057, 0.009)
        + this.pulse(q - 0.08, 0.09, -0.013)
    }
    if (this.profile === 'ice-faults' && this.belt) {
      // The walls of a graben meet a flat floor. Ariel has the widest floors.
      const flat = this.region === ICE_WORLD.ARIEL ? 0.061 : 0.024
      const floor = Math.sign(q) * Math.max(0, Math.abs(q) - flat)
      return this.pulse(floor, 0.072, -0.017) + this.pulse(q + flat + 0.084, 0.107, 0.011)
        + this.pulse(q - flat - 0.085, 0.067, 0.0065)
    }
    if (this.profile === 'ice-faults') {
      return this.pulse(q + 0.092, 0.13, 0.017) + this.pulse(q - 0.021, 0.068, -0.026)
        + this.pulse(q - 0.124, 0.165, 0.007)
    }
    // Multiple parallel furrows in a broad uplifted lane, with one older scarp.
    const waves = this.region === ICE_WORLD.VESPER ? 8.4 : this.region === ICE_WORLD.PALLID ? 9.2
      : this.region === ICE_WORLD.OHANN_II ? 10 : 11.5
    const amplitude = this.region === ICE_WORLD.VESPER ? 0.0045 : this.region === ICE_WORLD.PALLID ? 0.006
      : this.region === ICE_WORLD.OHANN_II ? 0.0067 : 0.0086
    const omega = 2 * Math.PI * waves
    const phase = omega * q
    const lane = this.pulse(q, 0.276, 1)
    const shape = 0.0042 + amplitude * Math.cos(phase)
    this.derivative = this.derivative * shape - lane * amplitude * omega * Math.sin(phase)
    return lane * shape + this.pulse(q + 0.206, 0.075, 0.006)
  }

  private stripes(d: Vector3, k: number, seed: number, axis: Vector3, g: Vector3): number {
    const alignment = d.dot(axis)
    // Taper where the projection would curl up into tiny closed polar rings.
    const cap = clamp((Math.abs(alignment) - 0.8) / 0.18)
    if (cap === 1) {
      g.set(0, 0, 0)
      return 0
    }
    const a = fieldNoise(d.x * k * 0.31, d.y * k * 0.31, d.z * k * 0.31, seed, this.bend)
    const b = fieldNoise(d.x * k * 1.65, d.y * k * 1.65, d.z * k * 1.65, seed + 101, this.noise)
    // A broad shear zone breaks a ring into unequal, locally curved segments.
    const c = fieldNoise(d.x * k * 0.088, d.y * k * 0.088, d.z * k * 0.088, seed + 239, this.province)
    const paired = this.profile === 'ice-ridges'
    // Ganymede's old crust attenuates the existing pattern without
    // changing the spacing or introducing the forks used on the faults.
    const regional = (this.profile === 'ice-faults' && this.region !== 0) || this.region === ICE_WORLD.MIRANDA
    // Retain the original fault traces on Ariel. The flat floor, broken
    // flanks and offshoots change, but the major valleys keep their course.
    const anchored = this.region === ICE_WORLD.ARIEL
    const fractured = this.profile === 'ice-faults' && this.region === 0
    const frequency = fractured ? 0.64 : !regional || anchored ? 1 : this.region === ICE_WORLD.TITANIA ? 0.32 : 0.56
    const arc = fractured ? 0.79 : paired ? 0.91 : regional && !anchored ? 0.81 : 0.57
    const shear = paired ? 3.15 : 1.6
    const phase = k * alignment * frequency + arc * a + 0.048 * b + shear * c
    const line = Math.floor(phase + 0.5)
    const key = seed ^ Math.imul(line, 73856093)
    const gap = fractured ? 0.47 : paired ? 0.2 : anchored ? 0.54 : regional ? 0.34 : 0
    if (gap && random(key + 5) < gap) {
      g.set(0, 0, 0)
      return 0
    }
    let offset = 0.34 * (random(key) - 0.5)
    let width = 1, flank = 0, wearAlong = 0
    const wander = fractured ? 0.079 : anchored ? 0.035 : 0.1
    let drift = 0
    if (paired || regional || fractured) {
      // Support including the fork stays inside its cell. Even on
      // Ariel .13 + .021 + .035 + 1.11 * .27 < .50.
      drift = fieldNoise(d.x * k * 0.53, d.y * k * 0.53, d.z * k * 0.53, key + 17, this.drift)
      // Unmapped faults have a wider positive flank. Its full support
      // is .08 + .079 + 1.11 * .289 < .5, even at maximum drift.
      if (fractured) {
        offset = 0.16 * (random(key) - 0.5)
        width = 0.83 + 0.28 * random(key + 3)
      } else {
        offset = anchored ? 0.26 * (random(key) - 0.5) - 0.021 : (paired ? 0.28 : 0.2) * (random(key) - 0.5)
        width = paired ? 0.94 + 0.46 * random(key + 3) : 0.68 + 0.43 * random(key + 3)
      }
      offset += wander * drift
      flank = 1.16 * (random(key + 4) - 0.5)
      wearAlong = 0.95 * drift
    }
    const q = (phase - line + offset) / width
    let shape = this.section(q, flank)
    let fork = 0
    if (regional && this.region !== ICE_WORLD.MIRANDA && random(key + 6) < 0.55) {
      // A secondary fissure splits off, then rejoins its parent as drift varies.
      const side = Math.sign(flank)
      const before = this.derivative
      shape += this.pulse(q - side * (0.092 + 0.112 * drift), 0.059, -0.008)
      fork = -side * 0.112 * (this.derivative - before)
    }
    const age = clamp(0.65 + a + 0.23 * b + 1.7 * c + 0.86 * (random(key + 2) - 0.5) + wearAlong)
    const height = 0.55 + 0.45 * random(key + 1)
    const strength = height * smooth(age)
    const taper = 1 - smooth(cap)
    const slope = (this.derivative * strength * taper) / width
    const wear = shape * height * derivative(age) * taper
    g.copy(axis)
      .multiplyScalar(frequency * slope - (shape * strength * Math.sign(alignment) * derivative(cap)) / (0.18 * k))
      .addScaledVector(this.bend, 0.31 * (arc * slope + wear))
      .addScaledVector(this.noise, 1.65 * (0.048 * slope + 0.23 * wear))
      .addScaledVector(this.province, 0.088 * (shear * slope + 1.7 * wear))
    if (paired || regional || fractured) {
      g.addScaledVector(this.drift, 0.53 * (wander * slope + 0.95 * wear + fork * strength * taper))
    }
    return shape * strength * taper
  }

  /** Soft footprint of Sputnik Planitia on the project's equirectangular
   * map. East longitude 180° is +X. The basin narrows towards the south.
   * Scratch holds the derivative with respect to the unit direction. */
  private sputnik(d: Vector3): number {
    const y = (d.y - 0.26) / 0.61
    const width = 0.366 + 0.134 * y
    const z = (d.z - 0.055 * y) / width
    const x = d.x - 1
    const t = clamp((x * x + y * y + z * z - 0.51) / 0.54)
    const dy = (y - (z * (0.055 + 0.134 * z)) / width) / 0.61
    this.province.set(x, dy, z / width).multiplyScalar((-2 * derivative(t)) / 0.54)
    return 1 - smooth(t)
  }

  /** The closest centre gives each tilted plate its own orientation.
   * Both faces meet at the same trench floor with zero slope. */
  private slab(x: number, y: number, z: number, f1: number, f2: number, g: Vector3): number {
    const face = this.noise.set(x, y, z).sub(this.first)
    face.set(face.x - Math.round(face.x), face.y - Math.round(face.y), face.z - Math.round(face.z))
    face.multiplyScalar(0.011)
    let gap = 0, width = 0.14
    let top = 0.018 + face.dot(this.first)
    if (this.region === ICE_WORLD.EUROPA) {
      // A floe inherits an orientation and a degree of breakup from its
      // site. Grooves end at its edge. Gap + width stays below 1.02 - 0.83.
      gap = 0.044 + 7 * face.y
      width = 0.092 + 3 * face.x
      const intact = 0.25 + 0.75 * smooth(clamp((face.z + 0.0049) / 0.0043))
      const u = 3300 * face.x + 5.5, v = 4200 * face.y
      const mark = u * this.first.x + v * this.first.y + 620 * face.z
      top = intact * (top - 0.003 + 0.38 * face.z + 0.0025 * Math.sin(mark))
      const tilt = 0.0025 * Math.cos(mark)
      face.set(face.x + u * tilt, face.y + v * tilt, face.z).multiplyScalar(intact)
    }
    const lip = clamp((f2 - f1 - gap) / width)
    const edge = clamp((f1 - 0.62) / 0.21)
    const keep = 1 - smooth(edge)
    const raised = top * smooth(lip) - 0.01
    g.subVectors(this.second, this.first)
      .multiplyScalar((2 * top * keep * derivative(lip)) / width)
      .addScaledVector(face, keep * smooth(lip))
      .addScaledVector(this.first, (-2 * raised * derivative(edge)) / 0.21)
    return keep * raised
  }

  /** Warped 3-D Voronoi slice. Each centre can move by .48 per axis.
   * Candidates outside the 3³ neighbourhood are at least 1.02 away.
   * Fade the joint before either squared distance reaches that limit. */
  private cells(d: Vector3, k: number, seed: number, g: Vector3, slabs = false): number {
    const t = fieldNoise(d.x * k * 1.4, d.y * k * 1.4, d.z * k * 1.4, seed + 101, this.bend)
    const x = d.x * k + 0.083 * t, y = d.y * k - 0.051 * t, z = d.z * k + 0.057 * t
    const l = Math.floor(x + 0.5), m = Math.floor(y + 0.5), n = Math.floor(z + 0.5)
    let f1 = 1.02, f2 = 1.02
    for (let i = l - 1; i <= l + 1; i++) {
      for (let j = m - 1; j <= m + 1; j++) {
        const row = seed ^ Math.imul(i, 73856093) ^ Math.imul(j, 19349663)
        for (let h = n - 1; h <= n + 1; h++) {
          const key = random(row ^ Math.imul(h, 83492791)) * 4294967296
          const a = x - i - 0.96 * ((key & 1023) / 1023 - 0.5)
          const b = y - j - 0.96 * (((key >>> 10) & 1023) / 1023 - 0.5)
          const c = z - h - 0.96 * (((key >>> 20) & 1023) / 1023 - 0.5)
          const distance = a * a + b * b + c * c
          if (distance >= f2) continue
          if (distance < f1) {
            f2 = f1
            this.second.copy(this.first)
            f1 = distance
            this.first.set(a, b, c)
          } else {
            f2 = distance
            this.second.set(a, b, c)
          }
        }
      }
    }

    if (slabs) {
      const h = this.slab(x, y, z, f1, f2, g)
      g.addScaledVector(this.bend, 1.4 * (0.083 * g.x - 0.051 * g.y + 0.057 * g.z))
      return h
    }

    // Broad domes with shallow recessed joints in volatile ice. The same
    // cell layout on Triton forms closed dimples separated by high ridges.
    const basins = this.profile === 'ice-pits'
    const edge = clamp((f2 - f1) / 0.117)
    const core = clamp(f1 / (basins ? 0.38 : 0.77))
    const joint = basins ? -0.0038 : 0.00225
    const dome = basins ? -0.016 : 0.00094
    const cutoff = clamp((f1 - 0.68) / 0.21)
    const gap = 1 - smooth(cutoff)
    const value = joint * (0.26 - gap * (1 - smooth(edge))) + dome * (1 - smooth(core))
    g.subVectors(this.second, this.first)
      .multiplyScalar((2 * joint * gap * derivative(edge)) / 0.117)
      .addScaledVector(this.first, (-2 * dome * derivative(core)) / (basins ? 0.38 : 0.77))
      .addScaledVector(this.first, (2 * joint * derivative(cutoff) * (1 - smooth(edge))) / 0.21)
    g.addScaledVector(this.bend, 1.4 * (0.083 * g.x - 0.051 * g.y + 0.057 * g.z))
    return value
  }

  /** Steps between tilted blocks on ridges, scalloped pits on snowfields. */
  private chips(d: Vector3, k: number, seed: number, pits: boolean, g: Vector3): number {
    const x = d.x * k, y = d.y * k, z = d.z * k
    const b = fieldNoise(0.78 * x, 0.78 * y, 0.78 * z, seed, this.bend)
    const v = fieldNoise(x + 0.26 * b, y - 0.19 * b, z + 0.16 * b, seed + 101, g)
    g.addScaledVector(this.bend, 0.78 * (0.26 * g.x - 0.19 * g.y + 0.16 * g.z))
    if (pits) {
      const t = clamp((v + 0.67) / 0.51)
      g.multiplyScalar((0.021 * derivative(t)) / 0.51).addScaledVector(this.bend, 0.003 * 0.78)
      return 0.021 * (smooth(t) - 0.76) + 0.003 * b
    }
    const cut = clamp((Math.abs(v) - 0.018) / 0.36)
    g.multiplyScalar((0.052 * derivative(cut) * Math.sign(v)) / 0.36).addScaledVector(this.bend, 0.009 * 0.78)
    return 0.052 * (smooth(cut) - 0.5) + 0.009 * b
  }

  /** Local tangent coordinates around 9.7 N, 87.3 E on Europa. The
   * southern apron is wider, and the far side must not inherit the mask. */
  private conamara(d: Vector3): number {
    if (d.z < 0.96) return 0
    const y = (d.y - 0.161) / 0.046
    const x = (d.x + 0.049) / 0.031 + 0.16 * y
    const t = clamp((x * x + y * y - 0.32) / 0.68)
    this.province.set(x / 0.031, (y + 0.16 * x) / 0.046, 0).multiplyScalar((-2 * derivative(t)) / 0.68)
    return 1 - smooth(t)
  }

  /** Conamara has tilted rafts of different sizes separated by crushed ice.
   * Keep the regional mask intact in this.province during both cell queries. */
  private chaos(d: Vector3, k: number, seed: number, g: Vector3): number {
    const large = this.cells(d, 0.49 * k, seed, g, true)
    const small = this.cells(d, 0.93 * k, seed + 347, this.floes, true)
    const rubble = this.chips(d, 1.46 * k, seed + 659, true, this.second)
    const f = 0.39 * k
    const v = fieldNoise(d.x * f, d.y * f, d.z * f, seed + 59, this.first)
    const split = clamp(0.46 + 1.75 * v)
    const weather = smooth(split)
    // Let fragments fill wide gaps where the old surface has collapsed.
    const gap = clamp((0.002 - large) / 0.012), fill = 0.69 * smooth(gap)
    const broken = weather + (1 - weather) * fill
    const debris = 0.54 * small + 0.46 * rubble
    const weight = (1 - weather) * (0.69 / 0.012) * derivative(gap)
    g.multiplyScalar(0.49 * (1 - broken - weight * (debris - large)))
      .addScaledVector(this.floes, 0.93 * 0.54 * broken)
      .addScaledVector(this.second, 1.46 * 0.46 * broken)
      .addScaledVector(this.first, 0.39 * 1.75 * (1 - fill) * derivative(split) * (debris - large))
    return large + broken * (debris - large)
  }

  /** Blend a regional field into the second band, including the spatial
   * derivative of the mask in this.province. Cells use a different scale. */
  private blendSlabs(d: Vector3, k: number, seed: number, base: number, mask: number, g: Vector3): number {
    if (mask === 0) return base
    const chaos = this.region === ICE_WORLD.EUROPA
    const h = chaos ? this.chaos(d, k, seed, this.drift) : this.cells(d, 0.55 * k, seed, this.drift, true)
    g.multiplyScalar(1 - mask)
      .addScaledVector(this.drift, (chaos ? 1 : 0.55) * mask)
      .addScaledVector(this.province, (h - base) / k)
    return base + mask * (h - base)
  }

  /** Fraction of relief surviving resurfacing. The same province spans
   * different scales of pits. Crater degradation varies between generations. */
  private erode(d: Vector3, k: number, seed: number, h: number, g: Vector3, f: number, floor: number): number {
    const v = fieldNoise(d.x * f, d.y * f, d.z * f, seed, this.bend)
    const t = clamp(0.42 + 1.48 * v)
    const fraction = floor + (1 - floor) * smooth(t)
    g.multiplyScalar(fraction).addScaledVector(this.bend, (1 - floor) * 1.48 * derivative(t) * h * (f / k))
    return h * fraction
  }

  /** Returns a height in cells and writes its spatial gradient. */
  public sample(
    d: Vector3, band: number, k: number, seed: number, provinceSeed: number, axis: Vector3, g: Vector3
  ): number {
    const local = this.region === ICE_WORLD.PLUTO
    const extent = local ? this.sputnik(d) : 1
    if (band === 2) {
      const value = this.chips(d, k, seed, false, g)
      if (!local) return value
      g.multiplyScalar(1 - 0.68 * extent).addScaledVector(this.province, (-0.68 * value) / k)
      return value * (1 - 0.68 * extent)
    }
    if (this.profile === 'ice-plains' || this.profile === 'ice-pits') {
      if (band === 1) {
        const pits = this.chips(d, k, seed, true, g)
        if (this.region === ICE_WORLD.TRITON) return this.erode(d, k, provinceSeed, pits, g, 43, 0.32)
        if (!local || extent === 0 || extent === 1) return pits
        // Fractured blocks at Sputnik's margins. The middle of the plain
        // and the highlands beyond the basin retain the original pits.
        const margin = 4 * extent * (1 - extent)
        this.province.multiplyScalar(4 * (1 - 2 * extent))
        return this.blendSlabs(d, k, seed, pits, margin, g)
      }
      if (extent === 0) {
        g.set(0, 0, 0)
        return 0
      }
      const value = this.cells(d, k, seed, g)
      if (this.region === ICE_WORLD.TRITON) return this.erode(d, k, provinceSeed, value, g, 43, 0.07)
      if (this.region === ICE_WORLD.MAKEMAKE) return this.erode(d, k, provinceSeed, value, g, 17, 0.12)
      if (local) g.multiplyScalar(extent).addScaledVector(this.province, value / k)
      return value * extent
    }
    if (this.profile === 'ice-craters') {
      const value = impactCraters(d, k, seed, provinceSeed, band === 0 ? 0.78 : 0.91, g, ICE_CRATER_FEATHER)
      g.multiplyScalar(0.75)
      if (this.region === ICE_WORLD.CALLISTO) return this.erode(d, k, seed + 107, value * 0.75, g, 3.2 * k, 0.47)
      if (this.region === ICE_WORLD.RHEA) return this.erode(d, k, seed + 107, value * 0.75, g, 0.7 * k, 0.24)
      return value * 0.75
    }
    const stripes = this.stripes(d, k, seed, axis, g)
    if (this.belt) {
      const area = beltCoverage(this.belt, d, this.province)
      g.multiplyScalar(area).addScaledVector(this.province, stripes / k)
      const faults = area * stripes
      if (this.region !== ICE_WORLD.CHARON || d.y <= 0.08) return faults
      // Old bowls replace fractured crust north of the canyon system.
      // With the smaller faults-band budget, .48 * .05 < .026.
      const t = clamp((d.y - 0.08) / 0.26)
      const pits = impactCraters(d, k, seed, provinceSeed, 0.86, this.drift, ICE_CRATER_FEATHER)
      const north = smooth(t)
      g.multiplyScalar(1 - north).addScaledVector(this.drift, 0.48 * north)
      g.y += (0.48 * pits - faults) * derivative(t) / (0.26 * k)
      return faults + north * (0.48 * pits - faults)
    }
    return this.region === ICE_WORLD.EUROPA && band === 1
      ? this.blendSlabs(d, k, seed, stripes, this.conamara(d), g)
      : stripes
  }
}
