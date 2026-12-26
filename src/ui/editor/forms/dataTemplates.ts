import type { IPlanetRenderingObject, IPulsarRenderingObject, IWhiteDwarfRenderingObject } from '@/core/models/types'
import {
  DEFAULT_HORIZON_SHIMMER,
  EARTH_REFRACTIVITY,
  EARTH_SOLAR,
  EMPTY_LAYER,
  expLayer
} from '@/core/renderables/Atmosphere/AtmosphereConfig'
import { DEFAULT_COMET } from '@/core/renderables/Comet/cometProfile'
import { BROWN_DWARF_DEFAULTS } from '@/core/renderables/BrownDwarf/BrownDwarfParameters'

/**
 * Заготовки renderingObject.data по категориям.
 *
 * Поле data — свободный JSON: схема БД не различает конфиги по категориям,
 * поэтому новая запись раньше начиналась с дефолта планеты, который для
 * кольца или туманности приходилось стирать и набирать блоб руками.
 *
 * Шаблоны обязаны проходить валидатор — это закреплено тестом.
 */

export interface DataTemplate {
  /** ключ опции селекта */
  value: string
  /** подпись в селекте */
  label: string
  data: unknown
}

export const renderingDataTemplates: DataTemplate[] = [
  {
    value: 'planet',
    label: 'planet',
    data: { emission: 1, bumpScale: 0 }
  },
  {
    value: 'ocean',
    label: 'planet · ocean',
    data: {
      emission: 1,
      bumpScale: 1,
      macroStrength: 0.25,
      terrainLambert: 1,
      waterLevelMeters: 0,
      waterProfile: 'ocean'
    } satisfies IPlanetRenderingObject
  },
  {
    value: 'ring',
    label: 'ring',
    data: {
      innerRadius: 74500,
      outerRadius: 140220,
      alphaTest: 0.2,
      depthAlphaTest: 0.12,
      asteroidDensityScale: 1,
      thicknessKm: 400,
      asteroidSizeKm: 10,
      profile: 'stony',
      ringGapBleedKm: 300,
      dustBleedKm: 600,
      dustEnabled: true,
      dustColor: '#9b968c',
      dustTauGrazing: 0.52,
      dustPhaseG: 0.55,
      dustPhaseStrength: 0,
      dustExtinction: 0,
      dustScaleHeightKm: 200,
      planetshineColor: '#b8ad9c',
      planetshineStrength: 1.5,
      ringshineStrength: 1,
      layerShadowStrength: 0.25,
      bandTintStrength: 1,
      spinPeriodHours: 0
    }
  },
  {
    value: 'atmosphere',
    label: 'atmosphere',
    // Землеподобный набор: bottomRadius обязан совпасть с радиусом
    // родительской планеты, иначе атмосфера отлипнет от горизонта
    data: {
      solarIrradiance: EARTH_SOLAR,
      sunAngularRadius: 0.004675,
      bottomRadius: 6360,
      topRadius: 6420,
      refractivity: EARTH_REFRACTIVITY,
      horizonShimmer: DEFAULT_HORIZON_SHIMMER,
      rayleighDensity: [EMPTY_LAYER, expLayer(8)],
      rayleighScattering: [0.005802, 0.013558, 0.0331],
      mieDensity: [EMPTY_LAYER, expLayer(1.2)],
      mieScattering: [0.003996, 0.003996, 0.003996],
      mieExtinction: [0.00444, 0.00444, 0.00444],
      miePhaseFunctionG: 0.8,
      absorptionDensity: [EMPTY_LAYER, expLayer(15)],
      absorptionExtinction: [0.00065, 0.001881, 0.000085],
      groundAlbedo: [0.1, 0.1, 0.1],
      muSMin: -0.207912,
      exposure: 10,
      hdrKnee: 1
    }
  },
  {
    value: 'nebula',
    label: 'nebula',
    data: {
      preset: 'emission',
      seed: 1337,
      size: 300,
      shape: 'ellipsoid',
      axisRatios: [1, 0.8, 1],
      edgeFalloff: 0.35,
      density: 0.5,
      gas: { absorption: 1 },
      structure: { direction: [0, 1, 0], stretch: 1 },
      noise: { contrast: 1.6, worleyStrength: 0.4, ridged: 0.4 },
      palette: {
        stops: [
          { t: 0, color: '#06141c' },
          { t: 0.45, color: '#1f6b66' },
          { t: 0.8, color: '#4cbfa6' },
          { t: 1, color: '#bdeede' }
        ],
        secondary: '#5aa0d8',
        secondaryThreshold: 0.6,
        emissiveIntensity: 1.6,
        radialMix: 0,
        innerColor: '#8fd8ff',
        outerColor: '#b85a3a'
      },
      dust: { strength: 0.6, threshold: 0.55, color: '#05090c', seed: null, frequency: 0.9, contrast: 1 },
      lighting: { starPosition: null, anisotropy: null, shadowStrength: 0 },
      quality: { maxSteps: 64, lightSteps: 6, resolutionScale: 1, temporalBlend: 0, forceLOD: 'auto', bake3DTexture: true, bakeResolution: 128 }
    }
  },
  {
    value: 'brownDwarf',
    label: 'brownDwarf',
    data: { spectralType: 'L', ...BROWN_DWARF_DEFAULTS }
  },
  {
    value: 'whiteDwarf',
    label: 'whiteDwarf',
    data: {
      atmosphere: 'hydrogen',
      exposureBias: 1,
      lightTint: 0
    } satisfies IWhiteDwarfRenderingObject
  },
  {
    value: 'comet',
    label: 'comet',
    data: { ...DEFAULT_COMET }
  },
  {
    value: 'pulsar',
    label: 'pulsar',
    data: {
      exposureBias: 1,
      beamPeriodSeconds: 4,
      beamTiltDeg: 30,
      beamHalfAngleDeg: 6,
      beamLengthAu: 500,
      beamColor: '#bcd4ff',
      beamIntensity: 6,
      beamPhaseDeg: 0,
      surfaceProfile: 'polar'
    } satisfies IPulsarRenderingObject
  },
  {
    value: 'giantStar',
    label: 'giantStar',
    data: {
      seed: 1,
      cellCount: 5,
      cellContrast: 1,
      atmosphereHeight: 0.3,
      atmosphereDensity: 1,
      exposureBias: 1,
      lightTint: 0
    }
  },
  {
    value: 'asteroidBelt',
    label: 'asteroidBelt',
    // Заготовка по масштабу пояса W26 (Emberon 32 а.е. — Halcyra 72 а.е.)
    data: {
      innerRadiusAu: 42,
      outerRadiusAu: 58,
      // Толщина задаёт только объём ленты: на плотность и спрос она не влияет
      thicknessAu: 0.1,
      sizeRangeKm: [0.5, 60],
      sizeExponent: 1,
      spacingKm: 54,
      profile: 'stony',
      seed: 1,
      structure: {
        edgeSoftness: 0.08,
        gaps: [
          { at: 0.35, width: 0.04, depth: 0.85 },
          { at: 0.62, width: 0.025, depth: 0.7 }
        ],
        clumps: [
          { at: 0.2, width: 0.06, gain: 1.6 },
          { at: 0.8, width: 0.1, gain: 1.4 }
        ],
        // Дуги по азимуту: центр и σ в долях оборота
        arcs: [
          { at: 0.12, width: 0.08, gain: 1.6 },
          { at: 0.58, width: 0.12, gain: 1.4 }
        ]
      },
      dustEnabled: true,
      dustColor: '#9b968c',
      dustTauVertical: 0.06,
      dustScaleHeightFraction: 0.333,
      dustClumpStrength: 0.7,
      dustClumpScaleAu: 0.6,
      dustPhaseG: 0.55,
      dustPhaseStrength: 1,
      dustColorForward: '#c8a98a',
      dustExtinction: 1,
      rockFogRangeKm: 40000,
      iceFraction: 0.15,
      iceProfile: 'icy',
      spinPeriodHours: 8,
      pointCount: 60000,
      pointScale: 1,
      cullFovScale: 1.35,
      fadeSeconds: 0.8
    }
  }
]
