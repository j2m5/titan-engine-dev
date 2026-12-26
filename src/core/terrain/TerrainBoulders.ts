import { waterRegion } from './waterRegions'
import {
  type Camera,
  DynamicDrawUsage,
  Group,
  InstancedBufferAttribute,
  InstancedMesh,
  Matrix4,
  Object3D,
  PlaneGeometry,
  Quaternion,
  ShaderMaterial,
  Sphere,
  Vector3,
  WebGLRenderer,
  WebGLRenderTarget
} from 'three'
import { toThreeJSUnits } from '@/core/helpers/scaling'
import {
  BOULDER_TEXTURE_METERS,
  TerrainBoulderMaterial,
  createBoulderContactMaterial
} from '@/core/materials/TerrainBoulderMaterial'
import { TerrainHeightField } from './TerrainHeightField'
import type { TerrainSurfacePatch } from './TerrainPatchGroup'
import { nodeKeyOf } from './terrainQuadtreeSelect'
import { BEDROCK_MODEL_LEVEL, TERRAIN_PATCH_SEGMENTS as SEGMENTS } from './cubeSphere'
import { boulderRandom as random, sampleBoulderTriangle } from './boulderScatter'
import { isIceLandform } from './landformProfiles'
import { createBoulderGeometry } from './boulderGeometry'
import { TerrainBoulderObstacles, registerBoulderObstacles } from './TerrainBoulderObstacles'
import { wrapUnitsFor, WRAP_TILES } from './detailWrap'
import { TerrainBoulderShadows } from './TerrainBoulderShadows'
import { cliffLedgeObstacle, createCliffLedgeShape, type CliffLedgeObstacle, type CliffLedgeShape } from './cliffLedge'

export const BOULDER_CAPACITY = 2048
export const BOULDER_RANGE_METERS = 1600
const UNIT = toThreeJSUnits(0.001)
const VARIANTS = 4,
  LEDGE_VARIANTS = 2,
  LEDGE_CAPACITY = 64,
  CACHE_LIMIT = 24,
  TILE_SIZE = 8,
  TILE_COLUMNS = SEGMENTS / TILE_SIZE,
  TILES_PER_FRAME = 8
const UP = new Vector3(0, 1, 0)
interface DepositInstance {
  matrix: Matrix4
  variant: number
  tint: number
  born: number
  distance: number
}
interface Boulder extends DepositInstance {
  contact: Matrix4
  sphere: Sphere
  rangeScale: number
  burial: number
}
interface Ledge extends DepositInstance {
  attachment: Vector3
  center: Vector3
  obstacle?: CliffLedgeObstacle
  obstacleScale?: number
}
interface PatchDeposit {
  positions: ArrayLike<number>
  rocks: Boulder[]
  ledges: Ledge[]
  pending: Set<number>
  lastFrame: number
}

interface ActiveDeposit {
  patch: TerrainSurfacePatch
  deposit: PatchDeposit
}

const TILES = Array.from({ length: TILE_COLUMNS * TILE_COLUMNS }, (_, i) => i)

/** Bounded near-camera deposits on the actual settled triangles; no extra terrain attributes are retained. */
export class TerrainBoulders {
  private readonly group = new Group()
  private readonly material: TerrainBoulderMaterial
  private readonly sizeScale: number
  private readonly range: number
  private warmedVersion = -1
  private readonly shadows: TerrainBoulderShadows | null
  private readonly meshes: InstancedMesh[] = []
  private readonly ledgeShapes: CliffLedgeShape[] = []
  private readonly contacts: InstancedMesh
  private readonly obstacles: TerrainBoulderObstacles
  private readonly unregister: () => void
  private readonly cache = new Map<number, PatchDeposit>()
  private readonly point = new Vector3()
  private readonly normal = new Vector3()
  private readonly dir = new Vector3()
  private readonly center = new Vector3()
  private readonly anchor = new Vector3()
  private readonly scale = new Vector3()
  private readonly rotation = new Quaternion()
  private readonly yaw = new Quaternion()
  private readonly matrix = new Matrix4()
  private frame = 0
  private disposed = false
  public count = 0

