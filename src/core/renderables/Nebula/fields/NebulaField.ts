import { Euler, Matrix3, Matrix4, Vector3 } from 'three'
import { NebulaParams } from '@/core/renderables/Nebula/NebulaParams'
import { fbm3, valueNoise3 } from '@/core/renderables/Nebula/fields/valueNoise'

// Disk vertical falloff is steeper than radial so a disk reads as genuinely
// flatter than an ellipsoid at equal axisRatios.
const DISK_VERTICAL_STEEPNESS = 2

// Hourglass lobe bulge exponent. 1 would give cones; 2 gives the bulbs typical
// of bipolar nebulae. Mirrors NEB_HOURGLASS_POWER in the GLSL chunk.
const HOURGLASS_POWER = 2

/**
 * Матрица «пространство прокси -> пространство формы»: транспонированный
 * поворот формы. Та же величина уезжает в uShapeRotation, и строится она здесь
 * ровно тем же выражением — см. shapeRotationMatrix в densityUniforms.ts.
 */
export function shapeRotationMatrix(rotation: Vector3): Matrix3 {
  const basis = new Matrix4().makeRotationFromEuler(new Euler(rotation.x, rotation.y, rotation.z, 'XYZ'))

  return new Matrix3().setFromMatrix4(basis).transpose()
}

function smoothstep(edge0: number, edge1: number, x: number): number {
  const width = edge1 - edge0
  if (width <= 1e-8) {
    return x < edge0 ? 0 : 1
  }
  const t = Math.min(1, Math.max(0, (x - edge0) / width))
  return t * t * (3 - 2 * t)
}

export class NebulaField {
  private readonly p: NebulaParams
  private readonly invAxis: Vector3
  private readonly toShape: Matrix3
  private readonly rotated: Vector3 = new Vector3()
  private readonly warped: Vector3 = new Vector3()
  private readonly structured: Vector3 = new Vector3()

  public constructor(params: NebulaParams) {
    this.p = params
    this.invAxis = new Vector3(
      1 / Math.max(1e-4, params.axisRatios.x),
      1 / Math.max(1e-4, params.axisRatios.y),
      1 / Math.max(1e-4, params.axisRatios.z)
    )
    this.toShape = shapeRotationMatrix(params.shapeRotation)
  }

  /**
   * Analytic shape falloff in local space [-1,1]; no noise. Returns [0,1].
   * Mirror of nebBoundary in the GLSL chunk — MUST stay in sync line for line.
   */
  public boundary(p: Vector3): number {
    // Rotation BEFORE invAxis: axisRatios squash the shape along its OWN axes,
    // not the proxy's. Identity rotation leaves this byte-identical to before.
    const a = this.rotated.copy(p).applyMatrix3(this.toShape)
    const x = a.x * this.invAxis.x
    const y = a.y * this.invAxis.y
    const z = a.z * this.invAxis.z
    const t = this.p.shapeThickness
    const edge = this.p.edgeFalloff

    if (this.p.shape === 'disk') {
      const r = Math.sqrt(x * x + z * z)
      const radial = 1 - smoothstep(1 - edge, 1, r)
      const vertical = 1 - smoothstep(1 - edge * DISK_VERTICAL_STEEPNESS, 1, Math.abs(y))
      return Math.max(0, radial * vertical)
    }

    if (this.p.shape === 'shell') {
      const r = Math.sqrt(x * x + y * y + z * z)
      const inner = 1 - t
      const outer = 1 - smoothstep(1 - edge, 1, r)
      const hole = smoothstep(inner - edge * t, inner, r)
      return Math.max(0, outer * hole)
    }

    if (this.p.shape === 'torus') {
      const ring = 1 - t
      const qx = Math.sqrt(x * x + z * z) - ring
      const d = Math.sqrt(qx * qx + y * y) / Math.max(t, 1e-4)
      return 1 - smoothstep(1 - edge, 1, d)
    }

    if (this.p.shape === 'hourglass') {
      const bulge = Math.pow(Math.abs(y), HOURGLASS_POWER)
      const waist = t * (1 - bulge) + 1 * bulge
      const radial = 1 - smoothstep(waist * (1 - edge), waist, Math.sqrt(x * x + z * z))
      const vertical = 1 - smoothstep(1 - edge, 1, Math.abs(y))
      return Math.max(0, radial * vertical)
    }

    const r = Math.sqrt(x * x + y * y + z * z)
    return 1 - smoothstep(1 - edge, 1, r)
  }

  /**
   * Вектор домен-варпа (2 октавы — низкочастотное искажение; зеркало GPU
   * nebWarpVector, третья октава визуально ничего не даёт, а стоит на каждом шаге).
   */
  private warpVector(p: Vector3): { x: number; y: number; z: number } {
    const n = this.p.noise
    return {
      x: fbm3({ x: p.x + 11.3, y: p.y, z: p.z }, this.p.seed + 101, 2, n.lacunarity, n.gain),
      y: fbm3({ x: p.x, y: p.y + 7.7, z: p.z }, this.p.seed + 202, 2, n.lacunarity, n.gain),
      z: fbm3({ x: p.x, y: p.y, z: p.z + 19.1 }, this.p.seed + 303, 2, n.lacunarity, n.gain)
    }
  }

