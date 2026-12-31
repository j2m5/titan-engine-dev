import type { EnabledCloudConfig } from '@/core/clouds/CloudConfig'

export function createKorribanCloudProfile(): EnabledCloudConfig {
  return {
    enabled: true,
    farAppearance: 'surface-map',
    mapping: { frame: 'planet-fixed', projection: 'equirectangular', longitudeOffsetRadians: 0 },
    lod: { fullDistanceMeters: 55000, cutoffDistanceMeters: 150000 },
    layers: [
      {
        id: 'korriban-main',
        form: 'stratocumulus',
        // Clear the authored 23.65 km peaks and their procedural terrain detail.
        baseAltitudeMeters: 26000,
        thicknessMeters: 5000,
        // Keep the 5 km deck optically thick in the cores while letting
        // diffuse edges reveal ground texture under low-angle sunlight.
        extinctionPerMeter: 0.00112,
        pattern: { kind: 'mask', encoding: 'rgb-cloud-map', map: { resourceId: 113 } },
        color: { kind: 'constant', srgb: [1, 1, 1] },
        detail: {
          seed: 0x4b6f7272,
          stretch: 2.8,
          bearingRadians: -0.37,
          shapeScaleMeters: 16000,
          erosionScaleMeters: 1600,
          erosionStrength: 0.55,
          verticalProfileBias: 0.65
        },
        castsShadow: true
      }
    ]
  }
}