  public constructor(
    private readonly host: Object3D,
    actor: object,
    private readonly field: TerrainHeightField,
    private readonly parentMaterial: ShaderMaterial,
    private readonly density: number,
    private readonly renderer?: WebGLRenderer
  ) {
    this.sizeScale = Math.max(0.1, Math.min(1, field.radiusKm / 2000))
    this.range = BOULDER_RANGE_METERS * UNIT * this.sizeScale
    this.material = new TerrainBoulderMaterial(parentMaterial, this.sizeScale)
    const ice = isIceLandform(field.midbandParams.landform)
    for (let i = 0; i < VARIANTS; i++) {
      const mesh = new InstancedMesh(createBoulderGeometry(i, ice), this.material, BOULDER_CAPACITY)
      this.prepare(mesh)
      this.meshes.push(mesh)
    }
    this.contacts = new InstancedMesh(
      new PlaneGeometry(2, 2).rotateX(-Math.PI / 2),
      createBoulderContactMaterial(),
      BOULDER_CAPACITY
    )
    this.prepare(this.contacts)
    this.contacts.renderOrder = 1
    this.group.name = 'Talus boulders'
    // RenderableFactory discovers one receiver for all four instance materials.
    Object.assign(this.group, { sceneCloudReceiver: this.material.sceneCloudReceiver })
    this.host.add(this.group)
    this.obstacles = new TerrainBoulderObstacles(host, field.maxDetailLevel)
    this.unregister = registerBoulderObstacles(actor, this.obstacles)
    this.shadows = renderer
      ? new TerrainBoulderShadows(
          host, renderer, this.meshes, this.sizeScale, !!field.bedrock?.landforms, !!parentMaterial.defines.USE_BINARY_SUN
        )
      : null
    this.shadows?.bind(parentMaterial)
    this.shadows?.bind(this.material)
  }

  private prepare(mesh: InstancedMesh): void {
    mesh.count = 0
    mesh.renderOrder = 2
    mesh.frustumCulled = false
    mesh.instanceMatrix.setUsage(DynamicDrawUsage)
    mesh.geometry.setAttribute(
      'boulderState',
      new InstancedBufferAttribute(new Float32Array(mesh.instanceMatrix.count * 3), 3).setUsage(DynamicDrawUsage)
    )
    this.group.add(mesh)
  }

  /** Queue the instancing program before first contact. The compositor draws
   * into a linear offscreen target, whose program key differs from the canvas.
   * compile submits the link without keeping a timer alive after disposal. */
  private warmPrograms(camera: Camera): void {
    const r = this.renderer
    if (
      !r ||
      this.warmedVersion === this.material.version ||
      !this.material.defines.USE_TERRAIN_DETAIL ||
      !this.material.uniforms.uSteepGate?.value ||
      !r.extensions.has('KHR_parallel_shader_compile')
    )
      return
    const previous = r.getRenderTarget()
    const face = r.getActiveCubeFace(),
      mip = r.getActiveMipmapLevel()
    const target = new WebGLRenderTarget(1, 1, { depthBuffer: false })
    try {
      r.setRenderTarget(target)
      r.compile(this.group, camera)
      this.warmedVersion = this.material.version
    } finally {
      r.setRenderTarget(previous, face, mip)
      target.dispose()
    }
  }

