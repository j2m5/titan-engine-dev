import { afterEach, describe, expect, it, vi } from 'vitest'
import { BufferAttribute, InstancedBufferGeometry, Mesh, MeshBasicMaterial, Vector3 } from 'three'
import '@/core/framework/TitanThree'
import { toThreeJSUnits } from '@/core/helpers/scaling'
import { heightFieldStorage } from '@/core/services/HeightFieldStorage'
import { CLEARANCE_MARGIN_METERS } from '@/core/terrain/TerrainHeightField'
import { cubeFaceDirection, TERRAIN_PATCH_SEGMENTS as N } from '@/core/terrain/cubeSphere'
import { TERRAIN_QUADTREE_MAX_LEVEL as level } from '@/core/terrain/terrainQuadtreeSelect'
import { TerrainBoulderObstacles, registerBoulderObstacles } from '@/core/terrain/TerrainBoulderObstacles'
import type { TerrainSurfacePatch } from '@/core/terrain/TerrainPatchGroup'
import { makeBody, makeCollision } from './cameraCollisionStubs'

afterEach(() => vi.restoreAllMocks())

describe('camera clearance during low passes', () => {
  it.each([undefined, 12])('uses settled triangles until coverage is lost, with water at %s', (water) => {
    const radius = 1000,
      unit = toThreeJSUnits(0.001),
      count = 2 ** level
    vi.spyOn(heightFieldStorage, 'get').mockReturnValue({
      width: 8,
      height: 4,
      minMeters: 60,
      maxMeters: 60,
      data: new Uint16Array(32)
    })
    const body = makeBody('planet', radius, new Vector3(235, -15, 7), undefined, 'landscape.raw', water, 0)
    body.rotation.set(0.4, -0.5, 0.7)
    body.updateMatrixWorld()
    const at = (x: number, y: number, h: number) =>
      cubeFaceDirection(2, (2 * x) / (N * count), (2 * y) / (N * count), new Vector3()).multiplyScalar(
        toThreeJSUnits(radius) + h * unit
      )
    const center = at(32, 32, 0),
      vertices = new Float32Array(3 * (N + 1) ** 2)
    for (let y = 0; y <= N; y++)
      for (let x = 0; x <= N; x++)
        at(x, y, x === 32 ? 45 : 0)
          .sub(center)
          .toArray(vertices, 3 * (y * (N + 1) + x))
    const geometry = new InstancedBufferGeometry().setAttribute('position', new BufferAttribute(vertices, 3))
    const mesh = new Mesh(geometry, new MeshBasicMaterial())
    mesh.position.copy(center)
    const patch: TerrainSurfacePatch = {
      handle: { mesh, geometry },
      address: { face: 2, level, i: count / 2, j: count / 2 },
      morph: 0,
      target: 0
    }
    const obstacles = new TerrainBoulderObstacles(body)
    obstacles.floor.add(patch)
    const unregister = registerBoulderObstacles(body.model!, obstacles)
    const move = (x: number, h: number) => body.localToWorld(at(x, 24.5, h))
    const { camera, collision } = makeCollision([body], move(30, -5))
    const altitude = () => (camera.position.distanceTo(body.position) - toThreeJSUnits(radius)) / unit
    try {
      collision.resolve()
      expect(altitude()).toBeCloseTo((water ?? 0) + CLEARANCE_MARGIN_METERS, 2)
      expect(collision.nearestSurface()!.altitude / unit).toBeCloseTo(CLEARANCE_MARGIN_METERS, 2)
      camera.position.copy(move(30, 25))
      collision.resolve()
      expect(altitude()).toBeCloseTo(25, 2)
      const goal = move(34, 25)
      camera.position.copy(goal)
      collision.resolve()
      expect(camera.position.distanceTo(goal) / unit).toBeGreaterThan(10)
      expect(altitude()).toBeLessThan(62)
      obstacles.floor.add({ ...patch, morph: 0.2 })
      collision.reset()
      camera.position.copy(move(30, 15))
      collision.resolve()
      expect(altitude()).toBeGreaterThanOrEqual(64.99)
    } finally {
      unregister()
      geometry.dispose()
      mesh.material.dispose()
    }
  })
})
