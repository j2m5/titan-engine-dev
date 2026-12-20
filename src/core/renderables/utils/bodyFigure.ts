import { MathUtils, type Matrix4, Vector3, Vector4 } from 'three'
import { readRenderingData } from '@/core/helpers/renderingData'
import type { Actor } from '@/core/models/Actor'
import type { IPlanetRenderingObject } from '@/core/models/types'

/** Относительные полуоси в системе тела (+Y — полюс), в логарифмах. */
export type BodyFigure = Readonly<Pick<Vector3, 'x' | 'y' | 'z'>>

function axes(x: number, y: number, z = x): BodyFigure {
  const radius = Math.cbrt(x * y * z)
  return { x: Math.log(x / radius), y: Math.log(y / radius), z: Math.log(z / radius) }
}

// Отношения полуосей. Абсолютный радиус берётся из физической модели сцены.
// Юпитер — Galanti et al. (2026), 1 бар. Остальные гиганты — NASA Fact Sheets.
// Хаумеа — трёхосная модель Ortiz et al. (2017) по покрытию звезды.
const figures: Readonly<Partial<Record<number, BodyFigure>>> = {
  10: axes(71488, 66842),
  11: axes(60268, 54364),
  12: axes(25559, 24973),
  13: axes(24764, 24341),
  15: axes(1161, 513, 852)
}

export function bodyFigureOf(model: Actor | null | undefined): BodyFigure | undefined {
  if (!model) return undefined
  const figure = figures[model.getAttribute?.('id', -1)]
  return figure && !readRenderingData<IPlanetRenderingObject>(model)?.proceduralSurface ? figure : undefined
}

/**
 * Изменяем только видимую поверхность. При переходе к сферической системе
 * высот сохраняем объём (сумма логарифмов равна нулю). Ширина перехода
 * подобрана так, чтобы угловой размер длинной оси рос при сближении.
 */
export function figureAxes(figure: BodyFigure, distanceRadii: number, out: Vector3): Vector3 {
  const w = MathUtils.smoothstep(distanceRadii, 1.12, 2.3)
  return out.set(Math.exp(figure.x * w), Math.exp(figure.y * w), Math.exp(figure.z * w))
}

/**
 * У атмосферных гигантов x = z. Обратное растяжение в мировой системе
 * M = I / a + (1 / b − 1 / a) nnᵀ целиком задаётся одним vec4.
 * В xyz храним единичный полюс n, умноженный на корень из разности.
 */
export function inverseAtmosphereFigure(scale: Vector3, world: Matrix4): Vector4 {
  const a = 1 / scale.x
  const n = new Vector3().setFromMatrixColumn(world, 1).normalize()
  n.multiplyScalar(Math.sqrt(Math.max(0, 1 / scale.y - a)))
  return new Vector4(n.x, n.y, n.z, a)
}