  public update(patches: Iterable<TerrainSurfacePatch>, camera: Vector3, elapsed: number, view?: Camera): void {
    if (this.disposed) return
    this.frame++
    const altitude =
      camera.length() - toThreeJSUnits(this.field.radiusKm + this.field.maxHeightWithMidbandMeters / 1000)
    if (altitude <= this.range || (view && altitude < toThreeJSUnits(160 * this.sizeScale))) {
      this.material.sync(this.parentMaterial)
      if (view) this.warmPrograms(view)
    }
    // Avoid allocating deposits while the camera is far above the surface.
    if (altitude > this.range) {
      this.hide()
      return
    }
    this.obstacles.floor.clear()
    const candidates: { patch: TerrainSurfacePatch; distance: number }[] = []
    for (const patch of patches) {
      const mesh = patch.handle.mesh
      if (!mesh.visible || patch.address.level < BEDROCK_MODEL_LEVEL || patch.morph > 0 || patch.target !== 0) continue
      const bounds = patch.handle.geometry.boundingSphere
      if (!bounds) continue
      this.center.copy(mesh.position).add(bounds.center)
      const distance = this.center.distanceTo(camera)
      if (distance > bounds.radius + this.range) continue
      this.obstacles.floor.add(patch)
      if (patch.address.level === this.field.maxDetailLevel) candidates.push({ patch, distance })
    }
    candidates.sort((a, b) => a.distance - b.distance)
    const active: ActiveDeposit[] = []
    for (const { patch } of candidates.slice(0, CACHE_LIMIT)) {
      const { face, level, i, j } = patch.address
      const key = nodeKeyOf(face, level, i, j)
      const positions = patch.handle.geometry.getAttribute('position').array
      let deposit = this.cache.get(key)
      if (!deposit || deposit.positions !== positions) {
        deposit = { positions, rocks: [], ledges: [], pending: new Set(TILES), lastFrame: this.frame }
        this.cache.set(key, deposit)
      }
      deposit.lastFrame = this.frame
      active.push({ patch, deposit })
    }
    this.populateNearby(active, camera, elapsed)
    const visible: Boulder[] = []
    const ledges: Ledge[] = []
    for (const { deposit } of active) {
      for (const rock of deposit.rocks) {
        // Small fragments yield their slots before larger distant outcrops.
        rock.distance = rock.sphere.center.distanceTo(camera) / rock.rangeScale
        if (rock.distance < this.range) visible.push(rock)
      }
      for (const ledge of deposit.ledges) {
        ledge.distance = ledge.center.distanceTo(camera)
        if (ledge.distance < this.range) ledges.push(ledge)
      }
    }
    // Evict the least recently used patch, regardless of traversal order.
    if (this.cache.size > CACHE_LIMIT) {
      const oldest = [...this.cache.entries()].sort((a, b) => a[1].lastFrame - b[1].lastFrame)
      for (let i = 0; i < oldest.length - CACHE_LIMIT; i++) this.cache.delete(oldest[i][0])
    }
    for (const deposit of this.cache.values()) {
      if (deposit.lastFrame === this.frame) continue
      for (const rock of deposit.rocks) rock.born = elapsed
      for (const ledge of deposit.ledges) ledge.born = elapsed
    }
    const rockLimit = this.trim(visible, BOULDER_CAPACITY)
    const ledgeLimit = this.trim(ledges, LEDGE_CAPACITY)
    // RTC translation removes planetary-scale float32 quantization in both geometry and detail UVs.
    const snap = 256 * UNIT
    this.anchor.set(
      Math.round(camera.x / snap) * snap,
      Math.round(camera.y / snap) * snap,
      Math.round(camera.z / snap) * snap
    )
    this.group.position.copy(this.anchor)
    this.material.origin.copy(this.anchor)
    const wrap1 = wrapUnitsFor(BOULDER_TEXTURE_METERS * this.sizeScale)
    const scale2 = this.parentMaterial.uniforms.uDetailScale2?.value as number | undefined
    const wrap2 = scale2 && scale2 > 0 ? WRAP_TILES / scale2 : wrapUnitsFor(7)
    this.wrapOrigin(this.material.detailOrigin, wrap1)
    this.wrapOrigin(this.material.detailOrigin2, wrap2)
    for (const mesh of this.meshes) mesh.count = 0
    this.contacts.count = 0
    const spheres: Sphere[] = []
    for (const rock of visible) {
      const fade = this.opacity(rock, elapsed, rockLimit)
      this.write(this.meshes[rock.variant], rock.matrix, fade, rock.tint, rock.burial)
      this.write(this.contacts, rock.contact, fade, 1)
      // Installed before a newly created stone can become visible on the next frame.
      spheres.push(rock.sphere)
    }
    this.obstacles.spheres = spheres
    const hulls: CliffLedgeObstacle[] = []
    for (const ledge of ledges) {
      // These shelves can span hundreds of pixels. Reveal solid rock from its
      // attachment rather than stippling the silhouette against a bright sky.
      const size = this.opacity(ledge, elapsed, ledgeLimit)
      if (size < 0.001) continue
      this.ensureLedgeShapes()
      this.matrix.copy(ledge.matrix).scale(this.scale.setScalar(size))
      this.matrix.setPosition(this.point.lerpVectors(ledge.attachment, ledge.center, size))
      if (!ledge.obstacle || ledge.obstacleScale !== size) {
        ledge.obstacle = cliffLedgeObstacle(this.ledgeShapes[ledge.variant], this.matrix, ledge.obstacle)
        ledge.obstacleScale = size
      }
      hulls.push(ledge.obstacle)
      this.write(this.meshes[VARIANTS + ledge.variant], this.matrix, 1, ledge.tint)
    }
    this.obstacles.ledges = hulls
    this.count = visible.length + hulls.length
    this.group.visible = this.count > 0
    for (const mesh of [...this.meshes, this.contacts]) {
      if (mesh.count === 0) continue
      this.upload(mesh.instanceMatrix, mesh.count)
      this.upload(mesh.geometry.getAttribute('boulderState') as InstancedBufferAttribute, mesh.count)
    }
    const lightPosition = this.parentMaterial.uniforms.lightPosition?.value as Vector3 | undefined
    if (this.shadows && lightPosition) {
      this.host.worldToLocal(this.dir.copy(lightPosition)).sub(camera).normalize()
      const nearest = Math.min(visible[0]?.distance ?? Infinity, ledges[0]?.distance ?? Infinity)
      this.shadows.update(camera, this.dir, this.anchor, nearest)
    } else this.shadows?.hide()
  }

