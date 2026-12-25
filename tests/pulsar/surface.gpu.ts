import {
  DataUtils, HalfFloatType, PerspectiveCamera, Scene, Vector3, WebGLRenderer, WebGLRenderTarget
} from 'three'
import { J2000 } from '@/core/constants'
import { toThreeJSUnits } from '@/core/helpers/scaling'
import { OrientationModel } from '@/core/libs/OrientationModel'
import { Actor } from '@/core/models/Actor'
import { WhiteDwarf } from '@/core/renderables/WhiteDwarf/WhiteDwarf'

const defaultSize = 320
const smallSize = 108
const samples = 4

/** Сравниваем узкое пятно у лимба с усреднённым кадром в 4× большем разрешении. */
function samplingError(small: Float32Array, large: Float32Array): number {
  let total = 0, count = 0
  for (let i = 0; i < small.length; i++) {
    const x = i % smallSize, y = Math.floor(i / smallSize)
    // Исключаем внешний контур самой геометрии.
    if (Math.hypot(x + 0.5 - smallSize / 2, y + 0.5 - smallSize / 2) > 0.38 * smallSize) continue
    let mean = 0
    for (let j = 0; j < samples; j++) {
      const row = ((y * samples + j) * smallSize + x) * samples
      for (let k = 0; k < samples; k++) mean += large[row + k]
    }
    total += (small[i] - mean / (samples * samples)) ** 2
    count++
  }
  return Math.sqrt(total / count)
}

function difference(a: Float32Array, b: Float32Array): number {
  let total = 0, delta = 0
  for (let i = 0; i < a.length; i++) {
    total += a[i]
    delta += Math.abs(b[i] - a[i])
  }
  return delta / total
}

/** Два реальных диска в HDR. Положение камеры задано в экваториальной системе лучей. */
export function checkPulsarSurface() {
  const renderer = new WebGLRenderer({ logarithmicDepthBuffer: true })
  const camera = new PerspectiveCamera(50, 1, 0.000001, 1e9)
  const scene = new Scene()
  const target = new WebGLRenderTarget(defaultSize, defaultSize, { type: HalfFloatType })
  const rgba = new Uint16Array(4 * (smallSize * samples) ** 2)
  const failures: string[] = []
  const results = []
  const maps: Float32Array[] = []
  try {
    renderer.setSize(defaultSize, defaultSize, false)
    const spinAxis = new Vector3(0, 1, 0)
    for (const id of [142, 148]) {
      const actor = Actor.find(id)!
      const radius = toThreeJSUnits(actor.physicalObject!.getAttribute('radius')!)
      const body = new WhiteDwarf(actor)
      body.quaternion.copy(new OrientationModel(actor).getPoleQuaternion())
      scene.add(body)
      const take = (seconds: number, orbit = 0, offset = 0, distance = 3, elapsed = 7, size = defaultSize) => {
        target.setSize(size, size)
        renderer.setRenderTarget(target)
        const imageRadius = 0.39 * size
        // На J2000 наклон оси у обоих объектов 30°. Поле зрения меняется
        // с дистанцией, чтобы размер диска не влиял на положение пятна.
        const tilt = Math.PI / 6 + offset * Math.PI / 180
        const eye = new Vector3(Math.sin(tilt), Math.cos(tilt), 0)
        eye.applyAxisAngle(spinAxis, orbit).applyQuaternion(body.quaternion)
        camera.up.set(-Math.cos(tilt), Math.sin(tilt), 0).applyAxisAngle(spinAxis, orbit).applyQuaternion(body.quaternion)
        camera.position.copy(body.position).addScaledVector(eye, distance * radius)
        camera.lookAt(body.position)
        camera.fov = 360 / Math.PI * Math.atan(0.5 * size / (imageRadius * Math.sqrt(distance * distance - 1)))
        camera.updateProjectionMatrix()
        camera.updateMatrixWorld()
        body.updateObject({ camera, elapsed, delta: 0, epoch: J2000 + seconds / 86400 })
        renderer.render(scene, camera)
        renderer.readRenderTargetPixels(target, 0, 0, size, size, rgba)
        const error = renderer.getContext().getError()
        if (error) throw Error(`WebGL ${error} for ${id}`)

        const green = new Float32Array(size * size)
        let peak = 0, peakY = 0, blue = 0, red = 0
        for (let i = 0; i < green.length; i++) {
          const r = DataUtils.fromHalfFloat(rgba[4 * i])
          const g = DataUtils.fromHalfFloat(rgba[4 * i + 1])
          const b = DataUtils.fromHalfFloat(rgba[4 * i + 2])
          green[i] = g
          if (!(g >= 0 && g <= 3.21 && r >= 0 && r <= 3.21 && b >= 0 && b <= 3.21)) {
            throw Error(`Invalid radiation from ${id} at ${i}`)
          }
          blue += b
          red += r
          if (g > peak) {
            peak = g
            peakY = (Math.floor(i / size) + 0.5 - size / 2) / imageRadius
          }
        }
        return { green, peak, peakY, blue, red }
      }

      try {
        const north = take(0)
        maps.push(north.green)
        const quarter = take(1)
        const move = difference(north.green, quarter.green)
        const pause = difference(north.green, take(0, 0, 0, 3, 5000).green)
        const cycle = difference(north.green, take(4).green)
        const center = defaultSize / 2 * (defaultSize + 1)
        const contrast = north.green[center] / quarter.green[center]
        if (!(contrast > 1.25 && north.blue > 1.14 * north.red)) failures.push(`${id} flat or white`)
        if (!(move > 0.06 && cycle < 0.001 && pause === 0)) failures.push(`${id} clock`)

        // Краб. Для полюса в 50° от центра численное интегрирование луча
        // даёт смещение в 0.77 радиуса при D = 3R. У плоской проекции 0.92.
        const y = take(0, 0, 50).peakY
        const distant = take(0, 0, 50, 6).peakY
        if (id === 142 && !(y > 0.70 && y < 0.82 && y - distant > 0.055)) failures.push('light bending')

        const error = Math.max(...[85, 90].map(angle => {
          const atLimb = (size: number) => take(0, 0, angle, 3, 7, size).green
          return samplingError(atLimb(smallSize), atLimb(smallSize * samples))
        }))
        if (!(error < 0.012)) failures.push(`${id} unresolved spot`)

        body.position.set(-3102, -3146, 4975)
        body.rotation.y += 0.56
        const tracked = difference(north.green, take(1, Math.PI / 2).green)
        if (!(tracked < 0.002)) failures.push(`${id} detached pole`)
        body.material.uniforms.uCoreIntensity.value = 0
        if (take(0).peak !== 0) failures.push(`${id} disabled emission`)
        results.push({ id, contrast, move, cycle, pause, tracked, y, distant, error, color: north.blue / north.red })
      } finally {
        scene.remove(body)
        body.dispose()
      }
    }
    const distinct = difference(maps[0], maps[1])
    if (!(distinct > 0.05)) failures.push('identical surfaces')
    if (failures.length) throw Object.assign(new Error(failures.join(', ')), { results, distinct })
    return { results, distinct }
  } finally {
    target.dispose()
    renderer.dispose()
    renderer.forceContextLoss()
  }
}
