import { giantDescent } from '@/config/giantDescent'
import { Frustum, Matrix4, PerspectiveCamera, Sphere, Vector3 } from 'three'
import { SpaceScale } from '@/core/constants'
import type { CloudBodyEntry } from '@/core/services/CloudRegistry'
import { cloudShellDistance, cloudVolumeOpacity } from '../cloudLod'

export type CloudCandidate = {
  actorId: number
  shellDistanceMeters: number
  containsCamera: boolean
  intersectsFrustum: boolean
  cutoffDistanceMeters: number
}
export function cloudBodyCandidate(
  body: CloudBodyEntry,
  camera: PerspectiveCamera,
  includeApproach = false
): CloudCandidate | null {
  const config = body.descriptor.volume
  if (body.descriptor.state !== 'configured' || !config) return null
  body.object.updateWorldMatrix(true, false)
  camera.updateWorldMatrix(true, false)
  const center = body.object.getWorldPosition(new Vector3())
  const altitude =
    (camera.getWorldPosition(new Vector3()).sub(center).length() * 1000) / SpaceScale - body.datumRadiusMeters
  const top = Math.max(...config.layers.map((l) => l.baseAltitudeMeters + l.thicknessMeters))
  const base = Math.min(...config.layers.map((l) => l.baseAltitudeMeters))
  const giant = giantDescent(body.actorId)
  const distance =
    (giant || altitude >= base) && altitude <= top
      ? 0
      : cloudShellDistance(altitude, config.layers, -1000 * (giant?.limitKm ?? 0))
  // Use the shared LOD boundary, including exactly zero opacity at cutoff.
  if (
    cloudVolumeOpacity(distance, config.lod) <= 0 &&
    (!includeApproach || distance >= 3 * config.lod.cutoffDistanceMeters)
  )
    return null
  const radius = body.datumRadiusMeters + top
  const frustum = new Frustum().setFromProjectionMatrix(
    new Matrix4().multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse)
  )
  return {
    actorId: body.actorId,
    shellDistanceMeters: distance,
    containsCamera: distance === 0,
    intersectsFrustum: frustum.intersectsSphere(new Sphere(center, (radius * SpaceScale) / 1000)),
    cutoffDistanceMeters: config.lod.cutoffDistanceMeters
  }
}
export function selectCloudBody(candidates: readonly CloudCandidate[], currentId: number | null): number | null {
  const eligible = candidates
    .filter(
      (c) =>
        Number.isFinite(c.shellDistanceMeters) &&
        c.shellDistanceMeters >= 0 &&
        Number.isFinite(c.cutoffDistanceMeters) &&
        c.cutoffDistanceMeters > 0 &&
        c.shellDistanceMeters < c.cutoffDistanceMeters &&
        (c.containsCamera || c.intersectsFrustum)
    )
    .sort(
      (a, b) =>
        Number(b.containsCamera) - Number(a.containsCamera) ||
        a.shellDistanceMeters - b.shellDistanceMeters ||
        a.actorId - b.actorId
    )
  const best = eligible[0]
  if (!best) return null
  const current = eligible.find((c) => c.actorId === currentId)
  if (!current || (best.containsCamera && !current.containsCamera)) return best.actorId
  return best.containsCamera === current.containsCamera &&
    current.shellDistanceMeters - best.shellDistanceMeters >= 0.1 * best.cutoffDistanceMeters
    ? best.actorId
    : current.actorId
}

/**
 * Decoding and shader linking can take seconds on the first descent.
 * Track just the nearest visible inbound shell. The actual volume and
 * all opacity calculations still use the authored LOD limits.
 */
export class CloudApproach {
  private last: CloudCandidate | undefined
  private inboundFrames = 0
  private slowSeconds = 0

  public clear(): void {
    this.last = undefined
    this.slowSeconds = 0
    this.inboundFrames = 0
  }

  public predict(candidates: readonly CloudCandidate[], deltaSeconds: number): number | null {
    const previous = this.last
    let nearest: CloudCandidate | undefined
    for (const candidate of candidates) {
      if (!candidate.intersectsFrustum || candidate.shellDistanceMeters < candidate.cutoffDistanceMeters) continue
      if (!nearest || candidate.shellDistanceMeters < nearest.shellDistanceMeters) nearest = candidate
    }
    this.last = nearest
    // A cold upload can stall a frame on the same inbound course. Let
    // pending work survive that stall, while keeping starts conservative.
    const preparing = this.inboundFrames >= 3
    const maxDelta = preparing ? 1 : 0.25
    if (!nearest || previous?.actorId !== nearest.actorId || !(deltaSeconds > 0) || deltaSeconds > maxDelta) {
      this.inboundFrames = 0
      return null
    }

    // Reject a teleport and require sustained motion to avoid starting
    // work for a stationary overview, a camera cut or a tangential pass.
    const delta = previous.shellDistanceMeters - nearest.shellDistanceMeters
    const gap = nearest.shellDistanceMeters - nearest.cutoffDistanceMeters
    const speed = delta / deltaSeconds
    // Arrival estimates also get a longer exit window once work starts.
    const leadSeconds = preparing ? 40 : 20
    const slow = speed < 1 || speed * leadSeconds < gap
    // A render can repeat the last camera pose or measure its movement
    // against a longer interval. Allow 100 ms of missed or slow samples
    // on an established approach, but reject reversals immediately.
    this.slowSeconds = preparing && slow ? this.slowSeconds + deltaSeconds : 0
    const stopped = slow && (!preparing || this.slowSeconds > 0.1)
    if (delta < 0 || delta > nearest.cutoffDistanceMeters * 0.25 || stopped) {
      this.inboundFrames = 0
      return null
    }
    return ++this.inboundFrames >= 3 ? nearest.actorId : null
  }
}
