import { NEBULA_MAX_LOBES, NEBULA_MORPHOLOGY_IDS, NEBULA_SHAPE_IDS } from './NebulaParams'

const NEBULA_SHAPES = new Set<string>(Object.keys(NEBULA_SHAPE_IDS))
const NEBULA_PRESET_NAMES = new Set(['emission', 'reflection', 'dark'])
const HEX_COLOR = /^#[0-9a-fA-F]{6}$/

function isPositiveTriple(value: unknown): boolean {
  return (
    Array.isArray(value) &&
    value.length === 3 &&
    value.every((n: unknown) => typeof n === 'number' && Number.isFinite(n) && n > 0)
  )
}

/** Сужение свободного JSON до объекта: null, массивы и примитивы дают undefined */
function asRecord(value: unknown): Record<string, unknown> | undefined {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>) : undefined
}

/** Shared by database generation and the editor before converting a draft to Three.js values. */
export function nebulaDataProblems(data: Record<string, unknown>): string[] {
  const problems: string[] = []
  const bad = (field: string, reason: string): void => { problems.push(`${field} ${reason}`) }
  const size = data.size
  if (typeof size !== 'number' || !Number.isFinite(size) || size <= 0) {
    bad('size', 'must be a positive number (astronomical units)')
  }

  const shape = data.shape
  if (shape !== undefined && (typeof shape !== 'string' || !NEBULA_SHAPES.has(shape))) {
    bad('shape', `must be one of: ${[...NEBULA_SHAPES].join(', ')}`)
  }

  const morphology = data.morphology
  if (morphology !== undefined && (typeof morphology !== 'string' || !Object.hasOwn(NEBULA_MORPHOLOGY_IDS, morphology))) {
    bad('morphology', `must be one of: ${Object.keys(NEBULA_MORPHOLOGY_IDS).join(', ')}`)
  }

  const preset = data.preset
  if (preset !== undefined && (typeof preset !== 'string' || !NEBULA_PRESET_NAMES.has(preset))) {
    bad('preset', `must be one of: ${[...NEBULA_PRESET_NAMES].join(', ')}`)
  }

  if (data.axisRatios !== undefined && !isPositiveTriple(data.axisRatios)) {
    bad('axisRatios', 'must be a triple of positive finite numbers')
  }

  const palette = asRecord(data.palette)
  const dust = asRecord(data.dust)
  if (data.palette !== undefined && !palette) bad('palette', 'must be an object')

  const noise = asRecord(data.noise)
  const quality = asRecord(data.quality)
  if (data.noise !== undefined && !noise) bad('noise', 'must be an object')
  if (data.quality !== undefined && !quality) bad('quality', 'must be an object')
  const range = (field: string, value: unknown, min: number, max: number) => {
    if (value !== undefined && (typeof value !== 'number' || !Number.isFinite(value) || value < min || value > max)) {
      bad(field, `must be within [${min}, ${max}]`)
    }
  }
  range('noise.filamentStrength', noise?.filamentStrength, 0, 1)
  range('noise.filamentFrequency', noise?.filamentFrequency, 0.01, 32)
  if (noise?.filamentSeed != null && !Number.isInteger(noise.filamentSeed)) bad('noise.filamentSeed', 'must be an integer or null')
  range('quality.deferBelowPx', quality?.deferBelowPx, 0, 32)
  if (quality?.adaptive !== undefined && typeof quality.adaptive !== 'boolean') bad('quality.adaptive', 'must be a boolean')

  const checkEntries = (
    field: string, value: unknown, check: (entry: Record<string, unknown>, path: string) => void
  ): void => {
    if (value === undefined) return
    if (!Array.isArray(value)) {
      bad(field, 'must be an array')
      return
    }
    const limit = field === 'palette.stops' ? 4 : NEBULA_MAX_LOBES
    if (value.length > limit) bad(`${field}[${limit}]`, `exceeds the limit of ${limit} entries`)
    value.forEach((entry: unknown, index: number) => {
      const path = `${field}[${index}]`
      const record = asRecord(entry)
      if (!record) bad(path, 'must be an object')
      else check(record, path)
    })
  }

  for (const field of ['lobes', 'cavities']) {
    checkEntries(field, data[field], (entry, path) => {
      if (entry.center !== undefined && (!Array.isArray(entry.center) || entry.center.length !== 3 ||
        !entry.center.every((n: unknown) => typeof n === 'number' && Number.isFinite(n)))) {
        bad(`${path}.center`, 'must be a triple of finite numbers')
      }
      const numbers = field === 'lobes' ? ['radius', 'weight', 'seed'] : ['radius', 'strength']
      for (const key of numbers) {
        if (entry[key] !== undefined && (typeof entry[key] !== 'number' || !Number.isFinite(entry[key]))) {
          bad(`${path}.${key}`, 'must be a finite number')
        }
      }
    })
  }

  const colors: Array<[string, unknown]> = [
    ['palette.secondary', palette?.secondary],
    ['dust.color', dust?.color]
  ]

  let previous = -1
  checkEntries('palette.stops', palette?.stops, (stop, path) => {
    if (typeof stop.color !== 'string' || !HEX_COLOR.test(stop.color)) {
      bad(`${path}.color`, 'must be a "#rrggbb" hex color string')
    }
    const t = stop.t
    if (typeof t !== 'number' || !Number.isFinite(t) || t < 0 || t > 1) {
      bad(`${path}.t`, 'must be a number within [0, 1]')
    } else {
      // Positions are uploaded as float32. Equal endpoints make smoothstep undefined.
      if (Math.fround(t) <= previous) bad(`${path}.t`, 'must increase from the previous color stop')
      previous = Math.fround(t)
    }
  })

  for (const [field, value] of colors) {
    if (value !== undefined && (typeof value !== 'string' || !HEX_COLOR.test(value))) {
      bad(field, 'must be a "#rrggbb" hex color string')
    }
  }
  return problems
}
