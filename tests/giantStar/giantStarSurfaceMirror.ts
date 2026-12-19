/**
 * CPU-зеркало композиционной части чанка giantStarSurface (gsEnergy, цвет,
 * gsCompose). Шумовое поле gsCellT не зеркалится: GLSL-шум из vitest не
 * исполнить. Движение и видимый диск проверяет appearance.gpu.ts.
 */
import { MathUtils } from 'three'
import { planckLimb, type Vec3 } from '../helpers/planckLimbMirror'

export const GS_HDR_CEILING: number = 64.0

function mix(a: number, b: number, t: number): number {
  return a * (1 - t) + b * t
}

/** Зеркало gsEnergy */
export function gsEnergy(t: number, x: number, relativeSpread: number): number {
  const ratio = 1 + (2 * t - 1) * relativeSpread
  return Math.expm1(x) / Math.max(Math.expm1(x / Math.max(ratio, 1e-6)), 1e-6)
}

/** Зеркало starGranuleColor из чанка starSurface */
export function granuleColor(t: number, cool: Vec3, base: Vec3, hot: Vec3): Vec3 {
  return [0, 1, 2].map((i: number) =>
    t < 0.5 ? mix(cool[i], base[i], t * 2.0) : mix(base[i], hot[i], t * 2.0 - 1.0)
  ) as Vec3
}

function displayColor(color: Vec3, t: number, energy: Vec3, x: Vec3): Vec3 {
  const warmth = MathUtils.smoothstep(x[0], 4.6, 6.8)
  const contrast = MathUtils.smoothstep(energy[2] - energy[0], 0, 2)
  const heat = MathUtils.smoothstep(t, 0.1, 0.88)
  const band = color.map(c => c * c)
  band[1] *= mix(color[1], 1.54, heat)
  band[2] *= mix(color[2], 0.68, heat * heat)

  const tinted = color.map((c, i) => c * mix(1, band[i], warmth * contrast)) as Vec3
  const luminance = ([r, g, b]: Vec3): number => 0.2126 * r + 0.7152 * g + 0.0722 * b
  const gain = luminance(color) / Math.max(luminance(tinted), 1e-6)

  return tinted.map(c => c * gain) as Vec3
}

/** Зеркало gsCompose */
export function gsCompose(
  t: number,
  mu: number,
  cool: Vec3,
  base: Vec3,
  hot: Vec3,
  cellEnergy: Vec3,
  planckX: Vec3,
  relativeSpread: number,
  intensity: number,
  exposure: number
): Vec3 {
  const color = displayColor(granuleColor(t, cool, base, hot), t, cellEnergy, planckX)
  const energy: number = gsEnergy(t, planckX[1], relativeSpread) * intensity
  const limb: Vec3 = planckLimb(mu, planckX)

  return color.map((c: number, i: number) => Math.min(c * energy * limb[i], GS_HDR_CEILING) * exposure) as Vec3
}
