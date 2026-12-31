import { RenderingObjects } from '@storage/database'
import type { IRenderingObject } from '@/core/models/types'
import { Actor } from '@/core/models/Actor'
import { terrainClassOf } from '@/core/terrain/terrainClass'

describe('Данные классов облика', () => {
  it('Луна ослабляет террасы, спутники Darkness задают также фон рельефа', () => {
    const keys = ['terrainAmbient', 'macroTerraceStrength', 'terrainClass']
    const withOverrides = RenderingObjects.filter((row: IRenderingObject) =>
      keys.some((key) => (row.data as Record<string, unknown> | undefined)?.[key] !== undefined)
    )
    expect(withOverrides.map((row) => row.actorId).sort((a, b) => a - b)).toEqual([
      19, 150, 151, 152, 153, 154, 155, 156, 157, 158, 159, 160, 161
    ])
    for (const row of withOverrides) {
      const explicit = Object.fromEntries(
        keys.filter((key) => row.data[key] !== undefined).map((key) => [key, row.data[key]])
      )
      if (row.actorId === 19) {
        expect(explicit).toEqual({ macroTerraceStrength: 0.065 })
        continue
      }
      expect(explicit, `actorId ${row.actorId}`).toEqual({
        terrainAmbient: 0,
        macroTerraceStrength: terrainClassOf(Actor.find(row.actorId)!) === 'ice-airless' ? 0.15 : 0.35
      })
    }
  })
})
