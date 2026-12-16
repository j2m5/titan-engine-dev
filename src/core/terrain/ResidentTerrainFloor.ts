import { Ray, Vector2, Vector3 } from 'three'
import { toThreeJSUnits } from '@/core/helpers/scaling'
import {
  BEDROCK_MODEL_LEVEL,
  CUBE_FACES,
  cubeFaceCoordinates,
  projectToCubeFace,
  TERRAIN_PATCH_SEGMENTS as SEGMENTS
} from './cubeSphere'
import { CLEARANCE_MARGIN_METERS } from './TerrainHeightField'
import type { TerrainSurfacePatch } from './TerrainPatchGroup'
import { nodeKeyOf, TERRAIN_QUADTREE_MAX_LEVEL } from './terrainQuadtreeSelect'

const MARGIN = toThreeJSUnits(CLEARANCE_MARGIN_METERS / 1000)
const EDGE_TOLERANCE = 1e-4 // Fraction of a cell covering Float32 differences in RTC vertex directions.
const MAX_QUERY_CELLS = 64

/** Clip a straight segment to the four planes bounding a face's radial projection. */
function clipToFace(face: number, from: Vector3, to: Vector3, interval: Vector2): boolean {
  const axis = face >> 1
  const sign = face % 2 ? -1 : 1
  const a = sign * from.getComponent(axis)
  const b = sign * to.getComponent(axis)
  let start = 0
  let end = 1
  for (let k = 0; k < 3; k++) {
    if (k === axis) continue
    // Inside this sector the signed depth is >= both other absolute coordinates.
    for (let side = -1; side <= 1; side += 2) {
      const d0 = a - side * from.getComponent(k)
      const d1 = b - side * to.getComponent(k)
      if (d0 < 0 && d1 < 0) return false
      if (d0 < 0) start = Math.max(start, d0 / (d0 - d1))
      if (d1 < 0) end = Math.min(end, d0 / (d0 - d1))
      if (start >= end) return false
    }
  }
  interval.set(start, end)
  return true
}

/** Short camera segments over a settled mesh resolving the bedrock field use its actual triangles. */
export class ResidentTerrainFloor {
  private readonly patches = new Map<number, TerrainSurfacePatch>()
  private readonly first = new Vector2()
  private readonly last = new Vector2()
  private readonly interval = new Vector2()
  private readonly edge = new Vector3()
  private remaining = 0
  private readonly ray = new Ray()
  private readonly a = new Vector3()
  private readonly b = new Vector3()
  private readonly c = new Vector3()
  private readonly d = new Vector3()
  private readonly ab = new Vector3()
  private readonly ac = new Vector3()
  private readonly cross = new Vector3()
  private readonly offset = new Vector3()
  public constructor(private readonly maxLevel: number = TERRAIN_QUADTREE_MAX_LEVEL) {}

  public clear(): void {
    this.patches.clear()
  }

  public add(patch: TerrainSurfacePatch): void {
    const { face, level, i, j } = patch.address
    this.patches.set(nodeKeyOf(face, level, i, j), patch)
  }

  public get active(): boolean {
    return this.patches.size > 0
  }

  /** Radius of the rendered ground with the same five-metre camera skin as the fallback field. */
  public radiusAt(point: Vector3): number | undefined {
    this.ray.origin.set(0, 0, 0)
    this.ray.direction.copy(point).normalize()
    return this.trace(point, point, Infinity) ?? undefined
  }

  /** Fraction of the first entry. Null certifies a clear segment; undefined delegates to the height field. */
  public sweep(from: Vector3, to: Vector3, normal: Vector3): number | null | undefined {
    const length = from.distanceTo(to)
    if (length === 0) return null
    this.ray.origin.copy(from)
    this.ray.direction.subVectors(to, from).divideScalar(length)
    const hit = this.trace(from, to, length, normal)
    return typeof hit === 'number' ? hit / length : hit
  }

  private levelAt(face: number, uv: Vector2): number | undefined {
    for (let level = this.maxLevel; level >= BEDROCK_MODEL_LEVEL; level--) {
      const n = 2 ** level
      const i = Math.min(n - 1, Math.floor((uv.x + 1) * n / 2))
      const j = Math.min(n - 1, Math.floor((uv.y + 1) * n / 2))
      if (this.patches.has(nodeKeyOf(face, level, i, j))) return level
    }
    return undefined
  }

