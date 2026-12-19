import { describe, expect, it } from 'vitest'
import { globalWaterLevelMeters } from '@/core/terrain/waterLevel'
import { terrainFloorStatus } from '../../scripts/lib/terrainFloorStatus'
import { countInvalidRegionalSlopes, countZeroedLandTexels } from '../../scripts/lib/slopeMapVerify'

describe('карты тел с отдельными озёрами', () => {
  it('локальная жидкость не задаёт глобальную глубину и не поднимает пол атмосферы над сухими впадинами', () => {
    const level = globalWaterLevelMeters({ waterLevelMeters: -3350, waterRegions: [[90, 0, 38]] })
    expect(level).toBeUndefined()
    expect(terrainFloorStatus(-8289.8, -8289.8, level).status).toBe('ok')
    expect(globalWaterLevelMeters({ waterLevelMeters: 0 })).toBe(0)
    expect(globalWaterLevelMeters({ waterLevelMeters: -667.2 })).toBe(-667.2)
    expect(globalWaterLevelMeters({})).toBeUndefined()
    expect(globalWaterLevelMeters(undefined)).toBeUndefined()
    expect(globalWaterLevelMeters({ waterLevelMeters: NaN })).toBeUndefined()
  })

  it('проверяет уклон на всей RGB-карте, в том числе в сухих впадинах за пределами озёр', () => {
    expect(countInvalidRegionalSlopes(new Uint8Array([128, 128, 0, 1, 255, 0]), 3)).toBe(0)
    expect(countInvalidRegionalSlopes(new Uint8Array([128, 128, 0, 0, 0, 0]), 3)).toBe(1)
    expect(countInvalidRegionalSlopes(new Uint8Array([0, 0, 0, 255, 128, 128, 0, 0]), 4)).toBe(1)
    expect(() => countInvalidRegionalSlopes(new Uint8Array(8), 3)).toThrow()
    expect(() => countInvalidRegionalSlopes(new Uint8Array(8), 2)).toThrow()
  })
})

describe('countZeroedLandTexels: артефакт libwebp без exact — RGB обнулён под A=0', () => {
  it('4 канала: считает сушу (A=0) и обнулённые тексели среди неё', () => {
    // тексель 0: суша, RGB чистые (128,128,128) — ок
    // тексель 1: суша, RGB=0 — дефект
    // тексель 2: вода (A=255), RGB=0 — НЕ считается (под водой RGB не читается)
    const data = new Uint8Array([128, 128, 128, 0, 0, 0, 0, 0, 0, 0, 0, 255])

    expect(countZeroedLandTexels(data, 4)).toEqual({ land: 2, zeroed: 1 })
  })

  it('3 канала (тело без воды): суши по альфе нет, дефект невозможен', () => {
    const data = new Uint8Array([0, 0, 0, 128, 128, 128])

    expect(countZeroedLandTexels(data, 3)).toEqual({ land: 0, zeroed: 0 })
  })

  it('длина буфера не кратна числу каналов — ошибка, не тихий обрезок', () => {
    expect(() => countZeroedLandTexels(new Uint8Array(5), 4)).toThrow()
  })
})
