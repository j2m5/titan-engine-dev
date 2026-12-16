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
export const ICE_SURFACES: Readonly<Partial<Record<number, IceLandform>>> = {
  14: 'ice-plains', // Pluto
  16: 'ice-plains', // Makemake
  17: 'ice-plains', // Eris
  21: 'ice-ridges', // Europa
  22: 'ice-grooves', // Ganymede
  25: 'ice-faults', // Enceladus
  26: 'ice-faults', // Tethys
  27: 'ice-faults', // Dione
  31: 'ice-grooves', // Miranda
  32: 'ice-faults', // Ariel
  34: 'ice-faults', // Titania
  36: 'ice-pits', // Triton
  37: 'ice-faults', // Charon
  69: 'ice-grooves', // Ohann II
  151: 'ice-grooves', // Vesper
  153: 'ice-faults', // Nacre
  154: 'ice-pits', // Rime
  156: 'ice-ridges', // Veyra
  157: 'ice-grooves', // Pallid
  159: 'ice-faults' // Threnody
}
