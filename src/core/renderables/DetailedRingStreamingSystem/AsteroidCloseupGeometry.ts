import { BufferAttribute, BufferGeometry } from 'three'
import { SeededRandom } from './SeededRandom'

// 1280 треугольников у процедурной ближней формы, около 2000 у моделей.
// Два деления дают до 32 тысяч граней. Чужую более плотную сетку не раздуваем.
const MAX_FACES = 32768
const MAX_SCREE = 512

// Шесть углов по краю, три на срезе и один под поверхностью.
const SCREE_VERTICES = 10
const SCREE_INDICES = [
  0, 1, 6, 1, 7, 6, 1, 2, 7, 2, 3, 7, 3, 8, 7,
  3, 4, 8, 4, 5, 8, 5, 6, 8, 5, 0, 6, 6, 7, 8,
  9, 1, 0, 9, 2, 1, 9, 3, 2, 9, 4, 3, 9, 5, 4, 9, 0, 5
]

interface CloseupLayout {
  vertices: number
  source: Uint16Array
  parents: Uint16Array
  indices: Uint16Array
  offsets: Int16Array
}

// Соседние процедурные архетипы используют одну и ту же икосферу. Храним
// только последний порядок деления рёбер, без ссылок на объекты сцены.
let recent: CloseupLayout | undefined

function layoutFor(index: BufferAttribute, vertices: number): CloseupLayout | null {
  if (index.itemSize !== 1 || index.count % 3 !== 0 || index.count > MAX_FACES * 3) return null
  const cached = recent
  if (cached && vertices === cached.vertices && cached.source.length === index.count &&
    cached.source.every((v, i) => v === index.array[i])) return cached

  let count = vertices
  const passes = index.count * 16 <= MAX_FACES * 3 ? 2 : index.count * 4 <= MAX_FACES * 3 ? 1 : 0
  // Верхняя оценка для разомкнутой сетки, по новой вершине на каждое ребро.
  const bodyLimit = count + index.count * (passes === 2 ? 5 : passes)
  if (bodyLimit > 65535) return null
  for (const v of index.array) if (!Number.isInteger(v) || v < 0 || v >= vertices) return null
  const source = new Uint16Array(index.array)
  const parents = new Uint16Array(Math.min(65535, bodyLimit + MAX_SCREE * SCREE_VERTICES) * 2)
  let faces = source
  // Запись ребра занимает индекс его новой вершины. В списке при меньшем
  // конце лежат только соседи, поэтому на общей грани нет ни второго
  // экземпляра середины, ни временных JS-объектов. Ноль — конец списка.
  const head = new Uint16Array(bodyLimit)
  const nextEdge = new Uint16Array(bodyLimit)
  const end = new Uint16Array(bodyLimit)
  const midpoint = (a: number, b: number) => {
    const lo = Math.min(a, b), hi = Math.max(a, b)
    for (let edge = head[lo]; edge; edge = nextEdge[edge]) {
      if (end[edge] === hi) return edge
    }
    const m = count++
    end[m] = hi
    nextEdge[m] = head[lo]
    head[lo] = m
    parents[2 * m] = a
    parents[2 * m + 1] = b
    return m
  }
  for (let level = 0; level < passes; level++) {
    if (level > 0) head.fill(0, 0, count)
    const next = new Uint16Array(faces.length * 4)
    for (let i = 0; i < faces.length; i += 3) {
      const a = faces[i], b = faces[i + 1], c = faces[i + 2]
      const ab = midpoint(a, b), bc = midpoint(b, c), ca = midpoint(c, a)
      const j = i * 4
      next[j] = a
      next[j + 1] = next[j + 3] = next[j + 9] = ab
      next[j + 2] = next[j + 6] = next[j + 11] = ca
      next[j + 4] = b
      next[j + 5] = next[j + 7] = next[j + 10] = bc
      next[j + 8] = c
    }
    faces = next
  }

  const { indices, offsets } = addScree(count, faces, parents)
  recent = { vertices, source, indices, offsets, parents: parents.slice(0, offsets.length / 2) }
  return recent
}

/** Все вершины обломка наследуют одну точку опоры: деформация и кратеры
 * сдвигают её точно так же, как поверхность под камнем. Реальное смещение
 * задаётся в касательной системе в вершиннике. При нулевом весе все грани
 * обломка стягиваются в вершину исходной сетки. */