  private trace(from: Vector3, to: Vector3, limit: number, normal?: Vector3): number | null | undefined {
    if (!this.active || !from.lengthSq() || !to.lengthSq()) return undefined
    this.remaining = MAX_QUERY_CELLS
    const face = cubeFaceCoordinates(from, this.first)
    // All traversed cells must be covered at this same level. Mixed LOD and
    // unfinished swaps delegate the entire move to the conservative field.
    const level = this.levelAt(face, this.first)
    if (level === undefined) return undefined
    let nearest: number | undefined = Infinity
    if (cubeFaceCoordinates(to, this.last) === face) {
      nearest = this.traceFace(face, level, limit, nearest, normal)
    } else {
      if (from.dot(to) <= 0) return undefined
      // A crossing near a corner can also go through a third face. Keep the
      // original ray and distance so hits on any face are directly comparable.
      for (let i = 0; i < CUBE_FACES; i++) {
        if (!clipToFace(i, from, to, this.interval)) continue
        projectToCubeFace(i, this.edge.lerpVectors(from, to, this.interval.x), this.first)
        projectToCubeFace(i, this.edge.lerpVectors(from, to, this.interval.y), this.last)
        nearest = this.traceFace(i, level, limit, nearest, normal)
        if (nearest === undefined) return undefined
      }
    }
    return nearest === Infinity ? null : nearest
  }

  private traceFace(face: number, level: number, limit: number, nearest: number, normal?: Vector3): number | undefined {
    const faceCells = SEGMENTS * 2 ** level
    this.first.addScalar(1).multiplyScalar(faceCells / 2)
    this.last.addScalar(1).multiplyScalar(faceCells / 2)
    // Face coordinates are monotonic along a straight segment on one face. All crossed cells are in this rectangle.
    const x0 = Math.max(0, Math.floor(Math.min(this.first.x, this.last.x) - EDGE_TOLERANCE))
    const y0 = Math.max(0, Math.floor(Math.min(this.first.y, this.last.y) - EDGE_TOLERANCE))
    const x1 = Math.min(faceCells - 1, Math.floor(Math.max(this.first.x, this.last.x) + EDGE_TOLERANCE))
    const y1 = Math.min(faceCells - 1, Math.floor(Math.max(this.first.y, this.last.y) + EDGE_TOLERANCE))
    this.remaining -= (x1 - x0 + 1) * (y1 - y0 + 1)
    if (this.remaining < 0) return undefined
    for (let y = y0; y <= y1; y++) {
      for (let x = x0; x <= x1; x++) {
        const patch = this.patches.get(nodeKeyOf(face, level, Math.floor(x / SEGMENTS), Math.floor(y / SEGMENTS)))
        if (!patch || !patch.handle.mesh.visible || patch.morph !== 0 || patch.target !== 0) return undefined
        const k = (y % SEGMENTS) * (SEGMENTS + 1) + (x % SEGMENTS)
        this.vertex(this.a, patch, k)
        this.vertex(this.b, patch, k + 1)
        this.vertex(this.c, patch, k + SEGMENTS + 2)
        this.vertex(this.d, patch, k + SEGMENTS + 1)
        nearest = this.testTriangle(this.a, this.b, this.c, nearest, limit, normal)
        nearest = this.testTriangle(this.a, this.c, this.d, nearest, limit, normal)
      }
    }
    return nearest
  }

  private vertex(out: Vector3, patch: TerrainSurfacePatch, index: number): void {
    const vertices = patch.handle.geometry.getAttribute('position')
    out.fromBufferAttribute(vertices, index).add(patch.handle.mesh.position)
    out.multiplyScalar(1 + MARGIN / out.length())
  }

  private testTriangle(a: Vector3, b: Vector3, c: Vector3, nearest: number, limit: number, normal?: Vector3): number {
    // Möller–Trumbore with a sub-cell tolerance. Independently rounded RTC
    // vertices can leave a radial ray exactly on a seam outside both faces.
    const ab = this.ab.subVectors(b, a)
    const ac = this.ac.subVectors(c, a)
    const { direction, origin } = this.ray
    const p = this.cross.crossVectors(direction, ac)
    const determinant = ab.dot(p)
    if (determinant === 0 || (normal && determinant < 0)) return nearest
    const offset = this.offset.subVectors(origin, a)
    const u = offset.dot(p) / determinant
    if (u < -EDGE_TOLERANCE || u > 1 + EDGE_TOLERANCE) return nearest
    const q = this.cross.crossVectors(offset, ab)
    const v = direction.dot(q) / determinant
    if (v < -EDGE_TOLERANCE || u + v > 1 + EDGE_TOLERANCE) return nearest
    const distance = ac.dot(q) / determinant
    if (distance < 0 || distance > limit || distance >= nearest) return nearest
    if (normal) normal.crossVectors(ab, ac).normalize()
    return distance
  }
}
