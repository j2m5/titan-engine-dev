import type { Actor } from '@/core/models/Actor'
import { isIceLandform } from './landformProfiles'
import { midbandParamsOf } from './midbandParams'
import { TALUS_DETAIL_PATHS } from './steepDetailPaths'

/** One decision for streaming and shading: the apron color and secondary normal use the same gravel. */
export function talusDetailFor(model: Actor): typeof TALUS_DETAIL_PATHS | null {
  const params = midbandParamsOf(model)
  // Ice fragments retain the native ice maps, including the finer normal.
  if (isIceLandform(params.landform)) return null
  return params.bedrockStrength > 0 && params.bedrockWeathering > 0 ? TALUS_DETAIL_PATHS : null
}
