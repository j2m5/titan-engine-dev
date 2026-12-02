import { afterEach, expect, it, vi } from 'vitest'
import { BufferAttribute, Group, Line3, PerspectiveCamera, Vector3 } from 'three'
import { AU, SpaceScale } from '@/core/constants'
import { KeplerianModel } from '@/core/libs/KeplerianModel'
import { Actor } from '@/core/models/Actor'
import { Orbit } from '@/core/models/Orbit'
import { OrbitLine } from '@/core/renderables/utils/OrbitLine'

const lines: OrbitLine[] = []
afterEach(() => {
  for (const line of lines.splice(0)) {
    line.geometry.dispose()
    line.material.dispose()
  }
  vi.restoreAllMocks()
})

function createLine(actor: Actor): OrbitLine {
  const line = new OrbitLine(actor)
  lines.push(line)
  return line
}

function distanceToLine(line: OrbitLine, point: Vector3): number {
  const positions = line.geometry.getAttribute('position')
  const count = Math.min(positions.count, line.geometry.drawRange.count)
  const edge = new Line3(),
    nearest = new Vector3()
  const vertex = (i: number, out: Vector3) => line.localToWorld(out.fromBufferAttribute(positions, i))
  vertex(0, edge.start)
  let distance = Infinity
  for (let i = 1; i < count; i++) {
    vertex(i, edge.end)
    edge.closestPointToPoint(point, true, nearest)
    distance = Math.min(distance, nearest.distanceTo(point))
    edge.start.copy(edge.end)
  }
  return distance
}

it.each([18, 17])('keeps the catalog path within half a pixel of body %i in a close view', (id) => {
  const actor = Actor.find(id)!
  const model = new KeplerianModel(actor)
  const line = createLine(actor)
  const parent = new Group()
  parent.position.set(1e6, -3e5, 2e5)
  parent.rotation.z = 0.3
  parent.add(line)
  const epoch = Date.UTC(2026, 11, 2) / 86400000 + 2440587.5
  const body = parent.localToWorld(model.getStateByEpoch(epoch).position.multiplyScalar(AU * SpaceScale))
  const camera = new PerspectiveCamera(50, 1, 1e-6, 1e9)
  const distance = 11000 * SpaceScale
  const normal = new Vector3(0, 0, 1)
    .applyQuaternion(model.getOrbitalFrameQuaternion())
    .applyQuaternion(parent.quaternion)
  camera.position.copy(body).addScaledVector(normal, distance)
  camera.lookAt(body)
  const height = 1080
  const unitsPerPixel = (2 * distance * Math.tan((camera.fov * Math.PI) / 360)) / height
  line.prepareView(camera, height)
  expect(distanceToLine(line, body)).toBeLessThan(0.5 * unitsPerPixel)
})

it('reads the orbit relation once to build a line, independent of vertex count', () => {
  const actor = Actor.find(18)!
  const reads = vi.spyOn(actor, 'orbit', 'get')
  const line = createLine(actor)
  expect(line.geometry.getAttribute('position').count).toBeGreaterThan(100)
  expect(reads).toHaveBeenCalledTimes(1)
})

it('updates a live conic and keeps the buffer for changes in phase only', () => {
  const line = createLine(Actor.find(5)!)
  const circle = new Orbit({ semiMajorAxis: 2, eccentricity: 0 })
  line.syncOrbit(circle)
  const periapsis = new Vector3(2 * AU * SpaceScale, 0, 0)
  expect(distanceToLine(line, periapsis)).toBeLessThan(1e-5)
  const positions = line.geometry.getAttribute('position') as BufferAttribute
  const version = positions.version
  circle.setAttribute('meanAnomalyAtEpoch', 90)
  line.syncOrbit(circle)
  expect(line.geometry.getAttribute('position')).toBe(positions)
  expect(positions.version).toBe(version)
  line.syncOrbit(null)
  expect(line.geometry.drawRange.count).toBe(0)
})
