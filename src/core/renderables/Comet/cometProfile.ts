/** Характерные масштабы активной кометы. Размеры задаются в километрах от ядра. */
export interface CometProfile {
  seed: number
  activity: number
  activationAu: number
  lagDays: number
  comaKm: number
  dustLengthKm: number
  ionLengthKm: number
}

export const DEFAULT_COMET: Readonly<CometProfile> = {
  seed: 1986,
  activity: 1,
  activationAu: 3.5,
  lagDays: 7,
  comaKm: 160000,
  dustLengthKm: 12000000,
  ionLengthKm: 24000000
}

// Конечные масштабы защищают и валидацию редактора, и вычисления во float на GPU.
const ranges: Record<keyof CometProfile, readonly [number, number]> = {
  seed: [0, 0xffffffff],
  activity: [0, 4],
  activationAu: [0.01, 1000],
  lagDays: [0, 365],
  comaKm: [1, 1e7],
  dustLengthKm: [1, 1e9],
  ionLengthKm: [1, 1e9]
}

export function cometProfileIssues(data: unknown): string[] {
  if (!data || typeof data !== 'object' || Array.isArray(data)) return ['must be an object']
  const issues: string[] = []
  for (const [field, [min, max]] of Object.entries(ranges)) {
    const value: unknown = Reflect.get(data, field)
    if (typeof value !== 'number' || !Number.isFinite(value) || value < min || value > max) {
      issues.push(`${field} must be a finite number in [${min}, ${max}]`)
    } else if (field === 'seed' && !Number.isInteger(value)) {
      issues.push('seed must be an integer')
    }
  }
  return issues
}
