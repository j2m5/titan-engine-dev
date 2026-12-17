type SpectralClass = 'L' | 'T' | 'Y'
type Subtype = 0 | 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9

export type BrownDwarfSpectralType = `${SpectralClass}${'' | Subtype | `${Subtype}.5`}`

export function isBrownDwarfSpectralType(value: unknown): value is BrownDwarfSpectralType {
  return typeof value === 'string' && /^[LTY](?:\d(?:\.5)?)?$/.test(value)
}

/** Координата для интерполяции профилей L0…T0…Y0. Без цифры берём представителя класса. */
export function brownDwarfSequence(type: BrownDwarfSpectralType): number {
  const subtype = type.length > 1 ? Number(type.slice(1)) : type === 'Y' ? 0.5 : 5

  if (type.startsWith('Y')) return 20 + subtype
  if (type.startsWith('T')) return 10 + subtype

  return subtype
}

/** Спектральный тип задаётся по спектру. Из температуры его однозначно восстановить нельзя. */
export function brownDwarfSpectralType(value: unknown): BrownDwarfSpectralType | undefined {
  return isBrownDwarfSpectralType(value) ? value : undefined
}
