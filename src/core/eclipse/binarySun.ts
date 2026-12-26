import { Color, type Object3D, Vector3 } from 'three'
import { toThreeJSUnits } from '@/core/helpers/scaling'
import { colorTemperatureToRGB, normalizeColor, srgbColorToLinear } from '@/core/materials/shaders/lib/helpers'
import type { Actor } from '@/core/models/Actor'
import { AllowedCategories } from '@/core/models/types'
import type { Candidate } from './eclipseMath'

type StarNode = Object3D & { model: Actor }

/** Discs only. Directions follow the live orbital nodes, including a moving barycentre. */
function stellarDisc(node: StarNode) {
  const physical = node.model.physicalObject
  const radius = toThreeJSUnits(physical?.getAttribute('radius', 0) ?? 0)
  const kelvin = physical?.getAttribute('temperature', 0) ?? 0
  if (node.model.getAttribute('categoryId') !== AllowedCategories.star || !(radius > 0 && kelvin > 0)) return
  const rgb = srgbColorToLinear(normalizeColor(colorTemperatureToRGB(kelvin)))
  const y = 0.2126 * rgb.r + 0.7152 * rgb.g + 0.0722 * rgb.b
  const disc: Candidate = { actorId: node.model.getAttribute('id')!, radius, center: [0, 0, 0] }
  return {
    node, disc, position: new Vector3(),
    spectrum: new Color(rgb.r, rgb.g, rgb.b).multiplyScalar(1 / y),
    // Only the ratio is used. Scale temperatures to keep the powers small.
    power: radius ** 2 * (kelvin / 6000) ** 4
  }
}

export function binaryStars(a: StarNode, b: StarNode) {
  const primary = stellarDisc(a)
  const secondary = stellarDisc(b)
  if (!primary || !secondary || primary.disc.actorId === secondary.disc.actorId) return
  return { primary, secondary }
}

export type BinaryStars = NonNullable<ReturnType<typeof binaryStars>>

/** One shared illumination solution for the surface, air and unresolved disc of a receiver. */
export class BinarySun {
  public readonly primaryLight = new Color()
  public readonly secondaryLight = new Color()
  public readonly primaryPosition = new Vector3()
  public readonly primaryDirection = new Vector3()
  public readonly secondaryDirection = new Vector3()
  public readonly secondaryEclipse = new Color()

  public constructor(private readonly exposure: number) {}

  public sample(pair: BinaryStars, center: Vector3): boolean {
    const { primary, secondary } = pair
    this.primaryPosition.copy(primary.position)
    const d1 = this.primaryDirection.subVectors(primary.position, center).lengthSq()
    const d2 = this.secondaryDirection.subVectors(secondary.position, center).lengthSq()
    if (!(d1 > primary.disc.radius ** 2 && d2 > secondary.disc.radius ** 2)) return false
    const a = primary.power / d1
    const b = secondary.power / d2 * this.exposure
    // Keep the existing daylight exposure. Never re-normalize after a sunset or eclipse.
    this.primaryLight.copy(primary.spectrum).multiplyScalar(a / (a + b))
    this.secondaryLight.copy(secondary.spectrum).multiplyScalar(b / (a + b))
    return true
  }
}
