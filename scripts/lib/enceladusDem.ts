/**
 * Schenk 2024 (Энцелад). В глобальном GeoTIFF пусты строка 0 и столбец 0,
 * а первый валидный столбец содержит выбросы. Восстанавливаем край до
 * ресемпла, сохраняя исходную привязку всех центров текселей.
 * Высоты в метрах, NODATA отмечен NaN. Возвращает число ограниченных выбросов.
 */
export function repairEnceladusBorder(meters: Float32Array, width: number, height: number): number {
  if (!Number.isInteger(height) || height < 4 || width !== 2 * height - 1 || meters.length !== width * height) {
    throw new Error('Enceladus: неверный размер сетки DEM')
  }

  // Другая маска означает другой источник. Проверяем всю сетку до первой записи.
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const value = meters[y * width + x]
      const valid = x === 0 || y === 0 ? Number.isNaN(value) : Number.isFinite(value)

      if (!valid) throw new Error(`Enceladus: неожиданная маска NODATA в точке (${x}, ${y})`)
    }
  }

  let adjusted = 0

  for (let y = 1; y < height; y++) {
    const row = y * width
    const left = meters[row + width - 1]
    const right = meters[row + 2]
    // Между x=-1 и x=2 три шага. Сохраняем отклонения x=1 от линейного
    // профиля в пределах наибольшего местного перепада за один шаг.
    const estimate = (left + 2 * right) / 3
    const step = Math.max(
      Math.abs(left - meters[row + width - 2]),
      Math.abs(right - meters[row + 3]),
      Math.abs(right - left) / 3
    )
    const first = meters[row + 1]

    meters[row + 1] = Math.min(estimate + step, Math.max(estimate - step, first))
    if (meters[row + 1] !== first) adjusted++
    meters[row] = (left + meters[row + 1]) / 2
  }

  // За северным полюсом ближайшая валидная строка на два шага дальше от
  // y=0 против одного на этой стороне. При нечётной ширине поворот на 180°
  // попадает между двумя отсчётами. Оба берём из уже замкнутой строки y=1.
  for (let x = 0; x < width; x++) {
    const opposite = (x + Math.floor(width / 2)) % width
    meters[x] = (4 * meters[width + x] + meters[width + opposite] + meters[width + (opposite + 1) % width]) / 6
  }

  return adjusted
}
