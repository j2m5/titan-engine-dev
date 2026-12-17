import { sceneCloudPresets } from '@/config/clouds'
import { Vector3, type PerspectiveCamera } from 'three'
import { SpaceScale } from '@/core/constants'
import { giantDescent, type GiantDescent } from '@/config/giantDescent'
import type { CloudBodyEntry } from '@/core/services/CloudRegistry'
import { cloudVolumeOpacity } from '@/core/clouds/cloudLod'

export type GiantView = {
  body: CloudBodyEntry
  centerKm: Vector3
  depthKm: number
  profile: GiantDescent
  nearWeight: number
  black: boolean
}

export function captureGiantView(bodies: readonly CloudBodyEntry[], camera: PerspectiveCamera): GiantView | null {
  let result: GiantView | null = null
  const eye = camera.getWorldPosition(new Vector3())
  for (const body of bodies) {
    const profile = giantDescent(body.actorId)
    if (!profile || !body.object.visible) continue
    const centerKm = body.object.getWorldPosition(new Vector3()).sub(eye).divideScalar(SpaceScale)
    const depthKm = body.datumRadiusMeters * 0.001 - centerKm.length()
    const volume = body.descriptor.volume ?? sceneCloudPresets.get(body.actorId)?.volume
    const topMeters = volume ? Math.max(...volume.layers.map((l) => l.baseAltitudeMeters + l.thicknessMeters)) : 30000
    const nearWeight = cloudVolumeOpacity(
      Math.max(0, -depthKm * 1000 - topMeters),
      volume?.lod ?? { fullDistanceMeters: 100000, cutoffDistanceMeters: 1000000 }
    )
    if (nearWeight > 0 && (!result || depthKm > result.depthKm)) {
      result = { body, centerKm, depthKm, profile, nearWeight, black: depthKm >= profile.darkKm - 1e-6 }
    }
  }
  return result
}

export function withoutGiantSurface<T>(view: GiantView | null, render: () => T): T {
  const surface = view?.body.surfaceLod ?? view?.body.getSurface()
  if (!surface) return render()
  const visible = surface.visible
  surface.visible = false
  try {
    return render()
  } finally {
    surface.visible = visible
  }
}
