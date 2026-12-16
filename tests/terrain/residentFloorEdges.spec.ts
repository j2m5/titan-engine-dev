import { describe, expect, it } from 'vitest'
import { BufferAttribute, BufferGeometry, Mesh, Vector2, Vector3 } from 'three'
import { cubeFaceCoordinates, cubeFaceDirection, TERRAIN_PATCH_SEGMENTS as N } from '@/core/terrain/cubeSphere'
import { ResidentTerrainFloor } from '@/core/terrain/ResidentTerrainFloor'
import { TERRAIN_LANDFORM_MAX_LEVEL as level } from '@/core/terrain/terrainQuadtreeSelect'
import type { TerrainSurfacePatch } from '@/core/terrain/TerrainPatchGroup'

const radius = 100
const count = 2 ** level
const stride = Math.PI / (2 * N * count)
const normal = new Vector3()

function patchAt(direction: Vector3, crest = false, depth = level): TerrainSurfacePatch {
  const uv = new Vector2()
  const face = cubeFaceCoordinates(direction, uv)
  const n = 2 ** depth
  const i = Math.min(n - 1, Math.floor((uv.x + 1) * n / 2))
  const j = Math.min(n - 1, Math.floor((uv.y + 1) * n / 2))
  const center = cubeFaceDirection(face, (2 * i + 1) / n - 1, (2 * j + 1) / n - 1, new Vector3()).multiplyScalar(radius)
  const points = new Float32Array(3 * (N + 1) ** 2)
  const vertex = new Vector3()
  for (let y = 0; y <= N; y++) {
    for (let x = 0; x <= N; x++) {
      cubeFaceDirection(face, 2 * (i + x / N) / n - 1, 2 * (j + y / N) / n - 1, vertex)
        .multiplyScalar(crest && y === 1 ? radius + 0.02 : radius)
        .sub(center)
        .toArray(points, 3 * (y * (N + 1) + x))
    }
  }
  const geometry = new BufferGeometry().setAttribute('position', new BufferAttribute(points, 3))
  const mesh = new Mesh(geometry)
  mesh.position.copy(center)
  return { handle: { mesh, geometry }, address: { face, level: depth, i, j }, morph: 0, target: 0 } as TerrainSurfacePatch
}

describe('resident floor at cube seams', () => {
  it('clears short sweeps across each of the twelve edges and samples the edge itself', () => {
    const floor = new ResidentTerrainFloor(level)
    for (let axis = 0; axis < 3; ++axis) {
      for (const a of [-1, 1]) for (const b of [-1, 1]) {
        const second = (axis + 1) % 3
        const edge = new Vector3().setComponent(axis, a).setComponent(second, b)
          .setComponent((axis + 2) % 3, Math.tan((0.5 + 1 / count) * Math.PI / 4))
        const start = edge.clone().setComponent(axis, a * (1 + 3 * stride)).setLength(radius + 0.01)
        const end = edge.clone().setComponent(second, b * (1 + 3 * stride)).setLength(radius + 0.01)
        floor.add(patchAt(start))
        expect(floor.sweep(start, end, normal)).toBeUndefined()
        floor.add(patchAt(end))
        expect(floor.sweep(start, end, normal)).toBeNull()
        expect(floor.sweep(end, start, normal)).toBeNull()
        expect(floor.radiusAt(edge)).toBeCloseTo(radius, 4)
        floor.clear()
      }
    }
  })

  it('catches a ridge just across the edge in either direction and rejects a morphing neighbour', () => {
    const floor = new ResidentTerrainFloor(level)
    const direction = cubeFaceDirection(0, 0.5 + 1 / count, -1, new Vector3())
    const across = (offset: number) => direction.clone().addScaledVector(new Vector3(1, 1, 0), offset * stride)
      .setLength(radius + 0.01)
    const start = across(-2)
    const end = across(2)
    const wall = patchAt(end, true)
    floor.add(patchAt(start))
    floor.add(wall)
    const hit = floor.sweep(start, end, normal)!
    expect(hit).toBeGreaterThan(0.5)
    expect(hit).toBeLessThan(0.85)
    expect(normal.dot(end.clone().sub(start))).toBeLessThan(0)
    const reverse = floor.sweep(end, start, normal)!
    expect(reverse).toBeGreaterThan(0)
    expect(reverse).toBeLessThan(0.5)
    expect(normal.dot(start.clone().sub(end))).toBeLessThan(0)
    floor.add({ ...wall, morph: 0.2 })
    expect(floor.sweep(start, end, normal)).toBeUndefined()
  })

  it('also checks the third face when passing a cube corner', () => {
    const floor = new ResidentTerrainFloor(level)
    const a = new Vector3(1 + 2 * stride, 1, 1 + 1.5 * stride).setLength(radius + 0.01)
    const b = new Vector3(1, 1 + 2 * stride, 1 + 1.5 * stride).setLength(radius + 0.01)
    floor.add(patchAt(a))
    floor.add(patchAt(b))
    expect(floor.sweep(a, b, normal)).toBeUndefined()
    floor.add(patchAt(a.clone().lerp(b, 0.5)))
    expect(floor.sweep(a, b, normal)).toBeNull()
  })
})
