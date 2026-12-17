import { BackSide, BufferAttribute, InstancedBufferGeometry, LessEqualDepth, LessDepth, Matrix4, Mesh, Vector2, Vector3, type BufferGeometry, type Group, type PerspectiveCamera } from 'three'
import { toThreeJSUnits } from '@/core/helpers/scaling'
import { cubeFaceCoordinates, cubeFaceDirection, TERRAIN_PATCH_SEGMENTS as SEGMENTS } from '@/core/terrain/cubeSphere'
import { nodeKeyOf, type TerrainNodeAddress } from '@/core/terrain/terrainQuadtreeSelect'

interface Bounds {
  position: BufferAttribute
  version: number
  minRadius: number
  maxRadius: number
  cosCap: number
  direction: Vector3
  center: Vector3
  key: number
}

const MARGIN = toThreeJSUnits(0.01)
const GRID_VERTICES = (SEGMENTS + 1) ** 2
const MAX_PATCHES = 16

/**
 * A deliberately narrow certificate for dry, downward views. The camera and
 * its four viewport rays, cut at the sea tangent plane, form a convex pyramid.
 * On one cube face its radial projection fits the rectangle tested below.
 * A complete, settled terrain grid above that plane must intersect every ray
 * before water. We inspect current drawable meshes, never desired LOD nodes
 * or a statistical height estimate. Uncertain coverage keeps water enabled.
 */
export class WaterDryLandOcclusion {
  private readonly cache = new WeakMap<BufferGeometry, Bounds>()
  // Child indices are valid for one synchronous check. They keep no pooled meshes alive.
  private readonly patchIndices = new Int32Array(MAX_PATCHES)
  private readonly inverse = new Matrix4()
  private readonly camera = new Vector3()
  private readonly normal = new Vector3()
  private readonly point = new Vector3()
  private readonly ray = new Vector3()
  private readonly vertex = new Vector3()
  private readonly uv = new Vector2()
  private readonly scale = new Vector3()

  public covers(terrain: Group, camera: PerspectiveCamera, seaRadius: number): boolean {
    if (!terrain.visible || !Number.isFinite(seaRadius) || seaRadius <= 0) return false
    terrain.updateWorldMatrix(true, false)
    // This optimisation only handles the engine's rigid body transforms.
    this.scale.setFromMatrixScale(terrain.matrixWorld)
    if (Math.abs(this.scale.x - 1) > 1e-8 || Math.abs(this.scale.y - 1) > 1e-8 || Math.abs(this.scale.z - 1) > 1e-8)
      return false
    if (Math.abs(Math.abs(terrain.matrixWorld.determinant()) - 1) > 1e-8) return false
    this.inverse.copy(terrain.matrixWorld).invert()
    camera.getWorldPosition(this.camera).applyMatrix4(this.inverse)
    const cameraRadius = this.camera.length()
    if (cameraRadius <= seaRadius + MARGIN) return false
    this.normal.copy(this.camera).divideScalar(cameraRadius)
    const face = cubeFaceCoordinates(this.camera, this.uv)
    let minS = this.uv.x, maxS = minS, minT = this.uv.y, maxT = minT
    let minViewCos = 1
    for (let y = -1; y <= 1; y += 2) {
      for (let x = -1; x <= 1; x += 2) {
        this.point.set(x, y, 0.5).unproject(camera).applyMatrix4(this.inverse)
        this.ray.subVectors(this.point, this.camera).normalize()
        const inward = -this.ray.dot(this.normal)
        if (inward <= 0) return false // Includes views crossing the horizon.
        const distance = (cameraRadius - seaRadius) / inward
        this.point.copy(this.camera).addScaledVector(this.ray, distance)
        if (cubeFaceCoordinates(this.point, this.uv) !== face) return false
        minS = Math.min(minS, this.uv.x); maxS = Math.max(maxS, this.uv.x)
        minT = Math.min(minT, this.uv.y); maxT = Math.max(maxT, this.uv.y)
        // Camera-local depth accounts for projection zoom, view offset and far clipping.
        this.vertex.copy(this.ray).transformDirection(terrain.matrixWorld).transformDirection(camera.matrixWorldInverse)
        const viewCos = -this.vertex.z
        if (viewCos <= 0 || distance * viewCos >= camera.far) return false
        minViewCos = Math.min(minViewCos, viewCos)
      }
    }

    let level = -1
    // Choose the actual grid under the camera. Mixed levels fail closed below.
    cubeFaceCoordinates(this.camera, this.uv)
    for (const child of terrain.children) {
      if (!(child instanceof Mesh) || !child.visible) continue
      const address = child.userData.terrainAddress as TerrainNodeAddress | undefined
      if (!address || address.face !== face) continue
      const count = 2 ** address.level
      if (Math.floor((this.uv.x + 1) * count / 2) === address.i && Math.floor((this.uv.y + 1) * count / 2) === address.j) {
        level = address.level
        break
      }
    }
    if (level < 0) return false
    const count = 2 ** level
    // Pad boundaries: roundoff or a seam may only disable the optimisation.
    const x0 = Math.floor((minS + 1) * count / 2 - 1e-6)
    const x1 = Math.floor((maxS + 1) * count / 2 + 1e-6)
    const y0 = Math.floor((minT + 1) * count / 2 - 1e-6)
    const y1 = Math.floor((maxT + 1) * count / 2 + 1e-6)
    if (x0 < 0 || y0 < 0 || x1 >= count || y1 >= count || (x1 - x0 + 1) * (y1 - y0 + 1) > MAX_PATCHES)
      return false
    this.patchIndices.fill(-1)
    const columns = x1 - x0 + 1
    for (let index = 0; index < terrain.children.length; index++) {
      const child = terrain.children[index]
      if (!(child instanceof Mesh) || !child.visible) continue
      const address = child.userData.terrainAddress as TerrainNodeAddress | undefined
      if (!address || address.face !== face || address.level !== level || address.i < x0 || address.i > x1 ||
        address.j < y0 || address.j > y1) continue
      this.patchIndices[(address.j - y0) * columns + address.i - x0] = index
    }
    for (let j = y0; j <= y1; j++) {
      for (let i = x0; i <= x1; i++) {
        const mesh = terrain.children[this.patchIndices[(j - y0) * columns + i - x0]]
        if (!(mesh instanceof Mesh) || !this.drawable(mesh, camera)) return false
        const bounds = this.bounds(mesh)
        if (!bounds || (cameraRadius - bounds.maxRadius) * minViewCos <= camera.near + MARGIN) return false
        const cosine = Math.max(-1, Math.min(1, this.normal.dot(bounds.direction)))
        const support = cosine * bounds.cosCap - Math.sqrt(Math.max(0, 1 - cosine * cosine)) *
          Math.sqrt(Math.max(0, 1 - bounds.cosCap * bounds.cosCap))
        // Every vertex, and therefore every point of every triangle, lies
        // strictly above the tangent plane. This includes narrow coastal lows.
        if (bounds.minRadius * support <= seaRadius + MARGIN) return false
      }
    }
    return true
  }

