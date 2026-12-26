import { PerspectiveCamera, Quaternion, Vector3 } from 'three'
import { describe, expect, it } from 'vitest'
import { SpaceScale } from '@/core/constants'
import { Actor } from '@/core/models/Actor'
import { cometOverview, setCometView } from '@/core/transitions/cometView'
import { createFlightPath, stops } from './flightPath'

const halley = Actor.find(168)!

describe('Halley fly-through', () => {
  it('uses the game overview and crosses the coma before approaching the vents', () => {
    const camera = new PerspectiveCamera(50, 16 / 9)
    const at = createFlightPath(camera, halley)
    const overview = cometOverview(camera, new Quaternion(), 24e6)
    expect(at(stops.tails).distance).toBeCloseTo(overview.distance, 4)
    expect(at(stops.tails).aim.distanceTo(overview.aim)).toBeLessThan(1e-5)
    expect(at(stops.tails).rotation.angleTo(overview.rotation)).toBeLessThan(1e-6)
    expect(at(stops.coma).distance).toBeLessThan(480000)
    expect(at(stops.jets).distance).toBeLessThan(100)
    expect(at(stops.nucleus).distance).toBeLessThan(25)
  })

  it.each([16 / 9, 4 / 3, 9 / 16])('holds the nucleus in frame without cuts or collisions at aspect %f', aspect => {
    const camera = new PerspectiveCamera(50, aspect, 0.00001, 1e9)
    const at = createFlightPath(camera, halley)
    let previous = at(0)
    const center = new Vector3()
    let closest = Infinity
    let edge = 0
    let turn = 0
    let speed = 0
    for (let i = 0; i <= stops.surface * 30; i++) {
      const current = at(i / 30)
      setCometView(camera, center, current)
      closest = Math.min(closest, camera.position.length())
      const point = center.clone().project(camera)
      edge = Math.max(edge, Math.abs(point.x), Math.abs(point.y), point.z > 1 || point.z < -1 ? 2 : 0)
      turn = Math.max(turn, previous.rotation.angleTo(current.rotation))
      speed = Math.max(speed, Math.abs(Math.log(current.distance / previous.distance)))
      previous = current
    }
    expect(edge).toBeLessThan(0.94)
    expect(turn).toBeLessThan(0.04)
    expect(speed).toBeLessThan(0.065)
    expect(closest).toBeGreaterThan(10 * SpaceScale)
  })
})
