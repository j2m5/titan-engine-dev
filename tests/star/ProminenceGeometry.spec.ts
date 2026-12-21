import { BufferAttribute, BufferGeometry } from 'three'
import {
  PROMINENCE_RIBBON_COUNT,
  PROMINENCE_SEGMENTS_PER_RIBBON,
  buildProminenceGeometry
} from '@/core/renderables/utils/prominenceGeometry'

function attribute(geometry: BufferGeometry, name: string): BufferAttribute {
  return geometry.getAttribute(name) as BufferAttribute
}

function maxIndex(geometry: BufferGeometry): number {
  const indices = geometry.getIndex()!.array
  let max = -1
  for (let i = 0; i < indices.length; i++) max = Math.max(max, indices[i])
  return max
}

describe('buildProminenceGeometry: размеры и индексы', () => {
  it('вершин и индексов ровно столько, сколько лент и сегментов', () => {
    // Лента — полоса из двух рядов вершин; на стык соседних сегментов
    // приходится два треугольника, последний сегмент замыкать не с чем
    const geometry = buildProminenceGeometry({ ribbonCount: 8, segmentsPerRibbon: 4 })

    expect(attribute(geometry, 'aRibbon').count).toBe(8 * 4 * 2)
    expect(geometry.getIndex()!.count).toBe(8 * (4 - 1) * 6)
  })

  it('индексы 32-битные: 16 бит упирались в потолок ровно на дефолтах', () => {
    // 1024 * 32 * 2 = 65536 вершин, максимальный индекс 65535 — последнее
    // число, представимое в Uint16Array. Одна лишняя лента заворачивала
    // индексы в начало буфера, молча и без ошибки
    const geometry = buildProminenceGeometry()

    expect(geometry.getIndex()!.array).toBeInstanceOf(Uint32Array)
  })

  it('на дефолтных параметрах индексы покрывают вершины ровно до последней', () => {
    const geometry = buildProminenceGeometry()
    const vertexCount = attribute(geometry, 'aRibbon').count

    expect(vertexCount).toBe(PROMINENCE_RIBBON_COUNT * PROMINENCE_SEGMENTS_PER_RIBBON * 2)
    expect(maxIndex(geometry)).toBe(vertexCount - 1)
  })

  it('вдвое больше лент, чем влезало в Uint16, строится без заворачивания', () => {
    // 4096 лент — 131072 вершины: прежний буфер завернул бы хвост в ноль
    const geometry = buildProminenceGeometry({ ribbonCount: 4096, segmentsPerRibbon: 16 })

    expect(attribute(geometry, 'aRibbon').count).toBe(131072)
    expect(maxIndex(geometry)).toBe(131071)
  })
})

