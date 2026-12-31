import { describe, expect, it } from 'vitest'
import { Vector3 } from 'three'
import { measureBasinRim } from '../../scripts/lib/basinMetrics'

describe('Измерение валов на сфере', () => {
  it.each([new Vector3(0, 1, 0), new Vector3(0, -1, 0), new Vector3(-1, 0, 0)])(
    'отделяет центральный пик, дно и внешнее кольцо на полюсах и на шве',
    centre => {
      const radius = 0.045
      const result = measureBasinRim(centre, radius, point => {
        expect(point.length()).toBeCloseTo(1, 11)
        const r = point.angleTo(centre) / radius
        if (r < 0.25) return 3000
        if (r < 0.7) return -50
        if (r > 0.85 && r < 1.1) return 125
        return 400
      })
      expect(result.rimMeters).toBeCloseTo(175, 8)
      expect(result.raysAbove).toBe(36)
    }
  )

  it('показывает локальный разрыв даже при положительном среднем перепаде', () => {
    const centre = new Vector3(-0.88, 0.41, -0.02).normalize()
    const axis = new Vector3().crossVectors(centre, new Vector3(0, 1, 0)).normalize()
    const result = measureBasinRim(centre, 0.06, point => point.dot(axis) * 8000 + 500 * (1 - point.dot(centre)))
    expect(result.rimMeters).toBeGreaterThan(0)
    expect(result.raysAbove).toBe(19)
  })

  it('сохраняет знак перепада на старой возвышенности', () => {
    const centre = new Vector3(0, 0, 1)
    const result = measureBasinRim(centre, 0.04, point => 2500 * point.z)
    expect(result.rimMeters).toBeLessThan(0)
    expect(result.raysAbove).toBe(0)
  })
})
