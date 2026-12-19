import type { EnabledCloudConfig, CloudLayerConfig } from '@/core/clouds/CloudConfig'

export function createJupiterCloudProfile(): EnabledCloudConfig {
  const upper: CloudLayerConfig = {
    id: 'jupiter-main',
    form: 'band',
    baseAltitudeMeters: 10000,
    thicknessMeters: 20000,
    extinctionPerMeter: 0.00102,
    pattern: {
      kind: 'appearance',
      map: { resourceId: 32 },
      decode: { channel: 'luminance', inputRange: [0, 1], exponent: 1, invert: false, sampleSpace: 'encoded' },
      coverageRange: [0.1, 0.45]
    },
    color: { kind: 'map', map: { resourceId: 32 }, strength: 1 },
    detail: {
      seed: 0x4a757069,
      shapeScaleMeters: 78000,
      erosionScaleMeters: 5900,
      erosionStrength: 0.76,
      stretch: 3.8
    },
    castsShadow: true
  }
  return {
    enabled: true,
    powderScale: 0.4,
    farAppearance: 'base-texture',
    mapping: { frame: 'planet-fixed', projection: 'equirectangular', longitudeOffsetRadians: 0 },
    lod: { fullDistanceMeters: 100000, cutoffDistanceMeters: 1000000 },
    layers: [
      upper,
      {
        ...structuredClone(upper),
        id: 'jupiter-towers',
        form: 'cumulus',
        baseAltitudeMeters: -20000,
        thicknessMeters: 38000,
        extinctionPerMeter: 0.00118,
        detail: {
          seed: 0x546f7765,
          shapeScaleMeters: 121000,
          erosionScaleMeters: 8900,
          erosionStrength: 0.48,
          verticalProfileBias: 0.67
        }
      },
      {
        ...structuredClone(upper),
        id: 'jupiter-lower',
        form: 'deck',
        baseAltitudeMeters: -90000,
        thicknessMeters: 50000,
        extinctionPerMeter: 0.00152,
        detail: {
          seed: 0x44656570,
          shapeScaleMeters: 332000,
          erosionScaleMeters: 22700,
          erosionStrength: 0.19,
          stretch: 2.5
        }
      }
    ]
  }
}