describe('buildProminenceGeometry: содержимое атрибутов', () => {
  const geometry = buildProminenceGeometry({ ribbonCount: 16, segmentsPerRibbon: 4 })

  it('aRibbon проходит от первого основания до второго без зазора', () => {
    const ribbon = attribute(geometry, 'aRibbon')

    expect(ribbon.itemSize).toBe(2)

    for (let i = 0; i < ribbon.count; i++) {
      const step = Math.floor(i / 2) % 4
      expect(ribbon.getX(i)).toBeCloseTo(step / 3, 6)
      expect(Math.abs(ribbon.getY(i))).toBe(1)
    }
  })

  it('основания петли — единичные направления', () => {
    // Шейдер считает их направлениями на единичной сфере: длина ≠ 1 увела бы
    // ленты внутрь звезды или наружу от поверхности
    const footA = attribute(geometry, 'aFootA')
    const footB = attribute(geometry, 'aFootB')

    expect(footA.itemSize).toBe(3)
    expect(footB.itemSize).toBe(3)

    for (let i = 0; i < footA.count; i++) {
      expect(Math.hypot(footA.getX(i), footA.getY(i), footA.getZ(i))).toBeCloseTo(1, 6)
      expect(Math.hypot(footB.getX(i), footB.getY(i), footB.getZ(i))).toBeCloseTo(1, 6)
    }
  })

  it('случайные ленты лежат в [0, 1)', () => {
    const random = attribute(geometry, 'aRibbonRandom')

    expect(random.itemSize).toBe(3)

    for (let i = 0; i < random.count; i++) {
      for (const value of [random.getX(i), random.getY(i), random.getZ(i)]) {
        expect(value).toBeGreaterThanOrEqual(0)
        expect(value).toBeLessThan(1)
      }
    }
  })

  it('две стороны сегмента противоположны и делят основания и случайные ленты', () => {
    // Иначе полоса расслаивается: у её краёв разные дуга и цвет. Стороны
    // проверяются поимённо — окажись обе +1, лента схлопнулась бы в нулевую
    // ширину, а прежняя проверка |side| == 1 этого не заметила бы
    const ribbon = attribute(geometry, 'aRibbon')
    const footA = attribute(geometry, 'aFootA')
    const footB = attribute(geometry, 'aFootB')
    const random = attribute(geometry, 'aRibbonRandom')

    for (let pair = 0; pair < ribbon.count / 2; pair++) {
      const left = pair * 2
      const right = left + 1

      expect(ribbon.getY(left)).toBe(-1)
      expect(ribbon.getY(right)).toBe(1)

      // Все три компонента, а не один: рассинхрон курсора записи кратно трём
      // проскочил бы мимо проверки по одной координате
      for (const buffer of [footA, footB, random]) {
        expect(buffer.getX(left)).toBe(buffer.getX(right))
        expect(buffer.getY(left)).toBe(buffer.getY(right))
        expect(buffer.getZ(left)).toBe(buffer.getZ(right))
      }
    }
  })
})

describe('buildProminenceGeometry: границы параметров', () => {
  it('два сегмента на ленту — минимум, дающий треугольники', () => {
    const geometry = buildProminenceGeometry({ ribbonCount: 3, segmentsPerRibbon: 2 })

    expect(geometry.getIndex()!.count).toBe(3 * (2 - 1) * 6)
  })

  it('один сегмент на ленту — внятная ошибка, а не ленты без единого треугольника', () => {
    expect(() => buildProminenceGeometry({ segmentsPerRibbon: 1 })).toThrow(RangeError)
    expect(() => buildProminenceGeometry({ segmentsPerRibbon: 1 })).toThrow(/segmentsPerRibbon/)
  })

  it('ноль сегментов — та же внятная ошибка вместо «Invalid typed array length»', () => {
    expect(() => buildProminenceGeometry({ segmentsPerRibbon: 0 })).toThrow(/segmentsPerRibbon/)
  })

  it('дробное число сегментов — ошибка: индексы считаются по целым', () => {
    expect(() => buildProminenceGeometry({ segmentsPerRibbon: 2.5 })).toThrow(/segmentsPerRibbon/)
  })

  it('ноль лент — ошибка', () => {
    expect(() => buildProminenceGeometry({ ribbonCount: 0 })).toThrow(/ribbonCount/)
  })
})

describe('buildProminenceGeometry: постепенное включение лент', () => {
  it('частичный drawRange берёт ленты из разных участков набора, а не одну группу', () => {
    const geometry = buildProminenceGeometry({ ribbonCount: 64, segmentsPerRibbon: 2 })
    try {
      const indices = geometry.index!.array
      const quarters = new Set<number>()
      for (let i = 0; i < 4; i++) quarters.add(Math.floor(indices[i * 6] / (4 * 16)))
      expect(quarters.size).toBe(4)
    } finally { geometry.dispose() }
  })

  it('порядок гашения совпадает с drawRange и не теряет ленты при неполной степени двойки', () => {
    const geometry = buildProminenceGeometry({ ribbonCount: 13, segmentsPerRibbon: 4 })
    try {
      const indices = geometry.index!.array
      const rank = geometry.getAttribute('aRibbonOrder')
      expect(rank).toBeDefined()
      const ribbons = new Set<number>()
      for (let order = 0; order < 13; order++) {
        ribbons.add(Math.floor(indices[order * 18] / 8))
        for (let i = order * 18; i < (order + 1) * 18; i++) {
          expect(rank.getX(indices[i])).toBe(order)
        }
      }
      expect(ribbons.size).toBe(13)
    } finally { geometry.dispose() }
  })
})
