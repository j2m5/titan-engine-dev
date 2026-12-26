import { Matrix4, type PerspectiveCamera, Quaternion, Vector3 } from 'three'
import { SpaceScale } from '@/core/constants'
import type { Container } from '@/core/framework/container/Container'
import { KeplerianModel } from '@/core/libs/KeplerianModel'
import type { Actor } from '@/core/models/Actor'
import { Tokens } from '@/core/providers/tokens'
import { Comet } from '@/core/renderables/Comet/Comet'
import { DynamicNode } from '@/core/renderables/utils/DynamicNode'
import { CameraToObjectTransition, liveFlightTarget } from './CameraToObjectTransition'

/** Юлианская дата следующего прохождения. В пределах миллисекунды это ещё тот же виток. */
export function nextPerihelion(orbit: KeplerianModel, epoch: number): number {
  const period = orbit.period
  if (!(period > 0) || !Number.isFinite(period) || !(orbit.semiMajorAxis > 0)) return NaN
  const passage = orbit.epoch - orbit.__meanAnomalyAtEpoch / orbit.meanMotion
  return passage + Math.ceil((epoch - passage - 1e-8) / period) * period
}

/** Цель относительно ядра и расстояние до неё в км. Поворот задан в мировых осях. */
export interface CometView {
  aim: Vector3
  distance: number
  rotation: Quaternion
}

/** X направлен от звезды, Y — по орбите, Z — вдоль её нормали. */
export function cometFrame(radial: Vector3, normal: Vector3): Quaternion {
  const x = radial.clone().normalize()
  const y = normal.clone().cross(x).normalize()
  return new Quaternion().setFromRotationMatrix(new Matrix4().makeBasis(x, y, normal))
}

export function cometOverview(camera: PerspectiveCamera, frame: Quaternion, extentKm: number, visibleWidth = 1): CometView {
  const scale = extentKm / 24e6
  const framing = Math.max(1, 1.4 / (camera.aspect * Math.max(0.38, visibleWidth)))
  const fovScale = Math.tan(25 * Math.PI / 180) / Math.tan(camera.getEffectiveFOV() * Math.PI / 360)
  const up = new Vector3(0, 1, 0)
  const eye = new Vector3(-0.25, -0.5, 1)
  const rotation = new Quaternion().setFromRotationMatrix(new Matrix4().lookAt(eye, new Vector3(), up))
  rotation.multiply(new Quaternion().setFromAxisAngle(new Vector3(0, 0, 1), -0.41))
  return {
    aim: new Vector3(8.2e6, -2e6, 0).multiplyScalar(scale).applyQuaternion(frame),
    distance: 16e6 * scale * framing * fovScale,
    rotation: rotation.premultiply(frame)
  }
}

export function setCometView(camera: PerspectiveCamera, center: Vector3, view: CometView): void {
  camera.position.set(0, 0, view.distance).applyQuaternion(view.rotation)
    .add(view.aim).multiplyScalar(SpaceScale).add(center)
  camera.quaternion.copy(view.rotation)
  if (camera.parent) {
    camera.parent.worldToLocal(camera.position)
    camera.quaternion.premultiply(camera.parent.getWorldQuaternion(new Quaternion()).invert())
  }
  camera.updateMatrixWorld(true)
}

/** Выбор эпохи явный. Обычный перелёт не вызывает эту функцию и не трогает часы. */
export function goToPerihelion(actor: Actor, container: Container, visibleWidth = 1): boolean {
  const id = actor.getAttribute('id')
  if (id === undefined || actor.category?.getAttribute('alias') !== 'comet') return false
  const body = liveFlightTarget(container.get(Tokens.SceneObserver), id)
  const node = body?.parent
  if (!(body instanceof Comet) || !(node instanceof DynamicNode) || node.renderable !== body) return false
  const orbit = new KeplerianModel(node.model)
  const clock = container.get(Tokens.SimulationClock)
  const epoch = nextPerihelion(orbit, clock.epoch)
  if (!Number.isFinite(epoch)) return false

  const controller = container.get(Tokens.CameraController)
  const camera = container.get(Tokens.Camera)
  CameraToObjectTransition.cancelActive()
  controller.stopFollowing()
  clock.setSpeedOfTime(0)
  clock.setEpoch(epoch)

  // Перебазировать сопровождение уже на новой дате, до очередного кадра Engine.
  const ctx = { epoch, camera, elapsed: 0, delta: 0 }
  node.traverseAncestors(parent => {
    if (parent instanceof DynamicNode) parent.updateObject(ctx)
  })
  node.updateObject(ctx)
  body.updateObject(ctx)
  const frame = cometFrame(node.position, orbit.getNormalVector())
  const extent = Math.max(body.profile.ionLengthKm, body.profile.dustLengthKm)
  setCometView(camera, node.getWorldPosition(new Vector3()), cometOverview(camera, frame, extent, visibleWidth))
  controller.setSpeed(Math.min(controller.maxSpeed, extent / 240))
  controller.setFollowTarget(node)
  container.get(Tokens.CameraCollision).reset()
  return true
}
