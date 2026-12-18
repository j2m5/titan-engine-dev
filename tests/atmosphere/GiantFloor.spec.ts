import { describe, expect, it } from 'vitest'
import { Actors, RenderingObjects } from '@storage/database'
import type { AtmosphereConfig } from '@/core/renderables/Atmosphere/AtmosphereConfig'
import { giantDescent } from '@/config/giantDescent'
import { withGiantFloor } from '@/core/renderables/Atmosphere/giantFloor'
const source = RenderingObjects.find((r) => r.id === 21)!.data as unknown as AtmosphereConfig
describe('deep giant atmospheres', () => {
  it('Sgr A I retains a finite one-kilometre Mie profile', () => {
    // The historic profile had a one-kilometre Mie scale height. The live
    // catalogue uses a longer scale height and is also tested unmodified below.
    const short = structuredClone(source)
    short.mieDensity[1].expScale = -1
    const deep = withGiantFloor(short, { ...giantDescent(44)!, limitKm: 1000 })
    expect(deep.bottomRadius).toBe(source.bottomRadius - 1001)
    expect(deep.topRadius).toBe(source.topRadius)
    expect(deep.densityOriginKm).toBe(1001)
    expect(Number.isFinite(Math.fround(deep.mieDensity[1].expTerm))).toBe(true)
    expect(deep.mieDensity[1].expScale).toBe(-1)
    expect(giantDescent(83)).toBeNull()
    for (const limitKm of [499, 1001, NaN])
      expect(() => withGiantFloor(source, { ...giantDescent(44)!, limitKm })).toThrow()
    expect(() => withGiantFloor({ ...source, bottomRadius: 501 }, giantDescent(44)!)).toThrow()
    expect(() => withGiantFloor(source, { ...giantDescent(44)!, darkKm: 100 })).toThrow()
  })
  it.each([10, 11, 12, 13, 44, 57, 63, 64, 82, 90, 120, 130])(
    'preserves finite optical coefficients for body %i',
    (id) => {
      const ids = new Set(Actors.filter((a) => a.parentId === id).map((a) => a.id))
      const config = RenderingObjects.find((r) => ids.has(r.actorId) && r.data && 'bottomRadius' in r.data)!
        .data as unknown as AtmosphereConfig
      for (const limitKm of [500, 1000]) {
        const deep = withGiantFloor(config, { ...giantDescent(id)!, limitKm })
        for (const name of ['rayleighDensity', 'mieDensity', 'absorptionDensity'] as const) {
          expect(deep[name]).toEqual(config[name])
          for (const layer of deep[name])
            for (const x of Object.values(layer)) expect(Number.isFinite(Math.fround(x))).toBe(true)
        }
      }
    }
  )
})
