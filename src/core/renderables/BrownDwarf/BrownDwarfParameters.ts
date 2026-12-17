import { MAX_STORMS } from './BrownDwarfWeather'
import { clamp, lerp } from 'three/src/math/MathUtils'
import { Actor } from '@/core/models/Actor'
import { brownDwarfSequence, brownDwarfSpectralType, type BrownDwarfSpectralType } from '@/core/models/brownDwarfSpectrum'
import { readRenderingData } from '@/core/helpers/renderingData'
import { Colorable, IBrownDwarfRenderingObject } from '@/core/models/types'

/** Поздний L / переход L-T: на этой температуре палитра чисто красно-оранжевая */
export const BROWN_DWARF_DEFAULT_TEMPERATURE_K: number = 1600

/** Только для рендера неполной записи. При наличии измерений используем температуру из каталога. */
function fallbackTemperature(type?: BrownDwarfSpectralType): number {
  if (!type || type.startsWith('L')) return BROWN_DWARF_DEFAULT_TEMPERATURE_K
  if (type.startsWith('Y')) return 405

  return lerp(1210, 729, clamp((brownDwarfSequence(type) - 10.5) / (18 - 10.5), 0, 1))
}

/**
 * Палитра горячих просветов берётся при T + 500 K и T + 1000 K.
 * Холодный край обоих карликов Luhman 16 упирается в нижнюю границу
 * цветовой аппроксимации (1000 K).
 */
export const BROWN_DWARF_PALETTE_SPREAD_K: number = 500

/** Затемнение облачной палубы относительно цвета палубы после подмешивания deckTint */
export const BROWN_DWARF_CLOUD_DIM: number = 0.16

/**
 * Опорный цвет тонировки палубы, линейный sRGB. Синий ВЫШЕ зелёного — это и
 * отличает сливовый от тёмно-красного; при B <= G оттенок уходит обратно в
 * кирпич.
 *
 * Умножением палубу к этому цвету не привести: у чёрнотельного цвета синий
 * равен ровно нулю ниже 1900 K, а ноль умножением не поднимается. Отсюда
 * подмешивание, а не множитель.
 */
export const BROWN_DWARF_DECK_PLUM: Readonly<Colorable> = { r: 0.72, g: 0.075, b: 0.3 }

export interface BrownDwarfParameters {
  spectralType?: BrownDwarfSpectralType
  seed: number
  bandCount: number
  turbulence: number
  opticalDepth: number
  gapGlow: number
  limbDarkening: number
  gapThreshold: number
  deckSoftness: number
  deckTint: number
  parallax: number
  breathAmplitude: number
  bandWarp: number
  zonalShear: number
  fineDetail: number
  polarChaos: number
  vortexStrength: number
  stormDepth: number
  stormCount: number
  stormRadius: number
  breakup: number
  haze: number
  weatherPeriodHours: number
  temperature: number
}

/**
 * Ловушка связанных ручек: `bandWarp` — смещение широты в абсолютных единицах,
 * а ширина пояса равна 1/`bandCount`. Значит при правке числа поясов warp надо
 * масштабировать обратно пропорционально, иначе разброс ширин меняется вместе
 * с ними: половинное число поясов при прежнем warp даёт вдвое более ровные
 * пояса. Пара 4.5 / 0.16 держит ту же относительную неровность, что 9 / 0.08.
 */
export const BROWN_DWARF_DEFAULTS: Readonly<Omit<BrownDwarfParameters, 'temperature' | 'spectralType'>> = {
  seed: 4096,
  bandCount: 4.5,
  turbulence: 1.6,
  opticalDepth: 3,
  gapGlow: 3.3,
  /** Потемнение горячих просветов к лимбу, I = 1 − u·(1 − mu). */
  limbDarkening: 0.6,
  gapThreshold: 0.42,
  /** Собственная мягкость кромки облака в единицах плотности. */
  deckSoftness: 0.2,
  /**
   * Сила подмешивания палубы к BROWN_DWARF_DECK_PLUM. Трогает только палубу:
   * прогалины остаются планковскими, и палуба с прогалинами расходятся по
   * тону, а не только по светлоте. Ноль — точка отката.
   */
  deckTint: 0.5,
  parallax: 0.02,
  breathAmplitude: 0.08,
  bandWarp: 0.16,
  zonalShear: 0.5,
  fineDetail: 0.25,
  polarChaos: 0.8,
  vortexStrength: 0.35,
  /** Глубина просветов в спиральных рукавах. */
  stormDepth: 0.5,
  stormCount: 4,
  stormRadius: 0.104,
  breakup: 0.7,
  haze: 0.42,
  weatherPeriodHours: 60
}

/** Данные редактора приходят из Record<string, unknown>. Ноль у эффектов отключает их. */
export function brownDwarfParameters(actor: Actor): BrownDwarfParameters {
  const data = readRenderingData<IBrownDwarfRenderingObject>(actor) ?? {}
  const read = (key: keyof typeof BROWN_DWARF_DEFAULTS): number => {
    const value = data[key]

    return typeof value === 'number' && Number.isFinite(value) ? value : BROWN_DWARF_DEFAULTS[key]
  }
  const temperature = actor.physicalObject?.getAttribute('temperature')
  const spectralType = brownDwarfSpectralType(data.spectralType)
  const bandCount = read('bandCount')

  return {
    spectralType,
    seed: read('seed'),
    // Число поясов входит в знаменатель координаты шторма.
    bandCount: bandCount > 0 ? bandCount : BROWN_DWARF_DEFAULTS.bandCount,
    turbulence: read('turbulence'),
    // При отрицательной толще exp(-tau) превышает единицу и расходится на лимбе.
    opticalDepth: Math.max(0, read('opticalDepth')),
    gapGlow: Math.max(0, read('gapGlow')),
    limbDarkening: clamp(read('limbDarkening'), 0, 1),
    gapThreshold: clamp(read('gapThreshold'), 0, 1),
    deckSoftness: clamp(read('deckSoftness'), 0, 1),
    deckTint: clamp(read('deckTint'), 0, 1),
    parallax: read('parallax'),
    breathAmplitude: clamp(read('breathAmplitude'), 0, 1),
    bandWarp: read('bandWarp'),
    zonalShear: read('zonalShear'),
    fineDetail: read('fineDetail'),
    polarChaos: clamp(read('polarChaos'), 0, 1),
    vortexStrength: read('vortexStrength'),
    stormDepth: clamp(read('stormDepth'), 0, 1),
    stormCount: clamp(Math.trunc(read('stormCount')), 0, MAX_STORMS),
    stormRadius: clamp(read('stormRadius'), 0.02, 0.15),
    breakup: clamp(read('breakup'), 0, 1),
    haze: clamp(read('haze'), 0, 1),
    weatherPeriodHours: Math.max(0, read('weatherPeriodHours')),
    temperature: typeof temperature === 'number' && Number.isFinite(temperature) && temperature > 0
      ? temperature
      : fallbackTemperature(spectralType)
  }
}
