import {
  octaveWeight,
  WATER_GLINT_CEILING,
  WATER_GLINT_F0,
  WATER_MIN_ALPHA2,
  WATER_DETAIL_WRAP_METERS,
  type Vec3
} from './waterOctavesMath'

// Quantize wave vectors on long domains that divide the 40960 m RTC wrap.
// Spread slope energy in 3-D: sum(amplitude² * k * transpose(k)) is nearly
// isotropic, so projection onto a sphere does not create permanent calm caps.
// These carriers set the swell scales; local packets below interrupt their
// otherwise infinitely straight crossing crests. Shared with GLSL.
export const OCEAN_WAVES = [
  { direction: [75, 26, 119], period: 10240, amplitude: 0.8, phase: 0.3 },
  { direction: [-119, 92, 43], period: 5120, amplitude: 0.32, phase: 2.1 },
  { direction: [7, -152, 36], period: 2560, amplitude: 0.12, phase: 4.5 },
  { direction: [-132, -164, 113], period: 1280, amplitude: 0.045, phase: 1.7 },
  { direction: [160, 102, -95], period: 640, amplitude: 0.016, phase: 5.2 },
  { direction: [-104, 100, 192], period: 320, amplitude: 0.006, phase: 3.4 }
] as const
export const OCEAN_WARP_K: Vec3 = [1, 2, 1].map(v => (v * 2 * Math.PI) / 640) as Vec3
export const OCEAN_WARP_STRENGTH = 0.35
export const OCEAN_CREST_SHARPNESS = 0.2

const clamp = (v: number, a = 0, b = 1): number => Math.min(b, Math.max(a, v))
const dot = (a: readonly number[], b: readonly number[]): number => a.reduce((s, v, i) => s + v * b[i], 0)
const normalize = (v: Vec3): Vec3 => v.map(x => x / Math.hypot(...v)) as Vec3
const cross = (a: Vec3, b: Vec3): Vec3 => [
  a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]
]

// Ensemble moments of the normalized Hermite windows and complex coefficients.
export const OCEAN_PACKET_TURN_VARIANCE = 3.372178
export const OCEAN_PACKET_HARMONIC_ENERGY = 1.56872
export const OCEAN_PACKET_CELLS = 64
// Two independent uniform components each contribute half the mean squared amplitude.
export const OCEAN_PACKET_COEFFICIENT_SCALE = Math.sqrt(1.5)

export const OCEAN_PACKET_BANDS = OCEAN_WAVES.map((wave, index) => {
  const k = wave.direction.map(value => 2 * Math.PI * value / wave.period) as Vec3
  const kLength = Math.hypot(...k)
  const frequency = Math.sqrt(9.81 * kLength)
  const e = normalize([...wave.direction])
  const u = normalize(cross(e, Math.abs(e[1]) < 0.85 ? [0, 1, 0] : [1, 0, 0]))
  const v = cross(e, u)
  const angle = index * 2.399963 + 1.18
  const density = Math.hypot(...wave.direction) / wave.period
  // Integer cell translations under every RTC wrap keep adjacent patches joined.
  const quantum = OCEAN_PACKET_CELLS / WATER_DETAIL_WRAP_METERS
  const axis = (a: number, b: number, c: number): Vec3 => e.map((value, i) =>
    Math.round((a * value + b * u[i] + c * v[i]) * density / quantum) * quantum
  ) as Vec3
  const packetU = axis(0.29, 0.94 * Math.cos(angle), 0.94 * Math.sin(angle))
  const packetV = axis(-0.34, -0.74 * Math.sin(angle), 0.74 * Math.cos(angle))
  const drift = [packetU, packetV].map(q => dot(k, q) * frequency / (2 * dot(k, k))) as [number, number]
  const packetU2 = dot(packetU, packetU), packetV2 = dot(packetV, packetV)
  const envelopeFootprint = 2 * Math.sqrt(packetU2 + packetV2)
  return {
    k, frequency, amplitude: wave.amplitude, phase: wave.phase, period: wave.period,
    packetU, packetV, drift, seed: 8279 * (index + 1), packetU2, packetV2, envelopeFootprint
  }
})

