import { DataUtils, HalfFloatType, PerspectiveCamera, Scene, WebGLRenderer, WebGLRenderTarget } from 'three'
import { J2000 } from '@/core/constants'
import { Scenarios } from '@/config/scenarios'
import { BROWN_DWARF_IMPOSTOR_PIXELS } from '@/core/helpers/apparentSize'
import { resolveLightSource } from '@/core/helpers/lightSource'
import { DynamicNode } from '@/core/renderables/utils/DynamicNode'
import { fromAstronomicalUnits, toThreeJSUnits } from '@/core/helpers/scaling'
import { Actor } from '@/core/models/Actor'
import { BrownDwarf } from '@/core/renderables/BrownDwarf/BrownDwarf'
import { BrownDwarfImpostor } from '@/core/renderables/BrownDwarf/BrownDwarfImpostor'

/** У сглаженного диска должны сохраняться и площадь, и поток света до тонмаппинга. */
export function checkBrownDwarfPhotometry() {
  const renderer = new WebGLRenderer({ logarithmicDepthBuffer: true })
  const size = 256
  const diameter = BROWN_DWARF_IMPOSTOR_PIXELS
  const samples = Math.min(8, renderer.capabilities.maxSamples)
  const target = new WebGLRenderTarget(size, size, { type: HalfFloatType, samples })
  const camera = new PerspectiveCamera(50, 1, 1e-6, 1e9)
  const scene = new Scene()
  const pixels = new Uint16Array(size * size * 4)
  renderer.setSize(size, size)
  renderer.setClearColor(0, 0)

  function measure(allowDark = false) {
    renderer.setRenderTarget(target)
    renderer.render(scene, camera)
    renderer.setRenderTarget(null)
    renderer.readRenderTargetPixels(target, 0, 0, size, size, pixels)
    let coverage = 0, luminance = 0
    for (let i = 0; i < pixels.length; i += 4) {
      const r = DataUtils.fromHalfFloat(pixels[i])
      const g = DataUtils.fromHalfFloat(pixels[i + 1])
      const b = DataUtils.fromHalfFloat(pixels[i + 2])
      const a = DataUtils.fromHalfFloat(pixels[i + 3])
      if (!Number.isFinite(r + g + b + a) || Math.min(r, g, b, a) < 0) throw new Error('Invalid brown dwarf HDR')
      coverage += a
      luminance += 0.2126 * r + 0.7152 * g + 0.0722 * b
    }
    if (!coverage || (!allowDark && !luminance) || renderer.getContext().getError()) throw new Error('Invalid brown dwarf draw')
    return { coverage, luminance }
  }

  const results = []
  const scaleErrors: number[] = []
  const longitudeContrasts: number[] = []
  const nightFractions: number[] = []
  try {
    for (const id of [102, 103, 163, 165]) {
      const actor = Actor.find(id)!
      const radius = toThreeJSUnits(actor.physicalObject!.getAttribute('radius', 0))
      const scenario = Scenarios.find(s => s.rootId === actor.getAttribute('parentId'))!
      const body = new BrownDwarf(actor)
      const source = resolveLightSource(actor)
      const star = source && new DynamicNode(source)
      if (star) {
        const axis = actor.orbit!.getAttribute('semiMajorAxis', 0) + star.model.orbit!.getAttribute('semiMajorAxis', 0)
        star.position.set(-0.8, 0.34, 0.58).setLength(fromAstronomicalUnits(axis))
        scene.add(star)
        body.setIlluminator(star, scenario.reflectedLightExposure!)
      }
      const impostor = new BrownDwarfImpostor(body, renderer)
      scene.add(body, impostor)
      camera.position.z = radius * size / (diameter * Math.tan(camera.fov * Math.PI / 360))
      const ctx = { camera, elapsed: 90, delta: 0, epoch: J2000 }
      body.updateObject(ctx)
      try {
        // Звезда освещает только обращённое к ней полушарие.
        // Ночь по-прежнему перекрывает фон, даже если HDR-буфер округляет излучение до нуля.
        if (star) {
          const distance = camera.position.z
          for (const far of [false, true]) {
            body.visible = !far
            impostor.visible = far
            camera.zoom = far ? 1 : 16
            camera.updateProjectionMatrix()
            const phase = (side: number) => {
              camera.position.copy(star.position).setLength(distance * side)
              camera.lookAt(0, 0, 0)
              impostor.updateView(camera)
              return measure(side < 0)
            }
            const day = phase(1)
            const night = phase(-1)
            const fraction = night.luminance / day.luminance
            if (fraction > 0.001 || Math.abs(night.coverage / day.coverage - 1) > 0.02) {
              throw new Error(`Invalid night hemisphere for ${id}, far=${far}: ${fraction}`)
            }
            nightFractions.push(fraction)
          }
          body.visible = true
          camera.position.set(0, 0, distance)
          camera.lookAt(0, 0, 0)
        }
        // Меняем только проекцию, чтобы сравнить ту же полусферу без изменения перспективы.
        // Усреднение оптической толщи до exp(-tau) поглощало почти половину света.
        impostor.visible = false
        const brightness = []
        for (const zoom of [1, 2, 3, 5, 8]) {
          camera.zoom = zoom
          camera.updateProjectionMatrix()
          const disk = measure()
          brightness.push(disk.luminance / disk.coverage)
        }
        camera.zoom = 16
        camera.updateProjectionMatrix()
        const large = measure()
        // Сравниваем симметричные участки на одной широте. Потемнение
        // к краю одинаково, вклад в контраст даёт только погода.
        let difference = 0, sum = 0
        const half = size / 2
        const extent = Math.floor(diameter * camera.zoom * 0.3)
        for (let y = half - extent; y < half + extent; y++) {
          for (let dx = 0; dx < extent; dx++) {
            const left = DataUtils.fromHalfFloat(pixels[4 * (y * size + half - dx - 1)])
            const right = DataUtils.fromHalfFloat(pixels[4 * (y * size + half + dx)])
            difference += Math.abs(left - right)
            sum += left + right
          }
        }
        longitudeContrasts.push(difference / sum)
        camera.zoom = 1
        camera.updateProjectionMatrix()
        for (const value of brightness) scaleErrors.push(Math.abs(value / (large.luminance / large.coverage) - 1))

        // В том числе эпохи, когда тёмная область занимает большую часть диска.
        // Среднее по всем долготам в таких ракурсах заметно завышает яркость.
        for (const days of [0.25, 0.625, 1, 2.25, 3.75, 4.125]) {
          body.updateObject({ ...ctx, epoch: J2000 + days })
          camera.zoom = 16
          camera.updateProjectionMatrix()
          const resolved = measure()
          camera.zoom = 1
          camera.updateProjectionMatrix()
          const small = measure()
          scaleErrors.push(Math.abs((small.luminance / small.coverage) / (resolved.luminance / resolved.coverage) - 1))
        }
        body.updateObject(ctx)

        // Субпиксельный сдвиг меняет покрытие кромки, наклон оси меняет число видимых поясов.
        for (const [x, y] of [[0, 0], [0.25, 0.25], [0.5, 0.5], [0, 0.5], [0.125, 0.75]]) {
          body.position.set(x, y, 0).multiplyScalar(2 * radius / diameter)
          impostor.position.copy(body.position)
          impostor.updateView(camera)
          for (const [tilt, angle] of [[0, 0], [0.33, 1.3], [1.2, 2]]) {
            body.rotation.set(tilt, angle, 0)
            body.visible = true
            impostor.visible = false
            const near = measure()
            body.visible = false
            impostor.visible = true
            const far = measure()
            results.push({
              id, x, y, tilt,
              coverageError: Math.abs(far.coverage / near.coverage - 1),
              luminanceError: Math.abs(far.luminance / near.luminance - 1)
            })
          }
        }
      } finally {
        star?.removeFromParent()
        scene.remove(body, impostor)
        body.dispose()
        impostor.geometry.dispose()
        impostor.material.dispose()
      }
    }
    const maxCoverageError = Math.max(...results.map(row => row.coverageError))
    const maxLuminanceError = Math.max(...results.map(row => row.luminanceError))
    const maxScaleError = Math.max(...scaleErrors)
    if (maxCoverageError > 0.05 || maxLuminanceError > 0.08 || maxScaleError > 0.25) {
      const message = `Brown dwarf LOD error: area ${maxCoverageError}, light ${maxLuminanceError}, scale ${maxScaleError}`
      throw Object.assign(new Error(message), { results, scaleErrors })
    }
    if (longitudeContrasts.some(c => !(c > 0.2))) {
      throw new Error(`Brown dwarf belts are uniform in longitude: ${longitudeContrasts}`)
    }
    return { samples, cases: results.length, maxCoverageError, maxLuminanceError, maxScaleError, longitudeContrasts, nightFractions }
  } finally {
    renderer.setRenderTarget(null)
    target.dispose()
    renderer.dispose()
    renderer.forceContextLoss()
  }
}
