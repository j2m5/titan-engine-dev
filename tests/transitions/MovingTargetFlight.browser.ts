import '@/core/framework/TitanThree'
import { Object3D, PerspectiveCamera, Scene, Vector3 } from 'three'
import { CameraToObjectTransition } from '@/core/transitions/CameraToObjectTransition'
import { CameraController } from '@/core/camera/CameraController'
import { SceneObserver } from '@/core/services/SceneObserver'
import { toThreeJSUnits } from '@/core/helpers/scaling'
import { Actor } from '@/core/models/Actor'
import { DynamicNode } from '@/core/renderables/utils/DynamicNode'
import type { AstroControls } from '@/core/libs/AstroControls'

export async function checkMovingTargetFlight(): Promise<unknown> {
  CameraToObjectTransition.cancelActive()
  const renderCamera = new PerspectiveCamera()
  const controller = new CameraController()
  controller.setSpeed(12345)
  const scene = new Scene()
  const target = new Object3D()
  target.userData.type = 'planet'
  target.position.set(0, 0, -10000)
  const attributes = { id: 1, name: 'Moving probe' }
  const model = {
    attributes,
    getAttribute: (key: keyof typeof attributes) => attributes[key],
    category: { getAttribute: () => 'planet' },
    physicalObject: { getAttribute: () => 100 }
  } as unknown as Actor
  target.model = model
  scene.add(target)
  const followed = new Object3D()
  scene.add(followed)
  controller.setFollowTarget(followed)
  const controls = {
    enabled: true,
    object: renderCamera,
    isOrbiting: false,
    addEventListener: () => {},
    removeEventListener: () => {},
    setTarget: () => {}
  }
  const observer = new SceneObserver()
  observer.observable = controls as unknown as AstroControls
  observer.scene = scene
  observer.add({ actorId: 1, name: 'Moving probe', position: target.position.clone(), distance: 10000 })
  let complete: (() => void) | undefined
  let timeout: ReturnType<typeof setTimeout> | undefined
  const finished = new Promise<void>((resolve, reject) => {
    complete = resolve
    timeout = setTimeout(() => reject(new Error('Flight did not complete')), 12000)
  })
  const notifications: string[] = []
  const flight = new CameraToObjectTransition(observer, controller, {
    dispatch: notification => { notifications.push(notification.message); complete?.() }
  }, { close: () => {} }, renderCamera, controls as unknown as AstroControls)
  flight.model = model
  const timers: ReturnType<typeof setTimeout>[] = []
  try {
    await flight.handle()
    const followStoppedAtStart = controller.followTarget === null
    timers.push(setTimeout(() => { target.position.set(3000, 2000, -10000) }, 700))
    timers.push(setTimeout(() => { target.position.set(5000, -3000, -11000) }, 3500))
    await finished
    const position = target.getWorldPosition(new Vector3())
    const distance = renderCamera.position.distanceTo(position)
    const expectedDistance = toThreeJSUnits(100) * 3
    const aimCos = renderCamera.getWorldDirection(new Vector3()).dot(position.clone().sub(renderCamera.position).normalize())
    if (!followStoppedAtStart) throw new Error('Accepted flight did not stop positional follow')
    if (Math.abs(distance - expectedDistance) > expectedDistance * 0.01) {
      throw new Error(`Live target arrival distance ${distance}, expected ${expectedDistance}`)
    }
    if (aimCos < Math.cos(Math.PI / 180)) throw new Error(`Live target aim cosine ${aimCos}`)
    if (!controls.enabled || controller.speed !== 12345) throw new Error('Flight did not restore controls and speed')
    if (controller.followTarget !== null) throw new Error('Flight unexpectedly enabled follow at arrival')
    if (notifications.length !== 1) throw new Error('Flight must report success exactly once')
    const comet = Actor.find(168)!
    const node = new DynamicNode(comet)
    const nucleus = new Object3D()
    nucleus.userData.type = 'comet'
    nucleus.model = comet
    node.add(nucleus)
    node.position.set(10000, 0, 0)
    scene.add(node)
    observer.refreshObservableObjects()
    flight.model = comet
    clearTimeout(timeout)
    const arrived = new Promise<void>((resolve, reject) => {
      complete = resolve
      timeout = setTimeout(() => reject(new Error('Comet flight did not complete')), 12000)
    })
    await flight.handle()
    if (controller.followTarget) throw new Error('Follow started before arrival')
    timers.push(setTimeout(() => { node.position.set(12000, 30, -40) }, 4400))
    await arrived
    if (!Object.is(controller.followTarget, node)) throw new Error('Comet did not acquire the moving frame')
    const offset = renderCamera.position.clone().sub(node.position)
    const cometDistance = offset.length()
    if (Math.abs(cometDistance - toThreeJSUnits(24)) > 1e-6) throw new Error('Unexpected comet distance')
    if (offset.dot(node.position) >= 0) throw new Error('Arrived on the dark side')
    node.position.add(new Vector3(100, 200, 300))
    controller.updateFollow(renderCamera.position)
    if (renderCamera.position.sub(node.position).distanceTo(offset) > 1e-8) throw new Error('Relative position drifted')
    if (!controls.enabled || controller.speed > 1) throw new Error('Unsafe speed at nucleus scale')
    controller.stopFollowing()
    if (controller.speed !== 12345) throw new Error('Nucleus speed leaked into free flight')
    return { followStoppedAtStart, distance, expectedDistance, aimCos, cometDistance, notifications }
  } finally {
    for (const timer of timers) clearTimeout(timer)
    clearTimeout(timeout)
    CameraToObjectTransition.cancelActive()
    observer.dispose()
  }
}
