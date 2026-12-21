import {
  DataUtils, HalfFloatType, PerspectiveCamera, Scene, Vector3, type Vector4, WebGLRenderer, WebGLRenderTarget
} from 'three'
import { Actor } from '@/core/models/Actor'
import { Star } from '@/core/renderables/Star'
import { toThreeJSUnits } from '@/core/helpers/scaling'

const size = 192

function compare(a: Float32Array, b: Float32Array): number {
  let total = 0, difference = 0
  for (let i = 0; i < a.length; i++) {
    total += a[i]
    difference += Math.abs(b[i] - a[i])
  }
  return difference / total
}

function contrast(pixels: Float32Array) {
  const width = Math.sqrt(pixels.length)
  let sum = 0, squares = 0, gradients = 0
  for (let i = 0; i < pixels.length; i++) {
    const value = pixels[i]
    sum += value
    squares += value * value
    if (i % width) gradients += Math.abs(pixels[i - 1] - value)
    if (i >= width) gradients += Math.abs(pixels[i - width] - value)
  }
  const mean = sum / pixels.length
  return { mean, contrast: Math.sqrt(Math.max(0, squares / pixels.length - mean * mean)) / mean, fine: gradients / (2 * sum) }
}

function spotContrast(spot: Float32Array, close: Float32Array) {
  const center = (size - 1) / 2
  let core = 0, surroundings = 0, n = 0, m = 0
  for (let i = 0; i < spot.length; i++) {
    const r = Math.hypot(i % size - center, Math.floor(i / size) - center)
    if (r < 9) {
      core += spot[i]
      n++
    }
    if (r > 82 && r < 94) {
      surroundings += spot[i]
      m++
    }
  }
  const umbra = (core / n) / (surroundings / m)
  // На высоте обычного пролёта берём только центральную часть ядра без полутени.
  const side = 32, offset = (size - side) / 2
  const patch = new Float32Array(side * side)
  for (let y = 0; y < side; y++) {
    const start = (y + offset) * size + offset
    patch.set(close.subarray(start, start + side), y * side)
  }
  return { umbra, coreContrast: contrast(patch).contrast }
}

/** Кадры HDR до свечения и экспозиции с одинаковым углом обзора. */
export function checkPhotosphere() {
  const renderer = new WebGLRenderer({ logarithmicDepthBuffer: true })
  const camera = new PerspectiveCamera(38, 1, 0.0001, 1e8)
  const scene = new Scene()
  const target = new WebGLRenderTarget(size, size, { type: HalfFloatType })
  const rgba = new Uint16Array(size * size * 4)
  const issues: string[] = []
  const results = []
  const offset = new Vector3(1e8, -8e7, 3e7)
  const origin = new Vector3()
  const quiet = new Vector3(0.24, 0.88, 0.31).normalize()
  try {
    renderer.setRenderTarget(target)
    const convective = [4, 56, 60, 61, 81, 87, 166]
    const radiative = [105, 129]
    for (const id of [...convective, ...radiative]) {
      const model = Actor.find(id)!
      const radius = toThreeJSUnits(model.physicalObject!.getAttribute('radius')!)
      const star = new Star(model)
      scene.add(star)
      const take = (time: number, direction = quiet, distance = 1.055, center = origin) => {
        star.position.copy(center)
        camera.position.copy(center).addScaledVector(direction, distance * radius)
        camera.lookAt(center)
        camera.updateMatrixWorld()
        star.updateObject({ camera, elapsed: time, delta: 0, epoch: 0 })
        renderer.render(scene, camera)
        renderer.readRenderTargetPixels(target, 0, 0, size, size, rgba)
        const glError = renderer.getContext().getError()
        if (glError) throw Error('Star WebGL ' + glError)
        const pixels = new Float32Array(size * size)
        for (let i = 0; i < pixels.length; i++) {
          const g = DataUtils.fromHalfFloat(rgba[4 * i + 1])
          if (!(g > 0 && g <= 64)) throw Error('Star radiance out of range ' + g)
          pixels[i] = g
        }
        return pixels
      }
      try {
        take(64)
        const still = take(64)
        const sample = contrast(still)
        const frame = compare(still, take(64 + 1 / 60))
        const evolution = compare(still, take(74))
        const shift = compare(still, take(64, quiet, 1.055, offset))
        const active = convective.includes(id)
        if (active && (sample.fine < 0.035 || sample.contrast < 0.17)) issues.push(id + ' blurred convection')
        if (!active && (sample.contrast < 0.012 || sample.contrast > 0.24)) issues.push(id + ' radiative envelope')
        if (frame > 0.03 || evolution < (active ? 0.045 : 0.002)) issues.push(id + ' unstable or frozen evolution')
        if (shift > 0.001) issues.push(id + ' translation changed surface')
        const near = contrast(take(64, quiet, 1.012))
        if (!active && (near.fine < 0.006 || near.contrast > 0.20)) issues.push(id + ' smooth or overly turbulent close-up')
        // При сдвиге на полпикселя значение должно быть близко к среднему
        // соседних отсчётов. Большой остаток выдаёт рябь в движении.
        camera.setViewOffset(size, size, 0.5, 0, size, size)
        const pan = take(64)
        camera.clearViewOffset()
        let residual = 0
        for (let i = 0; i < pan.length; ++i) {
          if ((i + 1) % size) residual += Math.abs(pan[i] - 0.5 * (still[i] + still[i + 1]))
        }
        const shimmer = residual / (sample.mean * size * (size - 1))
        if (shimmer > (active ? 0.12 : 0.02)) issues.push(id + ' aliased detail')
        let region: ReturnType<typeof spotContrast> | undefined
        if (active) {
          const poles: Vector4[] = star.material.uniforms.uStarSpots.value
          const pole = poles.reduce((a, b) => a.w > b.w ? a : b)
          const axis = new Vector3(pole.x, pole.y, pole.z)
          const spot = take(64, axis, 1 + 4 * pole.w)
          const metrics = spotContrast(spot, take(64, axis))
          if (metrics.coreContrast > 0.30) issues.push(id + ' full-strength granulation inside umbra')
          if (metrics.umbra > 0.45) issues.push(id + ' no spot at the prominence anchor')
          region = metrics
        }
        results.push({ id, ...sample, frame, evolution, shift, ...region, near, shimmer })
      } finally {
        scene.remove(star)
        star.geometry.dispose()
        star.material.dispose()
      }
    }
    if (issues.length) throw Object.assign(new Error(issues.join(', ')), { results })
    return { results }
  } finally {
    renderer.setRenderTarget(null)
    target.dispose()
    renderer.dispose()
    renderer.forceContextLoss()
  }
}
