import { AdditiveBlending, Color, MathUtils, PerspectiveCamera, Sprite, SpriteMaterial, Vector3 } from 'three'
import { Actor } from '@/core/models/Actor'
import { celestialVertexGLSL, observerUniforms } from '@/core/graphic/effects/atmosphere/refractionShader'
import type { Planetshine } from '@/core/eclipse/planetshine'
import type { BinarySun } from '@/core/eclipse/binarySun'
import { resourceStorage } from '@/core/services/ResourceStorage'
import { config } from '@/core/framework/config'
import { IMPOSTOR_MAX_CHANNEL, impostorColorFromActor, impostorPhaseAngle, regolithPhase } from '@/core/renderables/utils/planetImpostorMath'
import { regolithParamsOf, type RegolithParams } from '@/core/terrain/regolithParams'
import { worldSizeForPixels } from '@/core/helpers/apparentSize'
import { toThreeJSUnits } from '@/core/helpers/scaling'
import { surfacePreviewColor } from '@/core/textures/surfacePreview'
import { readRenderingData } from '@/core/helpers/renderingData'
import type { IPlanetRenderingObject } from '@/core/models/types'

/**
 * У текстурных тел при приближении к порогу LOD переходим от опорной
 * яркости точки к средней яркости карты. Фаза и затмения действуют
 * на обе стороны перехода.
 */
class FakePlanet extends Sprite {
  public model: Actor
  declare public material: SpriteMaterial

  /** Линейный цвет полной фазы — считается один раз: актор не меняет цвет в рантайме. */
  public readonly baseColor: Color

  /** Закон реголита тела — тот же резолвер, что у шейдера диска. */
  private readonly regolith: RegolithParams

  /** Маркер для EclipseSystem: точка-импостор тела */
  public readonly isFakePlanet = true
  /** Затмение: множитель цвета точки (свет звезды в центре тела) — пишет EclipseSystem */
  public readonly eclipseLight = new Color(1, 1, 1)
  public planetshine?: Planetshine
  public binarySun?: BinarySun

  private readonly viewport?: Pick<HTMLCanvasElement, 'height'>
  private readonly mappedColor?: Color
  private readonly diameter: number
  private readonly bodyWorld = new Vector3()
  private readonly cameraWorld = new Vector3()

  /** Для явного масштаба сохраняется прежний числовой аргумент. */
  public constructor(model: Actor, size?: number | Pick<HTMLCanvasElement, 'height'>) {
    super()
    this.model = model
    const data = readRenderingData<IPlanetRenderingObject>(model)
    const map = data?.proceduralSurface
      ? undefined
      : model.resources.where('resourceType', 'diffuse').first()?.getAttribute('path')
    const mean = map && surfacePreviewColor(map)
    this.diameter = toThreeJSUnits(2 * (model.physicalObject?.getAttribute('radius') ?? 0))
    const tint = mean || String(model.getAttribute('color', ''))
    this.baseColor = impostorColorFromActor(tint, mean ? 0.84 : config('planetImpostor.saturation'))
    this.regolith = regolithParamsOf(model)
    if (mean && typeof size === 'object') {
      this.viewport = size
      // Средний отклик освещённого диска у ламбертовой поверхности ниже,
      // чем у реголита. Доля учитывает и рассеянный свет неба.
      this.mappedColor = new Color(mean).multiplyScalar(MathUtils.lerp(0.81, 1, this.regolith.regolithMix))
    }

    this.__setup(typeof size === 'number' ? size : undefined)
  }

  __setup(scaleFactor = 0.003): void {
    const map = resourceStorage.getTexture('star.png') ?? null

    this.material = new SpriteMaterial({
      map,
      color: this.baseColor.clone(),
      sizeAttenuation: false,
      depthWrite: false,
      blending: AdditiveBlending
    })

    // У SpriteMaterial вершинник принадлежит three. Преломляем центр до
    // расширения спрайта, чтобы минимальный размер точки остался прежним.
    this.material.onBeforeCompile = (shader) => {
      Object.assign(shader.uniforms, observerUniforms)
      shader.vertexShader =
        celestialVertexGLSL +
        shader.vertexShader.replace(/vec4\s+mvPosition\s*=[^;]+;/, '$&\n mvPosition = apparentPosition(mvPosition);')
    }

    this.scale.setScalar(scaleFactor)
  }

  public updateView(camera: PerspectiveCamera): void {
    if (this.viewport && this.viewport.height > 0) {
      // SpriteMaterial.sizeAttenuation = false компенсирует дистанцию, но сохраняет FOV.
      this.scale.setScalar(worldSizeForPixels(config('planetImpostor.lodPixels'), 1, camera.fov, this.viewport.height))
    }
    this.getWorldPosition(this.bodyWorld)
    camera.getWorldPosition(this.cameraWorld)

    const { regolithMix, oppositionSurge } = this.regolith
    // всплеск — только у тел под законом реголита, как гейт USE_REGOLITH на диске
    const surge = regolithMix > 0 ? oppositionSurge : 0
    const floor = config('planetImpostor.phaseFloor')
    const color = this.material.color.copy(this.baseColor)
    if (this.mappedColor && this.diameter > 0) {
      const projected = this.diameter / Math.max(this.bodyWorld.distanceTo(this.cameraWorld), 1e-12)
      color.lerp(this.mappedColor, MathUtils.smoothstep(projected / this.scale.x, 0.4, 1))
    }
    const binary = this.binarySun
    const view = this.cameraWorld
    const alpha = binary
      ? view.sub(this.bodyWorld).angleTo(binary.primaryDirection)
      : impostorPhaseAngle(this.bodyWorld, this.cameraWorld)
    const phase = regolithPhase(alpha, regolithMix, surge)
    const shine = this.planetshine
    if (binary) {
      const a = Math.max(phase, floor)
      const b = Math.max(regolithPhase(view.angleTo(binary.secondaryDirection), regolithMix, surge), floor)
      color.r *= a * this.eclipseLight.r + b * binary.secondaryEclipse.r
      color.g *= a * this.eclipseLight.g + b * binary.secondaryEclipse.g
      color.b *= a * this.eclipseLight.b + b * binary.secondaryEclipse.b
    } else if (shine && shine.intensity > 0) {
      // На точке видны две фазы. Отражённый свет заполняет только ночную
      // долю диска и заменяет часть минимальной яркости тонкого серпа.
      const night = 0.5 * (1 - Math.cos(alpha))
      const angle = this.cameraWorld.sub(this.bodyWorld).angleTo(shine.toPrimary)
      const reflected = night * regolithPhase(angle, regolithMix, 0) * shine.exposure
      const direct = Math.max(phase, floor - reflected * shine.intensity)
      color.r *= direct * this.eclipseLight.r + reflected * shine.light.r
      color.g *= direct * this.eclipseLight.g + reflected * shine.light.g
      color.b *= direct * this.eclipseLight.b + reflected * shine.light.b
    } else {
      color.multiplyScalar(Math.max(phase, floor)).multiply(this.eclipseLight)
    }

    // всплеск не уводит точку в блум: масштаб цвета целиком, оттенок сохраняется
    const peak = Math.max(color.r, color.g, color.b)
    if (peak > IMPOSTOR_MAX_CHANNEL) color.multiplyScalar(IMPOSTOR_MAX_CHANNEL / peak)
  }
}

export { FakePlanet }
