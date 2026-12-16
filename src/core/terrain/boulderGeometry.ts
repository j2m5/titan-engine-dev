import { type BufferGeometry, IcosahedronGeometry, Vector3 } from 'three'
import { mergeVertices } from 'three/examples/jsm/utils/BufferGeometryUtils.js'
import { fieldNoise } from './landformNoise'

// A tilted slab, a split block, an upright outcrop and a low wedge.
// Each plane [nx, ny, nz, d] bounds n·p <= d. All contain the origin.
const FRACTURES = [
  [[-0.09, 1, 0.08, 0.52], [0.18, -1, 0.2, 0.62], [1, 0.13, 0.28, 0.81], [-0.08, 0.21, 1, 0.58], [-0.12, -0.03, -1, 0.69]],
  [[0.33, 1, -0.28, 0.66], [-0.11, 0.85, 0.76, 0.76], [1, 0.09, 0.05, 0.79], [-1, 0.24, 0.23, 0.54], [0.16, -0.28, -1, 0.79]],
  [[0.13, 1, 0.22, 0.87], [-0.84, 0.62, 0.21, 0.78], [1, 0.15, 0.23, 0.56], [-0.23, 0.13, -1, 0.63], [0.16, 0.08, 1, 0.71]],
  [[-0.57, 1, 0.12, 0.45], [0.37, 1, -0.27, 0.67], [1, 0.18, 0.33, 0.72], [-1, -0.02, 0.23, 0.83], [0.48, 0.07, -1, 0.54]]
] as const

// Sheared plate, squared floe, upright splinter and an inclined shard.
// Cut both sides and leave flatter fracture faces than on weathered stone.
const ICE_FRACTURES = [
  [[-0.18, 1, 0.06, 0.49], [0.11, -1, 0, 0.44], [1, 0.18, -0.07, 0.8], [-1, -0.06, 0.12, 0.89], [0, 0.05, 1, 0.59], [0.18, -0.12, -1, 0.47]],
  [[0.08, 1, 0.19, 0.7], [0, -1, 0.21, 0.5], [1, 0.07, -0.25, 0.59], [-1, 0.08, 0.19, 0.66], [0.21, 0, 1, 0.7], [-0.08, 0.05, -1, 0.58]],
  [[0.36, 1, -0.18, 0.86], [0, -1, 0, 0.55], [1, -0.12, 0.07, 0.39], [-1, 0.21, -0.13, 0.34], [0.06, 0.14, 1, 0.61], [-0.08, -0.05, -1, 0.5]],
  [[-0.65, 1, 0.17, 0.44], [0, -1, 0, 0.42], [1, 0.23, -0.12, 0.73], [-1, 0.25, 0.01, 0.71], [0.22, -0.28, 1, 0.49], [0.06, 0.14, -1, 0.42]]
] as const

/** Shared vertices keep the projection and lighting continuous across each fracture face. */
export function createBoulderGeometry(variant: number, ice = false): BufferGeometry {
  const source = new IcosahedronGeometry(1, 2)
  // Triplanar texturing needs no UV seam. Weld before displacement so the
  // same 92 vertices drive the visible mesh and both shadow projections.
  source.deleteAttribute('uv')
  source.deleteAttribute('normal')
  const geometry = mergeVertices(source)
  source.dispose()
  const positions = geometry.getAttribute('position')
  const scratch = new Vector3()
  const shape = variant % FRACTURES.length
  const planes = (ice ? ICE_FRACTURES : FRACTURES)[shape]
  const height = (ice ? [0.67, 1.03, 1.22, 0.94] : [0.55, 0.92, 1.09, 0.75])[shape]
  for (let i = 0; i < positions.count; ++i) {
    const x = positions.getX(i), y = positions.getY(i), z = positions.getZ(i)
    let r = ice ? 1 : 0.94 + 0.12 * fieldNoise(1.7 * x, 1.7 * y, 1.7 * z, 17 + shape, scratch)
    for (const [nx, ny, nz, d] of planes) {
      const along = x * nx + y * ny + z * nz
      if (along * r > d) r = d / along
    }
    const breakage = fieldNoise(3.2 * x, 5.3 * y, 3.2 * z, 83 + shape, scratch)
    r *= 1 + (ice ? 0.042 : 0.15) * breakage
    positions.setXYZ(i, r * x, r * y * height, r * z)
  }
  geometry.computeVertexNormals()
  geometry.computeBoundingSphere()
  return geometry
}
