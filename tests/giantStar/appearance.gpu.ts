import '@/core/framework/TitanThree'
import {
  DataUtils, HalfFloatType, PerspectiveCamera, Scene, WebGLRenderer, WebGLRenderTarget
} from 'three'
import { config } from '@/core/framework/config'
import { GIANT_STAR_IMPOSTOR_PIXELS } from '@/core/helpers/apparentSize'
import { GiantStar } from '@/core/renderables/GiantStar/GiantStar'
import { GiantStarImpostor } from '@/core/renderables/GiantStar/GiantStarImpostor'
import { GiantStarShell } from '@/core/renderables/GiantStar/GiantStarShell'
import { shellDensityScale, shellOpticalDepth, type Vec3 } from '@/core/renderables/GiantStar/shellMath'
import { stubGiantActor } from './stubGiantActor'

const SIZE = 192
const FOV = 50
const FOCAL = 0.5 * SIZE / Math.tan(FOV * Math.PI / 360)
const AT_DISK = 3.2

function radiusPixels(distance: number): number {
  return FOCAL / Math.sqrt(distance * distance - 1)
}

function distancePixels(i: number): number {
  return Math.hypot(i % SIZE + 0.5 - SIZE / 2, Math.floor(i / SIZE) + 0.5 - SIZE / 2)
}

// Двусторонняя разность гасит плавный градиент лимба. Плоское пятно
// при подлёте останется плоским независимо от экспозиции.
function closeDetail(pixels: Float32Array): number {
  let curvature = 0, flux = 0
  for (let y = SIZE / 4; y < 3 * SIZE / 4; y++) {
    for (let x = SIZE / 4; x < 3 * SIZE / 4; x++) {
      const i = (y * SIZE + x) * 4
      curvature += Math.abs(pixels[i] - (pixels[i - 8] + pixels[i + 8]) / 2)
      flux += pixels[i]
    }
  }
  return curvature / flux
}

function relativeChange(a: Float32Array, b: Float32Array, channel = 0): number {
  let diff = 0, sum = 0
  for (let i = channel; i < a.length; i += 4) {
    diff += Math.abs(a[i] - b[i])
    sum += a[i]
  }
  return diff / sum
}

function checkDisk(frame: Float32Array): void {
  for (let i = 0; i < SIZE * SIZE; i++) {
    const d = distancePixels(i) - radiusPixels(AT_DISK)
    if (Math.abs(d) > 0.5 && frame[4 * i + 3] !== (d < 0 ? 1 : 0)) {
      throw new Error(`Giant star: circular photosphere changed by ${d} pixels`)
    }
  }
}

// Симметричные лучи имеют одинаковую длину хорды. Разность даёт вклад
// самих потоков газа над диском, без радиального спада свечения.
function plumeContrast(frame: Float32Array): number {
  let diff = 0, sum = 0
  for (let i = 0; i < SIZE * SIZE / 2; i++) {
    const r = distancePixels(i) / radiusPixels(AT_DISK)
    if (r < 1.05 || r > 1.18) continue
    const a = frame[4 * i + 3]
    const b = frame[4 * (SIZE * SIZE - 1 - i) + 3]
    diff += Math.abs(a - b)
    sum += a + b
  }
  return diff / sum
}

// У диска размером в 12 пикселей остаются участки выше общего порога
// bloom. Иначе на старте системы звезда выглядит несветящимся шариком.
function brightFlux(frame: Float32Array): number {
  let total = 0, bright = 0
  for (let i = 0; i < frame.length; i += 4) {
    const y = 0.2126 * frame[i] + 0.7152 * frame[i + 1] + 0.0722 * frame[i + 2]
    total += y
    if (y > 1) bright += y
  }
  return bright / total
}

