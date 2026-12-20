import { afterEach, describe, expect, it } from 'vitest'
import { resetRegistries, seedPlaceholderKeys } from '../helpers/planetSeeds'
import { Color, Vector3 } from 'three'
import { RenderingObjects } from '@storage/database'
import { Actor } from '@/core/models/Actor'
import { SphereSurfaceShader } from '@/core/materials/shaders/SphereSurfaceShader'
import { WaterShader } from '@/core/materials/shaders/WaterShader'

function water(radiusKm: number, data: object) {
  const model = {
    physicalObject: { getAttribute: () => radiusKm },
    renderingObject: { getAttribute: () => data }
  } as unknown as Actor
  return new WaterShader(model).uniforms
}

const settings = (id: number) => RenderingObjects.find(row => row.actorId === id)!.data as object

describe('профили жидкой поверхности', () => {
  afterEach(resetRegistries)

  it('океан нового мира масштабируется по радиусу, шаг прибоя остаётся в метрах', () => {
    const earth = water(6360, settings(7))
    const other = water(9840, { waterLevelMeters: 242 })
    expect(other.uWaterWaveScale.value).toBe(9840000)
    expect(other.uFoamRadiusMeters.value).toBe(9840000 + 242)
    expect(water(2575, settings(29)).uFoamRadiusMeters.value).toBe(2575000 - 3350)
    expect(other.uFoamWavelengthMeters.value).toBe(earth.uFoamWavelengthMeters.value)
    expect(other.uFoamWavelengthMeters.value).toBeLessThan(100)
    expect(other.uFoamSurfStrength.value).toBeGreaterThan(0)
    expect(other.uWaterSwell.value).toBeGreaterThan(0)
    expect(other.uWaterColor.value).toEqual(earth.uWaterColor.value)
  })

  it('у тёплого моря зеленее отмели, а у углеводородных озёр слабее волнение и нет прибоя', () => {
    const earth = water(6360, settings(7))
    const tropical = water(6100, settings(83))
    const lakes = water(2575, settings(29))
    const coast = tropical.uWaterShallowColor.value as Color
    expect(coast.g).toBeGreaterThan(coast.b)
    expect(coast.g).toBeGreaterThan(earth.uWaterShallowColor.value.g)
    expect(lakes.uFoamStrength.value).toBe(0)
    expect(lakes.uFoamSurfStrength.value).toBe(0)
    expect(lakes.uWaterSwell.value).toBeLessThan(0.1 * earth.uWaterSwell.value)
    expect(lakes.uWaterRippleStrength.value).toBeLessThan(earth.uWaterRippleStrength.value)
    expect(lakes.uWaterWaveSpeed.value).toBeLessThan(earth.uWaterWaveSpeed.value)
    expect(lakes.uWaterFresnelTint.value.r).toBeGreaterThan(lakes.uWaterFresnelTint.value.b)
  })

  it.each([7, 29, 83])('профиль %i согласует ширину солнечной дорожки с далёкой сферой', actorId => {
    const model = Actor.find(actorId)!
    seedPlaceholderKeys(model)
    const sphere = new SphereSurfaceShader(model).uniforms
    const liquid = new WaterShader(model).uniforms
    expect(sphere.uWaterFarAlpha2.value).toBe(liquid.uWaterFarAlpha2.value)
    expect(sphere.uWaterGlintGain.value).toBe(liquid.uWaterGlintGain.value)
  })

  it('любой профиль допускает собственные параметры, включая нули, без изменения других миров', () => {
    const data = Object.freeze({ waterProfile: 'tropical', waterLevelMeters: -15 })
    const before = water(4400, data)
    const custom = water(2200, {
      ...data,
      waterColor: 0x12161a,
      waterAbsorption: [0.2, 0.3, 0.4],
      waterSwell: 0,
      waterWaveScale: 2,
      waterFoamStrength: 0
    })
    expect(custom.uWaterWaveScale.value).toBe(before.uWaterWaveScale.value)
    expect(custom.uWaterColor.value).toEqual(new Color(0x12161a))
    expect(custom.uWaterAbsorption.value).toEqual(new Vector3(0.2, 0.3, 0.4))
    expect(custom.uWaterSwell.value).toBe(0)
    expect(custom.uFoamStrength.value).toBe(0)
    expect(water(4400, data).uWaterSwell.value).toBeGreaterThan(0)
    expect(water(4400, data).uWaterColor.value).toEqual(before.uWaterColor.value)
  })

  it('окрашивает удалённый шельф по профилю тропического моря, независимо от имени и радиуса', () => {
    const tropical = new WaterShader(Actor.find(83)!)
    const other = new WaterShader({
      physicalObject: { getAttribute: () => 8500 },
      renderingObject: { getAttribute: () => ({ waterProfile: 'tropical', waterLevelMeters: 80 }) }
    } as unknown as Actor)
    for (const shader of [tropical, other]) expect(shader.defines.USE_TROPICAL_WATER).toBeTruthy()
    for (const id of [7, 29]) expect(new WaterShader(Actor.find(id)!).defines.USE_TROPICAL_WATER).toBeUndefined()
  })

  it('маскировка облаков на исходной карте берега включается явно на отдельном мире', () => {
    const data = { waterProfile: 'tropical', waterLevelMeters: -12 }
    const bank = water(7200, { ...data, waterBankColor: '#507533' }).uWaterBankColor.value
    expect(bank.toArray()).toEqual([...new Color(0x507533).toArray(), 1])
    expect(water(7200, data).uWaterBankColor.value.w).toBe(0)
  })

  it('штиль без ряби оставляет только микрошероховатость и на дальней сфере', () => {
    const calm = water(4250, { waterLevelMeters: 12, waterRoughness: 0.04, waterSwell: 0, waterRippleStrength: 0 })
    expect(calm.uWaterFarAlpha2.value).toBeCloseTo(0.04 ** 2, 8)
  })

  it('отбраковывает неизвестный профиль и недопустимое волнение в данных', () => {
    expect(() => water(5000, { waterLevelMeters: 0, waterProfile: 'toString' })).toThrow(/waterProfile/)
    expect(() => water(5000, { waterProfile: ['ocean'] })).toThrow(/waterProfile/)
    for (const waterSwell of [-1, 3.01, NaN, Infinity, '0']) {
      expect(() => water(5000, { waterSwell })).toThrow(/waterSwell/)
    }
  })
})
