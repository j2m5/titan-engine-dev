import { Actor } from '@/core/models/Actor'
import { TERRAIN_CLASSES, terrainArchetypeOf, terrainClassOf, type TerrainClass } from '@/core/terrain/terrainClass'

const terraformed = (): Actor[] =>
  Actor.all().filter((actor) => actor.resources.where('resourceType', 'height').first() !== undefined).all()

describe('terrainArchetypeOf', () => {
  it('точный путь набора → архетип; прочее → null', () => {
    expect(terrainArchetypeOf('terrain/rocky_trail_diff.webp')).toBe('rocky')
    expect(terrainArchetypeOf('terrain/ice_diff.webp')).toBe('ice')
    expect(terrainArchetypeOf('terrain/sand_diff.webp')).toBe('sand')
    expect(terrainArchetypeOf('terrain/volcanic_diff.webp')).toBe('volcanic')
    expect(terrainArchetypeOf('asteroids/rock_boulder_dry_diff_2k.jpg')).toBeNull()
    expect(terrainArchetypeOf(undefined)).toBeNull()
  })
})

describe('terrainClassOf', () => {
  it('8 классов', () => {
    expect([...TERRAIN_CLASSES].sort()).toEqual(
      ['ice-airless', 'ice-atmosphere', 'rocky-airless', 'rocky-atmosphere', 'sand-airless', 'sand-atmosphere', 'volcanic-airless', 'volcanic-atmosphere'].sort()
    )
  })

  it('распределение 67 терраформных тел', () => {
    const bodies = terraformed()
    expect(bodies).toHaveLength(67)
    const counts = new Map<TerrainClass | null, number>()
    for (const body of bodies) {
      const cls = terrainClassOf(body)
      counts.set(cls, (counts.get(cls) ?? 0) + 1)
    }
    expect(Object.fromEntries(counts)).toEqual({
      'rocky-airless': 23, 'rocky-atmosphere': 5, 'ice-airless': 28, 'ice-atmosphere': 3, 'sand-atmosphere': 3,
      'sand-airless': 2, 'volcanic-atmosphere': 1, 'volcanic-airless': 2
    })
  })

  it('опорные тела', () => {
    expect(terrainClassOf(Actor.find(14)!)).toBe('ice-atmosphere')   // Плутон
    expect(terrainClassOf(Actor.find(36)!)).toBe('ice-atmosphere')   // Тритон
    expect(terrainClassOf(Actor.find(19)!)).toBe('rocky-airless')     // Луна
    expect(terrainClassOf(Actor.find(7)!)).toBe('rocky-atmosphere')   // Земля
    expect(terrainClassOf(Actor.find(21)!)).toBe('ice-airless')       // Европа
    expect(terrainClassOf(Actor.find(22)!)).toBe('ice-airless')       // Ганимед
    expect(terrainClassOf(Actor.find(23)!)).toBe('ice-airless')       // Каллисто
    expect(terrainClassOf(Actor.find(8)!)).toBe('sand-atmosphere')    // Марс
    expect(terrainClassOf(Actor.find(66)!)).toBe('sand-airless')      // Гуэрмесса
    expect(terrainClassOf(Actor.find(6)!)).toBe('volcanic-atmosphere')// Венера
    expect(terrainClassOf(Actor.find(20)!)).toBe('volcanic-airless')  // Ио
  })

  it('тело без детали (Юпитер, 10) — null', () => {
    expect(terrainClassOf(Actor.find(10)!)).toBeNull()
  })
})
