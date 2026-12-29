import { CubeTexture, type WebGLRenderer } from 'three'
import { Storage } from '@/core/framework/file/Storage'
import { gaiaSkyUniforms, type GaiaSkyUniforms } from '@/core/sky/gaiaSkyUniforms'
import { loadGaiaTiles, type GaiaLoadResult, type GaiaTileFetcher } from '@/core/sky/gaiaTileLoader'
import {
  GAIA_CUBE_SIZE,
  GAIA_LEVELS,
  GAIA_MAX_FINE_STAR_LEVEL,
  GaiaLevelTracker,
  gaiaTiles,
  gaiaTilePath,
  planGaiaUploads,
  type GaiaTextureKey,
  type GaiaTile
} from '@/core/sky/gaiaTiles'

export type GaiaSkyRenderer = Pick<WebGLRenderer, 'domElement' | 'getContext' | 'state' | 'properties' | 'extensions' | 'capabilities'>

const TILE_TIMEOUT_MS = 30_000

export const fetchGaiaTile: GaiaTileFetcher = async (tile, signal) => {
  signal?.throwIfAborted()
  // A timeout ends this attempt only. The owner signal cancels the entire queue.
  const request = new AbortController()
  let interrupt!: (reason: unknown) => void
  const interrupted = new Promise<never>((_, reject) => {
    interrupt = reason => {
      request.abort(reason)
      reject(request.signal.reason)
    }
  })
  const onAbort = () => interrupt(signal?.reason)
  signal?.addEventListener('abort', onAbort, { once: true })
  const timer = setTimeout(() => interrupt(new DOMException(`${tile.name} timed out`, 'TimeoutError')), TILE_TIMEOUT_MS)
  try {
    const download = fetch(Storage.url(gaiaTilePath(tile)), { signal: request.signal }).then(response => {
      request.signal.throwIfAborted()
      if (!response.ok) throw new Error(`${tile.name}: HTTP ${response.status}`)
      return response.arrayBuffer()
    })
    return await Promise.race([download, interrupted])
  } finally {
    clearTimeout(timer)
    signal?.removeEventListener('abort', onAbort)
  }
}

const TEXTURE_KEYS: readonly GaiaTextureKey[] = ['galaxy', 'stars', 'starsCoarse']
const RETRY_DELAYS_MS = [2000, 10000] as const

function reportGaiaLoad(result: GaiaLoadResult): void {
  if (result.aborted) {
    console.warn('[GaiaSky] Тайлы неба не найдены — скачать: npm run fetch:gaia-sky')
  } else if (result.failed.length > 0) {
    const names = result.failed
      .slice(0, 5)
      .map((tile) => tile.name)
      .join(', ')
    console.warn(`[GaiaSky] Не загружено тайлов: ${result.failed.length} (${names})`)
  }
}

/**
 * Небо Gaia (данные Брунетона): три кубмапы RGB9_E5 — галактика, звёзды
 * (суммы потока, уровни 0…6) и грубые звёзды (средние, 7…11).
 *
 * Текстуры создаются напрямую через GL: three не умеет дозаливать тайл в кусок
 * кубмапы. В three они попадают обёртками CubeTexture без изображений: путь куба
 * при version 0 привязывает properties.__webglTexture — его ставим сами;
 * __webglInit не ставится, удаляет текстуры только GaiaSky. Привязки — только
 * через renderer.state: голый gl.bindTexture рассинхронизирует кэш three.
 *
 * Одна на приложение: небо общее для всех сценариев. После восстановления
 * контекста текстуры пересоздаются, тайлы загружаются заново; CPU-копии нет.
 */
export class GaiaSky {
  private gl: WebGL2RenderingContext | null = null
  private textures: Record<GaiaTextureKey, WebGLTexture> | null = null
  private readonly wrappers: Record<GaiaTextureKey, CubeTexture> = {
    galaxy: new CubeTexture(),
    stars: new CubeTexture(),
    starsCoarse: new CubeTexture()
  }
  private tracker = new GaiaLevelTracker()
  private galaxyMinLod = GAIA_LEVELS - 1
  private started = false
  private loadController: AbortController | null = null
  /** Включает и отложенные детали. Данные загруженных тайлов остаются только на GPU. */
  private readonly pending = new Set<GaiaTile>()
  private retryTimer?: ReturnType<typeof setTimeout>
  private retryCount = 0