  private drawable(mesh: Mesh, camera: PerspectiveCamera): boolean {
    const material = mesh.material
    if (Array.isArray(material) || !material.visible || material.transparent || !material.depthWrite ||
      !material.depthTest || material.opacity !== 1 || material.alphaTest > 0 || material.side === BackSide ||
      material.alphaHash || material.alphaToCoverage || material.stencilWrite || material.polygonOffset ||
      (material.depthFunc !== LessEqualDepth && material.depthFunc !== LessDepth) ||
      material.clippingPlanes?.length || !mesh.layers.test(camera.layers)) return false
    if ('wireframe' in material && material.wireframe) return false
    if (mesh.scale.x !== 1 || mesh.scale.y !== 1 || mesh.scale.z !== 1 ||
      mesh.quaternion.x !== 0 || mesh.quaternion.y !== 0 || mesh.quaternion.z !== 0 || mesh.quaternion.w !== 1) return false
    const geometry = mesh.geometry
    const morph = geometry.getAttribute('patchMorph')
    return geometry instanceof InstancedBufferGeometry && geometry.instanceCount === 1 &&
      geometry.index !== null && geometry.index.count >= SEGMENTS * SEGMENTS * 6 &&
      morph !== undefined && morph.getX(0) === 0 && geometry.drawRange.start === 0 &&
      geometry.drawRange.count >= SEGMENTS * SEGMENTS * 6 && geometry.groups.length === 0
  }

  private bounds(mesh: Mesh): Bounds | undefined {
    const position = mesh.geometry.getAttribute('position')
    if (!(position instanceof BufferAttribute) || position.count < GRID_VERTICES || position.array.length < GRID_VERTICES * 3)
      return undefined
    const { face, level, i, j } = mesh.userData.terrainAddress as TerrainNodeAddress
    const key = nodeKeyOf(face, level, i, j)
    const cached = this.cache.get(mesh.geometry)
    if (cached?.position === position && cached.version === position.version && cached.key === key && cached.center.equals(mesh.position))
      return cached
    const span = 2 / 2 ** level
    const direction = cubeFaceDirection(face, -1 + (i + 0.5) * span, -1 + (j + 0.5) * span, new Vector3())
    let minRadius = Infinity, maxRadius = 0, cosCap = 1
    // Once per built/reused slot, using the resident position array. There is
    // no per-triangle scan and no retained copy of the vertex data.
    for (let k = 0; k < GRID_VERTICES; k++) {
      this.vertex.fromBufferAttribute(position, k).add(mesh.position)
      const radius = this.vertex.length()
      if (!Number.isFinite(radius) || radius <= 0) return undefined
      minRadius = Math.min(minRadius, radius)
      maxRadius = Math.max(maxRadius, radius)
      cosCap = Math.min(cosCap, this.vertex.dot(direction) / radius)
    }
    const bounds = { position, version: position.version, minRadius, maxRadius, cosCap, direction, center: mesh.position.clone(), key }
    this.cache.set(mesh.geometry, bounds)
    return bounds
  }
}