// На этой дистанции потоки газа уже меньше пикселя. Сравниваем
// оптическую толщу гладкой оболочки на CPU и GPU по обе стороны лимба.
function shellProfileError(
  pixels: Float32Array, distance: number, height: number, density: number, subpixelBits: number
): number {
  const scale = shellDensityScale(height, density)
  const subpixel = 2 ** -subpixelBits
  const opacity = (radius: number): number => {
    const length = Math.hypot(radius, FOCAL)
    const dir: Vec3 = [radius / length, 0, -FOCAL / length]
    const tau = scale * shellOpticalDepth([0, 0, distance], dir, height)
    return 1 - Math.exp(-tau)
  }
  let error = 0

  // На маленьком диске округление вершин до субпиксельной сетки
  // заметно сдвигает луч. Пары границ лежат по одну сторону лимба,
  // где профиль монотонен. Отдельно допускаем округление half float.
  for (const [x, y] of [[0, 0], [4, 2], [5, 2], [6, 0], [6, 2]]) {
    const i = ((y + SIZE / 2) * SIZE + x + SIZE / 2) * 4
    const radius = Math.hypot(x + 0.5, y + 0.5)
    const a = opacity(radius - subpixel)
    const b = opacity(radius + subpixel)
    const actual = pixels[i + 3]
    error = Math.max(error, Math.min(a, b) - actual, actual - Math.max(a, b))
  }
  return error
}

function lodMismatch(a: Float32Array, b: Float32Array): number {
  let error = 0
  for (let c = 0; c < 4; c++) {
    let source = 0, target = 0
    for (let i = c; i < a.length; i += 4) {
      source += a[i]
      target += b[i]
    }
    error = Math.max(error, Math.abs(target / source - 1))
  }
  return error
}

