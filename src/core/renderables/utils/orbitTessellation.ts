import { Line3, Vector3 } from 'three'
import type { OrbitCurve } from './OrbitCurve'

// Keep the apsides and the open ends even at the coarsest level.
const BASE_SEGMENTS = 128
const MAX_SEGMENTS = 32768
const MAX_DEPTH = 28
const FLOAT_ERROR = 2 ** -22

interface OrbitView {
  /** Maximum chord error divided by distance to the eye. */
  angularError: number
  maxChordRatio: number
  near: number
}

/** Points are evaluated in double and stored relative to origin, all in AU. */
export function tessellateOrbit(curve: OrbitCurve, origin: Vector3, storage: Float32Array, view?: OrbitView) {
  let positions = storage.length >= 3 * (BASE_SEGMENTS + 1) ? storage : new Float32Array(3 * (BASE_SEGMENTS + 1))
  let count = 0
  let clearance = Infinity
  let splits = MAX_SEGMENTS - BASE_SEGMENTS

  function append(point: Vector3): void {
    const offset = count * 3
    if (offset === positions.length) {
      const larger = new Float32Array(2 * positions.length - 3)
      larger.set(positions)
      positions = larger
    }
    positions[offset] = point.x - origin.x
    positions[offset + 1] = point.y - origin.y
    positions[offset + 2] = point.z - origin.z
    count++
  }

  const left = curve.pointAt(0, new Vector3())
  const right = new Vector3()
  append(left)
  if (!view) {
    for (let i = 1; i <= BASE_SEGMENTS; i++) append(curve.pointAt(i / BASE_SEGMENTS, right))
    return { positions, count, clearance }
  }

  const edge = new Line3(),
    scratch = new Vector3()
  const midpoints: Vector3[] = []
  const { angularError, maxChordRatio, near } = view
  function subdivide(t0: number, a: Vector3, t1: number, b: Vector3, depth: number): void {
    const t = (t0 + t1) * 0.5
    const mid = (midpoints[depth] ??= new Vector3())
    curve.pointAt(t, mid)
    // On these conic arcs normal distance to the chord peaks at the parameter
    // midpoint. Distance to the chord midpoint also bounds its normal component.
    const sagitta = mid.distanceTo(scratch.addVectors(a, b).multiplyScalar(0.5))
    edge.set(a, b).closestPointToPoint(origin, true, scratch)
    const distance = Math.max(near, scratch.distanceTo(origin) - sagitta)
    // Long, nearly straight segments can still lose a close crossing when their
    // two endpoints are rounded to float. Bound that error in the same units.
    const floatError = FLOAT_ERROR * Math.sqrt(Math.max(a.distanceToSquared(origin), b.distanceToSquared(origin)))
    // At a grazing view a long chord can straddle the eye plane even when the
    // arc is practically straight. Such a line can disappear in GPU clipping.
    const tooLong = a.distanceToSquared(b) > (maxChordRatio * distance) ** 2
    if ((tooLong || sagitta + floatError > angularError * distance) && depth < MAX_DEPTH && splits > 0) {
      splits--
      subdivide(t0, a, t, mid, depth + 1)
      subdivide(t, mid, t1, b, depth + 1)
    } else {
      clearance = Math.min(clearance, distance)
      append(b)
    }
  }

  for (let i = 1; i <= BASE_SEGMENTS; i++) {
    curve.pointAt(i / BASE_SEGMENTS, right)
    subdivide((i - 1) / BASE_SEGMENTS, left, i / BASE_SEGMENTS, right, 0)
    left.copy(right)
  }
  return { positions, count, clearance }
}
