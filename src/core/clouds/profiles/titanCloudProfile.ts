import type { EnabledCloudConfig } from '@/core/clouds/CloudConfig'
import type { SurfaceCloudMap } from '@/core/clouds/SceneCloudConfig'

export const titanCloudMap: SurfaceCloudMap = {
  pattern: {
    kind: 'mask',
    encoding: 'scalar',
    map: { resourceId: 248 },
    decode: { channel: 'r', inputRange: [0, 1], exponent: 1, invert: false, sampleSpace: 'linear' }
  },
  mapping: { frame: 'planet-fixed', projection: 'equirectangular', longitudeOffsetRadians: 0 },
  color: { kind: 'constant', srgb: [1, 1, 1] }
}

export function createTitanCloudProfile(): EnabledCloudConfig {
  const map = structuredClone(titanCloudMap)
  return {
    enabled: true,
    farAppearance: 'surface-map',
    mapping: map.mapping,
    lod: { fullDistanceMeters: 40000, cutoffDistanceMeters: 120000 },
    layers: [
      {
        id: 'titan-methane',
        form: 'cumulus',
        // Convective columns and a sheared cap share the same methane mask.
        baseAltitudeMeters: 12000,
        thicknessMeters: 18000,
        extinctionPerMeter: 0.0007,
        pattern: map.pattern,
        color: map.color,
        detail: {
          seed: 0x54697461,
          shapeScaleMeters: 58000,
          stretch: 1.65,
          bearingRadians: -0.15,
          erosionScaleMeters: 1800,
          erosionStrength: 0.5,
          verticalProfileBias: 0.65
        },
        castsShadow: true
      },
      {
        id: 'titan-cap',
        form: 'stratocumulus',
        baseAltitudeMeters: 23500,
        thicknessMeters: 6500,
        extinctionPerMeter: 0.00048,
        pattern: structuredClone(map.pattern),
        color: { kind: 'constant', srgb: [1, 0.96, 0.89] },
        detail: {
          seed: 0x77696e64,
          shapeScaleMeters: 40000,
          stretch: 5.2,
          bearingRadians: -0.1,
          erosionScaleMeters: 1950,
          erosionStrength: 0.27,
          verticalProfileBias: 0.72
        },
        castsShadow: true
      }
    ]
  }
}
