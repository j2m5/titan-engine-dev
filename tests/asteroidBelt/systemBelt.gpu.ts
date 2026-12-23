import {
  DataTexture, DataUtils, FloatType, HalfFloatType, PerspectiveCamera, RedFormat, Vector2, Vector3,
  WebGLRenderer, WebGLRenderTarget
} from 'three'
import { fromAstronomicalUnits, toThreeJSUnits } from '@/core/helpers/scaling'
import { Actor } from '@/core/models/Actor'
import { disposeSceneTree } from '@/core/lifecycle/disposeSceneTree'
import { DEPTH_VOLUME_LAYER } from '@/core/graphic/passes/DepthVolume'
import { AsteroidBelt } from '@/core/renderables/AsteroidBelt'
import { RingDustVolume } from '@/core/renderables/DetailedRingStreamingSystem/dust/RingDustVolume'

/** Реальные профили обоих поясов. Линейный HDR до ореола звезды и тональной компрессии. */
export function checkSystemBeltDust() {
  const size = 49
  const renderer = new WebGLRenderer({ alpha: true, logarithmicDepthBuffer: true })
  const camera = new PerspectiveCamera(35, 1, 0.01, 1e9)
  camera.layers.set(DEPTH_VOLUME_LAYER)
  const target = new WebGLRenderTarget(size, size, { type: HalfFloatType, depthBuffer: false })
  const pixels = new Uint16Array(size * size * 4)
  const sceneDepth = new Float32Array([1])
  const depth = new DataTexture(sceneDepth, 1, 1, RedFormat, FloatType)
  const results = []
  const failures: string[] = []
  try {
    renderer.setRenderTarget(target)
    renderer.setClearColor(0, 0)
    for (const id of [127, 135]) {
      const belt = new AsteroidBelt(Actor.find(id)!)
      try {
        const volume = belt.getObjectByName('RingDustVolume')
        if (!(volume instanceof RingDustVolume)) throw Error('Missing belt volume')
        const u = volume.dustMaterial.uniforms
        const radius = (u.uDustRingInner.value + u.uDustRingOuter.value) / 2
        const h = u.uDustScaleHeight.value
        const logFar = Math.log2(camera.far + 1)
        volume.bindSceneDepth(depth, new Vector2(size, size), logFar)
        const render = (altitude: number, dir: Vector3, fov: number, limit = camera.far) => {
          camera.position.set(0, h * altitude, radius)
          camera.fov = fov
          camera.updateProjectionMatrix()
          camera.up.set(0, 1, -0.01)
          camera.lookAt(camera.position.clone().add(dir))
          volume.updatePerFrame(camera.position, new Vector3(0, 0, -1))
          sceneDepth[0] = Math.log2(1 + limit) / logFar
          depth.needsUpdate = true
          renderer.render(volume, camera)
          renderer.readRenderTargetPixels(target, 0, 0, size, size, pixels)
          const rgba = Float32Array.from(pixels, DataUtils.fromHalfFloat)
          if (!rgba.every(Number.isFinite) || renderer.getContext().getError()) throw Error('Invalid dust buffer')
          return rgba
        }
        const down = new Vector3(0, -1, 0)
        const peak = (values: Float32Array) => Math.max(...values.filter((_, i) => i % 4 !== 3))
        // В режиме числа шагов зелёный означает половину бюджета, красный — весь.
        // Для отвесного луча длина столбца мала. У горизонта сохраняем полную детализацию.
        const center = 4 * Math.floor(size * size / 2)
        u.uDustDebugMode.value = 4
        const overhead = render(20, down, 2)[center + 1]
        const shallow = render(4, new Vector3(1, -0.05, 0), 2)[center]
        u.uDustDebugMode.value = 0
        if (!(overhead > 0.95 && shallow > 0.95)) failures.push(id + ' adaptive step budget')
        // При слиянии соседних выборок не должно возникать скачка цвета или поглощения.
        const atSlope = (sine: number) => render(4, new Vector3(Math.sqrt(1 - sine * sine), -sine, 0), 0.2)
          .subarray(center, center + 4)
        const a = atSlope(0.1899), b = atSlope(0.1901)
        const jump = Math.max(...a.map((x, i) => Math.abs(x - b[i])))
        if (!(jump < 0.003 && a[3] > 0.01)) failures.push(id + ' sampling seam')
        const forward = peak(render(0, new Vector3(0, 0, -1), 12))
        const back = peak(render(0, new Vector3(0, 0, 1), 12))
        const blocked = peak(render(20, down, 2, h))
        // На узком луче через однородное сечение не должно быть экранной сетки от шага марша.
        const across = () => render(280, down, 24).filter((_, i) => i % 4 === 3)
        const grazing = () => render(4, new Vector3(1, -0.2, 0), 30).filter((_, i) => i % 4 === 3)
        const horizon = () => render(4, new Vector3(1, -0.035, 0), 3).filter((_, i) => i % 4 === 1)
        const bright = horizon()
        const above = grazing()
        const structured = across()
        u.uDustClumpStrength.value = 0
        const haze = horizon()
        // В оптически плотном слое альфа насыщается. Смотрим на свет в прядях, а не на альфу.
        const ratios = bright.map((value, i) => value / Math.max(1e-5, haze[i]))
        let variance = 0
        for (let start = 0; start < ratios.length; start += size) {
          const line = ratios.subarray(start, start + size)
          const lineMean = line.reduce((a, b) => a + b) / size
          variance += line.reduce((s, v) => s + (v - lineMean) ** 2, 0)
        }
        const relief = Math.sqrt(variance / ratios.length)
        if (!(relief > 0.06 && relief < 0.35)) failures.push(id + ' flat grazing light')
        const reference = grazing()
        // В полёте над слоем проверяем модуляцию поперёк взгляда без плавного градиента высоты.
        let variation = 0
        for (let i = 0; i < above.length; ++i) {
          if (i % size < 4 || reference[i] < 0.02 || reference[i - 4] < 0.02) continue
          variation += Math.abs(above[i] / reference[i] - above[i - 4] / reference[i - 4])
        }
        variation /= above.length
        if (!(variation > 0.04)) failures.push(id + ' featureless approach')
        const smooth = across()
        // Взгляд вдоль -Y. В точке +Z ось X касательна к дуге, ось Z идёт поперёк.
        // Убираем профиль с зазорами, чтобы он сам по себе не прошёл за тонкие пряди.
        const contrast = structured.map((v, i) => Math.log((v + 1e-5) / (smooth[i] + 1e-5)))
        let radial = 0, tangent = 0
        for (let i = size; i < contrast.length; i++) {
          if (i % size === 0) continue
          radial += Math.abs(contrast[i] - contrast[i - size])
          tangent += Math.abs(contrast[i] - contrast[i - 1])
        }
        const stretch = radial / tangent
        if (!(stretch > 1.6 && radial > 40)) failures.push(id + ' orbital strands')
        const column = render(20, down, 2).filter((_, i) => i % 4 === 3)
        const mean = column.reduce((a, b) => a + b) / column.length
        const ripple = (Math.max(...column) - Math.min(...column)) / mean
        results.push({ id, overhead, shallow, jump, forward, back, blocked, mean, ripple, stretch, radial, variation, relief })
        if (!(forward > back * 1.5 && forward < 1 && back > 0)) failures.push(id + ' forward scatter')
        if (blocked !== 0) failures.push(id + ' foreground leak')
        if (!(mean > 0.015 && mean < 0.16 && ripple < 0.01)) failures.push(id + ' vertical integration')
      } finally {
        disposeSceneTree(belt)
      }
    }
    if (failures.length) throw Error(failures.join(', ') + ' ' + JSON.stringify(results))
    return results
  } finally {
    depth.dispose()
    target.dispose()
    renderer.dispose()
  }
}

