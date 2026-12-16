import {
  BufferAttribute,
  InstancedBufferGeometry,
  Matrix4,
  Mesh,
  Object3D,
  Quaternion,
  Ray,
  ShaderMaterial,
  Vector3
} from 'three'
import { describe, expect, it, vi } from 'vitest'
import { createCliffLedgeShape, cliffLedgeObstacle } from '@/core/terrain/cliffLedge'
import { TerrainBoulderObstacles, boulderObstaclesFor } from '@/core/terrain/TerrainBoulderObstacles'
import { TerrainBoulders } from '@/core/terrain/TerrainBoulders'
import { TerrainHeightField } from '@/core/terrain/TerrainHeightField'
import { BedrockField } from '@/core/terrain/bedrockField'
import { bedrockPhaseWarp } from '@/core/terrain/bedrockShape'
import { MIDBAND_DEFAULTS } from '@/core/terrain/midbandParams'
import { toThreeJSUnits } from '@/core/helpers/scaling'
import type { TerrainSurfacePatch } from '@/core/terrain/TerrainPatchGroup'

describe('cliff ledges', () => {
  const params = { ...MIDBAND_DEFAULTS, bedrockStrength: 0.45, bedrockWeathering: 1, bedrockStepMeters: 800 }

  it('selects the exposed wall of the stratum and rejects the talus foot, flats and waterline', () => {
    const radius = 3390000,
      field = new BedrockField(params, radius),
      dir = new Vector3(1, 0, 0)
    const height = (0.59 - bedrockPhaseWarp(1, 0, 0, radius, 1)) * params.bedrockStepMeters
    expect(field.ledgeCoverage(dir, height, 0.75)).toBeGreaterThan(0.5)
    expect(field.ledgeCoverage(dir, height - 0.34 * params.bedrockStepMeters, 0.75)).toBe(0)
    expect(field.ledgeCoverage(dir, height, 0.15)).toBe(0)
    expect(new BedrockField({ ...params, waterLevelMeters: height }, radius).ledgeCoverage(dir, height, 0.75)).toBe(0)
  })

  it('places the same ledges on a settled steep patch after eviction and clears their collisions during morphing', () => {
    const unit = toThreeJSUnits(0.001),
      host = new Object3D(),
      actor = {},
      material = new ShaderMaterial()
    const field = new TerrainHeightField(
      { width: 8, height: 4, minMeters: 0, maxMeters: 0, data: new Uint16Array(32) },
      3390,
      params
    )
    vi.spyOn(field, 'bedrockLedgeCoverage').mockReturnValue(1)
    const positions = new Float32Array(65 * 65 * 3),
      geometry = new InstancedBufferGeometry()
    for (let y = 0; y < 65; y++)
      for (let x = 0; x < 65; x++) {
        positions.set([x * 40 * unit, (32 - y) * 32 * unit, -y * 40 * unit], 3 * (65 * y + x))
      }
    geometry.setAttribute('position', new BufferAttribute(positions, 3))
    geometry.computeBoundingSphere()
    const mesh = new Mesh(geometry, material)
    mesh.position.y = toThreeJSUnits(3390)
    const patch: TerrainSurfacePatch = {
      address: { face: 2, level: 10, i: 511, j: 511 },
      handle: { mesh, geometry },
      morph: 0,
      target: 0
    }
    const camera = mesh.position.clone().add(new Vector3(1250, 80, -1250).multiplyScalar(unit))
    const layer = new TerrainBoulders(host, actor, field, material, 1)
    const obstacles = boulderObstaclesFor(actor)!
    const settle = () => {
      for (let frame = 0; frame < 22; frame++) layer.update([patch], camera, frame / 30)
    }
    try {
      settle()
      const first = obstacles.ledges.map((ledge) => ledge.bounds.center.toArray())
      expect(first.length).toBeGreaterThan(5)
      expect(first.length).toBeLessThanOrEqual(64)
      const joined = obstacles.ledges.filter(({ bounds }) =>
        obstacles.ledges.some(
          (other) => other.bounds !== bounds && bounds.center.distanceTo(other.bounds.center) < 45 * unit
        )
      )
      expect(joined.length).toBeGreaterThan(first.length * 0.6)
      expect(obstacles.spheres).toHaveLength(0)
      layer.update([{ ...patch, morph: 0.4 }], camera, 1)
      expect(obstacles.ledges).toHaveLength(0)
      layer.hide()
      settle()
      expect(obstacles.ledges.map((ledge) => ledge.bounds.center.toArray())).toEqual(first)
    } finally {
      layer.dispose()
      geometry.dispose()
      material.dispose()
    }
    expect(boulderObstaclesFor(actor)).toBeUndefined()
  })
  it('encloses the attachment and has an outward-facing underside under the lip', () => {
    for (const variant of [0, 1]) {
      const { geometry, planes } = createCliffLedgeShape(variant)
      try {
        const point = new Vector3(),
          positions = geometry.getAttribute('position')
        expect(planes.every((p) => p.distanceToPoint(point) < 0)).toBe(true)
        expect(planes.some((p) => p.normal.y < -0.85)).toBe(true)
        expect(planes.some((p) => p.normal.z > 0.65 && Math.abs(p.normal.y) < 0.06)).toBe(true)
        let recessed = 0
        for (let i = 0; i < positions.count; i++) {
          point.fromBufferAttribute(positions, i)
          expect(planes.every((p) => p.distanceToPoint(point) <= 1e-5)).toBe(true)
          if (planes.every((p) => p.distanceToPoint(point) < -0.025)) recessed++
        }
        expect(recessed).toBeGreaterThan(positions.count * 0.15)
      } finally {
        geometry.dispose()
      }
    }
  })

  it('lets a sweep pass below the lip and stops upward and downward crossings on opposite faces', () => {
    const shape = createCliffLedgeShape(0)
    const host = new Object3D()
    host.position.set(140, -78, 20)
    host.rotation.set(0.2, 0.3, -0.4)
    host.scale.set(2, 1.5, 3)
    host.updateMatrixWorld()
    const rocks = new TerrainBoulderObstacles(host)
    rocks.ledges = [
      cliffLedgeObstacle(shape, new Matrix4().compose(new Vector3(0, 10, 0), new Quaternion(), new Vector3(25, 4, 18)))
    ]
    const point = new Vector3(),
      normal = new Vector3()
    const sweep = (a: Vector3, b: Vector3) => {
      host.localToWorld(a)
      host.localToWorld(b)
      return rocks.intersect(new Ray(a, b.clone().sub(a).normalize()), a.distanceTo(b), point, normal)
    }
    try {
      const below = new Vector3(0, 4, 10)
      expect(sweep(new Vector3(-40, 4, 10), new Vector3(40, 4, 10))).toBeNull()
      expect(rocks.pushOut(host.localToWorld(below))).toBe(false)
      const up = new Vector3(0, 1, 0).transformDirection(host.matrixWorld)
      expect(sweep(new Vector3(0, 4, 10), new Vector3(0, 25, 10))).toBeGreaterThan(0)
      expect(normal.dot(up)).toBeLessThan(-0.8)
      const underside = point.clone(),
        inward = normal.clone().negate()
      const overlap = underside.clone().addScaledVector(inward, 0.01)
      expect(rocks.pushOut(overlap)).toBe(true)
      expect(overlap.distanceTo(underside)).toBeLessThan(0.02)
      expect(overlap.clone().sub(underside).dot(inward)).toBeLessThanOrEqual(0)
      const buried = underside.clone().addScaledVector(inward, 0.01)
      expect(rocks.pushOut(buried, (candidate) => candidate.clone().sub(underside).dot(inward) > 0)).toBe(true)
      expect(buried.clone().sub(underside).dot(inward)).toBeGreaterThan(1)
      expect(rocks.pushOut(buried)).toBe(false)
      expect(sweep(new Vector3(0, 25, 10), new Vector3(0, 4, 10))).toBeGreaterThan(0)
      expect(normal.dot(up)).toBeGreaterThan(0.8)
      const inside = host.localToWorld(new Vector3(0, 10, 0))
      expect(rocks.pushOut(inside)).toBe(true)
      expect(rocks.pushOut(inside)).toBe(false)
    } finally {
      shape.geometry.dispose()
    }
  })
})
