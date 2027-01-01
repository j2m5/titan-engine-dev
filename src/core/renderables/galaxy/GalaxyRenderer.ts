import {
  Camera, Matrix3, Uniform, Vector2, Vector3, Vector4, type Texture, type WebGLRenderer, type WebGLRenderTarget
} from 'three'
import { captureShaderCompilation } from '@/core/graphic/effects/atmosphere/shaderCompilationScope'
import type { GalaxySettings } from './GalaxyFlight'
import type { GalaxyView } from './route'
import { captureSize, profile } from './quality'
import { GalaxyTargets, noiseTexture, pass } from './resources'
import { fieldFragment } from './shaders/field'
import { volumeFragment } from './shaders/volume'
import { starsFragment, starsVertex } from './shaders/stars'
import { copyFragment, postFragment } from './shaders/composite'

/** HDR galactic sky on Titan's renderer. The last pass already outputs display RGB. */
export class GalaxyRenderer {
  private readonly camera = new Camera()
  private readonly size = new Vector2()
  private readonly viewport = new Vector4()
  private readonly targets: GalaxyTargets
  private readonly lattice = noiseTexture()
  private readonly uniforms = {
    lattice: new Uniform(this.lattice), disk: new Uniform<Texture | null>(null),
    eye: new Uniform(new Vector3()), basis: new Uniform(new Matrix3()), res: new Uniform(new Vector2()),
    lens: new Uniform(1), extinction: new Uniform(0), clouds: new Uniform(1),
    block: new Uniform(0), texSize: new Uniform(0), refine: new Uniform(1),
    closeDust: new Uniform<Texture | null>(null), farDust: new Uniform<Texture | null>(null),
    population: new Uniform(0), strength: new Uniform(1),
    exposure: new Uniform(1), bloom: new Uniform(0.19 * 0.185),
    mainTex: new Uniform<Texture | null>(null), shine: new Uniform<Texture | null>(null)
  }
  private readonly filter = {
    inputTex: new Uniform<Texture | null>(null), offset: new Uniform(new Vector2()), scale: new Uniform(1)
  }
  private readonly passes = {
    field: pass('GalacticDisk', this.uniforms, fieldFragment),
    volume: pass('GalacticVolume', this.uniforms, volumeFragment),
    points: pass('GalacticStars', this.uniforms, starsFragment, true, starsVertex),
    copy: pass('GalacticDownsample', this.filter, copyFragment),
    add: pass('GalacticUpsample', this.filter, copyFragment, true),
    post: pass('GalacticOutput', this.uniforms, postFragment)
  }
  private baked = false

  constructor(private readonly renderer: WebGLRenderer) {
    if (!renderer.extensions.has('EXT_color_buffer_float') && !renderer.extensions.has('EXT_color_buffer_half_float')) {
      throw new Error('Milky Way requires WebGL 2 with floating-point render targets')
    }
    const size = Math.min(4096, renderer.capabilities.maxTextureSize)
    const targets = this.targets = new GalaxyTargets(size)
    const u = this.uniforms
    u.disk.value = targets.field.texture
    u.texSize.value = size
    u.closeDust.value = targets.volume.textures[1]
    u.farDust.value = targets.volume.textures[2]
    u.mainTex.value = targets.light.texture
    u.shine.value = targets.bloom[0].texture
  }

  invalidate(): void {
    // Drop Three's disposal listeners while their original context is still lost.
    // The CPU objects remain valid and will upload again on the next draw.
    this.dispose()
    this.baked = false
    this.lattice.needsUpdate = true
  }

