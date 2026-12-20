import {
  Color,
  LinearFilter,
  LinearMipmapLinearFilter,
  Mesh,
  OrthographicCamera,
  PlaneGeometry,
  RepeatWrapping,
  RGBAFormat,
  Scene,
  ShaderMaterial,
  SRGBColorSpace,
  Uniform,
  WebGLRenderTarget,
  type WebGLRenderer
} from 'three'
import { Actor } from '@/core/models/Actor'
import { readRenderingData, requireRenderingData } from '@/core/helpers/renderingData'
import { resourceStorage } from '@/core/services/ResourceStorage'
import {
  proceduralDiffuseFragment,
  proceduralDiffuseVertex
} from '@/core/materials/shaders/lib/chunks/ProceduralSurface'
import { validateProceduralSurface } from '@/core/terrain/proceduralSurfaceParams'
import { proceduralSurfaceUniforms, surfaceParams } from '@/core/materials/proceduralSurfaceUniforms'
import type { IPlanetRenderingObject } from '@/core/models/types'

/**
 * Синтетический ключ текстуры рантайм-диффуза процедурного тела —
 * файловые пути ресурсов всегда без схемы (`planets/...`), поэтому
 * `procedural://` не пересекается ни с одним реальным путём.
 */
export function proceduralDiffuseKey(actorId: number): string {
  return `procedural://${actorId}/diffuse`
}

/**
 * Лестница разрешения рантайм-диффуза по радиусу тела (км). Дублирует
 * `scripts/lib/batchBodyRules.ts::resolutionCeiling` — импорт из scripts в
 * src запрещён (граница пакетов скрипт/движок), а сама лестница здесь
 * своя, под размер полноэкранного диффуза, а не потолок исходной карты
 * батча: три ступени вместо потолка. Менять синхронно с ревью лестницы
 * батча, если она пересматривается.
 */
function resolutionFor(radiusKm: number): [width: number, height: number] {
  if (radiusKm >= 1000) return [4096, 2048]
  if (radiusKm >= 200) return [2048, 1024]

  return [1024, 512]
}

type ProceduralParams = ReturnType<typeof surfaceParams>

/**
 * Один полноэкранный проход на тело сохраняет альбедо пород и высоту
 * ударных бассейнов в WebGLRenderTarget. Геометрия прохода и программа
 * переиспользуются до разборки сценария. Текстуры живут раздельно в
 * `resourceStorage` под синтетическими ключами `proceduralDiffuseKey`.
 *
 * Рендерит один раз на актора: повторный `ensureDiffuse` — no-op по факту
 * присутствия ключа в `resourceStorage`. Владение рендерером — по
 * прецеденту `BrunetonAtmosphere`: конструктор принимает `WebGLRenderer`
 * снаружи (DI), сам его не создаёт и не диспоузит.
 *
 * Палитра пишется в `uPalette` как есть (`new Color(hex)` — линейное
 * значение из sRGB-строки), а таргет помечен `SRGBColorSpace`: тонкая
 * цветопередача палитры — ручка приёмки, не механики генератора.
 */
class ProceduralSurfaceGenerator {
  private readonly scene = new Scene()
  private readonly camera = new OrthographicCamera(-1, 1, 1, -1, 0, 1)
  private pass?: Mesh<PlaneGeometry, ShaderMaterial>
  private readonly targets: Map<number, WebGLRenderTarget> = new Map()
  /** Параметры каждого таргета — для повторного рендера после потери контекста */
  private readonly params: Map<number, ProceduralParams> = new Map()

  public constructor(private readonly renderer: WebGLRenderer) {
    // Синглтон на сессию: слушатель живёт столько же, как у HeightFieldGate.
    // Опциональный вызов: заглушки рендерера в тестах отдают domElement без addEventListener
    this.renderer.domElement?.addEventListener?.('webglcontextrestored', this.onContextRestored)
  }

