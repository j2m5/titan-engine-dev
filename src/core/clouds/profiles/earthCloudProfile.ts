import type { EnabledCloudConfig, CloudLayerConfig } from '@/core/clouds/CloudConfig'

export function createEarthCloudProfile(): EnabledCloudConfig {
  const mapping = { frame: 'planet-fixed', projection: 'equirectangular', longitudeOffsetRadians: 0 } as const
  const source = () => ({
    pattern: { kind: 'mask' as const, encoding: 'rgb-cloud-map' as const, map: { resourceId: 26 } },
    color: { kind: 'constant' as const, srgb: [1, 1, 1] as [number, number, number] }
  })
  const layers: CloudLayerConfig[] = [
    {
      ...source(),
      id: 'earth-main',
      form: 'cumulus',
      baseAltitudeMeters: 1000,
      thicknessMeters: 3000,
      extinctionPerMeter: 0.003,
      castsShadow: true,
      detail: {
        seed: 0x45617274,
        shapeScaleMeters: 12000,
        erosionScaleMeters: 1200,
        erosionStrength: 0.65,
        verticalProfileBias: 0.65
      }
    },
    {
      ...source(),
      id: 'earth-banks',
      form: 'stratocumulus',
      baseAltitudeMeters: 1500,
      thicknessMeters: 1500,
      extinctionPerMeter: 0.0026,
      castsShadow: true,
      detail: {
        seed: 0x53747261,
        shapeScaleMeters: 18000,
        erosionScaleMeters: 900,
        erosionStrength: 0.37,
        stretch: 1.55,
        bearingRadians: 0.58
      }
    },
    {
      ...source(),
      id: 'earth-high',
      form: 'cirrus',
      baseAltitudeMeters: 8000,
      thicknessMeters: 4000,
      extinctionPerMeter: 0.00044,
      castsShadow: true,
      detail: {
        seed: 0x43697275,
        shapeScaleMeters: 21000,
        erosionScaleMeters: 750,
        erosionStrength: 0.41,
        stretch: 9,
        bearingRadians: 0.32
      }
    }
  ]
  return {
    enabled: true,
    adaptiveRayStep: true,
    farAppearance: 'surface-map',
    mapping,
    farMap: { ...source(), mapping: { ...mapping } },
    lod: { fullDistanceMeters: 58000, cutoffDistanceMeters: 138000 },
    layers
  }
}