function addScree(count: number, faces: Uint16Array, parents: Uint16Array) {
  const rocks = count < 512 ? 0 : Math.min(MAX_SCREE, Math.floor(count / 24), Math.floor((65535 - count) / SCREE_VERTICES))
  const indices = new Uint16Array(faces.length + rocks * SCREE_INDICES.length)
  indices.set(faces)
  const offsets = new Int16Array((count + rocks * SCREE_VERTICES) * 4)
  const packed = new BufferAttribute(offsets, 4, true)
  const rng = new SeededRandom(count * 31 + faces.length)
  for (let i = 0; i < rocks; i++) {
    const anchor = Math.floor((i + rng.next()) * count / rocks)
    const start = count + i * SCREE_VERTICES
    for (let j = 0; j < SCREE_INDICES.length; j++) {
      indices[faces.length + i * SCREE_INDICES.length + j] = start + SCREE_INDICES[j]
    }

    const size = 0.011 + 0.043 * rng.next() ** 3
    const ratio = rng.range(0.42, 1)
    const tilt = rng.range(-0.31, 0.31)
    const height = rng.range(0.24, 0.58)
    const top = rng.range(0.27, 0.64)
    const shift = rng.range(-0.20, 0.20)
    const angle = rng.range(0, 2 * Math.PI)
    for (let j = 0; j < SCREE_VERTICES; j++) {
      const v = start + j
      parents[2 * v] = parents[2 * v + 1] = anchor
      const cap = j >= 6
      const a = angle + (cap ? j * 2 : j) * Math.PI / 3 + rng.range(-0.19, 0.19)
      const r = rng.range(0.72, 0.99) * (cap ? top : 1)
      const x = Math.cos(a) * r + (cap ? shift : 0)
      const y = Math.sin(a) * r * ratio
      const z = tilt * x + (cap ? height : rng.range(-0.26, 0.07))
      if (j === 9) packed.setXYZW(v, 0, 0, -0.62, size)
      else packed.setXYZW(v, x, y, z, size)
    }
  }
  return { indices, offsets }
}

/** Топология для всего набора процедурных форм. GPU-буферов пока нет. */
export function prewarmCloseupLayout(base: BufferGeometry): void {
  const index = base.getIndex()
  const position = base.getAttribute('position')
  if (index && position) layoutFor(index, position.count)
}

/**
 * Делим исходные треугольники в их плоскостях. Проекция на сферу уничтожила
 * бы срезы и перешейки реальных тел. Общая вершина на ребре нужна и двум
 * соседним граням, иначе при смещении в шейдере могут раскрыться щели.
 */
export function buildCloseupGeometry(base: BufferGeometry, radius: number): BufferGeometry | null {
  const index = base.getIndex()
  const position = base.getAttribute('position')
  const normal = base.getAttribute('normal')
  const surface = base.getAttribute('surfaceData')
  if (!index || !position || !normal || !surface || !Number.isFinite(radius) || radius <= 0 ||
    position.count !== normal.count || position.count !== surface.count) return null

  const layout = layoutFor(index, position.count)
  if (!layout) return null
  const { indices, offsets, parents } = layout
  const limit = parents.length / 2
  const xyz = new Float32Array(limit * 3)
  const normals = new Float32Array(limit * 3)
  const masks = new Float32Array(limit * 4)
  for (let i = 0; i < position.count; i++) {
    xyz[i * 3] = position.getX(i)
    xyz[i * 3 + 1] = position.getY(i)
    xyz[i * 3 + 2] = position.getZ(i)
    normals[i * 3] = normal.getX(i)
    normals[i * 3 + 1] = normal.getY(i)
    normals[i * 3 + 2] = normal.getZ(i)
    masks[i * 4] = surface.getX(i)
    masks[i * 4 + 1] = surface.getY(i)
    // z = радиус архетипа в единицах движка. У базовых трёх уровней z = 0.
    masks[i * 4 + 2] = radius
  }
  for (let m = position.count; m < limit; m++) {
    const a = parents[2 * m], b = parents[2 * m + 1]
    for (let k = 0; k < 3; k++) {
      xyz[3 * m + k] = (xyz[3 * a + k] + xyz[3 * b + k]) * 0.5
      normals[3 * m + k] = (normals[3 * a + k] + normals[3 * b + k]) * 0.5
    }
    masks[4 * m] = (masks[4 * a] + masks[4 * b]) * 0.5
    masks[4 * m + 1] = (masks[4 * a + 1] + masks[4 * b + 1]) * 0.5
    masks[4 * m + 2] = radius
  }

  const mesh = new BufferGeometry()
  // Свои буферы у каждой сетки. Можно свободно менять и удалять их в Three.
  mesh.setIndex(new BufferAttribute(indices.slice(), 1))
  mesh.setAttribute('scree', new BufferAttribute(offsets.slice(), 4, true))
  mesh.setAttribute('position', new BufferAttribute(xyz, 3))
  mesh.setAttribute('normal', new BufferAttribute(normals, 3))
  mesh.setAttribute('surfaceData', new BufferAttribute(masks, 4))
  // Нормализуем после обоих делений, сохраняя линейную интерполяцию.
  for (let i = 0; i < normals.length; i += 3) {
    const x = normals[i], y = normals[i + 1], z = normals[i + 2]
    const inv = 1 / (Math.sqrt(x * x + y * y + z * z) || 1)
    normals[i] *= inv
    normals[i + 1] *= inv
    normals[i + 2] *= inv
  }
  return mesh
}
