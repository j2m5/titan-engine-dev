import { Vector3 } from 'three'
import { boulderRandom as random } from './boulderScatter'
import { ICE_CRATER_FEATHER, impactCraters } from './impactCraters'
import { derivative, fieldNoise, smooth } from './landformNoise'
import type { IceLandform } from './landformProfiles'

/** Signed tag stored in uIceAxis.w. Only the matching map and profile
 * may use a geographic mask, even after an explicit profile override. */
export function iceRegion(profile: IceLandform, owner: number) {
  if (owner === 14 && profile === 'ice-plains') return 1
  if (owner === 21 && profile === 'ice-ridges') return -1
  return 0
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
  public readonly selectionWeight: number
  public readonly bands: IceBands
  private readonly bend = new Vector3()
  private readonly noise = new Vector3()
  private readonly province = new Vector3()
  private readonly drift = new Vector3()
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
    if (this.profile === 'ice-faults') {
      return this.pulse(q + 0.092, 0.13, 0.017) + this.pulse(q - 0.021, 0.068, -0.026)
        + this.pulse(q - 0.124, 0.165, 0.007)
    }
    // Multiple parallel furrows in a broad uplifted lane, with one older scarp.
    const phase = 2 * Math.PI * 11.5 * q
    const lane = this.pulse(q, 0.276, 1)
    const shape = 0.0042 + 0.0086 * Math.cos(phase)
    this.derivative = this.derivative * shape - lane * 0.0086 * 2 * Math.PI * 11.5 * Math.sin(phase)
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
    const arc = paired ? 0.91 : 0.57
    const shear = paired ? 3.15 : 1.6
    const phase = k * alignment + arc * a + 0.048 * b + shear * c
    const line = Math.floor(phase + 0.5)
    const key = seed ^ Math.imul(line, 73856093)
    let offset = 0.34 * (random(key) - 0.5)
    let width = 1, flank = 0, wearAlong = 0
    if (paired) {
      // Neighbouring fissures wander and break at different points. Even
      // at maximum drift the support stays in this cell (.14+.10+1.4*.174).
      if (random(key + 5) < 0.2) {
        g.set(0, 0, 0)
        return 0
      }
      const drift = fieldNoise(d.x * k * 0.53, d.y * k * 0.53, d.z * k * 0.53, key + 17, this.drift)
      offset = 0.28 * (random(key) - 0.5) + 0.1 * drift
      width = 0.94 + 0.46 * random(key + 3)
      flank = 1.16 * (random(key + 4) - 0.5)
      wearAlong = 0.95 * drift
    }
    const shape = this.section((phase - line + offset) / width, flank)
    const age = clamp(0.65 + a + 0.23 * b + 1.7 * c + 0.86 * (random(key + 2) - 0.5) + wearAlong)
    const height = 0.55 + 0.45 * random(key + 1)
    const strength = height * smooth(age)
    const taper = 1 - smooth(cap)
    const slope = (this.derivative * strength * taper) / width
    const wear = shape * height * derivative(age) * taper
    g.copy(axis)
      .multiplyScalar(slope - (shape * strength * Math.sign(alignment) * derivative(cap)) / (0.18 * k))
      .addScaledVector(this.bend, 0.31 * (arc * slope + wear))
      .addScaledVector(this.noise, 1.65 * (0.048 * slope + 0.23 * wear))
      .addScaledVector(this.province, 0.088 * (shear * slope + 1.7 * wear))
    if (paired) g.addScaledVector(this.drift, 0.53 * (0.1 * slope + 0.95 * wear))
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
    const lip = clamp((f2 - f1) / 0.14)
    const edge = clamp((f1 - 0.62) / 0.21)
    const keep = 1 - smooth(edge)
    const top = 0.018 + face.dot(this.first)
    const raised = top * smooth(lip) - 0.01
    g.subVectors(this.second, this.first)
      .multiplyScalar((2 * top * keep * derivative(lip)) / 0.14)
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

  /** Blend a regional field into the second band, including the spatial
   * derivative of the mask in this.province. Cells use a different scale. */
  private blendSlabs(d: Vector3, k: number, seed: number, base: number, mask: number, g: Vector3): number {
    if (mask === 0) return base
    const h = this.cells(d, 0.55 * k, seed, this.drift, true)
    g.multiplyScalar(1 - mask)
      .addScaledVector(this.drift, 0.55 * mask)
      .addScaledVector(this.province, (h - base) / k)
    return base + mask * (h - base)
  }

  /** Returns a height in cells and writes its spatial gradient. */
  public sample(
    d: Vector3, band: number, k: number, seed: number, provinceSeed: number, axis: Vector3, g: Vector3
  ): number {
    const local = this.region === 1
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
      if (local) g.multiplyScalar(extent).addScaledVector(this.province, value / k)
      return value * extent
    }
    if (this.profile === 'ice-craters') {
      const value = impactCraters(d, k, seed, provinceSeed, band === 0 ? 0.78 : 0.91, g, ICE_CRATER_FEATHER)
      g.multiplyScalar(0.75)
      return value * 0.75
    }
    const stripes = this.stripes(d, k, seed, axis, g)
    return this.region === -1 && band === 1
      ? this.blendSlabs(d, k, seed, stripes, this.conamara(d), g)
      : stripes
  }
}