/** Отдельно от пыли и геометрии, чтобы туман и фоновое небо не могли скрыть пропажу слоя. */
export function checkSystemBeltPoints() {
  const size = 320
  const renderer = new WebGLRenderer({ alpha: true, logarithmicDepthBuffer: true })
  const camera = new PerspectiveCamera(50, 1, 0.01, 1e9)
  const target = new WebGLRenderTarget(size, size, { type: HalfFloatType })
  const pixels = new Uint16Array(size * size * 4)
  const results = []
  try {
    renderer.setRenderTarget(target)
    renderer.setClearColor(0, 0)
    for (const id of [127, 135]) {
      const belt = new AsteroidBelt(Actor.find(id)!)
      try {
        const points = belt.getObjectByName('BeltPointLayer')
        if (!points) throw Error('Missing belt samples')
        const r = fromAstronomicalUnits(id === 127 ? 50 : 29.5)
        const h = fromAstronomicalUnits(id === 127 ? 0.05 : 0.03)
        const measure = (height: number, x = 0) => {
          camera.position.set(x, height * h, r)
          camera.lookAt(x + 1, height * h, r)
          camera.updateMatrixWorld(true)
          belt.updateView(camera)
          renderer.render(points, camera)
          renderer.readRenderTargetPixels(target, 0, 0, size, size, pixels)
          let flux = 0
          for (let i = 3; i < pixels.length; i += 4) flux += DataUtils.fromHalfFloat(pixels[i])
          if (!Number.isFinite(flux) || renderer.getContext().getError()) throw Error('Invalid point layer')
          return flux
        }
        const outer = measure(1.2)
        const rim = measure(0.8)
        const core = measure(0)
        const original = pixels.slice()
        // Два участка, между которыми поместится восемь радиусов видимости крупных тел,
        // не должны показывать один рисунок точек при движении вдоль оси X.
        measure(0, toThreeJSUnits(8 * 33435))
        let occupied = 0, repeated = 0
        for (let i = 3; i < pixels.length; i += 4) {
          if (original[i] > 0) {
            occupied++
            if (pixels[i] > 0) repeated++
          }
        }
        const shifted = measure(0, toThreeJSUnits(5000))
        const parallax = pixels.some((channel, i) => original[i] !== channel)
        measure(0)
        const stable = pixels.every((channel, i) => original[i] === channel)
        results.push({ id, outer, rim, core, shifted, parallax, stable, occupied, repeated })
        if (!(outer === 0 && rim > 0 && core > 2 * rim && core < 0.01 * size * size &&
          shifted > 0.5 * core && shifted < 1.5 * core && repeated < 0.3 * occupied && stable && parallax)) {
          throw Error('Lost belt density, parallax or camera stability ' + JSON.stringify(results))
        }
      } finally {
        disposeSceneTree(belt)
      }
    }
    return results
  } finally {
    target.dispose()
    renderer.dispose()
  }
}
