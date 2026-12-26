import '@/core/framework/TitanThree'
import { PerspectiveCamera, Scene, Vector3 } from 'three'
import { describe, expect, it, vi } from 'vitest'
import { CameraController } from '@/core/camera/CameraController'
import { SpaceScale } from '@/core/constants'
import { Container } from '@/core/framework/container/Container'
import { KeplerianModel } from '@/core/libs/KeplerianModel'
import { disposeSceneTree } from '@/core/lifecycle/disposeSceneTree'
import { Actor } from '@/core/models/Actor'
import { RenderingObject } from '@/core/models/RenderingObject'
import { DEFAULT_COMET } from '@/core/renderables/Comet/cometProfile'
import { Tokens } from '@/core/providers/tokens'
import { Comet } from '@/core/renderables/Comet/Comet'
import { ObjectLabel } from '@/core/renderables/utils/ObjectLabel'
import { DynamicNode } from '@/core/renderables/utils/DynamicNode'
import { CameraCollision } from '@/core/services/CameraCollision'
import { DepthVolumeRegistry } from '@/core/services/DepthVolumeRegistry'
import { SceneObserver } from '@/core/services/SceneObserver'
import { SimulationClock } from '@/core/time/SimulationClock'
import { goToPerihelion, nextPerihelion } from '@/core/transitions/cometView'

const actor = Actor.find(168)!
const historic = 2446470.958961021
const upcoming = 2474034.220125398

function rig(actor = Actor.find(168)!) {
  const container = new Container()
  const scene = new Scene()
  const camera = new PerspectiveCamera(50, 16 / 9, 0.00001, 1e9)
  const controller = new CameraController()
  const clock = new SimulationClock(2461041.5)
  const observer = new SceneObserver()
  const collision = new CameraCollision(camera, observer)
  const sun = new DynamicNode(actor.parent!)
  const node = new DynamicNode(actor)
  const comet = new Comet(actor, new DepthVolumeRegistry())
  node.renderable = comet
  node.add(comet)
  sun.add(node)
  scene.add(sun)
  observer.scene = scene
  controller.setFollowTarget(sun)
  clock.setSpeedOfTime(1e7)
  container.instance(Tokens.SceneObserver, observer)
  container.instance(Tokens.CameraController, controller)
  container.instance(Tokens.Camera, camera)
  container.instance(Tokens.CameraCollision, collision)
  container.instance(Tokens.SimulationClock, clock)
  return { container, scene, camera, controller, clock, collision, sun, node, observer }
}

