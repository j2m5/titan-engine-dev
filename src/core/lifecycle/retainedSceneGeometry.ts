import { BufferGeometry, type Object3D } from 'three'

const restorableGeometries = new WeakSet<BufferGeometry>()

/** For ordinary scene geometry whose attributes stay on the CPU and whose dispose releases only GPU state. */
export function registerRestorableGeometry<T extends BufferGeometry>(geometry: T): T {
  restorableGeometries.add(geometry)
  return geometry
}

export function releaseSceneGeometryGpuHandles(scene: Object3D): void {
  const geometries = new Set<BufferGeometry>()
  scene.traverse(node => {
    if ('geometry' in node && node.geometry instanceof BufferGeometry && restorableGeometries.has(node.geometry)) {
      geometries.add(node.geometry)
    }
  })
  // Three's old geometry manager must remove its dispose listener before the
  // restored renderer uploads the same attributes. A ring shares its geometry
  // between two passes, and a previously drawn LOD can now be hidden.
  for (const geometry of geometries) geometry.dispose()
}
