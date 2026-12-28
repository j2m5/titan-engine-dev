/** Layered outcrop used on sandy worlds and by existing scenes without a cliff material. */
export const STEEP_DETAIL_PATHS = {
  diffuse: 'terrain/cliff_side_diff.webp',
  normal: 'terrain/cliff_side_nor.webp',
  arm: 'terrain/cliff_side_arm.webp'
} as const

export const CLIFF_MATERIAL_PATHS = {
  layered: STEEP_DETAIL_PATHS,
  fractured: {
    diffuse: 'terrain/volcanic_diff.webp',
    normal: 'terrain/volcanic_nor.webp',
    arm: 'terrain/volcanic_arm.webp'
  },
  jointed: {
    diffuse: 'terrain/dark_rock_diff.webp',
    normal: 'terrain/dark_rock_nor.webp',
    arm: 'terrain/dark_rock_arm.webp'
  }
} as const

export type CliffMaterial = keyof typeof CLIFF_MATERIAL_PATHS

export function validateCliffMaterial(material: unknown): asserts material is CliffMaterial {
  if (typeof material !== 'string' || !Object.hasOwn(CLIFF_MATERIAL_PATHS, material)) {
    throw new Error(`Unknown cliffMaterial: ${String(material)}`)
  }
}

export function steepDetailPathsFor(material: CliffMaterial = 'layered') {
  validateCliffMaterial(material)
  return CLIFF_MATERIAL_PATHS[material]
}

/** Loose fragments reuse the existing rocky ground assets on the fine detail domain. */
export const TALUS_DETAIL_PATHS = {
  diffuse: 'terrain/rocky_trail_diff.webp',
  normal: 'terrain/rocky_trail_nor.webp'
} as const
