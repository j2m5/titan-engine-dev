import { Color, type Quaternion, Vector3, Vector4 } from 'three'
import { primaryOf } from '@/core/bodyInfo/primaryOf'
import { resolveLightTint } from '@/core/helpers/lightSource'
import type { Actor } from '@/core/models/Actor'
import { AllowedCategories } from '@/core/models/types'
import { lambertPhase } from '@/core/renderables/utils/planetImpostorMath'
import { surfacePreviewColor } from '@/core/textures/surfacePreview'

// Геометрическое альбедо в видимом свете, в порядке actorId.
// https://ssd.jpl.nasa.gov/planets/phys_par.html
const geometricAlbedo: ReadonlyMap<number, number> = new Map([
  [7, 0.367], [10, 0.52], [11, 0.47], [12, 0.51], [13, 0.41], [14, 0.30], [17, 0.84]
])

export function planetshinePrimaryId(model: Actor): number | undefined {
  if (model.getAttribute?.('categoryId') !== AllowedCategories.planet) return undefined
  const primary = primaryOf(model)
  return primary?.getAttribute('categoryId') === AllowedCategories.planet ? primary.getAttribute('id') : undefined
}

function previewColor(model: Actor): Color | undefined {
  const key = model.resources.where('resourceType', 'diffuse').first()?.getAttribute('path')
  const hex = key && surfacePreviewColor(key)
  return hex ? new Color(hex) : undefined
}

function luminance(c: Color): number {
  return 0.2126 * c.r + 0.7152 * c.g + 0.0722 * c.b
}

/** Одна опорная яркость для всех фрагментов, от миниатюры до ближнего патча. */
function receiverBrightness(model: Actor): number {
  const color = previewColor(model)
  return color ? Math.max(0.12, luminance(color)) : 0.35
}

/** Средний цвет диска доступен до загрузки текстур. У вымышленных тел его яркость заменяет альбедо. */
export function planetReflectance(model: Actor): Color {
  const hex = model.getAttribute('color', '')
  const color = previewColor(model) ?? new Color(hex && /^#[0-9a-f]{6}$/i.test(hex) ? hex : '#aaaaaa')
  const mean = luminance(color)
  if (mean === 0) return color
  const albedo = geometricAlbedo.get(model.getAttribute('id', -1)) ?? mean
  // Облака и дымка смягчают цвет грунта. Ограничиваем цветность, сохраняя
  // яркость, иначе красная карта Явина подавляет два канала в тенях.
  const peak = Math.max(color.r, color.g, color.b) / mean
  const saturation = Math.min(0.62, 0.65 / Math.max(peak - 1, 0.01))
  return color
    .lerp(new Color(mean, mean, mean), 1 - saturation)
    .multiplyScalar(albedo / mean)
    .multiply(resolveLightTint(model).color)
}

/** Один снимок на спутник, общий для поверхности и позднего обновления точки по камере. */
export class Planetshine {
  /** Направление к планете в мировых осях для точки-импостора. */
  public readonly toPrimary = new Vector3()
  /** xyz — от центра спутника к планете в осях поверхности, w — её радиус. */
  public readonly source = new Vector4(0, 0, 0, 0)
  /** Отношение освещённости к прямому свету звезды в центре спутника, linear RGB. */
  public readonly light = new Color(0, 0, 0)
  public exposure = 1
  private readonly offset = new Vector3()
  private readonly brightness: number

  public constructor(public readonly primaryId: number, model: Actor) {
    this.brightness = receiverBrightness(model)
  }

  public get intensity(): number {
    return luminance(this.light)
  }

  public sample(
    center: Vector3, primary: Vector3, radius: number, reflectance: Color, inverse: Quaternion
  ): void {
    const delta = this.toPrimary.subVectors(primary, center)
    const d2 = delta.lengthSq()
    if (!(radius > 0 && d2 > radius * radius && primary.lengthSq() > 0)) {
      this.source.set(0, 0, 0, 0)
      this.light.setRGB(0, 0, 0)
      this.exposure = 1
      return
    }

    // Звезда в нуле. У близкой планеты видно меньше полусферы. Делим
    // косинус фазы на косинус её углового радиуса, чтобы фазовая кривая
    // достигала нуля при заходе последнего освещённого края за лимб.
    const mu = primary.dot(delta) / Math.sqrt(primary.lengthSq() * (d2 - radius * radius))
    const phase = mu <= -1 ? 0 : lambertPhase(Math.acos(Math.min(1, mu)))
    const flux = phase * radius * radius / d2
    this.light.copy(reflectance).multiplyScalar(flux)
    // Слабый земной свет на тёмном реголите теряется в нижнем участке AgX.
    // Сжимаем диапазон только этой компоненты один раз на спутник, без
    // зависимости от камеры. После предела усиления свет снова падает как 1/d².
    const level = Math.max(1e-6, this.intensity * this.brightness)
    this.exposure = Math.min(850, Math.pow(0.055 / level, 0.8))
    const local = this.offset.copy(delta).applyQuaternion(inverse)
    this.source.set(local.x, local.y, local.z, radius)
  }
}
