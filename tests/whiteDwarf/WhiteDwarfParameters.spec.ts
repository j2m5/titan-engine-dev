import { describe, it, expect } from 'vitest'
import { Actor } from '@/core/models/Actor'
import {
  whiteDwarfParameters,
  WHITE_DWARF_DEFAULT_TEMPERATURE_K,
  WHITE_DWARF_DISPLAY_SCALE,
  type WhiteDwarfParameters
} from '@/core/renderables/WhiteDwarf/WhiteDwarfParameters'
import { IWhiteDwarfRenderingObject } from '@/core/models/types'

const G29_38_K: number = 11820

function stubActor(data: IWhiteDwarfRenderingObject = {}, temperature: number = G29_38_K, mass = 1.2e30): Actor {
  return {
    getAttribute: (key: string, def?: unknown): unknown => (key === 'categoryId' ? 9 : def),
    rotation: null,
    renderingObject: { getAttribute: () => data },
    physicalObject: {
      getAttribute: (key: string, def?: unknown): unknown =>
        key === 'radius' ? 8840 : key === 'mass' ? mass : key === 'temperature' ? temperature : def
    }
  } as unknown as Actor
}

describe('параметры белого карлика', () => {
  it('у горячих дисков нет конвекции, её граница зависит от состава', () => {
    const hydrogen = (temperature: number) => whiteDwarfParameters(stubActor({}, temperature)).granulation
    const helium = (temperature: number) =>
      whiteDwarfParameters(stubActor({ atmosphere: 'helium' }, temperature)).granulation
    expect(hydrogen(11820)?.contrast).toBeGreaterThan(0)
    expect(hydrogen(25200)).toBeNull()
    expect(helium(25200)!.contrast).toBeGreaterThan(helium(10393)!.contrast)
    expect(helium(10393)!.contrast).toBeGreaterThan(0)
    expect(helium(40000)).toBeNull()
    expect(hydrogen(125000)).toBeNull()
  })

  it('при большей тяжести и более тяжёлом газе ячейки мельче', () => {
    const frequency = (atmosphere: 'helium' | 'hydrogen', mass: number) =>
      whiteDwarfParameters(stubActor({ atmosphere }, 10393, mass)).granulation!.frequency
    // Порядок сотен метров на звезде радиусом 8840 км.
    const cells = frequency('helium', 1.2e30)
    expect(8840 / cells).toBeGreaterThan(0.05)
    expect(8840 / cells).toBeLessThan(0.5)
    expect(frequency('helium', 2e30)).toBeGreaterThan(cells)
    expect(frequency('hydrogen', 1.2e30)).toBeLessThan(cells)
    expect(Number.isFinite(frequency('hydrogen', 0))).toBe(true)
  })

  it('толщина атмосферы задана в радиусах и зависит от температуры и тяжести', () => {
    const hot = whiteDwarfParameters(stubActor({}, 110000))
    const dense = whiteDwarfParameters(stubActor({}, 110000, 2.4e30))
    const cool = whiteDwarfParameters(stubActor({ atmosphere: 'helium' }, 10393))
    expect(hot.scaleHeight).toBeCloseTo(0.000202, 5)
    expect(dense.scaleHeight).toBeCloseTo(hot.scaleHeight * 0.5, 7)
    expect(cool.scaleHeight).toBeLessThan(0.000005)
    expect(cool.scaleHeight).toBeGreaterThan(0)
  })

  it('пустые данные дают нейтральную экспозицию', () => {
    const params: WhiteDwarfParameters = whiteDwarfParameters(stubActor())

    expect(params.temperature).toBe(G29_38_K)
    expect(params.exposureBias).toBe(1)
  })

  it('без температуры в физическом объекте берётся дефолт типа', () => {
    const actor = {
      getAttribute: (key: string, def?: unknown): unknown => (key === 'categoryId' ? 9 : def),
      rotation: null,
      renderingObject: { getAttribute: () => ({}) },
      physicalObject: {
        getAttribute: (key: string, def?: unknown): unknown => (key === 'radius' ? 8840 : def)
      }
    } as unknown as Actor

    expect(whiteDwarfParameters(actor).temperature).toBe(WHITE_DWARF_DEFAULT_TEMPERATURE_K)
  })

  it.each([NaN, Infinity, -1, 0])('при температуре %s используется валидный профиль по умолчанию', (t) => {
    const params = whiteDwarfParameters(stubActor({}, t))
    expect(params).toEqual(whiteDwarfParameters(stubActor({}, WHITE_DWARF_DEFAULT_TEMPERATURE_K)))
  })

  it('не передаёт некорректную экспозицию из renderingObject в шейдер', () => {
    expect(whiteDwarfParameters(stubActor({ exposureBias: NaN })).exposureBias).toBe(1)
    expect(whiteDwarfParameters(stubActor({ exposureBias: Infinity })).exposureBias).toBe(1)
  })

  it('ноль переживает чтение — это точка отката, а не «значение не задано»', () => {
    // `??` вместо `||`: погашенное тело обязано доезжать до материала нулём
    expect(whiteDwarfParameters(stubActor({ exposureBias: 0 })).exposureBias).toBe(0)
  })

  it('экспозиция клампится снизу', () => {
    // Отрицательный множитель дал бы отрицательную светимость, которую потолок
    // HDR не ловит — он ограничивает только сверху
    expect(whiteDwarfParameters(stubActor({ exposureBias: -2 })).exposureBias).toBe(0)
  })

  it('единица экспозиции означает откалиброванный уровень, а не честную физику', () => {
    // Разведение этих двух понятий несущее: `exposureBias: 1` в данных читается
    // как «нейтрально», и если бы оно означало честные 214 у Sirius B, кадр
    // заливало бы блумом. Калибровка живёт отдельной константой
    expect(WHITE_DWARF_DISPLAY_SCALE).toBeLessThan(1)
    expect(whiteDwarfParameters(stubActor()).exposureBias).toBe(1)
  })
})