  /** Submit the link while textures load. The first draw joins it normally,
   * so no timer or promise can outlive a cancelled scenario. */
  public prepare(actors: Iterable<Actor>): void {
    if (this.pass) return
    for (const actor of actors) {
      if (!readRenderingData<IPlanetRenderingObject>(actor)?.proceduralSurface) continue
      if (!this.renderer.extensions.has('KHR_parallel_shader_compile')) return
      this.ensurePass()
      // Three keys the program by output colour space. Compiling against
      // the screen would miss the cache on the first offscreen draw.
      const target = new WebGLRenderTarget(1, 1, { depthBuffer: false })
      target.texture.colorSpace = SRGBColorSpace
      const previous = this.renderer.getRenderTarget()
      try {
        this.renderer.setRenderTarget(target)
        this.renderer.compile(this.scene, this.camera)
      } finally {
        this.renderer.setRenderTarget(previous)
        target.dispose()
      }
      return
    }
  }

  public ensureDiffuse(actor: Actor): string {
    const actorId = actor.getAttribute('id', -1) as number
    const key = proceduralDiffuseKey(actorId)

    if (resourceStorage.isExistsTexture(key)) return key

    const name = actor.getAttribute('name', String(actorId)) as string
    const data = requireRenderingData<IPlanetRenderingObject>(actor, 'ProceduralSurfaceGenerator', name)
    const params = surfaceParams(actor, validateProceduralSurface(data.proceduralSurface, name))

    const radiusKm = (actor.physicalObject?.getAttribute('radius') as number | undefined) ?? 0
    const [width, height] = resolutionFor(radiusKm)

    const target = new WebGLRenderTarget(width, height, {
      format: RGBAFormat,
      depthBuffer: false,
      generateMipmaps: true,
      minFilter: LinearMipmapLinearFilter,
      magFilter: LinearFilter
    })
    target.texture.wrapS = RepeatWrapping
    target.texture.colorSpace = SRGBColorSpace
    target.texture.name = key

    try {
      this.render(target, params)
    } catch (error) {
      target.dispose()
      throw error
    }

    this.targets.set(actorId, target)
    this.params.set(actorId, params)
    resourceStorage.addTexture(target.texture)

    return key
  }

  /**
   * Снимает зарегистрированные текстуры и render target'ы всех обслуженных
   * акторов. Инвариант владения teardown-арки: кто создал — тот и чистит;
   * `deleteTexture` уже диспоузит саму текстуру, `target.dispose()` — её
   * GPU-буфер.
   */
  public dispose(): void {
    for (const target of this.targets.values()) {
      resourceStorage.deleteTexture(target.texture.name)
      target.dispose()
    }

    this.targets.clear()
    this.params.clear()
    if (this.pass) {
      this.scene.remove(this.pass)
      this.pass.geometry.dispose()
      this.pass.material.dispose()
      this.pass = undefined
    }
  }

  /**
   * Потеря контекста стирает содержимое таргетов: three пересоздаёт их пустыми,
   * диффуз тела стал бы чёрным. Текстуры в resourceStorage те же — достаточно
   * перерисовать. Слушатель three зарегистрирован раньше (конструктор
   * WebGLRenderer): контекст уже готов.
   */
  private readonly onContextRestored = (): void => {
    for (const [actorId, target] of this.targets) {
      const params = this.params.get(actorId)

      if (params) this.render(target, params)
    }
  }

  private ensurePass(): Mesh<PlaneGeometry, ShaderMaterial> {
    if (!this.pass) {
      const material = new ShaderMaterial({
        vertexShader: proceduralDiffuseVertex,
        fragmentShader: proceduralDiffuseFragment
      })
      this.pass = new Mesh(new PlaneGeometry(2, 2), material)
      this.scene.add(this.pass)
    }
    return this.pass
  }

  private render(target: WebGLRenderTarget, params: ProceduralParams): void {
    const { material } = this.ensurePass()
    Object.assign(material.uniforms, {
      ...proceduralSurfaceUniforms(params),
      uFieldFrequency: new Uniform(params.frequencyPerRadius),
      uFieldOctaves: new Uniform(params.octaves),
      uFieldGain: new Uniform(params.gain),
      uFieldLacunarity: new Uniform(params.lacunarity),
      uFieldContrast: new Uniform(params.contrast),
      uPalette: new Uniform(params.palette.map((hex) => new Color(hex)))
    })
    material.uniformsNeedUpdate = true

    const previous = this.renderer.getRenderTarget()
    try {
      this.renderer.setRenderTarget(target)
      this.renderer.render(this.scene, this.camera)
    } finally {
      this.renderer.setRenderTarget(previous)
    }
  }
}

export { ProceduralSurfaceGenerator }
