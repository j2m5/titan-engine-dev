import { describe, expect, it, vi } from 'vitest'
import { Matrix4, Quaternion, Ray, Sphere, Vector3 } from 'three'
import '@/core/framework/TitanThree'
import { heightFieldStorage } from '@/core/services/HeightFieldStorage'
import type { HeightMapData } from '@/core/terrain/heightMapFormat'
import { toThreeJSUnits } from '@/core/helpers/scaling'
import { TerrainBoulderObstacles, registerBoulderObstacles } from '@/core/terrain/TerrainBoulderObstacles'
import { cliffLedgeObstacle, createCliffLedgeShape } from '@/core/terrain/cliffLedge'
import { makeBody, makeCollision } from './cameraCollisionStubs'

describe('camera terrain boulder integration', () => {
  const floor = toThreeJSUnits(100.1),
    meter = toThreeJSUnits(0.001)
  it('stops a complete one-frame crossing even when the planetary sphere has no hit', () => {
    const body = makeBody('planet', 100)
    const rocks = new TerrainBoulderObstacles(body)
    rocks.spheres = [new Sphere(new Vector3(0, floor + 10 * meter, 0), 8 * meter)]
    const release = registerBoulderObstacles(body.model!, rocks)
    try {
      const { camera, collision } = makeCollision([body], new Vector3(-50 * meter, floor + 10 * meter, 0))
      collision.resolve()
      camera.position.x = 50 * meter
      collision.resolve()
      expect(camera.position.x).toBeLessThanOrEqual(-8 * meter)
      expect(camera.position.distanceTo(rocks.spheres[0].center)).toBeGreaterThanOrEqual(8 * meter)
    } finally {
      release()
    }
  })
  it('clears overlapping stones at startup while retaining the planet floor', () => {
    const body = makeBody('planet', 100),
      rocks = new TerrainBoulderObstacles(body)
    rocks.spheres = [-13.1, 13.1].map((x) => new Sphere(new Vector3(x * meter, floor + meter, 0), 15 * meter))
    const release = registerBoulderObstacles(body.model!, rocks)
    try {
      const { camera, collision } = makeCollision([body], new Vector3(0, floor + 5 * meter, 0))
      collision.resolve()
      for (const sphere of rocks.spheres)
        expect(camera.position.distanceTo(sphere.center)).toBeGreaterThanOrEqual(sphere.radius)
      expect(camera.position.length()).toBeGreaterThanOrEqual(floor)
    } finally {
      release()
    }
  })

  it('flies beneath a rock shelf and stops at the underside on a one-frame climb', () => {
    const body = makeBody('planet', 100),
      shape = createCliffLedgeShape(0)
    const obstacles = new TerrainBoulderObstacles(body)
    obstacles.ledges = [
      cliffLedgeObstacle(
        shape,
        new Matrix4().compose(
          new Vector3(0, floor + 20 * meter, 0),
          new Quaternion(),
          new Vector3(35, 6, 28).multiplyScalar(meter)
        )
      )
    ]
    const release = registerBoulderObstacles(body.model!, obstacles)
    try {
      const { camera, collision } = makeCollision([body], new Vector3(-50 * meter, floor + 8 * meter, 15 * meter))
      collision.resolve()
      camera.position.x = 0
      collision.resolve()
      expect(camera.position.y).toBeCloseTo(floor + 8 * meter, 12)
      expect(camera.position.x).toBeCloseTo(0, 12)
      camera.position.y = floor + 32 * meter
      collision.resolve()
      expect(camera.position.y).toBeGreaterThan(floor + 8 * meter)
      expect(camera.position.y).toBeLessThan(floor + 19 * meter)
      expect(obstacles.pushOut(camera.position.clone())).toBe(false)
    } finally {
      release()
      shape.geometry.dispose()
    }
  })

  it('keeps a one-metre approach to the underside from kicking the camera several metres back on an Earth-sized body', () => {
    const radius = 6300,
      body = makeBody('planet', radius),
      shape = createCliffLedgeShape(0)
    const origin = new Vector3(0, toThreeJSUnits(radius + 2), 0)
    const obstacles = new TerrainBoulderObstacles(body)
    obstacles.ledges = [
      cliffLedgeObstacle(
        shape,
        new Matrix4().compose(origin, new Quaternion(), new Vector3(35, 6, 28).multiplyScalar(meter))
      )
    ]
    const release = registerBoulderObstacles(body.model!, obstacles)
    try {
      const hit = new Vector3(),
        normal = new Vector3(),
        below = origin.clone().add(new Vector3(0, -20, 15).multiplyScalar(meter))
      expect(obstacles.intersect(new Ray(below, new Vector3(0, 1, 0)), 40 * meter, hit, normal)).not.toBeNull()
      const { camera, collision } = makeCollision([body], hit.clone().addScaledVector(normal, meter))
      collision.resolve()
      camera.position.copy(hit).addScaledVector(normal, -meter)
      collision.resolve()
      expect(camera.position.distanceTo(hit) / meter).toBeLessThan(0.2)
      expect(obstacles.pushOut(camera.position.clone())).toBe(false)
    } finally {
      release()
      shape.geometry.dispose()
    }
  })

  it('slides across water over submerged resident triangles even when the analytic ground envelope is much higher', () => {
    const radius = 1000,
      name = 'resident-cliff-coast.raw'
    const map = { width: 8, height: 4, minMeters: 450, maxMeters: 450, data: new Uint16Array(32) }
    const maps = (heightFieldStorage as unknown as { maps: Map<string, HeightMapData> }).maps
    maps.set(name, map)
    const body = makeBody('planet', radius, new Vector3(), undefined, name, 0, 0)
    const rocks = new TerrainBoulderObstacles(body)
    vi.spyOn(rocks.floor, 'active', 'get').mockReturnValue(true)
    vi.spyOn(rocks.floor, 'radiusAt').mockReturnValue(toThreeJSUnits(radius - 0.01))
    vi.spyOn(rocks.floor, 'sweep').mockReturnValue(null)
    const unregister = registerBoulderObstacles(body.model!, rocks)
    try {
      const surface = toThreeJSUnits(radius) + 5 * meter
      const { camera, collision } = makeCollision([body], new Vector3(0, surface + 10 * meter, 0))
      collision.resolve()
      camera.position.set(40 * meter, surface - 20 * meter, 0)
      collision.resolve()
      expect(camera.position.x / meter).toBeCloseTo(40, 1)
      expect((camera.position.length() - surface) / meter).toBeCloseTo(0, 1)
    } finally {
      unregister()
      maps.delete(name)
    }
  })
})
