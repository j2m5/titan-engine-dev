import { describe, expect, it } from 'vitest'
import { repairEnceladusBorder } from '../../scripts/lib/enceladusDem'

const width = 9
const height = 5

function grid() {
  const values = new Float32Array(width * height).fill(NaN)
  for (const [index, first] of [11, 900, -20, 12].entries()) {
    values.set([first, 15, 18, 24, 28, 30, 3, 6], width * (index + 1) + 1)
  }

  return values
}

describe('Enceladus Schenk DEM border', () => {
  it('only limits outliers in the first valid column and wraps the missing meridian', () => {
    const values = grid()
    const before = values.slice()

    // От 6 до 15 м за три шага. Оценка для x=1 равна 12 м, допуск по уклону ±3 м.
    expect(repairEnceladusBorder(values, width, height)).toBe(2)
    for (const [index, first] of [11, 15, 9, 12].entries()) {
      const row = (index + 1) * width
      expect(values[row + 1]).toBe(first)
      expect(values[row]).toBe((6 + first) / 2)
      expect(values.slice(row + 2, row + width)).toEqual(before.slice(row + 2, row + width))
    }
  })

  it('respects steep terrain on either bank even if the overall gradient is small', () => {
    const values = grid()
    values[2 * width + 3] = 45
    values[3 * width + width - 2] = -36

    expect(repairEnceladusBorder(values, width, height)).toBe(1)
    expect(values[2 * width + 1]).toBe(42)
    expect(values[3 * width + 1]).toBe(-20)
  })

  it('fills across the north pole using both texels around the opposite longitude', () => {
    const values = grid()
    repairEnceladusBorder(values, width, height)
    expect(values[0]).toBeCloseTo((4 * 8.5 + 24 + 28) / 6, 5)
    expect(values[4]).toBeCloseTo((4 * 24 + 6 + 8.5) / 6, 5)
    expect(values[7]).toBeCloseTo((4 * 3 + 15 + 18) / 6, 5)
  })

  it.each([-250, 380])('keeps constant elevations at %d m without a zero rim', (level) => {
    const values = grid().map(v => Number.isFinite(v) ? level : v)
    expect(repairEnceladusBorder(values, width, height)).toBe(0)
    expect(values.every(v => v === level)).toBe(true)
  })

  it.each([[1, 0], [width, 0], [width * height - 1, NaN], [width * height - 2, Infinity]])(
    'rejects a mismatched gap mask before modifying any samples (index %d)',
    (i, value) => {
      const values = grid()
      values[i] = value
      const before = values.slice()
      expect(() => repairEnceladusBorder(values, width, height)).toThrow(/NODATA/)
      expect(values).toEqual(before)
    }
  )

  it('rejects a cropped or truncated grid', () => {
    expect(() => repairEnceladusBorder(grid().slice(1), width, height)).toThrow(/Enceladus/)
    expect(() => repairEnceladusBorder(new Float32Array(40), 8, 5)).toThrow(/Enceladus/)
  })
})
