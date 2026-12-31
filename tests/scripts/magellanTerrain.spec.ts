import { describe, expect, it } from 'vitest'
import { fillMagellanVoids } from '../../scripts/lib/magellanTerrain'

function magellan() {
  const width = 64, height = width / 2
  return { width, height, scale: 1, offset: 0, nodata: -32768, data: new Int16Array(width * height).fill(830) }
}

describe('Magellan radar altimetry', () => {
  it('distinguishes real zeroes from gaps and interpolates across the prime meridian', () => {
    const grid = magellan()
    const { width, data, nodata } = grid
    const seam = width * 16
    data[seam] = nodata
    data[seam + width - 1] = 1230
    data[seam + 7] = 0
    data[seam + 8] = -121
    const filled = fillMagellanVoids(grid)
    expect(filled[seam]).toBeCloseTo(930, 0)
    expect(data[seam]).toBe(nodata)
    data.forEach((v, i) => {
      if (v !== nodata) expect(filled[i]).toBe(v)
    })
  })

  it('keeps constant plateaus through a wide missing strip and both missing caps', () => {
    const grid = magellan()
    const { width, height, data, nodata } = grid
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        if (x < 15 || x > 55 || y < 5 || y > 24) data[y * width + x] = nodata
      }
    }
    const filled = fillMagellanVoids({ ...grid, scale: 0.5, offset: 30 })
    expect(filled.every(v => Math.abs(v - 445) < 1e-8)).toBe(true)
  })

  it('keeps the inferred surface inside the measured range and closes both poles', () => {
    const grid = magellan()
    const { width, height, data, nodata } = grid
    data.fill(nodata)
    data[width * 9 + 12] = 850
    data[width * 21 + 59] = -290
    const filled = fillMagellanVoids(grid)
    expect(filled.every(v => v >= -290.00001 && v <= 850.00001)).toBe(true)
    for (const y of [0, height - 1]) {
      const row = filled.subarray(y * width, y * width + width)
      expect(Math.max(...row) - Math.min(...row)).toBeLessThan(1e-8)
    }
  })

  it('requires a missing-data mask and at least one valid observation', () => {
    const grid = magellan()
    expect(() => fillMagellanVoids({ ...grid, nodata: undefined })).toThrow(/NODATA/)
    grid.data.fill(grid.nodata)
    expect(() => fillMagellanVoids(grid)).toThrow(/нет измерений/)
  })
})
