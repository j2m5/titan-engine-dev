import {
  DataUtils, HalfFloatType, PerspectiveCamera, Scene, WebGLRenderer, WebGLRenderTarget
} from 'three'
import { config } from '@/core/framework/config'
import { Actor } from '@/core/models/Actor'
import { WhiteDwarf } from '@/core/renderables/WhiteDwarf/WhiteDwarf'
import { WhiteDwarfImpostor } from '@/core/renderables/WhiteDwarf/WhiteDwarfImpostor'
import { distanceForApparentSize, WHITE_DWARF_IMPOSTOR_PIXELS } from '@/core/helpers/apparentSize'
import { toThreeJSUnits } from '@/core/helpers/scaling'

const size = 256

function flux(rgba: Uint16Array): number {
  let total = 0
  for (let i = 0; i < rgba.length; i += 4) {
    total += 0.2126 * DataUtils.fromHalfFloat(rgba[i]) +
      0.7152 * DataUtils.fromHalfFloat(rgba[i + 1]) +
      0.0722 * DataUtils.fromHalfFloat(rgba[i + 2])
  }
  return total
}

function change(a: Float32Array, b: Float32Array): number {
  let total = 0, delta = 0
  for (let i = 0; i < a.length; i++) {
    total += a[i]
    delta += Math.abs(b[i] - a[i])
  }
  return delta / total
}

/** Реальные диски в линейном HDR до добавления свечения. */
export function checkWhiteDwarfSurface() {
  const renderer = new WebGLRenderer({ logarithmicDepthBuffer: true })
  const camera = new PerspectiveCamera(50, 1, 0.00001, 1e9)
  const scene = new Scene()
  const target = new WebGLRenderTarget(size, size, { type: HalfFloatType })
  const rgba = new Uint16Array(size * size * 4)
  const failures: string[] = []
  const results = []
  const closeups = []
  const switches = []
  const horizons = []
  try {
    renderer.setSize(size, size, false)
    renderer.setRenderTarget(target)
    for (const id of [167, 106, 114, 108, 111, 142, 148]) {
      const actor = Actor.find(id)!
      const radius = toThreeJSUnits(actor.physicalObject!.getAttribute('radius')!)
      const body = new WhiteDwarf(actor)
      scene.add(body)
      const take = (distance: number, elapsed = 10, angle = 0) => {
        camera.position.set(0, 0, radius * distance).applyQuaternion(body.quaternion).add(body.position)
        camera.quaternion.copy(body.quaternion)
        camera.rotateY(angle)
        camera.updateMatrixWorld()
        body.updateObject({ camera, elapsed, delta: 0, epoch: 0 })
        renderer.render(scene, camera)
        renderer.readRenderTargetPixels(target, 0, 0, size, size, rgba)
        const error = renderer.getContext().getError()
        if (error) throw Error(`WebGL ${error} for ${id}`)
      }
      const rgb = (x: number) => [0, 1, 2].map(channel =>
        DataUtils.fromHalfFloat(rgba[4 * (size * size / 2 + size / 2 + x) + channel])
      )
      const patch = (distance: number, elapsed: number) => {
        take(distance, elapsed)
        return Float32Array.from({ length: size * size }, (_, i) => {
          const g = DataUtils.fromHalfFloat(rgba[4 * i + 1])
          if (!(g > 0 && g <= 32)) throw Error(`Invalid close-up of ${id}: ${g}`)
          return g
        })
      }
      try {
        take(3)
        // Радиус проекции 97 px. Сравниваем с внутренним краем, вне сглаживания силуэта.
        const center = rgb(0), middle = rgb(76), edge = rgb(94)
        results.push({ id, center, middle, edge })
        if (id === 142 || id === 148) {
          if (![...center, ...edge].every(v => Math.abs(v - 3.2) < 0.005)) failures.push(`${id} pulsar`)
          continue
        }
        if (!(center[0] > 0 && center[0] < center[1] && center[1] < center[2] && center[2] <= 3.21)) {
          failures.push(`${id} temperature tint lost`)
        }
        if (!edge.every((v, i) => v > 0 && v < middle[i] && middle[i] < center[i] * 0.97)) {
          failures.push(`${id} flat limb`)
        }
        if (id === 106) {
          take(55)
          if (rgb(0).some(v => v !== 32)) failures.push('Sirius B point calibration')
        }
        // Суммируем свет всех пикселей на самом переходе. Один и тот же
        // цвет в центре ещё не гарантирует совпадения непрозрачности кромки.
        const distanceAtSwitch = distanceForApparentSize(
          radius * 2, WHITE_DWARF_IMPOSTOR_PIXELS, camera.fov, size
        ) / radius
        take(distanceAtSwitch)
        const disk = flux(rgba)
        const incoming = distanceAtSwitch * (1 - config('whiteDwarf.lodHysteresis'))
        take(incoming)
        const approach = flux(rgba)
        const impostor = new WhiteDwarfImpostor(body, renderer)
        scene.add(impostor)
        body.visible = false
        try {
          impostor.updateView(camera)
          take(incoming)
        } finally {
          scene.remove(impostor)
          impostor.dispose()
          body.visible = true
        }
        const point = flux(rgba)
        switches.push({ id, disk, approach, point })
        if (!(point > 0 && [disk, approach].every(value => Math.abs(value / point - 1) < 0.06))) {
          failures.push(`${id} brightness jump`)
        }

        // Одна площадка при разных фазах, затем вместе поворачиваем камеру и тело.
        camera.fov = 15
        camera.updateProjectionMatrix()
        const distance = 1.0012
        if (id === 111 || id === 106) {
          take(distance, 9, -Math.asin(1 / distance))
          const line = Array.from({ length: 64 }, (_, i) => rgb(i - 32)[1]).filter(v => v > 0)
          const ratio = line.at(-3)! / line[0]
          horizons.push({ id, ratio })
          if (!(ratio > 0 && (id === 111 ? ratio < 0.8 : ratio > 0.85))) {
            failures.push(`${id} optical limb`)
          }
        }
        body.rotation.set(0.13, 0.39, 0.17)
        const still = patch(distance, 9)
        const frame = change(still, patch(distance, 9 + 1 / 60))
        const evolution = change(still, patch(distance, 12))
        const filtered = change(patch(1.05, 9), patch(1.05, 12))
        body.position.set(1e6, -8e5, 3e6)
        body.rotation.y += 0.8
        const anchored = change(still, patch(distance, 9))
        closeups.push({ id, frame, evolution, filtered, anchored })
        if (id === 167 ? !(evolution > 0.01 && evolution < 0.23) : evolution !== 0) {
          failures.push(`${id} convective regime`)
        }
        if (frame > 0.006 || filtered > 0.0001 || anchored > 0.004) failures.push(`${id} unstable`)
        camera.fov = 50
        camera.updateProjectionMatrix()
        body.material.uniforms.uCoreIntensity.value = 0
        take(3)
        if (rgb(0).some(v => v !== 0)) failures.push(`${id} dark body`)
      } finally {
        scene.remove(body)
        body.dispose()
      }
    }
    const measurements = { results, closeups, switches, horizons }
    if (failures.length) throw Object.assign(new Error(failures.join(', ')), measurements)
    return measurements
  } finally {
    target.dispose()
    renderer.dispose()
    renderer.forceContextLoss()
  }
}
