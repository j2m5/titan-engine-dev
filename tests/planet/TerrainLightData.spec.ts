import { RenderingObjects } from '@storage/database'

describe('Данные света суши', () => {
  it('только у Плутона и Тритона ослаблен небесный свет, остальные параметры берутся из пресетов', () => {
    const keys = [
      'terrainOcclusionDirect',
      'skyAmbientStrength',
      'steepTint',
      'terrainShadowStrength',
      'terrainShadowSoftness',
      'iceGlintStrength'
    ]
    const overrides = RenderingObjects.flatMap(({ actorId, data }) =>
      keys.filter(key => data[key] !== undefined).map(key => [actorId, key, data[key]])
    )
    expect(overrides).toEqual([
      [14, 'skyAmbientStrength', 0.035],
      [36, 'skyAmbientStrength', 0.018]
    ])
  })
})
