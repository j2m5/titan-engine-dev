import { CanvasTexture, NearestFilter, SRGBColorSpace, Vector3, WebGLRenderer, WebGLRenderTarget } from 'three'
import { asteroidImpostor } from '@/config/asteroidImpostor'
import { bindResourceStorageContext, resourceStorage } from '@/core/services/ResourceStorage'
import { ShapeModelStorage } from '@/core/renderables/DetailedRingStreamingSystem/archetypes/ShapeModelStorage'
import { AsteroidImpostorLibrary } from '@/core/renderables/DetailedRingStreamingSystem/impostors/AsteroidImpostorLibrary'
import { createImpostorWarmup } from '@/core/renderables/DetailedRingStreamingSystem/impostors/impostorWarmup'
import { AsteroidSurfaceAverages } from '@/core/renderables/DetailedRingStreamingSystem/impostors/AsteroidSurfaceAverages'

function canvas(width: number, height: number): CanvasRenderingContext2D {
  const element = document.createElement('canvas')
  element.width = width
  element.height = height
  return element.getContext('2d')!
}

function checkColor(actual: Vector3, expected: Vector3, tolerance: number): void {
  if (!(actual.distanceTo(expected) <= tolerance)) throw new Error(`Ожидался цвет ${expected.toArray()}, получен ${actual.toArray()}`)
}

export async function checkSurfaceAverages() {
  const renderer = new WebGLRenderer(), gl = renderer.getContext() as WebGL2RenderingContext
  const averages = new AsteroidSurfaceAverages(renderer)
  const target = new WebGLRenderTarget(17, 15)
  target.viewport.set(1, 2, 8, 9)
  target.scissor.set(2, 3, 5, 6)
  target.scissorTest = true
  const before = gl.createBuffer(), during = gl.createBuffer()
  const color = canvas(4, 4), channels = canvas(17, 11)
  color.fillStyle = '#8040ff'
  color.fillRect(0, 0, 4, 4)
  // Неполные блоки по правому и нижнему краю должны весить ровно по числу текселей.
  channels.fillStyle = '#000'
  channels.fillRect(0, 0, 17, 11)
  channels.fillStyle = '#f00'
  channels.fillRect(16, 0, 1, 10)
  channels.fillStyle = '#0f0'
  channels.fillRect(0, 10, 17, 1)
  const diffuse = new CanvasTexture(color.canvas), arm = new CanvasTexture(channels.canvas)
  diffuse.colorSpace = SRGBColorSpace
  arm.generateMipmaps = false
  arm.minFilter = NearestFilter
  try {
    renderer.setRenderTarget(target)
    gl.bindBuffer(gl.PIXEL_PACK_BUFFER, before)
    const first = averages.prepare(diffuse, arm)
    const second = averages.prepare(diffuse, arm)
    const restored = renderer.getRenderTarget() === target && renderer.autoClear && gl.isEnabled(gl.SCISSOR_TEST) &&
      String(gl.getParameter(gl.VIEWPORT)) === '1,2,8,9' && String(gl.getParameter(gl.SCISSOR_BOX)) === '2,3,5,6' &&
      gl.getParameter(gl.PIXEL_PACK_BUFFER_BINDING) === before
    renderer.setRenderTarget(null)
    gl.bindBuffer(gl.PIXEL_PACK_BUFFER, during)
    const [a, b] = await Promise.all([first, second])
    if (!restored) throw new Error('Состояние WebGL не восстановлено при постановке чтения')
    if (renderer.getRenderTarget() !== null || gl.getParameter(gl.PIXEL_PACK_BUFFER_BINDING) !== during) {
      throw new Error('Завершившееся чтение изменило состояние WebGL')
    }
    checkColor(a.diffuse, new Vector3(.21586, .05127, 1), .004)
    checkColor(a.arm, new Vector3(10 / 187, 1 / 11, 0), 1e-6)
    if (a.diffuse === b.diffuse || a.arm === b.arm) throw new Error('Потребители разделяют изменяемый результат')
    const both = await averages.prepare(diffuse, diffuse)
    checkColor(both.diffuse, a.diffuse, 0)
    checkColor(both.arm, new Vector3(128 / 255, 64 / 255, 1), .004)
    color.fillStyle = '#f00'
    color.fillRect(0, 0, 4, 4)
    diffuse.needsUpdate = true
    // Настройки через setter могут отличаться от сохранённых полей самого target.
    renderer.setRenderTarget(target)
    renderer.setViewport(3, 4, 10, 5)
    renderer.setScissor(3, 1, 11, 7)
    renderer.setScissorTest(false)
    gl.pixelStorei(gl.PACK_SKIP_PIXELS, 2)
    gl.pixelStorei(gl.PACK_SKIP_ROWS, 1)
    const updated = await averages.prepare(diffuse, arm)
    if (gl.isEnabled(gl.SCISSOR_TEST) || String(gl.getParameter(gl.VIEWPORT)) !== '3,4,10,5' ||
        String(gl.getParameter(gl.SCISSOR_BOX)) !== '3,1,11,7' || gl.getParameter(gl.PACK_SKIP_PIXELS) !== 2 ||
        gl.getParameter(gl.PACK_SKIP_ROWS) !== 1) throw new Error('Переопределённые настройки WebGL не восстановлены')
    checkColor(updated.diffuse, new Vector3(1, 0, 0), 1e-6)
    checkColor(updated.arm, a.arm, 0)
    averages.clear()
    const error = gl.getError()
    if (error !== gl.NO_ERROR) throw new Error(`Ошибка WebGL при чтении карт ${error}`)
    return { diffuse: a.diffuse.toArray(), arm: a.arm.toArray(), updated: updated.diffuse.toArray() }
  } finally {
    averages.clear()
    gl.deleteBuffer(before)
    gl.deleteBuffer(during)
    renderer.setRenderTarget(null)
    target.dispose()
    diffuse.dispose()
    arm.dispose()
    renderer.dispose()
  }
}

