import { Matrix3, Matrix4, Object3D, Ray, Sphere, Vector3 } from 'three'
import { clipCliffLedge, type CliffLedgeObstacle } from './cliffLedge'
import { ResidentTerrainFloor } from './ResidentTerrainFloor'

const registry = new WeakMap<object, TerrainBoulderObstacles>()
export const boulderObstaclesFor = (actor: object): TerrainBoulderObstacles | undefined => registry.get(actor)
export function registerBoulderObstacles(actor: object, obstacles: TerrainBoulderObstacles): () => void {
  registry.set(actor, obstacles)
  return () => {
    if (registry.get(actor) === obstacles) registry.delete(actor)
  }
}

/** Bounded conservative proxies in the actual terrain host's coordinates, including camera clearance. */
export class TerrainBoulderObstacles {
  public spheres: readonly Sphere[] = []
  public ledges: readonly CliffLedgeObstacle[] = []
  public readonly floor: ResidentTerrainFloor
  private readonly clip = { enter: 0, exit: 0, normal: new Vector3() }
  private readonly inverse = new Matrix4()
  private readonly normalMatrix = new Matrix3()
  private readonly ray = new Ray()
  private readonly end = new Vector3()
  private readonly point = new Vector3()
  private readonly local = new Vector3()
  private readonly direction = new Vector3()

  public constructor(
    public readonly host: Object3D,
    level?: number
  ) {
    this.floor = new ResidentTerrainFloor(level)
  }

  public intersect(ray: Ray, distance: number, point: Vector3, normal: Vector3): number | null {
    if ((!this.spheres.length && !this.ledges.length) || distance <= 0) return null
    this.host.updateWorldMatrix(true, false)
    this.inverse.copy(this.host.matrixWorld).invert()
    this.ray.copy(ray).applyMatrix4(this.inverse)
    this.end.copy(ray.origin).addScaledVector(ray.direction, distance).applyMatrix4(this.inverse)
    const length = this.end.distanceTo(this.ray.origin)
    let nearest = Infinity
    for (const sphere of this.spheres) {
      // Initial overlap belongs to pushOut, matching the terrain collision contract.
      if (sphere.containsPoint(this.ray.origin) || !this.ray.intersectSphere(sphere, this.point)) continue
      const t = this.point.distanceTo(this.ray.origin) / length
      if (t > 1 || t >= nearest) continue
      nearest = t
      point.copy(this.point)
      normal.subVectors(this.point, sphere.center).normalize()
    }
    for (const ledge of this.ledges) {
      if (!this.ray.intersectsSphere(ledge.bounds)) continue
      if (!clipCliffLedge(ledge, this.ray.origin, this.ray.direction, this.clip)) continue
      const t = this.clip.enter / length
      if (t < 0 || t > 1 || t >= nearest) continue
      nearest = t
      this.ray.at(this.clip.enter, point)
      normal.copy(this.clip.normal)
    }
    if (!Number.isFinite(nearest)) return null
    point.applyMatrix4(this.host.matrixWorld)
    normal.applyMatrix3(this.normalMatrix.getNormalMatrix(this.host.matrixWorld)).normalize()
    return nearest
  }

  public pushOut(point: Vector3, canOccupy?: (candidate: Vector3) => boolean): boolean {
    if (!this.spheres.length && !this.ledges.length) return false
    this.host.updateWorldMatrix(true, false)
    this.inverse.copy(this.host.matrixWorld).invert()
    this.local.copy(point).applyMatrix4(this.inverse)
    // At the underside the nearest way out can be downward. Test that exit
    // against the actual ground before falling back to an outward radial push.
    let depth = Infinity
    for (const ledge of this.ledges) {
      if (!ledge.bounds.containsPoint(this.local)) continue
      let face = ledge.planes[0]
      let side = -Infinity
      for (const plane of ledge.planes) {
        const distance = plane.distanceToPoint(this.local)
        if (distance > side) {
          face = plane
          side = distance
        }
        if (side >= 0) break
      }
      if (side < 0 && -side < depth) {
        depth = -side
        this.direction.copy(face.normal)
      }
    }
    if (Number.isFinite(depth)) {
      this.exitUnion(this.end)
      if (!canOccupy || canOccupy(this.end)) {
        point.copy(this.end)
        return true
      }
    } else if (!this.spheres.some((sphere) => this.local.distanceToSquared(sphere.center) < sphere.radius ** 2)) {
      return false
    }
    this.direction.copy(this.local).normalize()
    if (this.direction.lengthSq() === 0) this.direction.set(0, 1, 0)
    this.exitUnion(point)
    return true
  }

  /** A sequence of independent pushes could oscillate between neighboring rocks. */
  private exitUnion(out: Vector3): void {
    const intervals: { start: number; end: number }[] = []
    for (const sphere of this.spheres) {
      this.point.subVectors(sphere.center, this.local)
      const projection = this.point.dot(this.direction)
      const discriminant = sphere.radius ** 2 - (this.point.lengthSq() - projection ** 2)
      if (discriminant < 0) continue
      const halfChord = Math.sqrt(discriminant)
      if (projection + halfChord >= 0) intervals.push({ start: projection - halfChord, end: projection + halfChord })
    }
    this.ray.set(this.local, this.direction)
    for (const ledge of this.ledges) {
      if (this.ray.intersectsSphere(ledge.bounds) && clipCliffLedge(ledge, this.local, this.direction, this.clip))
        intervals.push({ start: this.clip.enter, end: this.clip.exit })
    }
    intervals.sort((a, b) => a.start - b.start)
    let exit = 0
    for (const interval of intervals) {
      if (interval.start > exit + 1e-12) break
      exit = Math.max(exit, interval.end)
    }
    out.copy(this.local).addScaledVector(this.direction, exit + Math.max(1e-12, exit * 1e-6))
    out.applyMatrix4(this.host.matrixWorld)
  }
}