  // Process the nearest blocks across all patches. At a four-way junction
  // the first frame covers every side, with a fixed budget of 1024 trials.
  private populateNearby(active: ActiveDeposit[], camera: Vector3, elapsed: number): void {
    const queue: { region: ActiveDeposit; tile: number; d2: number }[] = []
    for (const region of active) {
      const { patch, deposit } = region
      if (!deposit.pending.size) continue
      const p = deposit.positions
      this.center.subVectors(camera, patch.handle.mesh.position)
      for (const tile of deposit.pending) {
        const x = ((tile % TILE_COLUMNS) + 0.5) * TILE_SIZE
        const y = (Math.floor(tile / TILE_COLUMNS) + 0.5) * TILE_SIZE
        const k = 3 * (y * (SEGMENTS + 1) + x)
        const d2 = this.point.fromArray(p, k).distanceToSquared(this.center)
        if (queue.length === TILES_PER_FRAME && d2 >= queue[TILES_PER_FRAME - 1].d2) continue
        let at = queue.length
        while (at && d2 < queue[at - 1].d2) at--
        queue.splice(at, 0, { region, tile, d2 })
        if (queue.length > TILES_PER_FRAME) queue.pop()
      }
    }
    for (const {
      region: { patch, deposit },
      tile
    } of queue) {
      deposit.pending.delete(tile)
      const x0 = (tile % TILE_COLUMNS) * TILE_SIZE
      const y0 = Math.floor(tile / TILE_COLUMNS) * TILE_SIZE
      for (let y = y0; y < y0 + TILE_SIZE; ++y)
        for (let x = x0; x < x0 + TILE_SIZE; ++x) {
          const index = 2 * (y * SEGMENTS + x)
          this.buildCandidate(patch, deposit, index, elapsed)
          this.buildCandidate(patch, deposit, index + 1, elapsed)
        }
    }
  }

  /** Adapt the fade radius to dense deposits before dropping the farthest instance. */
  private trim(instances: DepositInstance[], limit: number): number {
    instances.sort((a, b) => a.distance - b.distance)
    if (instances.length < limit) return this.range
    instances.length = limit
    return Math.max(UNIT, instances[limit - 1].distance)
  }

  private opacity(instance: DepositInstance, elapsed: number, limit: number): number {
    const t = Math.max(0, Math.min(1, (instance.distance / limit - 0.74) / 0.26))
    return (1 - t * t * (3 - 2 * t)) * Math.max(0, Math.min(1, (elapsed - instance.born - 0.05) / 0.45))
  }

  private ensureLedgeShapes(): void {
    while (this.ledgeShapes.length < LEDGE_VARIANTS) {
      const shape = createCliffLedgeShape(this.ledgeShapes.length)
      const mesh = new InstancedMesh(shape.geometry, this.material, LEDGE_CAPACITY)
      this.prepare(mesh)
      this.ledgeShapes.push(shape)
      this.meshes.push(mesh)
    }
  }

