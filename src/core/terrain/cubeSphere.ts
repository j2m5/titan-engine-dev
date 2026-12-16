import { type Vector2, Vector3 } from 'three'

/** Квадов на сторону патча (65×65 вершин) — размер из роадмапа. */
export const TERRAIN_PATCH_SEGMENTS = 64

/** Угловой шаг физической модели. Уточнение сетки у камеры не меняет спектр рельефа. */
export const BEDROCK_MODEL_LEVEL = 10
export const BEDROCK_STEP_RADIANS = Math.PI / (2 * 2 ** BEDROCK_MODEL_LEVEL * TERRAIN_PATCH_SEGMENTS)

export const CUBE_FACES = 6

/** Базисы граней: правые тройки u×v = n — треугольники патчей смотрят наружу. */
const FACE_NORMAL: readonly Vector3[] = [
  new Vector3(1, 0, 0),
  new Vector3(-1, 0, 0),
  new Vector3(0, 1, 0),
  new Vector3(0, -1, 0),
  new Vector3(0, 0, 1),
  new Vector3(0, 0, -1)
]
const FACE_U: readonly Vector3[] = [
  new Vector3(0, 0, -1),
  new Vector3(0, 0, 1),
  new Vector3(1, 0, 0),
  new Vector3(1, 0, 0),
  new Vector3(1, 0, 0),
  new Vector3(-1, 0, 0)
]
const FACE_V: readonly Vector3[] = [
  new Vector3(0, 1, 0),
  new Vector3(0, 1, 0),
  new Vector3(0, 0, -1),
  new Vector3(0, 0, 1),
  new Vector3(0, 1, 0),
  new Vector3(0, 1, 0)
]

const QUARTER_PI = Math.PI / 4

/** Обратная равноугольная проекция. На общем ребре выбираем первую из равных граней. */
export function cubeFaceCoordinates(point: Vector3, out: Vector2): number {
  const x = Math.abs(point.x), y = Math.abs(point.y), z = Math.abs(point.z)
  const axis = x >= y && x >= z ? 0 : y >= z ? 1 : 2
  const face = 2 * axis + (point.getComponent(axis) < 0 ? 1 : 0)
  projectToCubeFace(face, point, out)
  return face
}

/** Координаты на заданной грани. За её краем значения выходят за пределы [-1, 1]. */
export function projectToCubeFace(face: number, point: Vector3, out: Vector2): void {
  const depth = point.dot(FACE_NORMAL[face])
  out.set(
    Math.atan2(point.dot(FACE_U[face]), depth) / QUARTER_PI,
    Math.atan2(point.dot(FACE_V[face]), depth) / QUARTER_PI
  )
}

/**
 * Равноугольная развёртка (equal-angle, как в S2): tan(π/4·x) по обеим
 * координатам грани выравнивает угловой шаг сетки — у наивного normalize
 * тексели в углу грани ~2.4× мельче центра, и SSE-метрика 3б не смогла бы
 * считать ошибку патча константой уровня.
 */
export function cubeFaceDirection(face: number, s: number, t: number, out: Vector3): Vector3 {
  const su = Math.tan(QUARTER_PI * s)
  const tv = Math.tan(QUARTER_PI * t)

  return out
    .copy(FACE_NORMAL[face])
    .addScaledVector(FACE_U[face], su)
    .addScaledVector(FACE_V[face], tv)
    .normalize()
}
