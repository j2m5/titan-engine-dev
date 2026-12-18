import type { CloudLayerConfig } from '../CloudConfig'

// Top elongation and erosion, convective base and top, lower base, seed.
// Heights are relative to the catalogue radius, in kilometres.
type Shape = readonly [stretch: number, erosion: number, base: number, top: number, lower: number, seed: number]
const shapes: Partial<Record<number, Shape>> = {
  11: [9.5, 0.2, -24, 14, -93, 0x53ad8c00],
  12: [7.2, 0.12, -16, 10, -79, 0x55a31000],
  13: [5.6, 0.38, -26, 17, -88, 0x4e537800],
  44: [3.4, 0.51, -32, 23, -91, 0x53a12900],
  57: [6.1, 0.35, -14, 12, -86, 0x74ada200],
  63: [4.8, 0.47, -35, 19, -94, 0x4f513600],
  64: [7.4, 0.31, -26, 13, -82, 0x41444300],
  82: [3.1, 0.56, -33, 32, -97, 0x59617600],
  90: [4.6, 0.44, -13, 11, -83, 0x44617200],
  120: [8.4, 0.28, -22, 17, -89, 0x48616c00],
  130: [5.3, 0.4, -19, 16, -90, 0x54686100]
}
export function giantCloudLayers(actorId: number, upper: CloudLayerConfig): CloudLayerConfig[] {
  const shape = shapes[actorId]
  if (!shape) throw new RangeError('Missing giant weather profile ' + actorId)
  const [stretch, erosionStrength, base, top, lower, seed] = shape
  const bands: CloudLayerConfig = { ...upper, form: 'band', detail: { ...upper.detail, stretch, erosionStrength } }
  const deck: CloudLayerConfig = {
    ...structuredClone(upper),
    id: upper.id + '-deep',
    form: 'deck',
    baseAltitudeMeters: lower * 1000,
    thicknessMeters: (base - lower - 10) * 1000,
    extinctionPerMeter: upper.extinctionPerMeter * 0.65,
    detail: {
      ...upper.detail,
      seed: seed + 1,
      stretch: stretch * 0.54,
      shapeScaleMeters: upper.detail.shapeScaleMeters * 2.7,
      erosionStrength: erosionStrength * 0.42
    }
  }
  if (actorId === 13) {
    // White methane streaks belong only to the upper layer. No mask holes
    // in the blue haze below them, even on an entirely black map texel.
    deck.pattern = { kind: 'uniform', coverage: 0.48 }
    deck.color = { kind: 'constant', srgb: [0.37, 0.54, 0.87] }
    return [bands, deck]
  }
  const towers: CloudLayerConfig = {
    ...structuredClone(upper),
    id: upper.id + '-convection',
    form: 'cumulus',
    baseAltitudeMeters: base * 1000,
    thicknessMeters: (top - base) * 1000,
    extinctionPerMeter: upper.extinctionPerMeter * (actorId === 12 ? 0.28 : 0.78),
    detail: {
      ...upper.detail,
      seed: seed + 2,
      erosionStrength,
      verticalProfileBias: 0.67,
      shapeScaleMeters: upper.detail.shapeScaleMeters * 1.35
    }
  }
  return [bands, towers, deck]
}
