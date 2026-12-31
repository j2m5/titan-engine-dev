/** Stable numeric tags shared with the terrain and debris shaders. */
export const LANDFORM_ID = {
  none: 0,
  impact: 1,
  aeolian: 2,
  volcanic: 3,
  eroded: 4,
  'ice-ridges': 5,
  'ice-plains': 6,
  'ice-faults': 7,
  'ice-craters': 8,
  'ice-grooves': 9,
  'ice-pits': 10
} as const

/** Periods in mesh cells for the aeolian, volcanic and eroded profiles. */
export const LANDFORM_BAND_CELLS = [32, 13, 6.6] as const

export type Landform = keyof typeof LANDFORM_ID
export type IceLandform = Extract<Landform, `ice-${string}`>

export function isLandform(value: unknown): value is Landform {
  return typeof value === 'string' && Object.prototype.hasOwnProperty.call(LANDFORM_ID, value)
}

export function isIceLandform(profile: Landform): profile is IceLandform {
  return profile.startsWith('ice-')
}

/** Catalog IDs refer to the owner of the rendering data. A cloned object may
 * have a different instance ID, and some worlds share a DEM but not its age. */
export const ICE_WORLD = {
  PLUTO: 14,
  MAKEMAKE: 16,
  EUROPA: 21,
  GANYMEDE: 22,
  CALLISTO: 23,
  ENCELADUS: 25,
  TETHYS: 26,
  DIONE: 27,
  RHEA: 28,
  MIRANDA: 31,
  ARIEL: 32,
  TITANIA: 34,
  OBERON: 35,
  TRITON: 36,
  CHARON: 37,
  OHANN_II: 69,
  VESPER: 151,
  PALLID: 157
} as const

export const ICE_SURFACES: Readonly<Partial<Record<number, IceLandform>>> = {
  [ICE_WORLD.PLUTO]: 'ice-plains',
  [ICE_WORLD.MAKEMAKE]: 'ice-plains',
  17: 'ice-plains', // Eris
  [ICE_WORLD.EUROPA]: 'ice-ridges',
  [ICE_WORLD.GANYMEDE]: 'ice-grooves',
  [ICE_WORLD.CALLISTO]: 'ice-craters',
  [ICE_WORLD.ENCELADUS]: 'ice-faults',
  [ICE_WORLD.TETHYS]: 'ice-faults',
  [ICE_WORLD.DIONE]: 'ice-faults',
  [ICE_WORLD.RHEA]: 'ice-craters',
  [ICE_WORLD.MIRANDA]: 'ice-grooves',
  [ICE_WORLD.ARIEL]: 'ice-faults',
  [ICE_WORLD.TITANIA]: 'ice-faults',
  [ICE_WORLD.OBERON]: 'ice-craters',
  [ICE_WORLD.TRITON]: 'ice-pits',
  [ICE_WORLD.CHARON]: 'ice-faults',
  [ICE_WORLD.OHANN_II]: 'ice-grooves',
  [ICE_WORLD.VESPER]: 'ice-grooves',
  153: 'ice-faults', // Nacre
  154: 'ice-pits', // Rime
  156: 'ice-ridges', // Veyra
  [ICE_WORLD.PALLID]: 'ice-grooves',
  159: 'ice-faults' // Threnody
}
