import { Frustum, Quaternion, Vector3, type PerspectiveCamera } from 'three'
import type { NebulaLOD } from '@/core/renderables/Nebula/NebulaParams'

// Screen-radius thresholds (px) for the raymarch <-> impostor transition.
const IMPOSTOR_BELOW = 150 // fully impostor at/below this projected radius
const RAYMARCH_ABOVE = 450 // fully raymarch at/above this projected radius

/**
 * Fraction of the bake frame the nebula sphere fills. Shared by ImpostorBaker (to
 * place the bake camera) and the container (to size the billboard) so the baked
 * image maps 1:1 onto the quad and the crossfade stays aligned.
 */
export const IMPOSTOR_FRAME_FILL = 0.8

/** Reuse scratch vectors across frames. No wall clock or frame-rate feedback. */
export class NebulaView {
  private readonly frustum = new Frustum()
  private readonly local = new Vector3()
  private readonly previous = new Vector3()
  private readonly rotation = new Quaternion()
  private readonly previousRotation = new Quaternion()
  private initialized = false
  private movingFrames = 0

  public inView(camera: PerspectiveCamera, center: Vector3, radius: number): boolean {
    this.local.copy(center).applyMatrix4(camera.matrixWorldInverse)
    if (this.local.z > radius) return false
    // The volume pass supports astronomical objects beyond camera.far. Only
    // test the four lateral planes, including the corners of the bake quad.
    const { planes } = this.frustum.setFromProjectionMatrix(camera.projectionMatrix)
    for (let i = 0; i < 4; i++) if (planes[i].distanceToPoint(this.local) < -radius) return false
    return true
  }

  public moving(camera: PerspectiveCamera, center: Vector3, eye: Vector3, size: number): boolean {
    this.local.subVectors(eye, center)
    camera.getWorldQuaternion(this.rotation)
    // About one pixel of translation/rotation at 1080p. Keep the cap across
    // brief pauses in input, including a world origin shift during flight.
    const distanceSq = Math.max(size * size, this.local.lengthSq())
    if (this.initialized && (this.previous.distanceToSquared(this.local) > distanceSq * 1e-6 ||
        1 - Math.abs(this.rotation.dot(this.previousRotation)) > 1.25e-7)) this.movingFrames = 6
    else if (this.movingFrames > 0) this.movingFrames--
    this.initialized = true
    this.previous.copy(this.local)
    this.previousRotation.copy(this.rotation)
    return this.movingFrames > 0
  }
}

export interface LODResult {
  mode: 'raymarch' | 'impostor'
  /** 1 = full raymarch, 0 = full impostor; fractional in the transition band. */
  blend: number
}

/**
 * Pick the LOD from the nebula's projected screen radius. Pure (no Three deps) so
 * it is unit-testable; the GPU baker/billboard are verified visually.
 */
export function selectLOD(screenRadiusPx: number, forced: NebulaLOD): LODResult {
  if (forced === 'raymarch') return { mode: 'raymarch', blend: 1 }
  if (forced === 'impostor') return { mode: 'impostor', blend: 0 }
  if (screenRadiusPx >= RAYMARCH_ABOVE) return { mode: 'raymarch', blend: 1 }
  if (screenRadiusPx <= IMPOSTOR_BELOW) return { mode: 'impostor', blend: 0 }
  const blend = (screenRadiusPx - IMPOSTOR_BELOW) / (RAYMARCH_ABOVE - IMPOSTOR_BELOW)
  return { mode: blend > 0.5 ? 'raymarch' : 'impostor', blend }
}
