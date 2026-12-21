import { BufferAttribute, BufferGeometry, Vector3 } from 'three'
import { SeededRandom } from '@/core/renderables/DetailedRingStreamingSystem/SeededRandom'
import { STAR_REGION_COUNT, starSpots } from './starRegions'

// Тот же бюджет в 65 536 вершин, но вдвое больше сечений на изгиб петли.
export const PROMINENCE_RIBBON_COUNT = 1024
export const PROMINENCE_SEGMENTS_PER_RIBBON = 32

export interface ProminenceGeometryOptions {
  ribbonCount?: number
  segmentsPerRibbon?: number
  seed?: number
}

export function buildProminenceGeometry(options?: ProminenceGeometryOptions): BufferGeometry {
  const {
    seed = 0,
    ribbonCount = PROMINENCE_RIBBON_COUNT,
    segmentsPerRibbon = PROMINENCE_SEGMENTS_PER_RIBBON
  } = { ...options }

  // Внятная ошибка на входе: лента из одного сегмента не даёт ни одного
  // треугольника (молча пустой слой), ноль — «Invalid typed array length» из
  // глубины, дробное число ломает счёт индексов
  if (!Number.isInteger(ribbonCount) || ribbonCount < 1) {
    throw new RangeError(`buildProminenceGeometry: ribbonCount должен быть целым ≥ 1, получено ${ribbonCount}`)
  }

  if (!Number.isInteger(segmentsPerRibbon) || segmentsPerRibbon < 2) {
    throw new RangeError(
      `buildProminenceGeometry: segmentsPerRibbon должен быть целым ≥ 2, получено ${segmentsPerRibbon}`
    )
  }

  const vertexCount: number = ribbonCount * segmentsPerRibbon * 2

  const ribbon = new Float32Array(vertexCount * 2)
  const footA = new Float32Array(vertexCount * 3)
  const footB = new Float32Array(vertexCount * 3)
  const ribbonRandom = new Float32Array(vertexCount * 3)
  const ribbonOrder = new Float32Array(vertexCount)
  // Uint32, а не Uint16: на дефолтах вершин ровно 65536, то есть последний
  // индекс — последнее представимое в 16 битах число. Любая правка плотности
  // заворачивала бы хвост индексов в начало буфера молча
  const indices = new Uint32Array(ribbonCount * (segmentsPerRibbon - 1) * 6)

  const groupFootA = new Vector3()
  const groupFootB = new Vector3()
  const currentFootA = new Vector3()
  const currentFootB = new Vector3()

  let ribbonCursor = 0
  let footACursor = 0
  let footBCursor = 0
  let randomCursor = 0
  let indexCursor = 0

  const spots = starSpots(seed)
  const rng = new SeededRandom(seed ^ 0x7d1f6bc)
  // Каждая группа лент связывает пару областей или образует низкую
  // аркаду около одного полюса. Разброс зависит от размера пятна.
  const scatter = (target: Vector3, center: Vector3, size: number): void => {
    target.copy(center)
    target.x += rng.range(-size, size)
    target.y += rng.range(-size, size)
    target.z += rng.range(-size, size)
    target.normalize()
  }
  const center = new Vector3()
  let groupOffset = 0, groupSpeed = 0, groupSize = 0
  let nextGroup = 0
  for (let r = 0; r < ribbonCount; r++) {
    if (r === nextGroup) {
      nextGroup = r + rng.int(7, 24)
      const idx = 2 * rng.int(0, STAR_REGION_COUNT - 1)
      const a = spots[idx]
      const b = spots[idx + (rng.next() < 0.62 ? 1 : 0)]
      groupSize = Math.min(a.w, b.w) * rng.range(0.13, 0.34)
      scatter(groupFootA, center.set(a.x, a.y, a.z), a.w * 1.17)
      scatter(groupFootB, center.set(b.x, b.y, b.z), b.w * 1.17)
      groupOffset = rng.next()
      groupSpeed = rng.next()
    }

    scatter(currentFootA, groupFootA, groupSize)
    scatter(currentFootB, groupFootB, groupSize)
    const colorMix = rng.next()

    for (let segment = 0; segment < segmentsPerRibbon; segment++) {
      // Крайние сечения находятся точно на фотосфере.
      const phase = segment / (segmentsPerRibbon - 1)

      for (let side = 0; side <= 1; side++) {
        ribbon[ribbonCursor++] = phase
        ribbon[ribbonCursor++] = 2 * side - 1

        footA[footACursor++] = currentFootA.x
        footA[footACursor++] = currentFootA.y
        footA[footACursor++] = currentFootA.z

        footB[footBCursor++] = currentFootB.x
        footB[footBCursor++] = currentFootB.y
        footB[footBCursor++] = currentFootB.z

        ribbonRandom[randomCursor++] = groupOffset
        ribbonRandom[randomCursor++] = groupSpeed
        ribbonRandom[randomCursor++] = colorMix
      }

    }
  }

  // Соседние исходные ленты принадлежат одной вспышке. Разворот битов
  // распределяет префикс drawRange по всему набору: снижение детализации
  // прореживает арки, а не удаляет целые регионы один за другим.
  const bits = Math.ceil(Math.log2(ribbonCount))
  let order = 0
  for (let i = 0; i < 2 ** bits; i++) {
    let source = i, r = 0
    for (let bit = 0; bit < bits; bit++) {
      r = r * 2 + source % 2
      source = Math.floor(source / 2)
    }
    if (r >= ribbonCount) continue

    const start = r * segmentsPerRibbon * 2
    ribbonOrder.fill(order++, start, start + segmentsPerRibbon * 2)
    // Два треугольника на стык соседних сечений одной ленты.
    for (let segment = 0; segment < segmentsPerRibbon - 1; segment++) {
      const base = start + 2 * segment
      indices[indexCursor++] = base
      indices[indexCursor++] = base + 1
      indices[indexCursor++] = base + 2
      indices[indexCursor++] = base + 2
      indices[indexCursor++] = base + 1
      indices[indexCursor++] = base + 3
    }
  }

  const geometry = new BufferGeometry()

  geometry.setAttribute('aRibbon', new BufferAttribute(ribbon, 2))
  geometry.setAttribute('aFootA', new BufferAttribute(footA, 3))
  geometry.setAttribute('aFootB', new BufferAttribute(footB, 3))
  geometry.setAttribute('aRibbonRandom', new BufferAttribute(ribbonRandom, 3))
  geometry.setAttribute('aRibbonOrder', new BufferAttribute(ribbonOrder, 1))
  geometry.setIndex(new BufferAttribute(indices, 1))

  return geometry
}
