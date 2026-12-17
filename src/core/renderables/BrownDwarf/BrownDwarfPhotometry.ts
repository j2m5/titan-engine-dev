import { smoothstep } from 'three/src/math/MathUtils'
import { buildStarPalette, mixColor, visibleBandRadianceRatio } from '@/core/materials/shaders/lib/helpers'
import type { Colorable } from '@/core/models/types'
import { brownDwarfSequence } from '@/core/models/brownDwarfSpectrum'
import {
  BROWN_DWARF_CLOUD_DIM, BROWN_DWARF_DECK_PLUM, BROWN_DWARF_PALETTE_SPREAD_K,
  type BrownDwarfParameters
} from './BrownDwarfParameters'

/**
 * Ориентировочное отражение белого света, линейный RGB. Это модельные
 * цвета слоёв, а не измерения альбедо конкретных объектов.
 * См. docs/brown-dwarf-spectra.md.
 */
const L = {
  cloud: { r: 0.32, g: 0.17, b: 0.085 },
  gap: { r: 0.067, g: 0.031, b: 0.018 },
  haze: { r: 0.26, g: 0.18, b: 0.13 }
}
const T = {
  cloud: { r: 0.38, g: 0.295, b: 0.205 },
  gap: { r: 0.018, g: 0.032, b: 0.062 },
  haze: { r: 0.11, g: 0.18, b: 0.32 }
}
const Y = {
  cloud: { r: 0.49, g: 0.61, b: 0.68 },
  gap: { r: 0.016, g: 0.102, b: 0.17 },
  haze: { r: 0.12, g: 0.29, b: 0.42 }
}

function scale(c: Colorable, gain: number): Colorable {
  return { r: gain * c.r, g: gain * c.g, b: gain * c.b }
}

export function brownDwarfAppearance(params: BrownDwarfParameters) {
  const { temperature, spectralType, deckTint } = params
  // В старых сценах интерполируем оптику по температуре без присвоения типа.
  const index = spectralType ? brownDwarfSequence(spectralType) : undefined
  const lateT = index === undefined ? 1 - smoothstep(temperature, 720, 1200) : smoothstep(index, 9, 18)
  const cold = index === undefined ? 1 - smoothstep(temperature, 400, 650) : smoothstep(index, 18, 20.5)
  const reflect = (layer: keyof typeof L): Colorable => mixColor(mixColor(L[layer], T[layer], lateT), Y[layer], cold)

  // При переходе L/T силикатная облачность оседает. Более холодные
  // конденсаты могут снова увеличить толщу в поздних T и Y.
  const depth = 1 - 0.38 * lateT + 0.26 * cold
  const palette = buildStarPalette(temperature, BROWN_DWARF_PALETTE_SPREAD_K)
  const deep = buildStarPalette(temperature, 2 * BROWN_DWARF_PALETTE_SPREAD_K).hot
  // Палитра задаёт оттенок. Яркость ниже экспозиции перехода L/T
  // следует отношению Bλ при 550 нм для всех слоёв, включая дымку.
  const gain = Math.min(1, visibleBandRadianceRatio(temperature, 1200))
  const cloud = scale(mixColor(palette.cool, BROWN_DWARF_DECK_PLUM, deckTint), gain * BROWN_DWARF_CLOUD_DIM)

  return {
    hot: scale(palette.hot, gain),
    deep: scale(deep, gain),
    cloud,
    high: scale(cloud, 0.45),
    opticalDepth: params.opticalDepth * depth,
    cloudAlbedo: reflect('cloud'),
    gapAlbedo: reflect('gap'),
    hazeAlbedo: reflect('haze')
  }
}