export async function checkSurfaceRecovery() {
  const renderer = new WebGLRenderer()
  const unbind = bindResourceStorageContext(renderer)
  const library = new AsteroidImpostorLibrary(renderer,
    { ...asteroidImpostor.asteroidImpostor, gridSize: 2, frameSize: 16 }, new ShapeModelStorage())
  const descriptor = { profile: 'stony', count: 1, detailL0: 1, detailNear: 2, realModels: [],
    sourceFingerprint: 'test', bakeVersion: 1 } as const
  const lease = library.acquire(descriptor, 0)
  library.registerMaterialVariant(descriptor, { ice: false, cascade: true, lightTint: false })
  const source = canvas(4, 4), texture = new CanvasTexture(source.canvas)
  texture.name = 'surface-recovery'
  resourceStorage.addTexture(texture)
  const event = (type: string) => new Promise<void>(resolve => renderer.domElement.addEventListener(type, () => resolve(), { once: true }))
  try {
    source.fillStyle = '#f00'
    source.fillRect(0, 0, 4, 4)
    const pending = lease.prepareSurfaceAverages(texture, texture)
    const programs = renderer.info.programs?.length ?? 0
    const initial = library.prepareInitial()
    // Дать библиотеке начать прогрев, не дожидаясь таймера чтения первой карты.
    await Promise.resolve()
    const submitted = (renderer.info.programs?.length ?? 0) - programs
    if (renderer.extensions.has('KHR_parallel_shader_compile') && submitted !== 2) {
      throw new Error(`Ожидались две программы импосторов, получено ${submitted}`)
    }
    const lost = event('webglcontextlost')
    renderer.forceContextLoss()
    await lost
    source.fillStyle = '#0f0'
    source.fillRect(0, 0, 4, 4)
    texture.needsUpdate = true
    await new Promise(resolve => setTimeout(resolve, 0))
    const restored = event('webglcontextrestored')
    renderer.forceContextRestore()
    await restored
    const [colors] = await Promise.all([pending, initial, library.prepareInitial()])
    checkColor(colors.diffuse, new Vector3(0, 1, 0), 1e-6)
    checkColor(colors.arm, colors.diffuse, 0)
    const { readySlots, fallbackReasons } = library.stats()
    if (readySlots !== 1 || fallbackReasons.length) throw new Error(`Атлас не восстановлен ${fallbackReasons}`)
    library.clear()
    if (resourceStorage.getTexture(texture.name) !== texture) throw new Error('Утрачена исходная карта')
    resourceStorage.deleteTexture(texture.name)
    const { allocatedBytes, reservedBytes } = library.stats()
    const error = renderer.getContext().getError()
    if (error || allocatedBytes || reservedBytes) throw new Error(`Ошибка очистки после восстановления ${error}`)
    return { diffuse: colors.diffuse.toArray(), submitted, readySlots, allocatedBytes, reservedBytes }
  } finally {
    library.clear()
    resourceStorage.deleteTexture(texture.name)
    unbind()
    renderer.dispose()
  }
}

export async function checkWarmupCancellation() {
  const renderer = new WebGLRenderer()
  const warmup = createImpostorWarmup(renderer, { ice: false, cascade: true, lightTint: false })
  try {
    const parallel = renderer.extensions.has('KHR_parallel_shader_compile')
    const pending = warmup.run()
    const submitted = renderer.info.programs?.length ?? 0
    warmup.dispose()
    await pending
    if (submitted !== 2) throw new Error(`Ожидались две программы импосторов, получено ${submitted}`)
    const deadline = performance.now() + 31_000
    while (renderer.info.programs?.length && performance.now() < deadline) {
      await new Promise(resolve => setTimeout(resolve, 10))
    }
    const { geometries, textures } = renderer.info.memory
    const programs = renderer.info.programs?.length ?? 0
    const error = renderer.getContext().getError()
    if (error || programs || geometries || textures) {
      throw new Error(`Ошибка отмены прогрева GL=${error}, программ ${programs}, геометрий ${geometries}, текстур ${textures}`)
    }
    return { parallel, submitted, programs, geometries, textures }
  } finally {
    warmup.dispose()
    renderer.dispose()
  }
}
