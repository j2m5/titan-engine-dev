export type CloudMapRef = { resourceId: number }
export type ScalarDecode = {
  channel: 'r' | 'g' | 'b' | 'a' | 'luminance'
  inputRange: [number, number]
  exponent: number
  invert: boolean
  sampleSpace: 'encoded' | 'linear'
}
export type CloudPattern =
  | { kind: 'uniform'; coverage: number }
  | { kind: 'procedural'; coverage: number; scaleMeters: number; bandStrength: number }
  | { kind: 'mask'; encoding?: 'scalar'; map: CloudMapRef; decode: ScalarDecode }
  | { kind: 'mask'; encoding: 'rgb-cloud-map'; map: CloudMapRef }
  | { kind: 'appearance'; map: CloudMapRef; decode: ScalarDecode; coverageRange: [number, number] }
export type CloudColor =
  | { kind: 'constant'; srgb: [number, number, number] }
  | { kind: 'map'; map: CloudMapRef; strength: number }
export type CloudForm = 'cumulus' | 'stratocumulus' | 'cirrus' | 'deck' | 'band'
export type SurfaceCloudMap = {
  /** Optional shaping of the distant coverage. Volume layers keep their own profiles. */
  form?: 'cumulus'
  pattern: Extract<CloudPattern, { kind: 'mask' }>
  mapping: EnabledCloudConfig['mapping']
  color: CloudColor
}
export type CloudLayerConfig = {
  form?: CloudForm
  id: string
  baseAltitudeMeters: number
  thicknessMeters: number
  extinctionPerMeter: number
  pattern: CloudPattern
  color: CloudColor
  detail: {
    stretch?: number
    bearingRadians?: number
    seed: number
    shapeScaleMeters: number
    erosionScaleMeters: number
    erosionStrength: number
    /** Vertical envelope exponent in (0, 1]; omitted preserves the legacy 0.35 profile. */
    verticalProfileBias?: number
  }
  castsShadow: boolean
}
export type CloudConfig =
  | { enabled: false }
  | {
      enabled: true
      farMap?: SurfaceCloudMap
      farAppearance: 'base-texture' | 'surface-map'
      /** Stretch the primary march step on long sightlines through this shell. */
      adaptiveRayStep?: boolean
      /** Strength of the cloud powder lighting term in [0, 1]. */
      powderScale?: number
      mapping: { frame: 'planet-fixed'; projection: 'equirectangular'; longitudeOffsetRadians: number }
      lod: { fullDistanceMeters: number; cutoffDistanceMeters: number }
      layers: CloudLayerConfig[]
    }
export type EnabledCloudConfig = Extract<CloudConfig, { enabled: true }>
export type CloudConfigIssue = { path: string; message: string }
export type CloudConfigResult =
  | { state: 'unconfigured' }
  | { state: 'off' }
  | { state: 'configured'; config: EnabledCloudConfig }
  | { state: 'invalid'; issues: CloudConfigIssue[] }
