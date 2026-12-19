import { Color, PerspectiveCamera, Quaternion, Vector2, Vector3 } from 'three'
import { SpaceScale } from '@/core/constants'
import type { CloudBodyEntry } from '@/core/services/CloudRegistry'
import type { SceneCloudLightSettings } from '@/core/clouds/receivers/sceneCloudLight'

export type CloudSampling = 'temporal' | 'complete'

export interface CloudFrame {
  serial: number
  deltaSeconds: number
  /** Complete sampling fills a still image in one presentation. Live frames can also have zero delta. */
  sampling?: CloudSampling
  actorId: number
  camera: PerspectiveCamera
  sceneCamera: PerspectiveCamera
  centerWorld: Vector3
  planetRotation: Quaternion
  datumRadiusMeters: number
  /** Representative height of the lowest visible layer above the datum for water reflections. */
  cloudLayerMeters?: number
  /** Upper bound of shadow-casting clouds for the directional look-up from orbit. */
  cloudShadowHeightMeters?: number
  viewport: Vector2
  sunDirection: Vector3
  lightColor: Color
  lambert: number
  sceneLight?: SceneCloudLightSettings
}
export function captureCloudFrame(
  body: CloudBodyEntry,
  camera: PerspectiveCamera,
  viewport: Vector2,
  serial: number,
  deltaSeconds: number,
  sceneLight?: SceneCloudLightSettings,
  sampling: CloudSampling = 'temporal',
  localCamera?: PerspectiveCamera
): CloudFrame | null {
  const surface = body.getSurface()
  if (!surface || !(body.datumRadiusMeters > 0) || viewport.x <= 0 || viewport.y <= 0) return null
  body.object.updateWorldMatrix(true, false)
  surface.updateWorldMatrix(true, false)
  camera.updateWorldMatrix(true, false)
  const centerWorld = body.object.getWorldPosition(new Vector3())
  let cloudLayerMeters: number | undefined
  let cloudShadowHeightMeters = 0
  for (const layer of body.descriptor.volume?.layers ?? []) {
    if (layer.extinctionPerMeter <= 0) continue
    const centre = layer.baseAltitudeMeters + 0.5 * layer.thicknessMeters
    cloudLayerMeters = Math.min(centre, cloudLayerMeters ?? Infinity)
    if (layer.castsShadow)
      cloudShadowHeightMeters = Math.max(cloudShadowHeightMeters, layer.baseAltitudeMeters + layer.thicknessMeters)
  }
  // The runtime may lend a camera for this frame serial. Standalone captures own their snapshot.
  const local = localCamera ? localCamera.copy(camera, false) : camera.clone(false)
  local.matrixAutoUpdate = true
  local.matrixWorldAutoUpdate = true
  camera.matrixWorld.decompose(local.position, local.quaternion, local.scale)
  local.position.sub(centerWorld).multiplyScalar(1000 / SpaceScale)
  local.scale.set(1, 1, 1)
  local.near = (camera.near * 1000) / SpaceScale
  local.far = (camera.far * 1000) / SpaceScale
  local.updateProjectionMatrix()
  local.updateMatrixWorld(true)
  return {
    serial,
    deltaSeconds,
    sampling,
    actorId: body.actorId,
    camera: local,
    sceneCamera: camera,
    centerWorld,
    planetRotation: surface.getWorldQuaternion(new Quaternion()),
    datumRadiusMeters: body.datumRadiusMeters,
    cloudLayerMeters,
    cloudShadowHeightMeters,
    viewport: viewport.clone(),
    sunDirection: centerWorld.clone().negate().normalize(),
    lightColor: body.lightColor.clone(),
    lambert: body.lambert,
    sceneLight
  }
}
export function cloudLayerAltitude(datumMeters: number, bottomMeters: number, baseMeters: number): number {
  return datumMeters - bottomMeters + baseMeters
}
export function decodeSceneCloudDepth(
  depth: number,
  sceneLogFarFactor: number,
  sceneUnitsToMeters: number,
  forwardCosine: number
): number {
  if (
    !Number.isFinite(depth) ||
    depth < 0 ||
    depth >= 1 ||
    !Number.isFinite(sceneLogFarFactor) ||
    sceneLogFarFactor <= 0 ||
    !Number.isFinite(sceneUnitsToMeters) ||
    sceneUnitsToMeters <= 0 ||
    !Number.isFinite(forwardCosine) ||
    forwardCosine <= 0
  )
    return Infinity
  return ((2 ** (depth * sceneLogFarFactor) - 1) * sceneUnitsToMeters) / forwardCosine
}
