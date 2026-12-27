/** Пороги LOD в км: l0 (геометрия), l1 (билборд), l0Near (вход в ближний тир), l0NearExit (выход) */
interface LodThresholdsKm {
  l0: number
  l1: number
  l0Near: number
  l0NearExit: number
}

/** Ширина кольца делится на размер ячейки при расчёте числа слоёв. */
export function assertCellSize(cellSize: number): void {
  if (!Number.isFinite(cellSize) || cellSize <= 0) throw new RangeError('SectorGrid requires a finite positive cell size')
}

/** Одинаковая проверка до выделения пула (км) и при прямом создании менеджера (единицы сцены). */
export function assertNearThresholds(nearEnterDistance: number, nearExitDistance: number): void {
  if (!(nearEnterDistance < nearExitDistance)) {
    throw new Error(
      `SectorManager: nearEnterDistance (${nearEnterDistance}) обязан быть < nearExitDistance ` +
        `(${nearExitDistance}) — без зазора между порогами вход/выход осциллировали бы на границе.`
    )
  }
}

/** Окно Near не должно накрывать окно Geometry целиком — иначе тир Geometry недостижим */
export function assertLodInvariant(cellSizeKm: number, t: LodThresholdsKm): void {
  assertCellSize(cellSizeKm)
  assertNearThresholds(t.l0Near, t.l0NearExit)
  const halfDiagonal: number = cellSizeKm * Math.SQRT1_2

  if (!(t.l0 > t.l0NearExit + halfDiagonal)) {
    throw new Error(
      `LOD: l0 (${t.l0}) обязан быть больше l0NearExit + полудиагональ ячейки (${t.l0NearExit} + ${halfDiagonal.toFixed(0)})`
    )
  }
}