describe('comet navigation', () => {
  it('uses the orbital phase and stays at the same passage on a second click', () => {
    const orbit = new KeplerianModel(actor)
    expect(nextPerihelion(orbit, 2461041.5)).toBeCloseTo(upcoming, 5)
    expect(nextPerihelion(orbit, historic)).toBeCloseTo(historic, 5)
    expect(nextPerihelion(orbit, upcoming)).toBeCloseTo(upcoming, 5)
    expect(nextPerihelion(orbit, upcoming + 0.001)).toBeCloseTo(upcoming + orbit.period, 5)
    vi.spyOn(orbit, 'meanAnomalyAtEpoch', 'get').mockReturnValue(90)
    expect(nextPerihelion(orbit, orbit.epoch)).toBeCloseTo(orbit.epoch + 0.75 * orbit.period, 5)
  })

  it('leaves time, camera and the previous target alone if the comet has left the scene', () => {
    const { container, clock, node, sun, camera, controller } = rig()
    node.removeFromParent()
    const before = camera.position.set(123, 123, 123).clone()
    expect(goToPerihelion(actor, container)).toBe(false)
    expect(clock.epoch).toBe(2461041.5)
    expect(clock.speedOfTime).toBe(1e7)
    expect(camera.position).toEqual(before)
    expect(controller.followTarget).toBe(sun)
    disposeSceneTree(node)
  })

  it.each([
    { activity: 0 }, { activationAu: 0.1 }, { comaKm: 1, dustLengthKm: 1, ionLengthKm: 1 }
  ])('shows the lit nucleus when an edited profile has no visible tails (%j)', settings => {
    const edited = Actor.find(168)!
    const rendering = new RenderingObject({ data: { ...DEFAULT_COMET, ...settings } })
    const data = vi.spyOn(edited, 'renderingObject', 'get').mockReturnValue(rendering)
    const { container, node, camera, scene, controller } = rig(edited)
    data.mockRestore()
    try {
      expect(goToPerihelion(edited, container)).toBe(true)
      const eye = camera.position.clone().sub(node.getWorldPosition(new Vector3()))
      expect(eye.length() / SpaceScale).toBeCloseTo(24, 4)
      expect(eye.dot(node.position)).toBeLessThan(0)
      expect(controller.speed).toBeLessThan(1)
      expect(controller.followTarget).toBe(node)
    } finally {
      disposeSceneTree(scene)
    }
  })

  it('restores free flight speed on leaving the perihelion view unless the pilot takes over', () => {
    const { container, controller, scene, sun } = rig()
    controller.setSpeed(12345)
    goToPerihelion(actor, container)
    goToPerihelion(actor, container)
    expect(controller.speed).toBe(100000)
    controller.setFollowTarget(sun)
    expect(controller.speed).toBe(12345)
    goToPerihelion(actor, container)
    controller.adjust(-1)
    controller.stopFollowing()
    expect(controller.speed).toBeCloseTo(110000)
    goToPerihelion(actor, container)
    controller.setSpeed(321)
    controller.stopFollowing()
    expect(controller.speed).toBe(321)
    disposeSceneTree(scene)
  })

  it('keeps the head and ion tail between the two side panels at 1280 × 720', () => {
    const { container, node, camera, scene } = rig()
    const width = 1280
    const usable = 1 - 2 * 310 / width
    goToPerihelion(actor, container, usable)
    const center = node.getWorldPosition(new Vector3())
    const axis = node.position.clone().normalize()
    for (const km of [0, 17000000]) {
      const ndc = center.clone().addScaledVector(axis, km * SpaceScale).project(camera)
      expect(Math.abs(ndc.x)).toBeLessThan(usable)
    }
    disposeSceneTree(scene)
  })

  it('fades its label at the active tail scale, then at the nucleus scale when cold', () => {
    const { container, scene, node, camera, observer, clock } = rig()
    const label = new ObjectLabel({ object: node, model: actor, shape: 'hex', depth: 1 }, observer)
    node.add(label)
    goToPerihelion(actor, container)
    const opacity = (km: number) => {
      observer.add({ actorId: 168, name: node.name, position: node.position, distance: km * SpaceScale })
      label.updateObject({ epoch: clock.epoch, camera, elapsed: 0, delta: 0 })
      return Number(label.element.style.opacity)
    }
    expect(opacity(18e6)).toBe(0)
    expect(opacity(1e8)).toBe(1)
    node.renderable!.updateObject({ epoch: 2461041.5, camera, elapsed: 0, delta: 0 })
    expect(opacity(18e6)).toBe(1)
    expect(opacity(24)).toBe(0)
    disposeSceneTree(scene)
  })

  it('frames the active tails, resets the sweep and follows from the new epoch without a first-frame jump', () => {
    const { container, clock, node, scene, camera, controller, collision } = rig()
    const reset = vi.spyOn(collision, 'reset')
    for (const aspect of [16 / 9, 9 / 16]) {
      camera.aspect = aspect
      camera.updateProjectionMatrix()
      expect(goToPerihelion(actor, container)).toBe(true)
      expect(clock.epoch).toBeCloseTo(upcoming, 5)
      expect(clock.speedOfTime).toBe(0)
      expect(controller.followTarget).toBe(node)
      expect(controller.updateFollow(camera.position)!.displacement.length()).toBe(0)
      const center = node.getWorldPosition(new Vector3())
      const axis = node.position.clone().normalize()
      for (const km of [0, 17000000]) {
        const point = center.clone().addScaledVector(axis, km * SpaceScale).project(camera)
        expect(Math.max(Math.abs(point.x), Math.abs(point.y))).toBeLessThan(0.99)
        expect(Math.abs(point.z)).toBeLessThan(1)
      }
    }
    expect(reset).toHaveBeenCalledTimes(2)
    const offset = camera.position.clone().sub(node.getWorldPosition(new Vector3()))
    node.position.add(new Vector3(20000, 30000, 40000))
    controller.updateFollow(camera.position)
    expect(camera.position.sub(node.getWorldPosition(new Vector3())).distanceTo(offset)).toBeLessThan(1e-8)
    disposeSceneTree(scene)
  })
})
