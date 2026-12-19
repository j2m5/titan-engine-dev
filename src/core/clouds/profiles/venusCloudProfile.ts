import type { CloudLayerConfig, EnabledCloudConfig } from '@/core/clouds/CloudConfig'

/** Two decks share the mapped reflectance. From orbit the original
 * base texture already depicts their combined coverage. */
export function createVenusCloudProfile(): EnabledCloudConfig {
  const pattern: CloudLayerConfig['pattern'] = {
    kind: 'appearance',
    map: { resourceId: 22 },
    decode: { channel: 'luminance', inputRange: [0, 1], exponent: 1, invert: false, sampleSpace: 'encoded' },
    coverageRange: [0.55, 0.85]
  }
  return {
    enabled: true,
    farAppearance: 'base-texture',
    mapping: { frame: 'planet-fixed', projection: 'equirectangular', longitudeOffsetRadians: 0 },
    lod: { fullDistanceMeters: 60000, cutoffDistanceMeters: 220000 },
    layers: [
      {
        id: 'venus-main',
        form: 'deck',
        baseAltitudeMeters: 58000,
        thicknessMeters: 12000,
        extinctionPerMeter: 0.00155,
        pattern,
        color: { kind: 'map', map: { resourceId: 22 }, strength: 0.6 },
        detail: {
          seed: 0x56656e75,
          shapeScaleMeters: 46000,
          stretch: 3.8,
          bearingRadians: 0.24,
          erosionScaleMeters: 3200,
          erosionStrength: 0.2,
          verticalProfileBias: 0.8
        },
        castsShadow: true
      },
      {
        id: 'venus-lower',
        form: 'stratocumulus',
        baseAltitudeMeters: 50000,
        thicknessMeters: 6000,
        extinctionPerMeter: 0.0017,
        pattern: structuredClone(pattern),
        color: { kind: 'constant', srgb: [1, 0.9, 0.76] },
        detail: {
          seed: 0x53686561,
          shapeScaleMeters: 34000,
          stretch: 4.7,
          bearingRadians: 0.14,
          erosionScaleMeters: 2100,
          erosionStrength: 0.33,
          verticalProfileBias: 0.75
        },
        castsShadow: true
      }
    ]
  }
}