function packetWindow(coordinate: number): [number, number, number] {
  const t = coordinate - Math.floor(coordinate)
  const s = t * t * (3 - 2 * t)
  const squaredLength = s * s + (1 - s) ** 2
  const length = Math.sqrt(squaredLength)
  return [(1 - s) / length, s / length, 6 * t * (1 - t) / squaredLength]
}

function samplePacket(u: number, v: number, seed: number) {
  const wx = packetWindow(u), wy = packetWindow(v)
  const mask = OCEAN_PACKET_CELLS - 1
  const x = Math.floor(u), y = Math.floor(v)
  const c = [0, 0], cu = [0, 0], cv = [0, 0]
  for (let j = 0; j < 2; j++) for (let i = 0; i < 2; i++) {
    let h = (seed + ((x + i) & mask) + OCEAN_PACKET_CELLS * ((y + j) & mask)) >>> 0
    h ^= h >>> 16
    h = Math.imul(h, 0x7feb352d)
    h ^= h >>> 15
    h = Math.imul(h, 0x846ca68b)
    h ^= h >>> 16
    const coefficient = [((h & 65535) * (2 / 65535) - 1) * OCEAN_PACKET_COEFFICIENT_SCALE,
      ((h >>> 16) * (2 / 65535) - 1) * OCEAN_PACKET_COEFFICIENT_SCALE]
    const du = (i === 0 ? -wx[1] : wx[0]) * wx[2] * wy[j]
    const dv = wx[i] * (j === 0 ? -wy[1] : wy[0]) * wy[2]
    for (let axis = 0; axis < 2; axis++) {
      c[axis] += coefficient[axis] * wx[i] * wy[j]
      cu[axis] += coefficient[axis] * du
      cv[axis] += coefficient[axis] * dv
    }
  }
  return { c, cu, cv }
}
const smoothstep = (a: number, b: number, v: number): number => {
  const t = clamp((v - a) / (b - a))
  return t * t * (3 - 2 * t)
}

export interface OceanSurface {
  height: number
  gradient: Vec3
  normal: Vec3
  crest: number
  variance: number
}

export interface OceanPixelFootprint {
  dx: Vec3
  dy: Vec3
}

