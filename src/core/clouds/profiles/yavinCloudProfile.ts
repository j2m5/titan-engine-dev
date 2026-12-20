import type { EnabledCloudConfig } from '@/core/clouds/CloudConfig'
import type { SurfaceCloudMap } from '@/core/clouds/SceneCloudConfig'

export const yavinCloudMap: SurfaceCloudMap = {
  form: 'cumulus',
  pattern: {
    kind: 'mask',
    encoding: 'scalar',
    map: { resourceId: 256 },
    decode: { channel: 'r', inputRange: [0, 1], exponent: 1, invert: false, sampleSpace: 'linear' }
  },
  mapping: { frame: 'planet-fixed', projection: 'equirectangular', longitudeOffsetRadians: 0 },
  color: { kind: 'constant', srgb: [1, 1, 1] }
}

export function createYavinCloudProfile(): EnabledCloudConfig {
  const map = structuredClone(yavinCloudMap)
  return {
    enabled: true,
    farAppearance: 'surface-map',
    mapping: map.mapping,
    farMap: map,
    lod: { fullDistanceMeters: 63000, cutoffDistanceMeters: 152000 },
    layers: [
      {
        id: 'yavin-foothills',
        form: 'cumulus',
        baseAltitudeMeters: 900,
        thicknessMeters: 3400,
        extinctionPerMeter: 0.0032,
        pattern: map.pattern,
        color: map.color,
        castsShadow: true,
        detail: {
          seed: 0x59415634,
          shapeScaleMeters: 9800,
          erosionScaleMeters: 790,
          erosionStrength: 0.62,
          verticalProfileBias: 0.68
        }
      },
      {
        id: 'yavin-towers',
        form: 'cumulus',
        baseAltitudeMeters: 2700,
        thicknessMeters: 10600,
        extinctionPerMeter: 0.0012,
        pattern: map.pattern,
        color: map.color,
        castsShadow: true,
        detail: {
          seed: 0x59415635,
          shapeScaleMeters: 19900,
          erosionScaleMeters: 1400,
          erosionStrength: 0.52,
          verticalProfileBias: 0.82
        }
      },
      {
        id: 'yavin-ice',
        form: 'cirrus',
        baseAltitudeMeters: 13900,
        thicknessMeters: 1800,
        extinctionPerMeter: 0.00052,
        pattern: map.pattern,
        color: map.color,
        castsShadow: true,
        detail: {
          seed: 0x59415636,
          shapeScaleMeters: 23000,
          erosionScaleMeters: 620,
          erosionStrength: 0.37,
          stretch: 7,
          bearingRadians: -0.46
        }
      }
    ]
  }
}
