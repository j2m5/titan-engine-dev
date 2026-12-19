import { type BufferGeometry, Camera, InstancedBufferAttribute, InstancedMesh, MathUtils, Matrix4, Vector3 } from 'three'
import { buildCloseupGeometry } from './AsteroidCloseupGeometry'

// Доля высоты кадра, которую занимает диаметр камня. Сетка меняется чуть
// раньше начала рельефа. На каждый архетип один дополнительный draw call.
const ENTER = 0.063
const FULL = 0.18
const CAPACITY = 4

/** Выбор крупных объектов прямо при уплотнении видимых инстансов Near. */
export class AsteroidCloseups {
  private readonly inverse = new Matrix4()
  private readonly eye = new Vector3()
  private readonly slots = new Uint32Array(CAPACITY)
  private readonly sizes = new Float64Array(CAPACITY)
  private count = 0
  private cutoffSq = ENTER * ENTER
  private perspective = true
  private projectionScaleSq = 0
  private source?: BufferGeometry
  private refined?: InstancedMesh

  constructor(private readonly parent: InstancedMesh, private readonly radius: number) {}

  // Предел смещения из sculptAsteroid (0.10 R) и выступа осыпи
  // (0.054 R × 1.4 × длина локального смещения не более 1.5).
  public get padding(): number {
    return 0.22 * this.radius
  }

  public begin(camera: Camera, modelView: Matrix4): void {
    this.count = 0
    this.cutoffSq = ENTER * ENTER
    this.perspective = camera.projectionMatrix.elements[15] === 0
    this.eye.setFromMatrixPosition(this.inverse.copy(modelView).invert())
    this.projectionScaleSq = (camera.projectionMatrix.elements[5] * this.radius) ** 2
    if (this.source && this.source !== this.parent.geometry) this.clear()
  }

  /** -1 забирает слот, иначе возвращаем его или вытесненный слот в исходный поток. */
  public select(slot: number, x: number, y: number, z: number, scaleSq: number): number {
    const distanceSq = this.perspective
      ? (x - this.eye.x) ** 2 + (y - this.eye.y) ** 2 + (z - this.eye.z) ** 2
      : 1
    const sizeSq = this.projectionScaleSq * scaleSq / Math.max(distanceSq, 1e-20)
    if (sizeSq <= ENTER * ENTER) return slot
    if (!this.source) this.prepare()
    if (!this.refined) return slot

    let at = this.count, other = -1
    if (at === CAPACITY) {
      at = 0
      for (let i = 1; i < CAPACITY; i++) if (this.sizes[i] < this.sizes[at]) at = i
      // На границе лимита сводим рельеф к нулю до обмена местами.
      this.cutoffSq = Math.max(this.cutoffSq, Math.min(sizeSq, this.sizes[at]))
      if (sizeSq <= this.sizes[at]) return slot
      other = this.slots[at]
    } else {
      this.count++
    }
    this.sizes[at] = sizeSq
    this.slots[at] = slot
    return other
  }

  public commit(matrix: InstancedBufferAttribute, attributes: ReadonlyMap<string, InstancedBufferAttribute>): void {
    const mesh = this.refined
    if (!mesh) return
    mesh.count = this.count
    mesh.visible = this.count > 0
    if (!mesh.visible) return
    const relief = mesh.geometry.getAttribute('instanceRelief')
    const cutoff = Math.sqrt(this.cutoffSq)
    const full = Math.max(FULL, cutoff + 0.04)
    for (let i = 0; i < this.count; i++) {
      mesh.instanceMatrix.copyAt(i, matrix, this.slots[i])
      // Вес рельефа, тайл тени (0 — нет), вес тени, диаметр в долях кадра.
      const size = Math.sqrt(this.sizes[i])
      relief.setXYZW(i, MathUtils.smoothstep(size, cutoff, full), 0, 0, size)
    }
    mesh.instanceMatrix.needsUpdate = true
    relief.needsUpdate = true
    for (const [name, source] of attributes) {
      const target = mesh.geometry.getAttribute(name) as InstancedBufferAttribute
      for (let i = 0; i < this.count; i++) target.copyAt(i, source, this.slots[i])
      target.needsUpdate = true
    }
  }

  public clear(): void {
    if (this.refined) {
      this.refined.removeFromParent()
      this.refined.geometry.dispose()
      this.refined.dispose()
      this.refined = undefined
    }
    this.source = undefined
  }

  private prepare(): void {
    this.source = this.parent.geometry
    const geometry = buildCloseupGeometry(this.source, this.radius)
    if (!geometry) return
    for (const [name, source] of Object.entries(this.source.attributes)) {
      if (source instanceof InstancedBufferAttribute) {
        geometry.setAttribute(name, new InstancedBufferAttribute(new Float32Array(CAPACITY * source.itemSize), source.itemSize))
      }
    }
    geometry.setAttribute('instanceRelief', new InstancedBufferAttribute(new Float32Array(CAPACITY * 4), 4))
    const mesh = new InstancedMesh(geometry, this.parent.material, CAPACITY)
    mesh.name = this.parent.name + '_Close'
    mesh.frustumCulled = false
    this.parent.add(mesh)
    this.refined = mesh
  }
}
