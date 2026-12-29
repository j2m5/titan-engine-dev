import {
  DataUtils, DepthTexture, HalfFloatType, Mesh, MeshBasicMaterial, PerspectiveCamera, PlaneGeometry, Scene,
  SphereGeometry, Vector2, WebGLRenderer, WebGLRenderTarget
} from 'three'
import '@/core/framework/TitanThree'
import { AU, SpaceScale } from '@/core/constants'
import { drawDepthVolumes } from '@/core/graphic/passes/DepthVolumePass'
import { disposeSceneTree } from '@/core/lifecycle/disposeSceneTree'
import { Actor } from '@/core/models/Actor'
import { RenderableFactory } from '@/core/renderables/RenderableFactory'
import { DynamicNode } from '@/core/renderables/utils/DynamicNode'
import { AtmosphereRegistry } from '@/core/services/AtmosphereRegistry'
import { DepthVolumeRegistry } from '@/core/services/DepthVolumeRegistry'
import type { ResourceObserver } from '@/core/services/ResourceObserver'

/** Реальные профили и EclipseSystem, отдельно считываем только вклад газа до тонмаппинга. */
export function checkGalileanExospheres(): Record<string, number> {
  const size = new Vector2(192, 192)
  const renderer = new WebGLRenderer({ logarithmicDepthBuffer: true })
  const camera = new PerspectiveCamera(45, 1, 0.000001, 1e9)
  const opaque = new WebGLRenderTarget(size.x, size.y, { depthTexture: new DepthTexture(size.x, size.y) })
  const gas = new WebGLRenderTarget(size.x, size.y, { type: HalfFloatType, depthBuffer: false })
  const scene = new Scene()
  const disk = new Mesh(new SphereGeometry(1, 128, 64), new MeshBasicMaterial())
  const screen = new Mesh(new PlaneGeometry(1, 1), new MeshBasicMaterial())
  scene.add(disk, screen)
  const pixels = new Uint16Array(size.x * size.y * 4)
  const registry = new DepthVolumeRegistry()
  const factory = new RenderableFactory(renderer, {} as ResourceObserver, new AtmosphereRegistry(), registry)
  const jupiter = new DynamicNode(Actor.find(10)!)
  factory.eclipses.register(jupiter)
  renderer.autoClear = false
  renderer.setClearColor(0, 0)

  function view(radius: number, eclipse: boolean, range = 3.3, blocked = false) {
    camera.position.copy(disk.position)
    camera.position.z += range * radius
    camera.updateMatrixWorld()
    screen.visible = blocked
    screen.scale.setScalar(radius)
    screen.position.lerpVectors(camera.position, disk.position, 0.2)
    jupiter.position.copy(disk.position)
    jupiter.position.x += eclipse ? 0 : 200000 * SpaceScale
    jupiter.position.z += 800000 * SpaceScale
    factory.eclipses.update()
    renderer.setRenderTarget(opaque)
    renderer.clear()
    renderer.render(scene, camera)
    renderer.setRenderTarget(gas)
    renderer.clear()
    drawDepthVolumes(renderer, gas, camera, registry.volumes(), opaque.depthTexture!, size)
    renderer.readRenderTargetPixels(gas, 0, 0, size.x, size.y, pixels)
    if (renderer.getContext().getError()) throw new Error('Exosphere WebGL error')

    let red = 0, blue = 0, peak = 0, equator = 0, oval = 0
    for (let i = 0; i < pixels.length; i += 4) {
      const r = DataUtils.fromHalfFloat(pixels[i])
      const g = DataUtils.fromHalfFloat(pixels[i + 1])
      const b = DataUtils.fromHalfFloat(pixels[i + 2])
      if (!(Number.isFinite(r + g + b) && Math.min(r, g, b) >= 0)) throw new Error('Invalid radiance')
      red += r
      blue += b
      peak = Math.max(peak, r + g + b)
      const y = Math.abs(Math.floor(i / 4 / size.x) + 0.5 - size.y / 2)
      if (y < 10) equator = Math.max(equator, r)
      if (y > 34 && y < 68) oval = Math.max(oval, r)
    }
    return { red, blue, peak, equator, oval }
  }

  function measure(id: number) {
    const moon = Actor.find(id)!
    const node = factory.make(moon)
    const radius = moon.physicalObject!.getAttribute('radius')! * SpaceScale
    node.position.z = -5 * AU * SpaceScale
    node.updateMatrixWorld()
    disk.position.copy(node.position)
    disk.scale.setScalar(radius)
    try {
      const day = view(radius, false)
      const shadow = view(radius, true)
      const hidden = view(radius, true, 3.3, true)
      const inside = view(radius, true, 1.01)
      if (!(shadow.red > day.red * 4 && shadow.peak > 0.003 && shadow.peak < 0.25 &&
          hidden.peak === 0 && inside.peak > 0 && inside.peak < shadow.peak)) {
        throw new Error(`Exosphere ${id}: ${JSON.stringify({ day, shadow, hidden, inside })}`)
      }
      return shadow
    } finally {
      disposeSceneTree(node)
    }
  }

  try {
    const io = measure(20), europa = measure(21), ganymede = measure(22), callisto = measure(23)
    if (!(io.blue > io.red * 0.18 && europa.red > 4 * europa.blue && callisto.red < europa.red &&
        ganymede.oval > ganymede.equator * 3 && callisto.peak < ganymede.peak)) {
      throw new Error(`Auroras: ${JSON.stringify({ io, europa, ganymede, callisto })}`)
    }
    return { io: io.peak, europa: europa.peak, ganymede: ganymede.peak, callisto: callisto.peak }
  } finally {
    renderer.setRenderTarget(null)
    disposeSceneTree(scene)
    opaque.dispose()
    gas.dispose()
    renderer.dispose()
    renderer.forceContextLoss()
  }
}
