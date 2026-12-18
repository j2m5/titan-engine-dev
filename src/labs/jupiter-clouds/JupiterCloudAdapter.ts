import { withGiantFloor } from '@/core/renderables/Atmosphere/giantFloor'
import { giantDescent } from '@/config/giantDescent'
import type { AtmosphereParameters } from '@takram/three-atmosphere'
import type { CloudsEffect, CloudsQualityPreset } from '@takram/three-clouds'
import { PerspectiveCamera, Texture, RepeatWrapping, ClampToEdgeWrapping } from 'three'
import { RenderingObjects } from '@storage/database'
import type { AtmosphereConfig } from '@/core/renderables/Atmosphere/AtmosphereConfig'
import {
  createPlanetCloudEffect,
  toTakramAtmosphere,
  applyPlanetCloudLayer,
  cloudLayersAtBottom
} from '@/core/clouds/takram/planetCloudAdapter'
import { adaptCloudDepth } from '@/labs/jupiter-clouds/planetDepth'
import { createCloudTextureView } from '@/core/clouds/appearance/cloudImagePixels'
import { setCloudQuality } from '@/core/clouds/takram/cloudQuality'
import { createJupiterCloudProfile } from '@/core/clouds/profiles/jupiterCloudProfile'

const defaultProfile = createJupiterCloudProfile()
const defaultLayer = defaultProfile.layers[0]
export const CLOUD_BASE_METRES = defaultLayer.baseAltitudeMeters
export const CLOUD_HEIGHT_METRES = defaultLayer.thicknessMeters

/** An owned view uses the same canonical UV transform as the appearance shaders. */
export function createCloudSurfaceView(source: Texture, longitudeOffsetRadians: number): Texture {
  const view = createCloudTextureView(source)
  view.offset.set(longitudeOffsetRadians / (2 * Math.PI), 0)
  view.repeat.set(1, 1)
  view.center.set(0, 0)
  view.rotation = 0
  view.wrapS = RepeatWrapping
  view.wrapT = ClampToEdgeWrapping
  view.updateMatrix()
  view.needsUpdate = true
  return view
}

/** Takram's radii are metres, but Bruneton's density profiles and coefficients remain in kilometres. */
export function createJupiterAtmosphere(): {
  config: AtmosphereConfig
  atmosphere: AtmosphereParameters
  datumMeters: number
} {
  const row = RenderingObjects.find((entry) => entry.actorId === 49)
  if (!row) throw new Error('Jupiter atmosphere configuration is missing')
  const source = structuredClone(row.data) as unknown as AtmosphereConfig
  const config = withGiantFloor(source, giantDescent(10)!)
  return { config, atmosphere: toTakramAtmosphere(config), datumMeters: source.bottomRadius * 1000 }
}

export function setJupiterCloudQuality(clouds: CloudsEffect, quality: CloudsQualityPreset): void {
  if (quality === 'ultra') throw new RangeError('Unsupported Jupiter cloud quality: ultra')
  setCloudQuality(clouds, 'giant', quality, defaultProfile.powderScale)
}

export function createJupiterClouds(camera: PerspectiveCamera, atmosphere: AtmosphereParameters): CloudsEffect {
  const clouds = createPlanetCloudEffect(camera, atmosphere)
  adaptCloudDepth(clouds)
  const datumMeters = atmosphere.bottomRadius + 1000 * (giantDescent(10)!.limitKm + 1)
  applyPlanetCloudLayer(clouds, cloudLayersAtBottom(createJupiterCloudProfile(), datumMeters, atmosphere.bottomRadius))
  clouds.coverage = 0.45
  clouds.shapeRepeat.setScalar(1 / defaultLayer.detail.shapeScaleMeters)
  clouds.shapeDetailRepeat.setScalar(1 / defaultLayer.detail.erosionScaleMeters)
  setJupiterCloudQuality(clouds, 'medium')

  return clouds
}
