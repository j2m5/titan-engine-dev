import {
  DataUtils, DepthTexture, HalfFloatType, Mesh, MeshBasicMaterial, PerspectiveCamera, PlaneGeometry, Scene,
  Vector2, Vector3, WebGLRenderer, WebGLRenderTarget
} from 'three'
import '@/core/framework/TitanThree'
import { SpaceScale } from '@/core/constants'
import { drawDepthVolumes, isVisibleInTree } from '@/core/graphic/passes/DepthVolumePass'
import { KeplerianModel } from '@/core/libs/KeplerianModel'
import { disposeSceneTree } from '@/core/lifecycle/disposeSceneTree'
import { Actor } from '@/core/models/Actor'
import { Comet } from '@/core/renderables/Comet/Comet'
import { DynamicNode } from '@/core/renderables/utils/DynamicNode'
import { DepthVolumeRegistry } from '@/core/services/DepthVolumeRegistry'

/** Реальный логарифмический буфер непрозрачной сцены, включая само ядро. */
export function checkCometAppearance(): Record<string, number> {
  const size = new Vector2(320, 180)
  const renderer = new WebGLRenderer({ logarithmicDepthBuffer: true })
  const opaque = new WebGLRenderTarget(size.x, size.y, { depthTexture: new DepthTexture(size.x, size.y) })
  const gas = new WebGLRenderTarget(size.x, size.y, { type: HalfFloatType, depthBuffer: false })
  const scene = new Scene()
  const registry = new DepthVolumeRegistry()
  const model = Actor.find(168)!
  const node = new DynamicNode(model)
  const body = new Comet(model, registry)
  node.add(body)
  node.renderable = body
  scene.add(node)
  const screen = new Mesh(new PlaneGeometry(2, 2), new MeshBasicMaterial({ color: 0 }))
  screen.visible = false
  scene.add(screen)
  const camera = new PerspectiveCamera(40, size.x / size.y, 0.000001, 1e9)
  const tp = 2474034.220125398
  const orbit = new KeplerianModel(model)
  const normal = orbit.getNormalVector()
  const axis = orbit.getStateByEpoch(tp).position.normalize()
  const across = normal.clone().cross(axis)
  const target = new Vector3()
  const pixels = new Uint16Array(size.x * size.y * 4)
  const disk = new Uint8Array(pixels.length)
  renderer.autoClear = false
  renderer.setClearColor(0, 0)
  function view(epoch: number, direction: Vector3, distance: number, offset = 0, blocked = false) {
    const ctx = { epoch, delta: 0, elapsed: 0, camera }
    node.updateObject(ctx)
    target.copy(node.position).addScaledVector(axis, offset * SpaceScale)
    camera.position.copy(target).addScaledVector(direction, distance * SpaceScale)
    camera.up.copy(Math.abs(direction.dot(across)) > 0.95 ? normal : across)
    camera.lookAt(target)
    camera.updateMatrixWorld()
    screen.visible = blocked
    screen.position.lerpVectors(camera.position, target, 0.2)
    screen.scale.setScalar(0.18 * distance * SpaceScale)
    screen.quaternion.copy(camera.quaternion)
    body.updateObject(ctx)
    scene.updateMatrixWorld()
    body.updateView?.(camera)
    renderer.setRenderTarget(opaque)
    renderer.clear()
    renderer.render(scene, camera)
    renderer.readRenderTargetPixels(opaque, 0, 0, size.x, size.y, disk)
    renderer.setRenderTarget(gas)
    renderer.clear()
    drawDepthVolumes(renderer, gas, camera, registry.volumes().filter(isVisibleInTree), opaque.depthTexture!, size)
    renderer.readRenderTargetPixels(gas, 0, 0, size.x, size.y, pixels)
    if (renderer.getContext().getError()) throw new Error('Comet WebGL error')

    let peak = 0, energy = 0, blue = 0, warm = 0, surface = 0, covered = 0, foreground = 0
    for (let i = 0; i < pixels.length; i += 4) {
      const r = DataUtils.fromHalfFloat(pixels[i])
      const g = DataUtils.fromHalfFloat(pixels[i + 1])
      const b = DataUtils.fromHalfFloat(pixels[i + 2])
      const light = r + g + b
      if (!Number.isFinite(light) || light < 0) throw new Error('Non-finite or negative comet radiance')
      const x = (i / 4) % size.x
      const y = Math.floor(i / 4 / size.x)
      if (x > 145 && y > 75 && b > r * 1.25) blue += b
      if (x > 87 && y < 78 && r > b * 1.1) warm += r
      peak = Math.max(peak, light)
      energy += light
      surface = Math.max(surface, disk[i])
      if (disk[i + 3] > 0) {
        covered++
        foreground += light
      }
    }
    return { peak, energy, blue, warm, surface, covered, foreground }
  }

  try {
    const side = view(tp, normal, 24e6, 9e6)
    const edge = view(tp, across, 24e6, 9e6)
    const hidden = view(tp, normal, 24e6, 9e6, true)
    const within = view(tp, normal, 1500)
    const haze = view(tp, normal, 6000)
    const entering = view(tp, normal, 125000)
    const close = view(tp, normal.clone().sub(axis).normalize(), 25)
    const cold = view(2460252.58954, normal.clone().add(axis).normalize(), 25)
    const again = view(tp, normal, 24e6, 9e6)
    if (!(side.blue > 0.5 && side.warm > 0.5 && edge.energy > 1 && hidden.energy < 1e-4 &&
        within.energy > 1 && haze.energy > 1 && haze.energy < size.x * size.y * 0.15 &&
        entering.energy < size.x * size.y * 0.27 && side.peak > 1.4 &&
        close.surface > 8 && close.surface < 105 && close.energy > 1 && close.peak < 6 && close.covered > 100 &&
        close.foreground / close.covered < 0.35 && cold.energy === 0 && cold.surface > 3 &&
        Math.abs(again.energy - side.energy) < 0.001)) {
      throw new Error(`Comet optics: ${JSON.stringify({ side, edge, hidden, within, haze, entering, close, cold, again })}`)
    }
    return {
      blue: side.blue, warm: side.warm, edge: edge.energy, hidden: hidden.energy,
      head: side.peak, entering: entering.energy / (size.x * size.y), inside: within.peak,
      haze: haze.energy / (size.x * size.y), close: close.peak, nucleus: close.surface
    }
  } finally {
    renderer.setRenderTarget(null)
    disposeSceneTree(scene)
    opaque.dispose()
    gas.dispose()
    renderer.dispose()
    renderer.forceContextLoss()
  }
}
