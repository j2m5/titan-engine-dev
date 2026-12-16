import { BufferGeometry, Float32BufferAttribute, Matrix3, Matrix4, Plane, Sphere, Vector3 } from 'three'
import { ConvexGeometry } from 'three/examples/jsm/geometries/ConvexGeometry.js'
import { boulderRandom } from './boulderScatter'
import { simplexNoise3 } from './simplexNoise3'

export interface CliffLedgeShape {
  geometry: BufferGeometry
  bounds: Sphere
  planes: readonly Plane[]
}

export interface CliffLedgeObstacle {
  bounds: Sphere
  planes: readonly Plane[]
}

/** +Z points downhill. The buried heel, chipped lip and recessed underside belong to one closed slab. */
export function createCliffLedgeShape(variant: number): CliffLedgeShape {
  const outline = [
    [-0.88, -0.65],
    [-0.32, -1],
    [0.72, -0.79],
    [1, -0.18],
    [0.78, 0.61],
    [0.25, 1],
    [-0.48, 0.9],
    [-0.96, 0.3]
  ]
  const vertices: Vector3[] = []
  for (let i = 0; i < outline.length; i++) {
    const seed = 113 * variant + 11 * i
    const x = outline[i][0] * (0.84 + 0.22 * boulderRandom(seed + 1))
    const z = outline[i][1] * (0.85 + 0.24 * boulderRandom(seed + 2))
    const dip = 0.18 * x - 0.22 * z
    const lowerEdge = 0.94 + 0.07 * boulderRandom(seed + 6)
    // Two fracture edges give exposed bedding a sheer face; uneven shoulders chip its top and toe.
    vertices.push(
      new Vector3(x * 0.79, dip + 0.64 + 0.42 * boulderRandom(seed + 3), z * 0.83),
      new Vector3(x, dip + 0.18 + 0.3 * boulderRandom(seed + 4), z),
      new Vector3(x * lowerEdge, dip - 0.28 - 0.33 * boulderRandom(seed + 7), z * lowerEdge),
      new Vector3(x * 0.83, dip - 0.7 - 0.29 * boulderRandom(seed + 5), z * 0.81 - 0.04)
    )
  }
  const hull = new ConvexGeometry(vertices)
  hull.computeBoundingSphere()
  const positions = hull.getAttribute('position'),
    normals = hull.getAttribute('normal')
  const point = new Vector3(),
    planes: Plane[] = []
  for (let i = 0; i < positions.count; i += 3) {
    const normal = new Vector3().fromBufferAttribute(normals, i).normalize()
    const plane = new Plane().setFromNormalAndCoplanarPoint(normal, point.fromBufferAttribute(positions, i))
    if (
      !planes.some((p) => p.normal.distanceToSquared(normal) < 1e-12 && Math.abs(p.constant - plane.constant) < 1e-6)
    ) {
      planes.push(plane)
    }
  }
  const bounds = hull.boundingSphere!.clone()
  const geometry = weatheredSurface(hull, planes, variant)
  hull.dispose()
  return { geometry, bounds, planes }
}

/** Equal subdivisions and body-local sampling keep the chipped edges closed across duplicated hull faces. */
function weatheredSurface(hull: ConvexGeometry, planes: readonly Plane[], variant: number): BufferGeometry {
  const divisions = 5
  const source = hull.getAttribute('position')
  const positions: number[] = [],
    indices: number[] = []
  const a = new Vector3(),
    b = new Vector3(),
    c = new Vector3(),
    p = new Vector3()
  for (let face = 0; face < source.count; face += 3) {
    a.fromBufferAttribute(source, face)
    b.fromBufferAttribute(source, face + 1)
    c.fromBufferAttribute(source, face + 2)
    for (let row = 0; row <= divisions; row++) {
      const rowSize = divisions + 1 - row
      for (let column = 0; column < rowSize; column++) {
        p.copy(a)
          .multiplyScalar(divisions - row - column)
          .addScaledVector(b, row)
          .addScaledVector(c, column)
          .divideScalar(divisions)
        const grain = simplexNoise3(2.7 * p.x + variant, 1.2 * p.y, 3.1 * p.z)
        const chips = simplexNoise3(7.3 * p.x, 3.4 * p.y - variant, 6.1 * p.z)
        const joint = Math.max(0, 1 - Math.abs(Math.sin(4.8 * p.x + 1.9 * p.z + 0.6 * grain + variant)) / 0.31)
        const exposure = Math.max(0.08, Math.min(1, 0.86 + p.y - 0.18 * p.x + 0.22 * p.z))
        p.multiplyScalar(1 - exposure * (0.032 + 0.017 * grain + 0.009 * chips + 0.063 * joint))
        // Cut vertical relief towards the middle of the local thickness, bounded by the original fracture faces.
        let bottom = -Infinity,
          top = Infinity
        for (const plane of planes) {
          const n = plane.normal
          if (Math.abs(n.y) < 1e-6) continue
          const height = -(n.x * p.x + n.z * p.z + plane.constant) / n.y
          if (n.y > 0) top = Math.min(top, height)
          else bottom = Math.max(bottom, height)
        }
        p.y += ((bottom + top) * 0.5 - p.y) * exposure * (0.13 + 0.07 * grain + 0.035 * chips + 0.24 * joint)
        const index = positions.length / 3
        positions.push(p.x, p.y, p.z)
        if (column + 1 < rowSize) {
          indices.push(index, index + rowSize, index + 1)
          if (column + 2 < rowSize) indices.push(index + 1, index + rowSize, index + rowSize + 1)
        }
      }
    }
  }
  const geometry = new BufferGeometry()
  geometry.setIndex(indices)
  geometry.setAttribute('position', new Float32BufferAttribute(positions, 3))
  geometry.computeVertexNormals()
  geometry.computeBoundingSphere()
  return geometry
}

const clearanceScale = new Vector3(1.015, 1.015, 1.015)
const padded = new Matrix4()
const normalMatrix = new Matrix3()

/** The camera skin scales the same hull about its interior attachment point, leaving the opening clear. */
export function cliffLedgeObstacle(
  shape: CliffLedgeShape,
  matrix: Matrix4,
  target: CliffLedgeObstacle = { bounds: new Sphere(), planes: shape.planes.map(() => new Plane()) }
): CliffLedgeObstacle {
  padded.copy(matrix).scale(clearanceScale)
  normalMatrix.getNormalMatrix(padded)
  target.bounds.copy(shape.bounds).applyMatrix4(padded)
  for (let i = 0; i < shape.planes.length; i++) {
    target.planes[i].copy(shape.planes[i]).applyMatrix4(padded, normalMatrix)
  }
  return target
}

/** Clip a body-local ray against the convex half-spaces. Distances are in body units. */
export function clipCliffLedge(
  ledge: CliffLedgeObstacle,
  origin: Vector3,
  direction: Vector3,
  interval: { enter: number; exit: number; normal: Vector3 }
): boolean {
  interval.enter = -Infinity
  interval.exit = Infinity
  for (const plane of ledge.planes) {
    const side = plane.distanceToPoint(origin),
      speed = plane.normal.dot(direction)
    if (Math.abs(speed) < 1e-12) {
      if (side > 0) return false
      continue
    }
    const t = -side / speed
    if (speed < 0 && t > interval.enter) {
      interval.enter = t
      interval.normal.copy(plane.normal)
    } else if (speed > 0) {
      interval.exit = Math.min(interval.exit, t)
    }
    if (interval.exit < Math.max(0, interval.enter)) return false
  }
  return true
}
