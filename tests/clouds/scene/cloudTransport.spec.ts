import { CloudsEffect } from '@takram/three-clouds'
import { PerspectiveCamera } from 'three'
import { expect, it } from 'vitest'
import { setCloudQuality } from '@/core/clouds/takram/cloudQuality'
import { applyPlanetCloudLayer } from '@/core/clouds/takram/planetCloudAdapter'
import { createJupiterCloudProfile } from '@/core/clouds/profiles/jupiterCloudProfile'
import { setSceneCloudShadowRange } from '@/core/clouds/takram/sceneCloudShadowNumerics'
import { createEarthCloudProfile } from '@/core/clouds/profiles/earthCloudProfile'
import { sceneCloudPresets } from '@/config/clouds'

it.each(['terrestrial', 'giant'] as const)('keeps %s cloud opacity consistent across quality changes', (profile) => {
  const clouds = new CloudsEffect(new PerspectiveCamera())
  try {
    // The pinned resolve maps minTransmittance to opaque. At 50% real
    // transmission the error should stay below one percentage point.
    for (const quality of ['high', 'low', 'medium'] as const) {
      setCloudQuality(clouds, profile, quality)
      const end = clouds.cloudsPass.currentMaterial.uniforms.minTransmittance.value
      expect(end).toBeGreaterThan(0)
      expect(0.5 / (1 - end)).toBeLessThan(0.51)
      // Even at low detail a 20 km column at 2e-5/m absorbs a third
      // of the sunlight. The shadow march must not discard that layer.
      expect(clouds.shadowPass.currentMaterial.uniforms.minExtinction.value).toBeLessThan(2e-5)
    }
  } finally {
    clouds.dispose()
  }
})

it('can sample the lower deck in the same solar budget, even with oblique sunlight on a giant', () => {
  const clouds = new CloudsEffect(new PerspectiveCamera())
  try {
    for (const quality of ['high', 'medium', 'low'] as const) {
      setCloudQuality(clouds, 'giant', quality)
      setSceneCloudShadowRange(clouds, createJupiterCloudProfile().layers)
      const shadow = clouds.shadowPass.currentMaterial.uniforms
      // 120 km from the top of the bands to the bottom of the deck,
      // with the sun 30 degrees above the horizon.
      expect(shadow.maxStepSize.value * shadow.maxIterationCount.value).toBeGreaterThanOrEqual(240000)
    }
  } finally {
    clouds.dispose()
  }
})

it('does not hollow out the lower part of convective clouds a second time after the envelope', () => {
  const clouds = new CloudsEffect(new PerspectiveCamera())
  try {
    const config = createEarthCloudProfile()
    applyPlanetCloudLayer(clouds, config)
    const density = (i: number, h: number) => {
      const { constantTerm, linearTerm } = clouds.cloudLayers[i].densityProfile
      return constantTerm + h * linearTerm
    }
    expect(density(0, 0.15)).toBeGreaterThan(0.85 * density(0, 0.65))
    expect(density(1, 0.5)).toBeGreaterThan(0.75)
    // Reusing an effect for an older, untyped layer must restore its original falloff.
    delete config.layers[0].form
    applyPlanetCloudLayer(clouds, config)
    expect(density(0, 0.2)).toBeCloseTo(0.4)
  } finally {
    clouds.dispose()
  }
})

it('retains a visible upper belt after the weather mask is split into giant cloud layers', () => {
  for (const { volume } of sceneCloudPresets.values()) {
    for (const layer of volume?.layers ?? []) {
      if (layer.form !== 'band' || layer.pattern.kind !== 'appearance') continue
      // After splitting, a quarter of the nominal column should still
      // give at least half an optical depth in a dark belt and one in a
      // bright zone. The lab tests actual foreground gaps from above.
      const column = layer.thicknessMeters * layer.extinctionPerMeter * 0.25
      const [dark, bright] = layer.pattern.coverageRange
      expect(column * dark, layer.id).toBeGreaterThanOrEqual(0.5)
      expect(column * bright, layer.id).toBeGreaterThanOrEqual(1)
    }
  }
})

it('uses the same height-aware cloud shapes in each catalog volume, including Korriban', () => {
  for (const [actor, { volume }] of sceneCloudPresets) {
    for (const layer of volume?.layers ?? []) {
      expect(layer.form, `Unshaped cloud layer on actor ${actor}`).toBeDefined()
    }
  }
})
