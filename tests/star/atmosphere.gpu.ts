import '@/core/framework/TitanThree'
import {
  DataUtils,
  HalfFloatType,
  Object3D,
  PerspectiveCamera,
  Scene,
  Texture,
  Vector3,
  type Vector4,
  WebGLRenderer
} from 'three'
import { EffectComposer, RenderPass } from 'postprocessing'
import { RenderingObjects } from '@storage/database'
import { SpaceScale } from '@/core/constants'
import { Postprocessing } from '@/core/graphic/Postprocessing'
import { Actor } from '@/core/models/Actor'
import type { AtmosphereConfig } from '@/core/renderables/Atmosphere/AtmosphereConfig'
import { Star } from '@/core/renderables/Star'
import { StarOuterLayer } from '@/core/renderables/utils/StarOuterLayer'
import { AtmosphereRegistry } from '@/core/services/AtmosphereRegistry'
import { DepthVolumeRegistry } from '@/core/services/DepthVolumeRegistry'

/** Реальные слои Тату I в линейном HDR до атмосферного рассеяния и bloom.
 * Отключаем изгиб лучей, чтобы на разных высотах сравнивать одни и те же пиксели. */
export function checkStarAtmosphere() {
  const size = 256
  const scene = new Scene()
  const camera = new PerspectiveCamera(0.64, 1, 1e-6, 1e9)
  const renderer = new WebGLRenderer({ logarithmicDepthBuffer: true })
  renderer.setSize(size, size)
  const registry = new AtmosphereRegistry()
  const post = new Postprocessing(renderer, scene, camera, registry, new DepthVolumeRegistry())
  const composer = new EffectComposer(renderer, { frameBufferType: HalfFloatType })
  composer.autoRenderToScreen = false
  composer.addPass(new RenderPass(scene, camera))
  post.composer = composer
  const model = Actor.find(60)!
  const star = new Star(model)
  const layer = new StarOuterLayer(model, renderer)
  const planet = new Object3D()
  scene.add(star, layer, planet)
  const earth = RenderingObjects.find((row) => row.actorId === 47)!.data as unknown as AtmosphereConfig
  const config = { ...earth, refractivity: 0 }
  const texture = new Texture()
  registry.register({
    actorId: 47,
    name: 'Earth',
    object: planet,
    config,
    ready: true,
    generation: 0,
    lut: { transmittance: texture, scattering: texture, irradiance: texture }
  })
  const radius = model.physicalObject!.getAttribute('radius')! * SpaceScale
  star.position.z = -radius / Math.sin(Math.PI / 720)
  layer.position.copy(star.position)
  const buffer = new Uint16Array(size * size * 4)
  function sample(height: number, elevation = 0, ribbons = false) {
    planet.position
      .set(0, -Math.cos(elevation), Math.sin(elevation))
      .multiplyScalar((config.bottomRadius + height) * SpaceScale)
    star.visible = !ribbons
    layer.updateView(camera)
    layer.visible &&= ribbons
    post.render(0)
    renderer.readRenderTargetPixels(composer.inputBuffer, 0, 0, size, size, buffer)
    if (renderer.getContext().getError()) throw Error('Star atmosphere WebGL error')
    let energy = 0,
      edge = 0,
      center = 0,
      fine = 0,
      count = 0,
      rim = 0
    for (let i = 0; i < size * size; ++i) {
      const green = DataUtils.fromHalfFloat(buffer[4 * i + 1])
      if (!(green >= 0 && green <= 64)) throw Error('Invalid stellar radiance ' + green)
      energy += green
      const r = Math.hypot((i % size) - 127.5, Math.floor(i / size) - 127.5)
      if (r < 58) {
        center += green
        fine += Math.abs(green - DataUtils.fromHalfFloat(buffer[4 * i - 3]))
        count++
      } else if (r > 86 && r < 94) {
        edge += green
        rim++
      }
    }
    return { energy, mean: center / count, fine: fine / Math.max(center, 1e-6), edge: edge / rim }
  }
  try {
    const space = sample(1000)
    const surface = sample(0.1)
    const high = sample(40)
    const lowSun = sample(20)
    const zenith = sample(20, Math.PI / 2)
    const loops = [1000, 0.1, 1000].map((h) => sample(h, 0, true).energy)
    // Помещаем крупнейшее пятно в центр и меняем только угол поля зрения.
    const spots: Vector4[] = star.material.uniforms.uStarSpots.value
    const pole = spots.reduce((a, b) => (a.w > b.w ? a : b))
    star.quaternion.setFromUnitVectors(new Vector3(pole.x, pole.y, pole.z), new Vector3(0, 0, 1))
    camera.fov = 0.06
    camera.updateProjectionMatrix()
    const spot = [1000, 0.1, 1000].map((h) => sample(h))
    const result = { space, surface, high, lowSun, zenith, loops, spot }
    const fail = (why: string) => {
      throw Error(why + ' ' + JSON.stringify(result))
    }
    if (!(space.fine > 0.04 && surface.fine < 0.008 && high.fine > 0.7 * space.fine)) fail('Atmospheric granulation')
    if (
      !(
        surface.edge > 0.4 * surface.mean &&
        surface.edge < 0.85 * surface.mean &&
        Math.abs(surface.energy / space.energy - 1) < 0.05
      )
    )
      fail('Limb or mean stellar radiance')
    if (!(lowSun.fine < zenith.fine * 0.5 && zenith.fine < space.fine)) fail('Missing dependence on viewing elevation')
    if (!(loops[0] > 0 && loops[1] < loops[0] * 0.001 && loops[0] === loops[2]))
      fail('Prominences in dense air or stale state in space')
    if (
      !(
        spot[0].mean < spot[0].edge * 0.85 &&
        Math.abs(spot[1].mean / spot[1].edge - 1) < 0.02 &&
        spot[0].mean === spot[2].mean
      )
    )
      fail('Spots under magnification')
    return result
  } finally {
    for (const body of [star, layer]) {
      body.geometry.dispose()
      body.material.dispose()
    }
    texture.dispose()
    post.dispose()
    renderer.dispose()
  }
}