  private wrapOrigin(out: Vector3, wrap: number): void {
    out.set(
      this.anchor.x - Math.round(this.anchor.x / wrap) * wrap,
      this.anchor.y - Math.round(this.anchor.y / wrap) * wrap,
      this.anchor.z - Math.round(this.anchor.z / wrap) * wrap
    )
  }

  private buildCandidate(patch: TerrainSurfacePatch, deposit: PatchDeposit, index: number, elapsed: number): void {
    const cell = Math.floor(index / 2),
      x = cell % SEGMENTS,
      y = Math.floor(cell / SEGMENTS)
    const { face, i, j } = patch.address
    const seed =
      Math.imul(face + 1, 73856093) ^
      Math.imul(i * SEGMENTS + x, 19349663) ^
      Math.imul(j * SEGMENTS + y, 83492791) ^
      Math.imul((index % 2) + 1, 1640531513)
    const chance = random(seed)
    if (chance >= this.density * 0.6) return
    const gx = x + 0.08 + 0.84 * random(seed + 1),
      gy = y + 0.08 + 0.84 * random(seed + 2)
    const margin = sampleBoulderTriangle(
      deposit.positions,
      SEGMENTS,
      gx,
      gy,
      patch.handle.mesh.position,
      this.point,
      this.normal
    )
    this.dir.copy(this.point).normalize()
    const up = this.normal.dot(this.dir)
    const params = this.field.midbandParams
    const water = waterRegion(params.waterCaps, this.dir) > 0 ? params.waterLevelMeters : null
    if (water !== null && this.point.length() <= this.field.waterSurfaceRadiusUnits(water)) return
    if (
      up > 0.34 &&
      up < 0.89 &&
      margin > 4 * UNIT * this.sizeScale &&
      chance < 0.09 * this.density * this.field.bedrockLedgeCoverage(this.dir)
    ) {
      this.buildLedge(deposit, seed, elapsed, up, margin)
      return
    }
    if (up < 0.75) return
    const slope = Math.sqrt(Math.max(0, 1 - up * up)) / up
    const coverage = Math.max(this.field.bedrockTalusCoverage(this.dir), this.field.debrisCoverage(this.dir, slope))
    if (chance >= this.density * 0.6 * coverage) return
    const radius = (1.4 + 8.6 * random(seed + 3) ** 4) * UNIT * this.sizeScale
    const footprint = this.placeRock(deposit, seed, elapsed, this.point, radius, margin, 1)
    if (!footprint || !this.field.bedrock?.landforms || random(seed + 10) > 0.58) return

    // Broken fragments share the same supporting triangle. The distance to
    // its nearest edge bounds the whole contact patch, even on a sharp fold.
    const count = 2 + Math.floor(3 * random(seed + 11))
    const heading = 2 * Math.PI * random(seed + 12)
    const unit = UNIT * this.sizeScale
    for (let i = 0; i < count; ++i) {
      const chip = seed + 13 + 13 * i
      const size = 0.18 + 0.54 * random(chip) ** 2
      const offset = footprint * (0.9 + 0.52 * random(chip + 1)) + unit * size
      if (offset >= margin) continue
      const angle = heading + 1.37 * i + 0.74 * random(chip + 2)
      const point = this.center
        .set(Math.cos(angle), 0, Math.sin(angle))
        .multiplyScalar(offset)
        .applyQuaternion(this.rotation.setFromUnitVectors(UP, this.normal))
        .add(this.point)
      if (water !== null && point.length() <= this.field.waterSurfaceRadiusUnits(water)) continue
      this.placeRock(deposit, chip, elapsed, point, unit * size, margin - offset, 0.15 + 0.31 * size)
    }
  }

