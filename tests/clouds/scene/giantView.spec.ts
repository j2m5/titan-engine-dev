import { it, expect } from 'vitest'
import { Color, Object3D, PerspectiveCamera } from 'three'
import { AtmosphereEffect } from '@/core/graphic/effects/atmosphere/AtmosphereEffect'
import { AtmosphereRegistry } from '@/core/services/AtmosphereRegistry'
import { SpaceScale } from '@/core/constants'
import { captureGiantView, withoutGiantSurface } from '@/core/graphic/clouds/giantView'
import type { CloudBodyEntry } from '@/core/services/CloudRegistry'
import { createJupiterCloudProfile } from '@/core/clouds/profiles/jupiterCloudProfile'
function fixture() {
  const camera = new PerspectiveCamera(),
    object = new Object3D(),
    surfaceLod = new Object3D()
  object.add(surfaceLod)
  const body: CloudBodyEntry = {
    actorId: 10,
    object,
    surfaceLod,
    getSurface: () => surfaceLod,
    datumRadiusMeters: 69911000,
    resourcePaths: new Map(),
    lightColor: new Color(),
    lambert: 1,
    descriptor: { state: 'off', qualityProfile: 'giant', volume: null, far: null, issues: [] }
  }
  const at = (d: number) => {
    camera.position.z = (69911 - d) * SpaceScale
    return captureGiantView([body], camera)
  }
  return { body, at, surfaceLod }
}
it('works with volumes disabled, even with no LUT or camera history', () => {
  const { at, body } = fixture()
  expect(at(-1800)).toBeNull()
  expect(at(-500)!.nearWeight).toBeGreaterThan(0)
  expect(at(-500)!.nearWeight).toBeLessThan(1)
  for (const depth of [-20, 0, 50, 100, 349, 350, 500])
    expect(at(depth)).toMatchObject({ nearWeight: 1, black: depth >= 350 })
  body.actorId = 7
  expect(at(500)).toBeNull()
})
it('honours the configured outermost top and restores exactly the surface group', () => {
  const { at, body, surfaceLod } = fixture()
  body.descriptor.volume = createJupiterCloudProfile()
  const v = at(0)!
  expect(() =>
    withoutGiantSurface(v, () => {
      expect(body.object.visible).toBe(true)
      expect(surfaceLod.visible).toBe(false)
      throw Error('abort')
    })
  ).toThrow('abort')
  expect(surfaceLod.visible).toBe(true)
  surfaceLod.visible = false
  expect(withoutGiantSurface(v, () => 42)).toBe(42)
  expect(surfaceLod.visible).toBe(false)
})
it('extinguishes the lit volume overlay before the first fully black frame', () => {
  const { at } = fixture()
  const effect = new AtmosphereEffect(new PerspectiveCamera(), new AtmosphereRegistry())
  try {
    const weight = (depth: number) => {
      effect.setGiantView(at(depth), 0.7)
      return effect.uniforms.get('giantDetail')!.value as number
    }
    expect(weight(90)).toBeCloseTo(0.7)
    expect(weight(125)).toBeLessThan(0.35)
    expect(weight(349)).toBeLessThan(1 / 65535)
    expect(weight(40)).toBeCloseTo(0.7)
  } finally {
    effect.dispose()
  }
})
