import { describe, it, expect } from 'vitest'
import {
  shellDensity,
  shellOpticalDepth,
  shellDensityScale,
  SHELL_STEPS,
  SHELL_SCALE_FRACTION,
  type Vec3
} from '@/core/renderables/GiantStar/shellMath'

const H: number = 0.3
const FAR: number = 10
const TOWARDS: Vec3 = [1, 0, 0]

/** Параллельный луч вдоль +X с прицельным параметром b */
function ray(b: number): Vec3 {
  return [-FAR, b, 0]
}

describe('профиль плотности', () => {
  it('единица на фотосфере, РОВНО ноль на верхней границе и выше', () => {
    expect(shellDensity(1, H)).toBeCloseTo(1, 12)
    expect(shellDensity(1 + H, H)).toBe(0)
    expect(shellDensity(1 + 2 * H, H)).toBe(0)
  })

  it('монотонно убывает с высотой', () => {
    const samples: number[] = [1, 1.05, 1.1, 1.2, 1.29].map((r: number) => shellDensity(r, H))

    samples.forEach((value: number, i: number) => {
      if (i > 0) expect(value).toBeLessThan(samples[i - 1])
    })
  })
})

describe('оптическая толща', () => {
  it('радиальный луч воспроизводит аналитический интеграл экспоненты с ошибкой менее 0,4%', () => {
    for (const height of [0.01, 0.1, H, 1, 2]) {
      const expected = height * (SHELL_SCALE_FRACTION - 1 / Math.expm1(1 / SHELL_SCALE_FRACTION))
      const measured = shellOpticalDepth(ray(0), TOWARDS, height)

      expect(Math.abs(measured / expected - 1)).toBeLessThan(0.004)
    }
  })

  it('гладкий слой у края согласован с плотной равномерной выборкой по хорде', () => {
    const samples = 1024

    for (const height of [0.01, H, 2]) {
      for (const fraction of [0, 0.1, 0.4, 0.8, 0.95]) {
        const impact = 1 + fraction * height
        const half = Math.sqrt((1 + height) ** 2 - impact ** 2)
        const step = 2 * half / samples
        let expected = 0

        for (let i = 0; i < samples; i++) {
          const s = -half + (i + 0.5) * step
          expected += shellDensity(Math.hypot(impact, s), height) * step
        }
        const measured = shellOpticalDepth(ray(impact), TOWARDS, height)
        expect(Math.abs(measured / expected - 1)).toBeLessThan(0.0085)
      }
    }
  })

  it('луч мимо оболочки даёт ровно ноль', () => {
    expect(shellOpticalDepth(ray(1 + H + 0.01), TOWARDS, H)).toBe(0)
  })

  it('снаружи лимба толща монотонно падает с прицельным параметром', () => {
    const samples: number[] = [1.001, 1.05, 1.1, 1.2, 1.29].map((b: number) => shellOpticalDepth(ray(b), TOWARDS, H))

    samples.forEach((value: number, i: number) => {
      if (i > 0) expect(value).toBeLessThan(samples[i - 1])
    })
  })

  it('луч в центр диска обрезается фотосферой', () => {
    const clipped: number = shellOpticalDepth(ray(0), TOWARDS, H)
    const through: number = shellOpticalDepth(ray(0), TOWARDS, H, false)

    expect(clipped).toBeGreaterThan(0)
    expect(clipped).toBeLessThan(through)
  })

  it('центр диска заметно прозрачнее касательного луча', () => {
    const centre: number = shellOpticalDepth(ray(0), TOWARDS, H)
    const tangent: number = shellOpticalDepth(ray(1), TOWARDS, H, false)

    expect(centre / tangent).toBeLessThan(0.3)
  })

  it('камера внутри оболочки: толща непрерывна на её границе', () => {
    const outside: number = shellOpticalDepth([-(1 + H) - 1e-4, 0, 0], TOWARDS, H)
    const inside: number = shellOpticalDepth([-(1 + H) + 1e-4, 0, 0], TOWARDS, H)

    expect(inside).toBeCloseTo(outside, 3)
  })
})

describe('нормировка ручки плотности', () => {
  it('atmosphereDensity — это толща касательного луча, при любой протяжённости', () => {
    for (const h of [0.05, 0.3, 1]) {
      const scale: number = shellDensityScale(h, 1.7)

      expect(scale * shellOpticalDepth(ray(1), TOWARDS, h, false)).toBeCloseTo(1.7, 10)
    }
  })

  it('нулевая плотность даёт нулевой масштаб — точка отката', () => {
    expect(shellDensityScale(H, 0)).toBe(0)
  })
})

describe('лучи в слое газа', () => {
  it('радиус на шаге не теряет точность при удалении камеры вдоль луча', () => {
    for (const impact of [0, 0.7, 1, 1.05, 1.2]) {
      const expected = shellOpticalDepth(ray(impact), TOWARDS, H)
      expect(shellOpticalDepth([-1e7, impact, 0], TOWARDS, H)).toBeCloseTo(expected, 10)
    }
  })

  it('снаружи газ за спиной не попадает на луч', () => {
    expect(shellOpticalDepth([2, 0, 0], TOWARDS, H)).toBe(0)
  })

  it('камера внутри оболочки видит газ и над собой, и перед фотосферой', () => {
    const eye: Vec3 = [1.01, 0, 0]
    const outward = shellOpticalDepth(eye, TOWARDS, H)
    const inward = shellOpticalDepth(eye, [-1, 0, 0], H)
    expect(inward).toBeGreaterThan(0)
    expect(inward).toBeLessThan(0.01)
    expect(outward).toBeGreaterThan(inward)
    expect(outward + inward).toBeCloseTo(shellOpticalDepth(ray(0), TOWARDS, H), 3)
  })

  it('тонкий приповерхностный слой интегрируется вплоть до внешней границы', () => {
    for (const h of [0.01, H, 2]) {
      const r = 1 + h
      expect(shellOpticalDepth([r, 0, 0], TOWARDS, h)).toBe(0)
      expect(shellOpticalDepth([r - h / 20, 0, 0], TOWARDS, h)).toBeGreaterThan(0)
    }
  })
})

describe('константы интеграла', () => {
  it('зафиксированы', () => {
    expect(SHELL_STEPS).toBe(7)
    expect(SHELL_SCALE_FRACTION).toBe(0.25)
  })
})