  public constructor(
    private readonly renderer: GaiaSkyRenderer,
    private readonly uniforms: GaiaSkyUniforms = gaiaSkyUniforms,
    private readonly fetchTile: GaiaTileFetcher = fetchGaiaTile,
    private readonly tiles: readonly GaiaTile[] = gaiaTiles()
  ) {}

  /** Смена сценария даёт ещё одну попытку, если прошлый проход завершился с пропусками. */
  public start(): Promise<GaiaLoadResult> | null {
    if (!this.started) {
      this.started = true
      this.renderer.domElement.addEventListener('webglcontextlost', this.onContextLost)
      this.renderer.domElement.addEventListener('webglcontextrestored', this.onContextRestored)
    }
    return this.load()
  }

  public dispose(): void {
    this.started = false
    this.renderer.domElement.removeEventListener('webglcontextlost', this.onContextLost)
    this.renderer.domElement.removeEventListener('webglcontextrestored', this.onContextRestored)
    this.releaseTextures()
  }

  private readonly onContextLost = (): void => {
    this.releaseTextures()
  }

  private readonly onContextRestored = (): void => {
    // Обработчик WebGLRenderer зарегистрирован первым: state/properties уже новые.
    if (this.started) void this.load()
  }

  private load(): Promise<GaiaLoadResult> | null {
    if (this.loadController || (this.textures && !this.pending.size)) return null
    const gl = this.renderer.getContext() as WebGL2RenderingContext
    if (gl.isContextLost()) return null
    const initial = !this.textures
    if (initial) this.initializeTextures(gl)
    this.cancelRetry()
    this.loadController = new AbortController()
    const { signal } = this.loadController
    return loadGaiaTiles([...this.pending], this.fetchTile, (tile, data) => this.upload(tile, data), {
      signal,
      probeFirst: this.pending.size === this.tiles.length,
      retries: initial ? undefined : 0
    }).then(result => {
      // После потери контекста уже может идти новая загрузка со своим контроллером.
      if (signal.aborted) return result
      this.loadController = null
      if (initial) reportGaiaLoad(result)
      const delay = RETRY_DELAYS_MS[this.retryCount]
      if (this.pending.size && delay !== undefined && !gl.isContextLost()) {
        this.retryTimer = setTimeout(() => {
          this.retryCount++
          void this.load()
        }, delay)
      }
      return result
    })
  }

  private initializeTextures(gl: WebGL2RenderingContext): void {
    this.gl = gl
    this.tracker = new GaiaLevelTracker()
    for (const tile of this.tiles) this.pending.add(tile)
    this.textures = {
      galaxy: this.createCube(GAIA_LEVELS, GAIA_CUBE_SIZE, true),
      stars: this.createCube(GAIA_MAX_FINE_STAR_LEVEL + 1, GAIA_CUBE_SIZE, false),
      starsCoarse: this.createCube(
        GAIA_LEVELS - GAIA_MAX_FINE_STAR_LEVEL - 1,
        GAIA_CUBE_SIZE >> (GAIA_MAX_FINE_STAR_LEVEL + 1),
        true
      )
    }
    this.applyGalaxyMinLod(GAIA_LEVELS - 1)

    for (const key of TEXTURE_KEYS) {
      const properties = this.renderer.properties.get(this.wrappers[key]) as { __webglTexture?: WebGLTexture }
      properties.__webglTexture = this.textures[key]
    }
    this.uniforms.uGaiaGalaxy.value = this.wrappers.galaxy
    this.uniforms.uGaiaStars.value = this.wrappers.stars
    this.uniforms.uGaiaStarsCoarse.value = this.wrappers.starsCoarse
  }

  private cancelRetry(): void {
    clearTimeout(this.retryTimer)
    this.retryTimer = undefined
  }