  /** Do not dismiss the loading screen while the GPU is still baking the disk. */
  present(signal: AbortSignal): Promise<void> {
    const gl = this.renderer.getContext() as WebGL2RenderingContext
    if (signal.aborted || gl.isContextLost()) return Promise.resolve()
    const fence = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0)
    if (!fence) return Promise.resolve()
    gl.flush()
    return new Promise(resolve => {
      let frame: number
      const finish = (): void => {
        cancelAnimationFrame(frame)
        signal.removeEventListener('abort', finish)
        this.renderer.domElement.removeEventListener('webglcontextlost', finish)
        if (!gl.isContextLost()) gl.deleteSync(fence)
        resolve()
      }
      const poll = (): void => {
        if (!gl.isContextLost() && gl.clientWaitSync(fence, 0, 0) === gl.TIMEOUT_EXPIRED) {
          frame = requestAnimationFrame(poll)
        } else finish()
      }
      signal.addEventListener('abort', finish, { once: true })
      this.renderer.domElement.addEventListener('webglcontextlost', finish)
      frame = requestAnimationFrame(poll)
    })
  }

  captureScreenshot(view: GalaxyView, settings: GalaxySettings): Promise<Blob | null> {
    const { renderer } = this
    const gl = renderer.getContext()
    const limit = Math.min(renderer.capabilities.maxTextureSize, gl.getParameter(gl.MAX_RENDERBUFFER_SIZE) as number)
    const { x, y } = renderer.getSize(this.size)
    const ratio = renderer.getPixelRatio()
    const { width, height } = captureSize(x, y, limit)
    try {
      // Only the backing store changes. Keep the viewport, camera and timeline intact.
      renderer.setDrawingBufferSize(width, height, 1)
      this.render(view, { ...settings, quality: 'high' }, false, true)
      return new Promise(resolve => renderer.domElement.toBlob(resolve, 'image/png'))
    } finally {
      renderer.setDrawingBufferSize(x, y, ratio)
    }
  }

  render(view: GalaxyView, settings: GalaxySettings, moving: boolean, capture = false): void {
    const { renderer, targets, passes, uniforms: u } = this
    const { x, y } = renderer.getDrawingBufferSize(this.size)
    if (!x || !y) return
    const frame = profile(x, y, settings.quality, moving, capture)
    const { eye, right, up, forward } = view
    u.res.value.set(frame.width, frame.height)
    u.eye.value.copy(eye)
    u.basis.value.set(right.x, up.x, forward.x, right.y, up.y, forward.y, right.z, up.z, forward.z)
    u.lens.value = view.fittedLens(x / y)
    u.block.value = frame.block
    u.refine.value = Number(frame.refine)
    u.clouds.value = Number(settings.clouds)
    u.extinction.value = settings.dust ? 0.41 : 0
    const outside = Math.min(1, Math.hypot(eye.z / 7, Math.max(0, eye.length() - 12) / 6))
    u.exposure.value = view.exposure * 2 ** settings.ev * (0.61 + 0.39 * outside)

    const previous = renderer.getRenderTarget()
    const cubeFace = renderer.getActiveCubeFace()
    const mipLevel = renderer.getActiveMipmapLevel()
    const { autoClear } = renderer
    const scissor = renderer.getScissorTest()
    renderer.getViewport(this.viewport)
    const compilation = this.baked ? null : captureShaderCompilation(renderer, 'Milky Way')
    try {
      renderer.autoClear = false
      renderer.setScissorTest(false)
      renderer.getSize(this.size)
      renderer.setViewport(0, 0, this.size.x, this.size.y)
      targets.resize(frame)
      if (!this.baked) this.draw(passes.field, targets.field)
      this.draw(passes.volume, targets.volume)
      this.copy(targets.volume, targets.light, 0.51)
      if (settings.stars) this.stars(Math.abs(eye.z), settings)

      let source = targets.light
      for (const level of targets.bloom) {
        this.copy(source, level, 0.68)
        source = level
      }
      for (let i = targets.bloom.length - 2; i >= 0; i--) {
        this.copy(targets.bloom[i + 1], targets.bloom[i], 0.67, true)
      }
      this.draw(passes.post, null)
      compilation?.check()
      this.baked = true
    } finally {
      compilation?.restore()
      renderer.autoClear = autoClear
      renderer.setScissorTest(scissor)
      renderer.setViewport(this.viewport)
      renderer.setRenderTarget(previous, cubeFace, mipLevel)
    }
  }

  private draw(object: ReturnType<typeof pass>, destination: WebGLRenderTarget | null): void {
    this.renderer.setRenderTarget(destination)
    this.renderer.render(object, this.camera)
  }

  private copy(from: WebGLRenderTarget, to: WebGLRenderTarget, radius: number, add = false): void {
    this.filter.inputTex.value = from.texture
    this.filter.offset.value.set(radius / from.width, radius / from.height)
    this.filter.scale.value = add ? 0.88 : 1
    this.draw(add ? this.passes.add : this.passes.copy, to)
  }

  private stars(height: number, settings: GalaxySettings): void {
    const batch = (population: number, count: number, strength = 1): void => {
      this.uniforms.population.value = population
      this.uniforms.strength.value = strength
      this.passes.points.geometry.setDrawRange(0, count)
      this.draw(this.passes.points, this.targets.light)
    }
    batch(0, 1 << 20)
    if (settings.localStars && height < 4.8) batch(1, 3 * 64 ** 3, Math.min(1, (4.8 - height) / 0.9))
    if (settings.clouds) batch(2, 3 * 1024)
  }

  dispose(): void {
    for (const object of Object.values(this.passes)) {
      object.geometry.dispose()
      object.material.dispose()
    }
    this.lattice.dispose()
    this.targets.dispose()
  }
}
