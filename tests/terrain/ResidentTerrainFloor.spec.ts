import { describe, expect, it } from 'vitest'
import { BufferAttribute, BufferGeometry, Mesh, Vector3 } from 'three'
import { cubeFaceDirection, TERRAIN_PATCH_SEGMENTS as N } from '@/core/terrain/cubeSphere'
import { TERRAIN_QUADTREE_MAX_LEVEL as level } from '@/core/terrain/terrainQuadtreeSelect'
import { ResidentTerrainFloor } from '@/core/terrain/ResidentTerrainFloor'
import type { TerrainSurfacePatch } from '@/core/terrain/TerrainPatchGroup'

describe('ground under a cliff ledge', () => {
  it('uses the resident triangles for clearance, catches a crest between clear endpoints, and relinquishes missing coverage', () => {
    const floor = new ResidentTerrainFloor(),
      count = 2 ** level
    const at = (x: number, y: number, r: number) =>
      cubeFaceDirection(2, (2 * x) / (N * count), (2 * y) / (N * count), new Vector3()).multiplyScalar(r)
    const center = at(32, 32, 100),
      vertices = new Float32Array(3 * (N + 1) ** 2)
    for (let y = 0; y <= N; y++)
      for (let x = 0; x <= N; x++) {
        at(x, y, x === 32 ? 101 : 100)
          .sub(center)
          .toArray(vertices, 3 * (y * (N + 1) + x))
      }
    const geometry = new BufferGeometry().setAttribute('position', new BufferAttribute(vertices, 3))
    const mesh = new Mesh(geometry)
    mesh.position.copy(center)
    const patch = {
      handle: { mesh, geometry },
      address: { face: 2, level, i: count / 2, j: count / 2 },
      morph: 0,
      target: 0
    } as TerrainSurfacePatch
    const normal = new Vector3()
    try {
      floor.add(patch)
      expect(floor.radiusAt(at(31.5, 20.3, 110))).toBeCloseTo(100.5, 2)
      const from = at(30, 20.3, 100.8),
        to = at(34, 20.3, 100.8)
      expect(floor.sweep(from, to, normal)).toBeCloseTo(0.45, 2)
      expect(normal.dot(to.clone().sub(from))).toBeLessThan(0)
      expect(floor.sweep(at(30, 20.3, 101.4), at(34, 20.3, 101.4), normal)).toBeNull()
      expect(floor.sweep(from, at(66, 20.3, 101.4), normal)).toBeUndefined()
      floor.clear()
      expect(floor.radiusAt(from)).toBeUndefined()
    } finally {
      geometry.dispose()
    }
  })
})
