import '@/core/framework/TitanThree'
import {
  Color,
  CubeTexture,
  Data3DTexture,
  DataTexture,
  Matrix3,
  Mesh,
  MeshBasicMaterial,
  NearestFilter,
  NormalBlending,
  Object3D,
  PerspectiveCamera,
  PlaneGeometry,
  Scene,
  ShaderMaterial,
  Texture,
  Uniform,
  Vector3,
  WebGLRenderer
} from 'three'
import { EffectComposer, EffectPass, RenderPass } from 'postprocessing'
import { RenderingObjects } from '@storage/database'
import { SpaceScale } from '@/core/constants'
import { Postprocessing } from '@/core/graphic/Postprocessing'
import { AtmosphereEffect } from '@/core/graphic/effects/atmosphere/AtmosphereEffect'
import { bendDirection, observerRefraction } from '@/core/graphic/effects/atmosphere/observerRefraction'
import { Actor } from '@/core/models/Actor'
import type { AtmosphereConfig } from '@/core/renderables/Atmosphere/AtmosphereConfig'
import { Planet } from '@/core/renderables/Planet'
import { Star } from '@/core/renderables/Star'
import { FakeStar } from '@/core/renderables/utils/FakeStar'
import { FakePlanet } from '@/core/renderables/utils/FakePlanet'
import { GiantStar } from '@/core/renderables/GiantStar/GiantStar'
import { BlackHole } from '@/core/renderables/BlackHole/BlackHole'
import { BlackHoleImpostor } from '@/core/renderables/BlackHole/BlackHoleImpostor'
import type { ResourceObserver } from '@/core/services/ResourceObserver'
import { SkyboxBackground } from '@/core/renderables/SkyboxBackground'
import { AtmosphereRegistry } from '@/core/services/AtmosphereRegistry'
import { DepthVolumeRegistry } from '@/core/services/DepthVolumeRegistry'

