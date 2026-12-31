/** Сдвиг широты, растяжение поясов, долготный сдвиг потока в долях карты и фаза в радианах. */
export type ZonalFlow = readonly [bias: number, spread: number, drift: number, phase: number]

/** Отклик карты при наблюдении из космоса. Все яркости заданы в линейном RGB. */
export interface DiscMaterial {
  /** Медиана яркости исходной карты, вокруг которой меняется контраст. */
  readonly pivot: number
  readonly contrast: number
  readonly detail: number
  readonly saturation: number
  readonly brightness: number
  /** Доля диффузного рассеяния в дополнение к реголиту. */
  readonly diffuse: number
  readonly frost: number
  readonly gloss: number
  readonly landCover?: 'rainforest'
  readonly bands?: {
    readonly strength: number
    readonly stretch: number
    readonly seed: number
    readonly zonalFlow?: ZonalFlow
    /** Центр вихря в UV исходной карты и его цветовой отклик. */
    readonly storm?: readonly [u: number, v: number, warmth: number]
    /** Отдельная область циркуляции у внесолнечных тел, ширина в радианах. */
    readonly vortex?: readonly [u: number, v: number, radius: number, contrast: number]
  }
}

function rock(pivot: number, overrides: Partial<DiscMaterial> = {}): DiscMaterial {
  return { pivot, contrast: 1.09, detail: 0.26, saturation: 1.06, brightness: 1, diffuse: 0.29, frost: 0, gloss: 0, ...overrides }
}

function ice(pivot: number, overrides: Partial<DiscMaterial> = {}): DiscMaterial {
  return rock(pivot, { contrast: 1.21, detail: 0.42, saturation: 1.12, diffuse: 0.52, frost: 0.48, gloss: 0.44, ...overrides })
}

function giant(pivot: number, bands: NonNullable<DiscMaterial['bands']>, overrides: Partial<DiscMaterial>): DiscMaterial {
  return rock(pivot, { contrast: 1.42, detail: 0.54, saturation: 1.17, diffuse: 0, bands, ...overrides })
}

// Один и тот же файл может обслуживать разные миры. Привязка, как и для рельефа,
// к актору, чтобы выбор спутника или сценария не менял чужие материалы.
const materials: Readonly<Partial<Record<number, DiscMaterial>>> = {
  5: rock(0.156),
  6: rock(0.543, { contrast: 1.36, detail: 0.56 }),
  7: rock(0.105, { contrast: 1.03, detail: 0.12, saturation: 1.04 }),
  8: rock(0.174, { contrast: 1.06, detail: 0.17, saturation: 1.03 }),
  9: rock(0.078, { contrast: 1.56, detail: 0.58, brightness: 1.08 }),
  10: giant(0.393, { strength: 0.115, stretch: 4.5, seed: 2, storm: [0.85, 0.379, 1] }, { saturation: 1.38 }),
  11: giant(0.285, { strength: 0.088, stretch: 7.5, seed: 9 }, { contrast: 1.34, saturation: 1.23 }),
  12: giant(0.423, { strength: 0.048, stretch: 9, seed: 11 }, { contrast: 1.76, saturation: 0.95 }),
  13: giant(0.202, { strength: 0.105, stretch: 6, seed: 15, storm: [0.329, 0.392, -1] }, { contrast: 1.86, saturation: 1.02 }),
  14: ice(0.627, { contrast: 1.04, detail: 0.26, frost: 0.22, gloss: 0.28 }),
  15: ice(0.292, { contrast: 1.05, detail: 0.18, frost: 0.62 }),
  16: ice(0.118, { contrast: 1.04, detail: 0.16, frost: 0.22 }),
  17: ice(0.684, { contrast: 1.02, detail: 0.23, diffuse: 0.73, frost: 0.86, gloss: 0.16 }),
  18: ice(0.1, { contrast: 1.04, detail: 0.16, frost: 0.14 }),
  19: rock(0.172, { contrast: 1.05, detail: 0.16, diffuse: 0.18 }),
  20: rock(0.277, { contrast: 1.06, saturation: 1.09 }),
  21: ice(0.319, { contrast: 1.14, detail: 0.28, frost: 0.32 }),
  22: ice(0.434),
  23: ice(0.293, { frost: 0.24, diffuse: 0.36 }),
  24: ice(0.352, { contrast: 1.37, detail: 0.56 }),
  25: ice(0.873, { contrast: 2.45, detail: 1.08, diffuse: 0.84, frost: 0.96, brightness: 0.89 }),
  26: ice(0.613, { contrast: 1.94, detail: 0.79, diffuse: 0.71, frost: 0.78 }),
  27: ice(0.497, { diffuse: 0.64 }),
  28: ice(0.596, { diffuse: 0.66 }),
  29: rock(0.155, { contrast: 1, detail: 0.1, saturation: 1 }),
  30: ice(0.556, { contrast: 1.02, detail: 0.16, frost: 0.27, diffuse: 0.42 }),
  31: ice(0.367, { contrast: 1.49, detail: 0.57 }),
  32: ice(0.149, { contrast: 1.58, detail: 0.66 }),
  33: ice(0.02, { contrast: 1.65, detail: 0.68, brightness: 1.42, frost: 0.32, diffuse: 0.38 }),
  34: ice(0.331, { contrast: 1.39 }),
  35: ice(0.176, { contrast: 1.34 }),
  36: ice(0.568, { frost: 0.29, saturation: 1.25 }),
  37: ice(0.397, { frost: 0.37 }),
  38: ice(0.187, { contrast: 1.07, detail: 0.29, brightness: 0.88, frost: 0.43, gloss: 0.93 }),
  44: giant(0.29, { strength: 0.088, stretch: 7, seed: 5, zonalFlow: [-0.051, 0.053, 0.085, 1], vortex: [0.751, 0.358, 0.122, -0.43] }, { saturation: 1.1 }),
  57: giant(0.29, { strength: 0.126, stretch: 4, seed: 19, vortex: [0.242, 0.566, 0.189, 0.59] }, { contrast: 1.55, saturation: 1.23 }),
  62: rock(0.357),
  63: giant(0.225, { strength: 0.082, stretch: 7, seed: 8, vortex: [0.475, 0.416, 0.105, 0.52] }, { contrast: 1.26 }),
  64: giant(0.199, { strength: 0.091, stretch: 5, seed: 16, vortex: [0.513, 0.602, 0.149, -0.46] }, { contrast: 1.56 }),
  73: rock(0.372),
  82: giant(0.215, { strength: 0.114, stretch: 5, seed: 21, vortex: [0.348, 0.435, 0.194, 0.64] }, { saturation: 1.2 }),
  83: rock(0.205, { detail: 0.14, contrast: 1.04, landCover: 'rainforest' }),
  88: rock(0.195),
  90: giant(0.227, { strength: 0.104, stretch: 7, seed: 26, vortex: [0.547, 0.23, 0.139, 0.41] }, { contrast: 1.81 }),
  120: giant(0.225, { strength: 0.119, stretch: 4, seed: 13, zonalFlow: [0.043, -0.047, -0.092, 4.1], vortex: [0.774, 0.611, 0.211, -0.47] }, { contrast: 1.3, saturation: 1.07 }),
  130: giant(0.199, { strength: 0.104, stretch: 8, seed: 22, zonalFlow: [0.045, 0.031, 0.095, -2], vortex: [0.81, 0.406, 0.147, 0.77] }, { contrast: 1.68 })
}

export function discMaterialFor(actorId: number): DiscMaterial | undefined {
  return materials[actorId]
}
