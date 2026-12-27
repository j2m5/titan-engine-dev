import { type BufferAttribute, Vector3 } from 'three'
import { toThreeJSUnits } from '@/core/helpers/scaling'
import { TERRAIN_PATCH_SEGMENTS as N } from './cubeSphere'
import type { TerrainHeightField } from './TerrainHeightField'
import { CLEARANCE_MARGIN_METERS } from './terrainHeightModel'
import { ringGridIndex } from './terrainPatchGeometry'
import { nodeKeyOf, TERRAIN_QUADTREE_MIN_LEVEL } from './terrainQuadtreeSelect'
import type { TerrainSurfacePatch } from './TerrainPatchGroup'

const grid = (N + 1) ** 2
const center = new Vector3()
const radial = new Vector3()
const meter = toThreeJSUnits(0.001)

interface Patch extends TerrainSurfacePatch {
  shortEdges: number
}

/** Стенка закрывает ошибку более грубого соседа. Разница может достигать двух уровней. */
export function skirtDepthUnits(field: TerrainHeightField, level: number): number {
  const coarse = Math.max(TERRAIN_QUADTREE_MIN_LEVEL, level - 2)
  return (field.geometricErrorMeters(coarse) + CLEARANCE_MARGIN_METERS) * meter
}

// Касательные от камеры и от самой высокой возможной вершины к сфере,
// целиком лежащей внутри рельефа. Любой более длинный луч пересекает грунт.
// На ребре самой грубой ячейки производная tan не превосходит 2. Поэтому
// диагональ на единичной сфере ограничена 2√2 шага, а проекция любой
// вершины треугольника на радиус соседней не меньше r·cos(диагональ).
// Условие сохраняется при линейном морфе в сторону треугольника родителя.
const cellAngle = Math.PI / (2 * (1 << TERRAIN_QUADTREE_MIN_LEVEL) * N)
const chordLimit = Math.cos(2 * Math.SQRT2 * cellAngle)

function sightDistance(field: TerrainHeightField, camera: Vector3): number {
  const radius = toThreeJSUnits(field.radiusKm)
  const margin = field.midbandMaxAmplitudeMeters * meter + 1e-6 * radius
  const inner = (radius + field.minMeters * meter - margin) * chordLimit
  const outer = radius + field.maxMeters * meter + margin
  const cameraTangentSq = camera.lengthSq() - inner * inner
  if (inner <= 0 || cameraTangentSq <= 0) return Infinity

  return Math.sqrt(cameraTangentSq) + Math.sqrt(outer * outer - inner * inner)
}

function settled(patch: Patch | undefined): boolean {
  return !!patch && patch.handle.mesh.visible && patch.morph === 0 && patch.target === 0
}

// Порядок сторон как в ringGridIndex. Лишь видимые соседи одной грани,
// одного уровня и с собственной формой имеют совпадающие граничные вершины.
function shortEdges(patch: Patch, live: ReadonlyMap<number, Patch>): number {
  if (!settled(patch)) return 0
  const { face, level, i, j } = patch.address
  const last = (1 << level) - 1
  let mask = 0
  if (j > 0 && settled(live.get(nodeKeyOf(face, level, i, j - 1)))) mask |= 1
  if (i < last && settled(live.get(nodeKeyOf(face, level, i + 1, j)))) mask |= 2
  if (j < last && settled(live.get(nodeKeyOf(face, level, i, j + 1)))) mask |= 4
  if (i > 0 && settled(live.get(nodeKeyOf(face, level, i - 1, j)))) mask |= 8

  return mask
}

function resizeSkirt(field: TerrainHeightField, patch: Patch, edges: number): void {
  if (patch.shortEdges === edges) return
  const { mesh, geometry } = patch.handle
  const position = geometry.getAttribute('position') as BufferAttribute
  const full = skirtDepthUnits(field, patch.address.level)
  // Оставляем запас на округление двух RTC-позиций даже на совпавшей сетке.
  const short = Math.min(full, Math.max(0.15, 0.001 * field.vertexStepMeters(patch.address.level)) * meter)
  for (let k = 0; k < 4 * N; k++) {
    const side = Math.floor(k / N)
    // Угловая вершина общая. Укоротить её можно лишь со стороны обоих рёбер.
    const mask = (1 << side) | (k % N === 0 ? 1 << ((side + 3) % 4) : 0)
    const shorten = (edges & mask) === mask
    if (((patch.shortEdges & mask) === mask) === shorten) continue
    const depth = shorten ? short : full
    const vertex = ringGridIndex(k, N)
    const x = position.getX(vertex), y = position.getY(vertex), z = position.getZ(vertex)
    radial.set(x, y, z).add(mesh.position).setLength(depth)
    position.setXYZ(grid + k, x - radial.x, y - radial.y, z - radial.z)
  }
  patch.shortEdges = edges
  // До первой заливки слоту нужны все вершины. После неё меняется
  // только хвост position. Индекс и атрибуты морфа остаются общими.
  position.clearUpdateRanges()
  if (mesh.frustumCulled) position.addUpdateRange(3 * grid, 12 * N)
  position.needsUpdate = true
}

/** После свопов. Видимость в дереве и готовность данных для коллизий не меняются. */
export function cullTerrainPatches(field: TerrainHeightField, camera: Vector3, live: ReadonlyMap<number, Patch>): void {
  const distance = sightDistance(field, camera)
  for (const patch of live.values()) {
    const { mesh, geometry } = patch.handle
    if (!mesh.visible) continue
    // Как и у фрустума, первый кадр обязателен для заливки массивов.
    // Сфера включает и родительскую форму, и полную юбку.
    const bounds = geometry.boundingSphere
    if (mesh.frustumCulled && bounds) {
      const limit = distance + bounds.radius
      center.addVectors(mesh.position, bounds.center)
      if (camera.distanceToSquared(center) > limit * limit) {
        mesh.layers.disable(0)
        continue
      }
    }
    mesh.layers.enable(0)
    resizeSkirt(field, patch, shortEdges(patch, live))
  }
}