/** Metres, seconds, body-local outward normal. Derivatives are analytic. */
export function sampleOceanSurface(
  position: Vec3, up: Vec3, time: number, footprint: number, strength: number, pixel?: OceanPixelFootprint
): OceanSurface {
  const normal = normalize(up)
  const gain = clamp(strength, 0, 3)
  if (gain === 0) return { height: 0, gradient: [0, 0, 0], normal, crest: 0, variance: 0 }
  const periodic = (period: number): Vec3 => position.map(v => ((v % period) + period) % period) as Vec3
  const warpPhase = dot(periodic(640), OCEAN_WARP_K) - time * 0.19
  const warp = Math.sin(warpPhase) * OCEAN_WARP_STRENGTH
  const warpGradient = OCEAN_WARP_K.map(v => v * Math.cos(warpPhase) * OCEAN_WARP_STRENGTH)
  let height = 0
  let amplitude = 0
  let variance = 0
  const gradient: Vec3 = [0, 0, 0]
  const packetPosition = periodic(WATER_DETAIL_WRAP_METERS)
  for (const wave of OCEAN_PACKET_BANDS) {
    const { k, packetU, packetV } = wave
    const phaseGradient = k.map((v, i) => v + warpGradient[i])
    const projectedFootprint = (axis: Vec3) => Math.abs(dot(phaseGradient, axis))
      + 2 * Math.hypot(dot(packetU, axis), dot(packetV, axis))
    const phaseFootprint = Math.max(1e-6, pixel
      ? Math.max(projectedFootprint(pixel.dx), projectedFootprint(pixel.dy))
      : (Math.hypot(...phaseGradient) + wave.envelopeFootprint) * footprint)
    // A long pixel along a crest can still resolve its wave. Filter the crest
    // harmonic independently so that it cannot erase the broader fundamental.
    const fundamental = octaveWeight(2 * Math.PI, phaseFootprint)
    const harmonic = octaveWeight(Math.PI, phaseFootprint)
    const a = wave.amplitude * gain
    const tangentK2 = Math.max(0, dot(phaseGradient, phaseGradient) - dot(phaseGradient, normal) ** 2)
    const tangentEnvelope2 = Math.max(0, wave.packetU2 - dot(packetU, normal) ** 2)
      + Math.max(0, wave.packetV2 - dot(packetV, normal) ** 2)
    variance += a * a * (tangentK2 + OCEAN_PACKET_TURN_VARIANCE * tangentEnvelope2) * (
      0.5 * (1 - fundamental * fundamental)
      + 2 * OCEAN_CREST_SHARPNESS ** 2 * OCEAN_PACKET_HARMONIC_ENERGY * (1 - harmonic * harmonic)
    )
    if (fundamental === 0) continue
    const { c, cu, cv } = samplePacket(dot(packetPosition, packetU) - wave.drift[0] * time,
      dot(packetPosition, packetV) - wave.drift[1] * time, wave.seed)
    const phase = dot(periodic(wave.period), k) - wave.frequency * time + wave.phase + warp
    const sin = Math.sin(phase), cos = Math.cos(phase)
    const h = c[0] * sin + c[1] * cos
    const carrierDerivative = c[0] * cos - c[1] * sin
    const du = cu[0] * sin + cu[1] * cos, dv = cv[0] * sin + cv[1] * cos
    const energyU = dot(c, cu), energyV = dot(c, cv)
    height += a * (fundamental * h + OCEAN_CREST_SHARPNESS * harmonic * (2 * h * h - dot(c, c)))
    amplitude += a * fundamental
    for (let i = 0; i < 3; i++) {
      const g = carrierDerivative * phaseGradient[i] + du * packetU[i] + dv * packetV[i]
      gradient[i] += a * ((fundamental + 4 * OCEAN_CREST_SHARPNESS * harmonic * h) * g
        - 2 * OCEAN_CREST_SHARPNESS * harmonic * (energyU * packetU[i] + energyV * packetV[i]))
    }
  }
  const radialGradient = dot(gradient, normal)
  for (let i = 0; i < 3; i++) gradient[i] -= normal[i] * radialGradient
  return {
    height,
    gradient,
    normal: normalize(normal.map((v, i) => v - gradient[i]) as Vec3),
    crest: amplitude > 0 ? smoothstep(0.55, 1.05, height / amplitude) * Math.min(gain, 1) : 0,
    variance
  }
}

export function oceanFresnel(mu: number): number {
  return WATER_GLINT_F0 + (1 - WATER_GLINT_F0) * (1 - clamp(mu)) ** 5
}

export function oceanLayerOpacity(depthAlpha: number, fresnel: number): number {
  return fresnel + (1 - fresnel) * depthAlpha
}

/** GGX distribution with height-correlated Smith visibility, including N·L. */
export function oceanSunGlint(noL: number, noV: number, noH: number, voH: number, alpha2: number): number {
  if (noL <= 0 || noV <= 0) return 0
  const a2 = clamp(alpha2, WATER_MIN_ALPHA2, 1)
  const d = noH * noH * (a2 - 1) + 1
  const distribution = a2 / (Math.PI * d * d)
  const visibility = 0.5 / Math.max(
    noL * Math.sqrt(noV * noV * (1 - a2) + a2) + noV * Math.sqrt(noL * noL * (1 - a2) + a2), 1e-8
  )
  return Math.min(WATER_GLINT_CEILING, distribution * visibility * oceanFresnel(voH) * noL)
}
