/**
 * CPU-зеркало марша тени рельефа (чанк TerrainShadowMarch). Держать синхронно
 * с GLSL: чанк подставляет константы отсюда в свои #define.
 */
export const TERRAIN_SHADOW_STEPS = 20
/** После первых трёх коротких шагов остаток пути делится равномерно.
 * При скользящем свете ещё три пары проб уточняют угол самой высокой преграды. */
export const ROCK_SHADOW = {
  steps: 22,
  nearSteps: 3,
  nearStep: 0.62,
  refinements: 3,
  refineSlope: -0.14
} as const
/** bias = texel · это; высота, ниже которой склон на себя тени не кладёт (≈3°). */
export const TERRAIN_SHADOW_BIAS_SLOPE = 0.05
/** Минимальный переход в долях высоты ячейки у ближней пробы скального рельефа. */
export const ROCK_SHADOW_PENUMBRA_TEXELS = 0.028
/** Пол полутени — антиалиасинг края: физическая полутень Солнца с орбиты субпиксельна. */
export const TERRAIN_SHADOW_PENUMBRA_FLOOR = 0.005
/** Угловой радиус Солнца с Земли — фолбэк без атмосферы и без звезды. */
export const DEFAULT_SUN_ANGULAR_RADIUS = 0.0093

export type Vec3 = [number, number, number]
export type HeightSampler = (uv: [number, number]) => number

export interface ShadowMarchParams {
  radius: number
  texelAngle: number
  maxDist: number
  penumbraTan: number
  rockDetail?: boolean
  /** Верхняя граница карты высот над датумом, в тех же единицах, что radius. */
  heightMax?: number
}

const TWO_PI = Math.PI * 2

/** u = atan2(z, −x)/2π ∈ [0,1), v = acos(y)/π (0 — север; строка 0 DataTexture). */
export function terrainShadowUv(dir: Vec3): [number, number] {
  let phi = Math.atan2(dir[2], -dir[0])
  if (phi < 0) phi += TWO_PI
  return [phi / TWO_PI, Math.acos(Math.max(-1, Math.min(1, dir[1]))) / Math.PI]
}

/**
 * 1 — освещено, 0 — в тени. dir — радиаль точки, sun — единичное направление НА солнце, обе в системе тела.
 * Солнце под горизонтом не пропускается: склон к солнцу за терминатором ламберт не гасит,
 * луч уходит под грунт — тень от тела и рельефа даёт сам марш.
 */
export function terrainShadowMarch(sample: HeightSampler, dir: Vec3, sun: Vec3, p: ShadowMarchParams): number {
  const R = p.radius
  const h0 = sample(terrainShadowUv(dir))
  const p0 = [dir[0] * (R + h0), dir[1] * (R + h0), dir[2] * (R + h0)]
  const texel = R * p.texelAngle
  const bias = texel * TERRAIN_SHADOW_BIAS_SLOPE
  const sMin = p.rockDetail ? texel : texel * 2
  const minPenumbra = p.rockDetail ? Math.max(1e-6, texel * ROCK_SHADOW_PENUMBRA_TEXELS) : 1e-6
  const sMax = Math.max(p.maxDist, sMin * 2)
  let occl = 0
  const slopeAt = (s: number): number => {
    const x = p0[0] + sun[0] * s
    const y = p0[1] + sun[1] * s
    const z = p0[2] + sun[2] * s
    const r = Math.hypot(x, y, z)
    const height = sample(terrainShadowUv([x / r, y / r, z / r])) - (r - R) - bias
    occl = Math.max(occl, Math.min(height / Math.max(s * p.penumbraTan, minPenumbra), 1))
    return height / s
  }
  if (!p.rockDetail) {
    const ratio = Math.pow(sMax / sMin, 1 / (TERRAIN_SHADOW_STEPS - 1))
    let s = sMin
    for (let i = 0; i < TERRAIN_SHADOW_STEPS; i++) {
      slopeAt(s)
      if (occl >= 1) break
      s *= ratio
    }
    return 1 - occl
  }

  let limit = sMax
  if (p.heightMax !== undefined) {
    // Выход из сферы с радиусом наивысшей вершины. Для луча под
    // горизонтом тоже берём дальний корень, чтобы учесть тень тела.
    const top = R + p.heightMax
    const projection = p0[0] * sun[0] + p0[1] * sun[1] + p0[2] * sun[2]
    const radius = R + h0
    const delta = (top - radius) * (top + radius)
    limit = Math.min(sMax, Math.sqrt(Math.max(0, projection * projection + delta)) - projection)
  }
  const { steps, nearSteps, nearStep, refinements, refineSlope } = ROCK_SHADOW
  const first = texel * nearStep
  const stride = Math.max(first, (limit - sMin - nearSteps * first) / (steps - 1 - nearSteps))
  let best = -Infinity, center = 0, span = 0, s = sMin
  for (let i = 0; i < steps && s <= limit; i++) {
    const step = i < nearSteps ? first : stride
    const slope = slopeAt(s)
    if (occl >= 1) return 0
    if (slope > best) {
      best = slope
      center = s
      span = step
    }
    s += step
  }

  // Ищем максимум видимого угла преграды. Обе пробы пары отсчитываем
  // от одного центра, следующую пару ставим вдвое ближе к новому максимуму.
  if (best > refineSlope) {
    for (let i = 0; i < refinements; i++) {
      span *= 0.5
      const origin = center
      for (let j = 0; j < 2; j++) {
        const d = origin + (j === 0 ? -span : span)
        if (d < sMin || d > limit) continue
        const slope = slopeAt(d)
        if (occl >= 1) return 0
        if (slope > best) {
          best = slope
          center = d
        }
      }
    }
  }

  return 1 - occl
}

/** Честный тангенс углового радиуса солнца: атмосфера; иначе R★/dist; иначе фолбэк. Без пола и softness. */
export function sunTangent(
  sunAngularRadius: number | undefined,
  starRadiusUnits: number | undefined,
  distanceUnits: number
): number {
  if (sunAngularRadius !== undefined) return Math.tan(sunAngularRadius)
  if (starRadiusUnits !== undefined && starRadiusUnits > 0 && distanceUnits > 0) return starRadiusUnits / distanceUnits
  return Math.tan(DEFAULT_SUN_ANGULAR_RADIUS)
}

/** sunTangent; пол и softness — поверх. */
export function penumbraTan(
  sunAngularRadius: number | undefined,
  starRadiusUnits: number | undefined,
  distanceUnits: number,
  softness: number
): number {
  return Math.max(sunTangent(sunAngularRadius, starRadiusUnits, distanceUnits), TERRAIN_SHADOW_PENUMBRA_FLOOR) * softness
}