export function checkGiantStar() {
  const renderer = new WebGLRenderer({ logarithmicDepthBuffer: true })
  renderer.setClearColor(0, 0)
  renderer.setSize(SIZE, SIZE)
  const target = new WebGLRenderTarget(SIZE, SIZE, { type: HalfFloatType })
  const raw = new Uint16Array(SIZE * SIZE * 4)
  const scene = new Scene()
  const camera = new PerspectiveCamera(FOV, 1, 1e-6, 1e9)
  const body = new GiantStar(stubGiantActor({ seed: 26 }))
  const shell = new GiantStarShell(body)
  const far = new GiantStarImpostor(body, shell, renderer)
  body.add(shell)
  scene.add(body, far)
  const errors: string[] = []
  renderer.debug.onShaderError = (gl, program, vertex, fragment) => {
    errors.push(gl.getProgramInfoLog(program) ?? '', gl.getShaderInfoLog(vertex) ?? '', gl.getShaderInfoLog(fragment) ?? '')
  }

  function draw(distance: number, elapsed = 64, billboard = false): Float32Array {
    camera.position.set(0, 0, distance * body.radius)
    camera.updateMatrixWorld()
    const ctx = { camera, elapsed, delta: 0, epoch: 0 }
    body.visible = !billboard
    far.visible = billboard
    body.updateObject(ctx)
    shell.updateObject(ctx)
    if (billboard) far.updateView(camera)
    renderer.setRenderTarget(target)
    renderer.render(scene, camera)
    renderer.setRenderTarget(null)
    renderer.readRenderTargetPixels(target, 0, 0, SIZE, SIZE, raw)
    const glError = renderer.getContext().getError()
    if (glError || errors.length) throw new Error(`Giant star: WebGL ${glError} ${errors.join('\n')}`)
    return Float32Array.from(raw, value => {
      const component = DataUtils.fromHalfFloat(value)
      if (!Number.isFinite(component) || component < 0) throw new Error(`Invalid radiance: ${component}`)
      return component
    })
  }

  try {
    shell.visible = false
    const disk = draw(AT_DISK)
    checkDisk(disk)
    const step = relativeChange(disk, draw(AT_DISK, 64 + 1 / 60))
    const evolution = relativeChange(disk, draw(AT_DISK, 84))
    body.rotation.set(0.633, 1.231, 0.21)
    checkDisk(draw(AT_DISK, 100))

    const detail: number[] = []
    for (const angle of [0, 1.2, 2.4]) {
      body.rotation.y = angle
      for (const distance of [1.01, 1.001]) detail.push(closeDetail(draw(distance)))
    }

    const nearStep = relativeChange(draw(1.001), draw(1.001, 64 + 1 / 60))

    shell.visible = true
    const combined = draw(AT_DISK)
    const plumes = plumeContrast(combined)
    // Альфа диска равна единице. Её изменение вне диска показывает,
    // реагирует ли сама оболочка на изменение масштаба конвекции.
    const count = body.material.uniforms.uCellCount
    count.value = 7
    const coupling = relativeChange(combined, draw(AT_DISK), 3)
    count.value = body.parameters.cellCount
    const boundary = relativeChange(draw(1.3001), draw(1.2999))

    // Скрываем только фотосферу, оставляя видимой дочернюю оболочку.
    body.layers.disable(0)
    const { atmosphereHeight, atmosphereDensity } = body.parameters
    const farDistance = 36
    const gl = renderer.getContext()
    const subpixelBits: number = gl.getParameter(gl.SUBPIXEL_BITS)
    const profile = shellProfileError(draw(farDistance), farDistance, atmosphereHeight, atmosphereDensity, subpixelBits)
    body.layers.enable(0)

    const atLod = 2 * FOCAL / GIANT_STAR_IMPOSTOR_PIXELS
    const units = 2 * body.radius / GIANT_STAR_IMPOSTOR_PIXELS
    let lod = 0, glow = 1
    const hysteresis: number = config('giantStar.lodHysteresis')
    for (const ratio of [1, 1 - hysteresis]) {
      for (const shift of [0, 0.25, 0.5]) {
        body.position.set(shift * units * ratio, -shift * units * ratio, 0)
        far.position.copy(body.position)
        const sphere = draw(atLod * ratio)
        const billboard = draw(atLod * ratio, 64, true)
        lod = Math.max(lod, lodMismatch(sphere, billboard))
        glow = Math.min(glow, brightFlux(sphere), brightFlux(billboard))
      }
    }

    body.position.setScalar(0)
    far.position.setScalar(0)
    // Скачок камеры издалека к поверхности и сразу обратно пропускает
    // все промежуточные кадры сферы, в которых обычно растёт экспозиция.
    const distant = draw(atLod * 2, 64, true)
    draw(1.01)
    const jump = relativeChange(distant, draw(atLod * 2, 64, true))

    // Сильная экспозиция не должна пробить общий предел HDR даже
    // в горячей грануле или там, где виден только газ.
    const u = body.material.uniforms
    const intensity = u.uCoreIntensity.value
    u.uCoreIntensity.value = 1e5
    const overexposed = draw(AT_DISK)
    u.uCoreIntensity.value = intensity
    let peak = 0
    for (const value of overexposed) peak = Math.max(peak, value)

    // Аналог cellContrast = 0: совпали все три стопа температуры.
    shell.visible = false
    u.uRelativeSpread.value = 0
    u.uCellEnergy.value.setScalar(1)
    u.uColorCool.value.copy(u.uColorBase.value)
    u.uColorHot.value.copy(u.uColorBase.value)
    const control = relativeChange(draw(AT_DISK), draw(AT_DISK, 384))

    const metrics = { step, nearStep, evolution, detail, plumes, coupling, profile, boundary, lod, glow, jump, peak, control }
    const checks = {
      motion: step < 0.005 && nearStep < 0.015 && evolution > 0.02 && evolution < 0.65,
      granulation: detail.every(x => x > 0.01 && x < 0.35),
      gas: plumes > 0.15 && plumes < 0.7 && coupling > 0.015,
      profile: profile < 0.001,
      shellCrossing: boundary < 0.035,
      lod: lod < 0.05 && glow > 0.06,
      exposure: jump < 1e-4 && peak <= 64,
      uniformTemperature: control < 1e-4
    }
    const failed = Object.entries(checks).filter(([, ok]) => !ok).map(([name]) => name)
    if (failed.length) throw new Error(`Giant star ${failed.join(', ')}: ${JSON.stringify(metrics)}`)
    return metrics
  } finally {
    body.dispose()
    shell.dispose()
    far.dispose()
    target.dispose()
    renderer.dispose()
    renderer.forceContextLoss()
  }
}