  private releaseTextures(): void {
    this.cancelRetry()
    this.retryCount = 0
    this.pending.clear()
    this.loadController?.abort()
    this.loadController = null
    const gl = this.gl
    const textures = this.textures
    for (const key of TEXTURE_KEYS) {
      // При потере контекста GL уже уничтожил объекты; старые handles не удаляем.
      if (gl && textures && !gl.isContextLost()) {
        gl.deleteTexture(textures[key])
      }
      this.renderer.properties.remove(this.wrappers[key])
    }
    this.gl = null
    this.textures = null
    this.uniforms.uGaiaGalaxy.value = null
    this.uniforms.uGaiaStars.value = null
    this.uniforms.uGaiaStarsCoarse.value = null
    this.uniforms.uGaiaMinLod.value = GAIA_LEVELS
    this.galaxyMinLod = GAIA_LEVELS - 1
  }

  private createCube(levels: number, size: number, linear: boolean): WebGLTexture {
    const gl = this.gl!
    const cube = gl.TEXTURE_CUBE_MAP
    const texture = gl.createTexture()!
    this.renderer.state.bindTexture(cube, texture)
    gl.texStorage2D(cube, levels, gl.RGB9_E5, size, size)
    gl.texParameteri(cube, gl.TEXTURE_MIN_FILTER, linear ? gl.LINEAR_MIPMAP_LINEAR : gl.NEAREST_MIPMAP_NEAREST)
    gl.texParameteri(cube, gl.TEXTURE_MAG_FILTER, linear ? gl.LINEAR : gl.NEAREST)
    gl.texParameteri(cube, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE)
    gl.texParameteri(cube, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE)
    // У «звёзд» уровни 7…11 живут в «грубых»: читать дальше 6 нельзя
    gl.texParameteri(cube, gl.TEXTURE_MAX_LEVEL, levels - 1)
    gl.texParameterf(cube, gl.TEXTURE_MAX_LOD, levels - 1)
    const anisotropy = this.renderer.extensions.get('EXT_texture_filter_anisotropic') as {
      TEXTURE_MAX_ANISOTROPY_EXT: number
    } | null
    if (linear && anisotropy) {
      gl.texParameterf(cube, anisotropy.TEXTURE_MAX_ANISOTROPY_EXT, this.renderer.capabilities.getMaxAnisotropy())
    }
    return texture
  }

  private upload(tile: GaiaTile, data: Uint32Array): void {
    const gl = this.gl
    const textures = this.textures
    // isContextLost становится true ещё до доставки webglcontextlost.
    if (!gl || !textures || gl.isContextLost()) {
      this.loadController?.abort()
      return
    }
    // three оставляет флаги распаковки своих текстур (flipY) — сброс до своих
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false)
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false)
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 4)
    for (const upload of planGaiaUploads(tile, data)) {
      this.renderer.state.bindTexture(gl.TEXTURE_CUBE_MAP, textures[upload.texture])
      gl.texSubImage2D(
        gl.TEXTURE_CUBE_MAP_POSITIVE_X + upload.face,
        upload.level,
        upload.x,
        upload.y,
        upload.size,
        upload.size,
        gl.RGB,
        gl.UNSIGNED_INT_5_9_9_9_REV,
        upload.data
      )
    }
    this.tracker.markLoaded(tile)
    this.pending.delete(tile)
    // Читаются только полные уровни: незалитое чёрное, а не дыра в небе
    const complete = this.tracker.completeLevel()
    this.uniforms.uGaiaMinLod.value = Math.min(complete, GAIA_LEVELS)
    const galaxyMinLod = Math.min(complete, GAIA_LEVELS - 1)
    if (galaxyMinLod !== this.galaxyMinLod) this.applyGalaxyMinLod(galaxyMinLod)
  }

  private applyGalaxyMinLod(lod: number): void {
    const gl = this.gl!
    this.renderer.state.bindTexture(gl.TEXTURE_CUBE_MAP, this.textures!.galaxy)
    gl.texParameterf(gl.TEXTURE_CUBE_MAP, gl.TEXTURE_MIN_LOD, lod)
    this.galaxyMinLod = lod
  }
}