/** Реальные диски до рассеяния и bloom. Альфа измеряет силуэт независимо от экспозиции. */
export function checkObserverRefraction() {
  const size = 320
  const camera = new PerspectiveCamera(2, 1, 1e-6, 1e9)
  const renderer = new WebGLRenderer({ alpha: true, logarithmicDepthBuffer: true })
  renderer.setSize(size, size)
  renderer.setClearColor(0, 0)
  const scene = new Scene()
  const registry = new AtmosphereRegistry()
  const post = new Postprocessing(renderer, scene, camera, registry, new DepthVolumeRegistry())
  const composer = new EffectComposer(renderer)
  composer.autoRenderToScreen = false
  composer.addPass(new RenderPass(scene, camera))
  post.composer = composer
  const earth = RenderingObjects.find((row) => row.actorId === 47)!.data as unknown as AtmosphereConfig
  const center = new Object3D()
  scene.add(center)
  const sun = new Star(Actor.find(60)!)
  const moon = new Planet(Actor.find(19)!)
  const point = new FakeStar(Actor.find(61)!, renderer)
  const giant = new GiantStar(Actor.find(117)!)
  const sprite = new FakePlanet(Actor.find(19)!, renderer.domElement)
  sprite.material.blending = NormalBlending
  const objects = [sun, moon, point, giant, sprite]
  scene.add(...objects)
  const ground = new Mesh(new PlaneGeometry(1, 1), new MeshBasicMaterial({ colorWrite: false }))
  // Верхний край ровно на горизонте. Пишем только глубину.
  ground.renderOrder = -1
  ground.position.set(0, -0.5, -1)
  scene.add(ground)
  const config = { ...earth, horizonShimmer: 0 }
  const placeholder = new Texture()
  registry.register({
    actorId: 47,
    name: 'Earth',
    object: center,
    config,
    ready: true,
    generation: 0,
    lut: { transmittance: placeholder, scattering: placeholder, irradiance: placeholder }
  })
  const raw = new Uint8Array(4 * size * size)
  function measure(body: (typeof objects)[number], altitude: number, ridge = false, elevation = 0, delta = 0) {
    for (const candidate of objects) candidate.visible = body === candidate
    ground.visible = ridge
    center.position.y = -(registry.get(47)!.config.bottomRadius + altitude) * SpaceScale
    const radius = body.model.physicalObject!.getAttribute('radius')! * SpaceScale
    const angle = (elevation * Math.PI) / 180
    body.position.set(0, Math.sin(angle), -Math.cos(angle)).multiplyScalar(radius / Math.sin(Math.PI / 720))
    if (body === point) point.updateView(camera)
    if (body === sprite) sprite.updateView(camera)
    return silhouette(delta)
  }
  function silhouette(delta = 0) {
    post.render(delta)
    renderer.readRenderTargetPixels(composer.inputBuffer, 0, 0, size, size, raw)
    let top = -1,
      bottom = size,
      left = size,
      right = -1
    for (let y = 0; y < size; y++)
      for (let x = 0; x < size; x++) {
        if (raw[4 * (y * size + x) + 3] < 128) continue
        top = Math.max(y, top)
        bottom = Math.min(y, bottom)
        left = Math.min(x, left)
        right = Math.max(x, right)
      }
    if (top < 0 || renderer.getContext().getError()) throw Error('Empty disc or WebGL error')
    return {
      x: (right + left + 1 - size) / 2,
      y: (top + bottom + 1 - size) / 2,
      width: right - left + 1,
      height: top - bottom + 1,
      bottom
    }
  }
  try {
    const space = measure(sun, 1000)
    const air = measure(sun, 0)
    const satellite = measure(moon, 0)
    const protectedRidge = measure(sun, 0, true)
    const restored = measure(sun, 1000)
    const metrics = { space, air, satellite, protectedRidge, restored }
    // Земля. Геометрическая высота центра 0°, видимая около +0.48°.
    for (const disc of [air, satellite]) {
      if (
        disc.y < 70 ||
        disc.y > 84 ||
        Math.abs(disc.x) > 1 ||
        Math.abs(disc.width - 80) > 2 ||
        disc.height < 63 ||
        disc.height > 71
      )
        throw Error('Atmospheric disc projection ' + JSON.stringify(metrics))
    }
    if (
      Math.abs(space.y) > 1 ||
      Math.abs(space.height - 80) > 2 ||
      restored.height !== space.height ||
      restored.y !== space.y ||
      protectedRidge.bottom !== air.bottom
    )
      throw Error('Depth or stale frame ' + JSON.stringify(metrics))
    const sunset = measure(sun, 0, true, -0.56)
    if (sunset.bottom !== size / 2 || sunset.height < 30 || sunset.height > 37)
      throw Error('Local ridge should hide the lower half ' + JSON.stringify(sunset))
    config.horizonShimmer = 0.02
    const shimmer = Array.from({ length: 10 }, () => measure(sun, 0, false, 0, 0.2).y)
    const span = Math.max(...shimmer) - Math.min(...shimmer)
    if (span < 0.5 || span > 4 || measure(sun, 0).y !== shimmer.at(-1))
      throw Error('Missing, excessive or unstable shimmer ' + JSON.stringify(shimmer))
    config.horizonShimmer = 0
    // Проверяем направление подъёма при крене и переход диска в импостор.
    camera.rotateZ(Math.PI / 2)
    const rolled = measure(sun, 0)
    const distant = measure(point, 0)
    if (Math.abs(rolled.x - air.y) > 1 || Math.abs(rolled.y) > 1 || Math.abs(distant.x - air.y) > 2)
      throw Error('Camera roll or point projection ' + JSON.stringify({ rolled, distant, air }))
    camera.rotation.set(0, 0, 0)
    const supergiant = measure(giant, 0)
    const planetPoint = measure(sprite, 0)
    const sky = skyEdge()
    const lens = lensCenters()
    if ([supergiant.y, planetPoint.y, sky, ...lens].some((y) => Math.abs(y - air.y) > 2))
      throw Error('Displaced sky layers ' + JSON.stringify({ supergiant, planetPoint, sky, lens, air }))
    // При большом увеличении весь геометрический диск уже ниже кадра.
    // Поднятый рефракцией диск всё ещё перекрывает поле зрения.
    camera.rotation.x = (0.48 * Math.PI) / 180
    camera.fov = 0.18
    camera.updateProjectionMatrix()
    const zoom = measure(sun, 0)
    if (zoom.width !== size || zoom.height !== size || !sun.frustumCulled)
      throw Error('Culling at high magnification ' + JSON.stringify(zoom))
    const profiles = compareProfiles()
    const { shell, horizon } = remoteLimb()
    if (Math.abs(shell - (air.y + air.height / 2)) > 2)
      throw Error('Remote atmosphere detached from its disc ' + JSON.stringify({ shell, air }))
    return {
      ...metrics,
      sunset,
      shimmer,
      rolled,
      distant,
      supergiant,
      planetPoint,
      sky,
      lens,
      zoom,
      profiles,
      shell,
      horizon
    }
  } finally {
    for (const mesh of [...objects, ground]) {
      mesh.material.dispose()
      mesh.geometry.dispose()
    }
    placeholder.dispose()
    post.dispose()
    renderer.dispose()
  }

  // Сопоставляем положение метки и реальное изображение для всего каталога.
  function compareProfiles() {
    camera.rotation.set(0, 0, 0)
    camera.fov = 4
    camera.updateProjectionMatrix()
    const focal = (camera.projectionMatrix.elements[5] * size) / 2
    const local = registry.get(47)!
    const errors: number[] = []
    try {
      for (const { actorId, data } of RenderingObjects) {
        if (!data || !('rayleighDensity' in data)) continue
        local.config = { ...(data as unknown as AtmosphereConfig), horizonShimmer: 0 }
        const view = observerRefraction(local.config, new Vector3(0, -local.config.bottomRadius, 0))!
        const ray = bendDirection(new Vector3(0, 0, -1), view, true)
        const expected = (-ray.y / ray.z) * focal
        const disc = measure(sun, 0)
        const error = Math.abs(expected - disc.y)
        if (!(error <= 1) || disc.height > disc.width + 1)
          throw Error('Profile projection ' + JSON.stringify({ actorId, expected, disc }))
        errors.push(error)
      }
      return { count: errors.length, maxErrorPx: Math.max(...errors) }
    } finally {
      local.config = config
      center.position.y = -earth.bottomRadius * SpaceScale
    }
  }

  // В системе Sgr A* есть атмосферный гигант. Проверяем и границу
  // трассировки, и тень дальнего LOD на той же угловой шкале.
  function lensCenters(): number[] {
    const actor = Actor.find(43)!
    const hole = new BlackHole(actor, { sceneBackground: null } as ResourceObserver)
    const proxy = new BlackHoleImpostor(actor, hole.parameters, renderer)
    const mask = camera.layers.mask
    camera.layers.enableAll()
    scene.add(hole, proxy)
    try {
      hole.position.z = -hole.parameters.simulationRadiusUnits / Math.sin(Math.PI / 720)
      proxy.visible = false
      const sphere = silhouette()
      hole.visible = false
      proxy.visible = true
      for (const child of proxy.children) child.visible = child.name.endsWith('Shadow')
      proxy.position.z = -hole.parameters.shadowRadiusUnits / Math.sin(Math.PI / 720)
      return [sphere.y, silhouette().y]
    } finally {
      camera.layers.mask = mask
      scene.remove(hole, proxy)
      hole.geometry.dispose()
      hole.material.dispose()
      for (const child of proxy.children)
        if (child instanceof Mesh) {
          child.geometry.dispose()
          child.material.dispose()
        }
    }
  }

  // Дальний слой с тем же угловым диаметром, что у диска. Одноцветные LUT
  // изолируют пересечение оболочки, у местной атмосферы пропускание 100%.
  function remoteLimb() {
    camera.rotation.set(0, 0, 0)
    camera.fov = 2
    camera.updateProjectionMatrix()
    for (const body of objects) body.visible = false
    const distant = new Object3D()
    distant.position.z = (-earth.topRadius * SpaceScale) / Math.sin(Math.PI / 720)
    scene.add(distant)
    const white = new DataTexture(new Uint8Array([255, 255, 255, 255]), 1, 1)
    const clear = new Data3DTexture(new Uint8Array(4), 1, 1, 1)
    const red = new Data3DTexture(new Uint8Array([255, 0, 0, 0]), 1, 1, 1)
    for (const map of [white, clear, red]) map.needsUpdate = true
    registry.get(47)!.lut = { transmittance: white, scattering: clear, irradiance: white }
    registry.register({
      actorId: 48,
      name: 'Remote',
      object: distant,
      config: { ...earth, bottomRadius: 3000, exposure: 5 },
      ready: true,
      generation: 0,
      lut: { transmittance: white, scattering: red, irradiance: white }
    })
    composer.addPass(new EffectPass(camera, new AtmosphereEffect(camera, registry)))
    try {
      checkTangent()
      const horizon = checkHorizonOcclusion()
      post.render(0)
      renderer.readRenderTargetPixels(composer.outputBuffer, size / 2, 0, 1, size, raw)
      for (let y = size - 1; y >= 0; y--) if (raw[4 * y] > 4) return { shell: y + 1 - size / 2, horizon }
      throw Error('Atmospheric limb missing')
    } finally {
      white.dispose()
      clear.dispose()
      red.dispose()
    }
  }

  // Яркое небо за тёмным гребнем и за морем, которое не пишет глубину.
  // Однотонные LUT отделяют ошибку перекрытия от цвета реального заката.
  function checkHorizonOcclusion() {
    const local = registry.get(47)!
    const remote = registry.get(48)!
    const initialLut = local.lut
    const extinction = new DataTexture(new Uint8Array([32, 32, 32, 255]), 1, 1)
    extinction.needsUpdate = true
    const aa = new EffectComposer(renderer, { multisampling: 4 })
    aa.autoRenderToScreen = false
    aa.addPass(new RenderPass(scene, camera))
    aa.addPass(new EffectPass(camera, new AtmosphereEffect(camera, registry)))
    const ridge = new Mesh(new PlaneGeometry(1, 1), new MeshBasicMaterial({ color: 0 }))
    ridge.rotation.z = 0.09
    ridge.position.set(0, -0.5, 0).applyQuaternion(ridge.quaternion)
    ridge.position.z = -12 * SpaceScale
    // Вода не пишет глубину. Меняем наклон блика, сохраняя значение
    // в центре контрольного пикселя ниже горизонта.
    const slope = new Uniform(0)
    const sea = new Mesh(
      new PlaneGeometry(2, 2),
      new ShaderMaterial({
        depthWrite: false,
        depthTest: false,
        uniforms: { slope },
        vertexShader: 'void main() { gl_Position = vec4(position.xy, 0.0, 1.0); }',
        fragmentShader: `
          uniform float slope;
          void main() {
            gl_FragColor = vec4(vec3(0.5 + slope * (gl_FragCoord.y - 100.5)), 1.0);
          }
        `
      })
    )
    sea.frustumCulled = false
    const read = () => {
      post.render(0)
      renderer.readRenderTargetPixels(aa.outputBuffer, 0, 0, size, size, raw)
    }
    const pixel = (x: number, y: number) => raw[(y * size + x) * 4]
    const mid = size / 2
    try {
      post.composer = aa
      remote.ready = false
      scene.add(ridge)
      scene.background = new Color(1, 1, 1)
      center.position.y = -(earth.bottomRadius + 8) * SpaceScale
      local.lut = { ...initialLut, transmittance: extinction }
      read()
      const sky = pixel(mid, mid + 24)
      let brightest = 0
      for (let x = mid - 100; x < mid + 100; x++)
        for (let y = mid - 12; y <= mid + 12; y++) brightest = Math.max(brightest, pixel(x, y))

      ridge.visible = false
      center.position.y = -(earth.bottomRadius + 0.035) * SpaceScale
      scene.add(sea)
      read()
      const smooth = pixel(mid, 100)
      slope.value = 0.008
      read()
      const ripple = pixel(mid, 100)
      sea.visible = false
      if (!smooth || Math.abs(smooth - ripple) > 2)
        throw Error('Ocean highlights mistaken for sky ' + JSON.stringify({ smooth, ripple }))

      // Нижняя дуга дальней атмосферы пересекает горизонт на высоте 35 м.
      remote.ready = true
      local.lut = initialLut
      local.config = { ...config, refractivity: 0 }
      scene.background = new Color(0, 0, 0)
      read()
      const above = pixel(mid, mid - 26)
      const below = pixel(mid, mid - 35)
      const levels = { sky, brightest, above, below, smooth, ripple }
      if (!sky || brightest > sky + 4 || above < 10 || below > 2)
        throw Error('Horizon leakage ' + JSON.stringify(levels))
      return levels
    } finally {
      post.composer = composer
      aa.dispose()
      scene.remove(ridge, sea)
      sea.geometry.dispose()
      sea.material.dispose()
      ridge.material.dispose()
      ridge.geometry.dispose()
      scene.background = null
      extinction.dispose()
      local.lut = initialLut
      local.config = config
      remote.ready = true
      center.position.y = -earth.bottomRadius * SpaceScale
    }
  }

  // Вода не пишет глубину. На касательной к уровню моря выбор между
  // небом и отрезком до воды не должен обнулять пропускание отдельных точек.
  function checkTangent() {
    const remote = registry.get(48)!
    remote.ready = false
    scene.background = new Color(1, 1, 1)
    const height = 0.035
    const dip = Math.acos(earth.bottomRadius / (earth.bottomRadius + height))
    camera.fov = 0.14
    camera.updateProjectionMatrix()
    let holes = 0
    for (let j = 0; j < 12; j++) {
      const up = new Vector3(0.54, 0.41, -0.75).normalize().applyAxisAngle(new Vector3(0, 1, 0), j * 0.4)
      const tangent = new Vector3(0, 0, -1).projectOnPlane(up).normalize()
      center.position.copy(up).multiplyScalar(-(earth.bottomRadius + height) * SpaceScale)
      camera.up.copy(up)
      camera.lookAt(tangent.addScaledVector(up, -Math.tan(dip)))
      post.render(0)
      renderer.readRenderTargetPixels(composer.outputBuffer, 0, size / 2 - 20, size, 40, raw)
      for (let i = 0; i < size * 40 * 4; i += 4) if (raw[i] < 110) holes++
    }
    if (holes) throw Error('Black pixels at the sea horizon: ' + holes)
    remote.ready = true
    scene.background = null
    center.position.set(0, -earth.bottomRadius * SpaceScale, 0)
    camera.up.set(0, 1, 0)
    camera.rotation.set(0, 0, 0)
    camera.fov = 2
    camera.updateProjectionMatrix()
  }

  // Половины кубмапы разделены на высоте 0°. Граница должна пройти через
  // середину преломлённого светила даже при ином способе отрисовки фона.
  function skyEdge(): number {
    const data = new Uint8Array(512 * 512 * 4)
    data.fill(255, data.length / 2)
    const face = new DataTexture(data, 512, 512)
    const cube = new CubeTexture(Array(6).fill(face))
    cube.minFilter = cube.magFilter = NearestFilter
    cube.generateMipmaps = false
    cube.needsUpdate = true
    const sky = new SkyboxBackground(cube)
    const material = sky.material as import('three').RawShaderMaterial
    Object.assign(material.uniforms, {
      uSkyAtmosphereVisibility: new Uniform(1),
      uGaiaGalaxy: new Uniform(cube),
      uGaiaMinLod: new Uniform(7),
      uGaiaExposure: new Uniform(15000),
      uGaiaStarGain: new Uniform(0),
      uGaiaOrientation: new Uniform(new Matrix3())
    })
    for (const body of objects) body.visible = false
    scene.add(sky)
    try {
      post.render(0)
      renderer.readRenderTargetPixels(composer.inputBuffer, size / 2, 0, 1, size, raw)
      for (let y = 1; y < size; y++) {
        if (Math.abs(raw[4 * y] - raw[4 * y - 4]) > 8) return y - size / 2
      }
      throw Error('Sky equator missing')
    } finally {
      scene.remove(sky)
      sky.geometry.dispose()
      material.dispose()
      cube.dispose()
      face.dispose()
    }
  }
}
