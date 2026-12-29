import { Actors, PhysicalObjects, RenderingObjects } from '@storage/database'
import { ATMOSPHERE_CATEGORY_ID } from '@/core/constants'
import { Actor } from '@/core/models/Actor'
import { type AtmosphereConfig, sunAngularRadius } from '@/core/renderables/Atmosphere/AtmosphereConfig'
import { adjustAtmosphereForTerrainFloor } from '@/core/renderables/Atmosphere/terrainFloorAdjust'
import { regolithParamsOf } from '@/core/terrain/regolithParams'
import { terrainDataOf } from '@/core/terrain/terrainClassPresets'
import { resolveTerrainLightParams } from '@/core/terrain/terrainLightParams'
import { validateDatabase } from '@/core/framework/validation/validateDatabase'
import { shippedSnapshot } from '../helpers/shippedSnapshot'

function hazeOf(bodyId: number): AtmosphereConfig {
  const children = Actors.filter(a => a.parentId === bodyId && a.categoryId === ATMOSPHERE_CATEGORY_ID)
  expect(children, 'one scattering atmosphere per body').toHaveLength(1)
  const row = RenderingObjects.find(r => r.actorId === children[0].id)
  expect(row).toBeDefined()
  return row!.data as unknown as AtmosphereConfig
}

describe('Дымка ледяных миров', () => {
  it.each([
    { name: 'Pluto', id: 14, au: 39.4892, floor: -9137.83, surface: 'ice-plains' },
    { name: 'Triton', id: 36, au: 30.0723, floor: -5176.61, surface: 'ice-pits' }
  ])('$name — прозрачный столб над рельефом и угловой размер далёкого Солнца', ({ id, au, floor, surface }) => {
    const config = hazeOf(id)
    const radius = PhysicalObjects.find(p => p.actorId === id)!.radius
    const adjusted = adjustAtmosphereForTerrainFloor(config, config.terrainFloorMeters ?? 0)
    expect(config.bottomRadius).toBe(radius)
    expect(adjusted.bottomRadius).toBeCloseTo(radius + floor / 1000, 4)
    expect(config.sunAngularRadius).toBeCloseTo(sunAngularRadius(696000, au), 8)
    const gasHeight = -1 / config.rayleighDensity[1].expScale
    const hazeHeight = -1 / config.mieDensity[1].expScale
    for (const [i, extinction] of config.mieExtinction.entries()) {
      const tau = gasHeight * config.rayleighScattering[i] + hazeHeight * extinction
      expect(Math.exp(-tau)).toBeGreaterThan(0.96)
      expect(config.mieScattering[i]).toBeLessThanOrEqual(extinction)
      expect(hazeHeight * config.mieScattering[i]).toBeGreaterThan(0.001)
      expect(config.rayleighScattering[i]).toBeGreaterThan(0)
    }
    const body = Actor.find(id)!
    expect(regolithParamsOf(body).regolithMix).toBeGreaterThan(0.9)
    expect(terrainDataOf(body).landform).toBe(surface)
    expect(resolveTerrainLightParams(terrainDataOf(body), 'ice').skyAmbientStrength).toBeLessThan(0.1)
  })

  it('над Плутоном голубая дымка рассеивает свет вперёд и простирается выше дымки Тритона', () => {
    const pluto = hazeOf(14)
    const triton = hazeOf(36)
    expect(pluto.mieScattering[2]).toBeGreaterThan(2 * pluto.mieScattering[0])
    expect(pluto.miePhaseFunctionG).toBeGreaterThan(0.6)
    expect(pluto.topRadius - pluto.bottomRadius).toBeGreaterThan(200)
    expect(Math.exp(200 * pluto.mieDensity[1].expScale)).toBeGreaterThan(0.005)
    expect(Math.exp(30 * triton.mieDensity[1].expScale)).toBeGreaterThan(0.02)
    expect(Math.exp(100 * triton.mieDensity[1].expScale)).toBeLessThan(0.002)
  })

  it('период слоёв в км должен быть положительным и помещаться в атмосфере', async () => {
    const db = structuredClone(await shippedSnapshot())
    const actor = db.actors.find(a => a.parentId === 14 && a.categoryId === ATMOSPHERE_CATEGORY_ID)
    const row = db.renderingObjects.find(r => r.actorId === actor?.id)!
    for (const spacing of [0, -1, 2000, '10', null]) {
      row.data.hazeLayerSpacingKm = spacing
      expect(validateDatabase(db).errors).toContainEqual(
        expect.objectContaining({ entity: row.id, message: expect.stringContaining('hazeLayerSpacingKm') })
      )
    }
  })
})
