import {
  Frustum,
  Matrix4,
  Mesh,
  type Object3D,
  type PerspectiveCamera,
  type Scene,
  Sphere,
  Sprite,
  Vector3
} from 'three'
import { SpaceScale } from '@/core/constants'
import { maxRefraction, type ObserverRefraction } from './observerRefraction'

/**
 * Three отсеивает по геометрическому положению до запуска вершинника.
 * Оставляем ему штатный отсев везде, кроме узкой полосы за границей кадра.
 * Сферы геометрий могут быть общими у нескольких тел, их менять нельзя.
 */
export function includeRefractedEdges(scene: Scene, camera: PerspectiveCamera, view: ObserverRefraction): () => void {
  const frustum = new Frustum().setFromProjectionMatrix(
    new Matrix4().multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse)
  )
  const eye = new Vector3().setFromMatrixPosition(camera.matrixWorld)
  const bounds = new Sphere()
  const margin = maxRefraction(view)
  const localRadius = view.topKm * SpaceScale
  const retained: Object3D[] = []
  scene.traverseVisible((object) => {
    if (!object.frustumCulled) return
    if (object instanceof Mesh && (object.material?.uniforms?.uObserverAir || object.userData.type === 'blackHole')) {
      bounds.center.setFromMatrixPosition(object.matrixWorld)
      if (bounds.center.distanceToSquared(eye) <= localRadius * localRadius) return
      const geometry = object.geometry
      if (!geometry.boundingSphere) geometry.computeBoundingSphere()
      bounds.copy(geometry.boundingSphere).applyMatrix4(object.matrixWorld)
    } else if (object instanceof Sprite && 'isFakePlanet' in object) {
      bounds.center.setFromMatrixPosition(object.matrixWorld)
      bounds.radius = Math.SQRT1_2 * object.matrixWorld.getMaxScaleOnAxis()
    } else return
    if (frustum.intersectsSphere(bounds)) return
    bounds.radius += margin * bounds.center.distanceTo(eye)
    if (!frustum.intersectsSphere(bounds)) return
    retained.push(object)
  })
  for (const object of retained) object.frustumCulled = false
  return () => {
    for (const object of retained) object.frustumCulled = true
  }
}
