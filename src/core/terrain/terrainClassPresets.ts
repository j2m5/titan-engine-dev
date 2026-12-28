import type { Actor } from '@/core/models/Actor'
import type { IPlanetRenderingObject } from '@/core/models/types'
import { readRenderingData } from '@/core/helpers/renderingData'
import { ICE_SURFACES } from './landformProfiles'
import { TERRAIN_CLASSES, terrainClassOf, type TerrainClass } from './terrainClass'

/** Ручки пресета; явно заданные значения тела имеют приоритет. */
export const TERRAIN_PRESET_KEYS: readonly (keyof IPlanetRenderingObject)[] = [
  'landform',
  'terrainAmbient',
  'terrainOcclusionDirect',
  'steepTint',
  'cliffMaterial',
  'midbandShade',
  'macroStreakStrength',
  'macroTerraceStrength',
  'iceGlintStrength',
  'frostStrength',
  'frostLineMeters',
  'frostLineWidthMeters',
  'frostPolarDropMeters',
  'frostAspectMeters',
  'frostSlopeMax',
  'frostColor',
  'bedrockStrength',
  'bedrockStepMeters',
  'bedrockWeathering',
  'boulderDensity'
]

const ICE: Readonly<Partial<IPlanetRenderingObject>> = {
  terrainAmbient: 0.22,
  terrainOcclusionDirect: 0.25,
  steepTint: 0xd9d9d9,
  midbandShade: 0.35,
  macroTerraceStrength: 0.2,
  iceGlintStrength: 0.35,
  bedrockStrength: 0.25,
  bedrockWeathering: 0.58,
  boulderDensity: 0.68
}

/** Стартовые значения облика по классам; незаданное — дефолт резолвера. */
export const TERRAIN_CLASS_PRESETS: Readonly<Record<TerrainClass, Readonly<Partial<IPlanetRenderingObject>>>> = {
  'rocky-airless': {
    landform: 'impact',
    cliffMaterial: 'fractured',
    terrainAmbient: 0.1,
    bedrockStrength: 0.3,
    bedrockWeathering: 0.85,
    boulderDensity: 0.85
  },
  'rocky-atmosphere': {
    landform: 'eroded',
    terrainAmbient: 0.18,
    cliffMaterial: 'fractured',
    midbandShade: 0.4,
    macroTerraceStrength: 0.4,
    bedrockStrength: 0.28,
    bedrockWeathering: 1,
    boulderDensity: 0.65
  },
  'ice-airless': { ...ICE, landform: 'ice-craters' },
  'ice-atmosphere': { ...ICE, landform: 'ice-plains' },
  'sand-atmosphere': {
    landform: 'aeolian',
    terrainAmbient: 0.18,
    macroStreakStrength: 0.7,
    macroTerraceStrength: 0.3,
    bedrockStrength: 0.35,
    bedrockWeathering: 0.9,
    boulderDensity: 0.75
  },
  'sand-airless': {
    landform: 'impact',
    terrainAmbient: 0.12,
    bedrockStrength: 0.32,
    bedrockWeathering: 0.9,
    boulderDensity: 0.65
  },
  // тёмный набор: steepTint осветляет камень, иначе он не читается
  'volcanic-atmosphere': {
    landform: 'volcanic',
    terrainAmbient: 0.16,
    cliffMaterial: 'jointed',
    steepTint: 0xf2f2f2,
    bedrockStrength: 0.36,
    bedrockWeathering: 0.7,
    boulderDensity: 0.7
  },
  'volcanic-airless': {
    landform: 'volcanic',
    terrainAmbient: 0.1,
    cliffMaterial: 'jointed',
    steepTint: 0xf2f2f2,
    bedrockStrength: 0.36,
    bedrockWeathering: 0.7,
    boulderDensity: 0.7
  }
}

const FALLBACK: IPlanetRenderingObject = { bumpScale: 0, emission: 1 }

export function validateTerrainClass(value: unknown, context: string): asserts value is TerrainClass | 'none' {
  if (value !== 'none' && !TERRAIN_CLASSES.some(cls => cls === value)) {
    throw new Error(`terrainClass ${context}: неизвестный класс ${String(value)}`)
  }
}

/** Данные облика тела: пресет класса под данными тела; `terrainClass` в данных переопределяет вывод, 'none' — без пресета. */
export function terrainDataOf(model: Actor): IPlanetRenderingObject {
  const raw = readRenderingData<IPlanetRenderingObject>(model)
  const override = raw?.terrainClass
  if (override !== undefined) validateTerrainClass(override, model.getAttribute?.('name', '?') ?? '?')
  const cls = override === 'none' ? null : (override ?? terrainClassOf(model))
  const base = raw ?? FALLBACK
  if (cls === null) return base
  const preset = TERRAIN_CLASS_PRESETS[cls]
  const ownerId = model.renderingObject?.getAttribute('actorId') ?? model.getAttribute?.('id')
  const landform = cls.startsWith('ice-') && typeof ownerId === 'number' ? ICE_SURFACES[ownerId] : undefined
  const radius = model.physicalObject?.getAttribute('radius')
  const radiusKm = typeof radius === 'number' && Number.isFinite(radius) && radius > 0 ? radius : 3390
  // A small moon must not inherit kilometre-scale strata. Explicit body data still wins.
  const scale =
    (preset.bedrockStrength ?? 0) > 0 ? { bedrockStepMeters: Math.max(80, Math.min(800, radiusKm * 0.24)) } : {}
  return { ...preset, ...scale, ...(landform && { landform }), ...base }
}
