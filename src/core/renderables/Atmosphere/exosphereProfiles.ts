/**
 * Эффективная высота спада эмиссии и яркость касательного луча в HDR.
 * Масштабы подобраны для визуализации слабых сияний.
 */
const profiles = {
  io: { heightKm: 24, intensity: 0.098 },
  europa: { heightKm: 36, intensity: 0.078 },
  ganymede: { heightKm: 52, intensity: 0.16 },
  callisto: { heightKm: 44, intensity: 0.038 }
} as const

export type ExosphereProfile = keyof typeof profiles
export interface ExosphereParams {
  name: ExosphereProfile
  heightKm: number
  intensity: number
}

export function resolveExosphere(key: unknown): ExosphereParams | undefined {
  if (key === undefined) return
  if (typeof key !== 'string' || !Object.hasOwn(profiles, key)) {
    throw new Error(`data.exosphere must be one of ${Object.keys(profiles).join(', ')}`)
  }
  const name = key as ExosphereProfile
  return { name, ...profiles[name] }
}
