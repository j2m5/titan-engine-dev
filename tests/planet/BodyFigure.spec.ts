import { Matrix4, Vector3 } from 'three'
import { Actor } from '@/core/models/Actor'
import { bodyFigureOf, figureAxes, inverseAtmosphereFigure } from '@/core/renderables/utils/bodyFigure'

const figures = [
  [10, 71488, 66842, 71488],
  [11, 60268, 54364, 60268],
  [12, 25559, 24973, 25559],
  [13, 24764, 24341, 24764],
  [15, 1161, 513, 852]
] as const

describe('Видимая фигура текстурной планеты', () => {
  it.each(figures)('%s воспроизводит отношение полуосей и сохраняет объём на всём спуске', (id, x, y, z) => {
    const figure = bodyFigureOf(Actor.find(id))!
    const scale = new Vector3()
    figureAxes(figure, 3, scale)
    expect(scale.x / scale.y).toBeCloseTo(x / y, 8)
    expect(scale.z / scale.y).toBeCloseTo(z / y, 8)
    let size = 0
    for (let step = 300; step >= 101; step--) {
      const distance = step / 100
      figureAxes(figure, distance, scale)
      expect(scale.x * scale.y * scale.z).toBeCloseTo(1, 8)
      expect(scale.x).toBeLessThan(distance)
      expect(scale.x / distance).toBeGreaterThan(size)
      size = scale.x / distance
    }
    expect(scale.toArray()).toEqual([1, 1, 1])
  })

  it('переход к сфере завершён до зоны полёта и не затрагивает остальные тела', () => {
    for (const id of [5, 7, 14, 17, 38, 63, 130]) expect(bodyFigureOf(Actor.find(id))).toBeUndefined()
    expect(bodyFigureOf(null)).toBeUndefined()
    const figure = bodyFigureOf(Actor.find(15))!
    expect(figureAxes(figure, 1.08, new Vector3()).toArray()).toEqual([1, 1, 1])
  })

  it('обращает наклонённый эллипсоид атмосферы и не зависит от вращения вокруг полюса', () => {
    const rotation = new Matrix4().makeRotationZ(1.14).multiply(new Matrix4().makeRotationY(2.33))
    const figure = bodyFigureOf(Actor.find(11))!
    for (const distance of [1.01, 1.8, 2.5, 25]) {
      const axes = figureAxes(figure, distance, new Vector3())
      const packed = inverseAtmosphereFigure(axes, rotation)
      const pole = new Vector3(packed.x, packed.y, packed.z)
      const local = new Vector3(0.5, 0.81, 0.33).normalize()
      const world = local.clone().multiply(axes).applyMatrix4(rotation)
      const restored = world.clone().multiplyScalar(packed.w).addScaledVector(pole, world.dot(pole))
      expect(restored.distanceTo(local.applyMatrix4(rotation))).toBeLessThan(1e-8)
    }
  })
})