  private placeRock(
    deposit: PatchDeposit,
    seed: number,
    elapsed: number,
    point: Vector3,
    radius: number,
    margin: number,
    rangeScale: number
  ): number {
    const sx = radius * (0.85 + 0.45 * random(seed + 4)),
      sz = radius * (0.75 + 0.4 * random(seed + 5))
    const contactRadius = 1.5 * Math.max(sx, sz)
    if (margin < contactRadius) return 0
    this.rotation
      .setFromUnitVectors(UP, this.normal)
      .multiply(this.yaw.setFromAxisAngle(UP, random(seed + 6) * 2 * Math.PI))
    this.scale.set(sx, radius * (0.7 + 0.35 * random(seed + 7)), sz)
    // Rotation maps the local Y axis to the exact supporting triangle normal.
    // Keep its plane in shape coordinates even after non-uniform scaling.
    const lift = 0.12 * radius
    const burial = lift / this.scale.y
    const position = point.clone().addScaledVector(this.normal, lift)
    const matrix = new Matrix4().compose(position, this.rotation, this.scale)
    const sphere = new Sphere(
      position,
      1.5 * Math.max(this.scale.x, this.scale.y, this.scale.z) + UNIT * this.sizeScale
    )
    const contact = new Matrix4().compose(
      point.clone().addScaledVector(this.normal, Math.min(0.02 * UNIT, radius * 0.08)),
      this.rotation,
      this.scale.set(contactRadius, 1, contactRadius)
    )
    deposit.rocks.push({
      matrix,
      contact,
      burial,
      sphere,
      rangeScale,
      variant: Math.floor(random(seed + 8) * VARIANTS),
      tint: 0.8 + 0.3 * random(seed + 9),
      born: elapsed,
      distance: 0
    })
    return contactRadius
  }

  /** Fracture a projecting bed into overlapping slabs along the contour.
   * +Z follows the downhill projection of the resident triangle normal. */
  private buildLedge(deposit: PatchDeposit, seed: number, elapsed: number, up: number, margin: number): void {
    const down = this.normal.clone().addScaledVector(this.dir, -up).normalize()
    const along = new Vector3().crossVectors(this.dir, down)
    const size = UNIT * this.sizeScale * (0.72 + 0.55 * random(seed + 11))
    const count = 2 + Math.floor(2 * random(seed + 12))
    for (let i = 0; i < count; ++i) {
      const part = seed + 13 + 8 * i
      // Keep every attachment inside the sampled triangle even on a sharp fold.
      const offset = (i - 0.5 * (count - 1)) * Math.min(margin * 0.92, 24 * size)
      const depth = 9 + 12 * random(part + 4)
      const attachment = this.point.clone().addScaledVector(along, offset)
      const center = attachment
        .clone()
        .addScaledVector(down, -(0.18 + 0.24 * random(part)) * depth * size)
        .addScaledVector(this.dir, (random(part + 1) - 0.62) * 3 * size)
      this.scale.set(16 + 17 * random(part + 2), 3.2 + 5.4 * random(part + 3), depth)
      this.scale.multiplyScalar(size)
      const matrix = new Matrix4().makeBasis(along, this.dir, down).scale(this.scale).setPosition(center)
      deposit.ledges.push({
        matrix,
        attachment,
        center,
        variant: Math.floor(random(part + 5) * LEDGE_VARIANTS),
        tint: 0.78 + 0.29 * random(part + 6),
        born: elapsed,
        distance: 0
      })
    }
  }

  private write(mesh: InstancedMesh, source: Matrix4, fade: number, tint: number, burial = 0): void {
    this.matrix.copy(source)
    this.matrix.elements[12] -= this.anchor.x
    this.matrix.elements[13] -= this.anchor.y
    this.matrix.elements[14] -= this.anchor.z
    const i = mesh.count++
    mesh.setMatrixAt(i, this.matrix)
    mesh.geometry.getAttribute('boulderState').setXYZ(i, fade, tint, burial)
  }

  private upload(attribute: InstancedBufferAttribute, count: number): void {
    attribute.clearUpdateRanges()
    attribute.addUpdateRange(0, attribute.itemSize * count)
    attribute.needsUpdate = true
  }

  public hide(): void {
    this.shadows?.hide()
    this.group.visible = false
    this.count = 0
    this.obstacles.spheres = []
    this.obstacles.ledges = []
    this.obstacles.floor.clear()
    this.cache.clear()
  }

  public dispose(): void {
    if (this.disposed) return
    this.disposed = true
    this.hide()
    this.shadows?.dispose()
    this.unregister()
    this.group.removeFromParent()
    for (const mesh of [...this.meshes, this.contacts]) {
      mesh.dispose()
      mesh.geometry.dispose()
    }
    this.material.dispose()
    ;(this.contacts.material as ShaderMaterial).dispose()
  }
}
