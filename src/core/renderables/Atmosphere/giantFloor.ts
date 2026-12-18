import type { GiantDescent } from '@/config/giantDescent'
import type { AtmosphereConfig } from './AtmosphereConfig'

/** One kilometre of numerical clearance below the camera stop. Keep the
 * exponential amplitudes at their original datum, even for short scale heights. */
export function withGiantFloor(source: AtmosphereConfig, { limitKm, deckKm, darkKm }: GiantDescent): AtmosphereConfig {
  const densityOriginKm = limitKm + 1
  const bottomRadius = source.bottomRadius - densityOriginKm
  if (
    !(
      limitKm >= 500 &&
      limitKm <= 1000 &&
      deckKm > 0 &&
      deckKm < darkKm &&
      darkKm < limitKm &&
      bottomRadius > 0 &&
      Number.isFinite(bottomRadius)
    )
  )
    throw new RangeError('Invalid giant descent limits')
  return { ...source, bottomRadius, densityOriginKm }
}