  /** Граница формы с варпом контура (boundaryWarp); при 0 — ровно boundary(p) */
  public boundaryAt(p: Vector3): number {
    const bw = this.p.noise.boundaryWarp
    if (bw <= 0) return this.boundary(p)
    const w = this.warpVector(p)
    return this.boundary(this.warped.set(p.x + bw * w.x, p.y + bw * w.y, p.z + bw * w.z))
  }

  private noiseField(p: Vector3, w: { x: number; y: number; z: number }): number {
    const n = this.p.noise
    const qx = p.x + n.warpStrength * w.x
    const qy = p.y + n.warpStrength * w.y
    const qz = p.z + n.warpStrength * w.z

    const raw = fbm3({ x: qx * n.frequency, y: qy * n.frequency, z: qz * n.frequency }, this.p.seed, n.octaves, n.lacunarity, n.gain)
    const billow = Math.abs(raw), r = n.ridged
    // At r=0.5 the two absolute terms cancel. Retain the signed noise there.
    let base = (1 - r) * billow + r * (1 - billow) + 2 * r * (1 - r) * raw
    if (n.filamentStrength > 0) {
      const f = n.filamentFrequency
      const detail = valueNoise3(p.x * f, p.y * f, p.z * f, (n.filamentSeed ?? this.p.seed) + 911)
      const ridge = Math.max(0, 1 - 2.5 * Math.abs(detail))
      base *= 1 + n.filamentStrength * (ridge * ridge - 0.25)
    }
    return Math.min(1, Math.max(0, base))
  }

  /** Compress noise coordinates along an axis, elongating the visible field. */
  private structurePoint(p: Vector3): Vector3 {
    const { direction, stretch } = this.p.structure
    if (stretch <= 1) return p
    return this.structured.copy(p).addScaledVector(direction, -p.dot(direction) * (1 - 1 / stretch))
  }

  private lobeContribution(p: Vector3): number {
    let extra = 0
    for (const lobe of this.p.lobes) {
      const dx = p.x - lobe.center.x
      const dy = p.y - lobe.center.y
      const dz = p.z - lobe.center.z
      const d2 = dx * dx + dy * dy + dz * dz
      const r2 = Math.max(1e-4, lobe.radius * lobe.radius)
      extra += lobe.weight * Math.exp(-d2 / r2)
    }
    return extra
  }

  private cavityCarve(p: Vector3): number {
    let carve = 1
    for (const cav of this.p.cavities) {
      const dx = p.x - cav.center.x
      const dy = p.y - cav.center.y
      const dz = p.z - cav.center.z
      const d = Math.sqrt(dx * dx + dy * dy + dz * dz)
      const inside = 1 - Math.min(1, d / Math.max(1e-4, cav.radius))
      carve *= 1 - cav.strength * inside
    }
    return Math.max(0, carve)
  }

  public dustMask(p: Vector3): number {
    // low-frequency ridged channel, decorrelated by seed offset. Single octave to
    // mirror the GPU dust field (dust lanes are broad/low-freq; extra octaves would
    // only cost per-step on the GPU).
    const { frequency, seed } = this.p.dust
    const q = this.structurePoint(p)
    const n = fbm3({ x: q.x * frequency, y: q.y * frequency, z: q.z * frequency }, (seed ?? this.p.seed) + 555, 1, this.p.noise.lacunarity, this.p.noise.gain)
    const ridged = 1 - Math.abs(n)
    return Math.min(1, Math.max(0, ridged))
  }

  /** Dust structure shares the gas envelope/cavities, but no gas noise or lobes. */
  public sampleDustDensity(p: Vector3): number {
    const { threshold, contrast } = this.p.dust
    if (threshold >= 1) return 0
    const boundary = this.boundaryAt(p)
    if (boundary <= 0) return 0
    const dust = Math.pow(smoothstep(threshold, 1, this.dustMask(p)), contrast)
    return Math.min(1, Math.max(0, boundary * this.cavityCarve(p) * dust))
  }

  /** Full density pipeline. Extended by later tasks. Returns [0,1]. */
  public sampleDensity(p: Vector3): number {
    // Порядок как в GLSL: при boundaryWarp 0 сначала граница и ранний выход, варп
    // после; при > 0 вектор варпа нужен уже для границы
    const bw = this.p.noise.boundaryWarp
    const q = this.structurePoint(p)
    let w: { x: number; y: number; z: number }
    let b: number
    if (bw > 0) {
      w = this.warpVector(p)
      b = this.boundary(this.warped.set(p.x + bw * w.x, p.y + bw * w.y, p.z + bw * w.z))
      if (b <= 0) return 0
      if (this.p.structure.stretch > 1) w = this.warpVector(q)
    } else {
      b = this.boundary(p)
      if (b <= 0) return 0
      w = this.warpVector(q)
    }
    const noise = this.noiseField(q, w)
    let d = b * (noise + this.lobeContribution(p))
    d *= this.cavityCarve(p)
    d = Math.pow(Math.min(1, Math.max(0, d)), this.p.noise.contrast)
    return Math.min(1, Math.max(0, d))
  }
}
