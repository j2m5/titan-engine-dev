import { Box3, type BufferGeometry, Ray, Triangle, Vector3 } from 'three'
import { SpaceScale } from '@/core/constants'

// В индексе икосферы соседние треугольники идут полосами вдоль исходных граней.
const BLOCK = 24 * 3

/** Узкая фаза в локальной системе вращающегося тела. Проверяем только сетку ядра. */
export class NucleusSurface {
  private readonly bounds: Box3[] = []
  private readonly ray = new Ray()
  private readonly triangle = new Triangle()
  private readonly point = new Vector3()
  public readonly radius: number
  public readonly gap: number

  constructor(private readonly geometry: BufferGeometry) {
    if (!geometry.boundingSphere) geometry.computeBoundingSphere()
    const sphere = geometry.boundingSphere!
    const bound = sphere.radius + sphere.center.length()
    this.gap = Math.min(0.005 * SpaceScale, 0.01 * bound)
    this.radius = bound + this.gap
  }

  public radiusAt(dir: Vector3): number {
    this.ray.origin.copy(dir).multiplyScalar(2 * this.radius)
    this.ray.direction.copy(dir).negate()
    const hit = this.intersect(this.ray)
    return hit === null ? this.radius - this.gap : 2 * this.radius - hit
  }

  public intersect(local: Ray, normal?: Vector3): number | null {
    const p = this.geometry.getAttribute('position')
    const index = this.geometry.getIndex()!
    // Короткий линейный проход только при первом сближении. Полное дерево
    // пересечений для такой сетки давало заметную паузу в начале облёта.
    if (!this.bounds.length) {
      for (let i = 0; i < index.count; i += BLOCK) {
        const box = new Box3()
        for (let j = i; j < Math.min(i + BLOCK, index.count); j++) {
          box.expandByPoint(this.point.fromBufferAttribute(p, index.getX(j)))
        }
        this.bounds.push(box)
      }
    }
    let nearest = Infinity
    const tri = this.triangle
    for (let i = 0; i < this.bounds.length; i++) {
      if (!local.intersectsBox(this.bounds[i])) continue
      const end = Math.min((i + 1) * BLOCK, index.count)
      for (let j = i * BLOCK; j < end; j += 3) {
        tri.setFromAttributeAndIndices(p, index.getX(j), index.getX(j + 1), index.getX(j + 2))
        if (!local.intersectTriangle(tri.a, tri.b, tri.c, true, this.point)) continue
        const distance = this.point.distanceTo(local.origin)
        if (distance >= nearest) continue
        nearest = distance
        if (normal) tri.getNormal(normal)
      }
    }
    return nearest < Infinity ? nearest : null
  }
}
