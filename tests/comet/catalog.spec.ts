import { describe, expect, it } from 'vitest'
import { AU } from '@/core/constants'
import { validateDatabase } from '@/core/framework/validation/validateDatabase'
import { KeplerianModel } from '@/core/libs/KeplerianModel'
import { OrientationModel } from '@/core/libs/OrientationModel'
import { Actor } from '@/core/models/Actor'
import { shippedSnapshot } from '../helpers/shippedSnapshot'

describe('1P/Halley in the Solar system', () => {
  it('ships one searchable comet orbiting the Sun with a rotating nucleus', async () => {
    const db = await shippedSnapshot()
    expect(db.actors.filter(a => a.categoryId === 13)).toEqual([
      expect.objectContaining({ id: 168, name: '1P/Halley', parentId: 4 })
    ])
    expect(validateDatabase(db).errors).toEqual([])
    expect(new OrientationModel(Actor.find(168)!).period).toBeCloseTo(53)
  })

  it('passes perihelion on both reference dates at retrograde velocity and returns to aphelion', () => {
    const actor = Actor.find(168)
    expect(actor).toBeTruthy()
    const model = new KeplerianModel(actor!)
    for (const epoch of [2446470.958961021, 2474034.220125398]) {
      const { position, velocity } = model.getStateByEpoch(epoch)
      expect(position.length()).toBeCloseTo(0.58710345, 6)
      expect(velocity.length() * AU / 86400).toBeCloseTo(54.52, 2)
      expect(position.clone().cross(velocity).normalize().y).toBeCloseTo(-0.952, 3)
      expect(position.dot(velocity)).toBeCloseTo(0, 7)
    }
    expect(model.getStateByEpoch(2460252.58954).position.length()).toBeCloseTo(35.128, 3)
  })

  it.each([
    ['comaKm', -1], ['dustLengthKm', 0], ['ionLengthKm', '1'], ['lagDays', -7],
    ['activity', Infinity], ['activationAu', null], ['seed', 0.1], ['activity', 1000],
    ['lagDays', 10000], ['ionLengthKm', 1e99], ['comaKm', undefined]
  ])('blocks invalid visual data %s = %j before export', async (key, value) => {
    const db = structuredClone(await shippedSnapshot())
    const row = db.renderingObjects.find(r => r.actorId === 168)!
    row.data[key as string] = value
    expect(validateDatabase(db).errors).toContainEqual(
      expect.objectContaining({ collection: 'renderingObjects', entity: row.id })
    )
  })

  it('requires a stellar parent, a nonempty bound orbit, nucleus and rendering data', async () => {
    const db = await shippedSnapshot()
    const invalid = [
      { actors: db.actors.map(a => a.id === 168 ? { ...a, parentId: 5 } : a) },
      { orbits: db.orbits.filter(o => o.actorId !== 168) },
      { orbits: db.orbits.map(o => o.actorId === 168 ? { ...o, eccentricity: 0, semiMajorAxis: 0 } : o) },
      { orbits: db.orbits.map(o => o.actorId === 168 ? { ...o, eccentricity: 2, semiMajorAxis: -2 } : o) },
      { physicalObjects: db.physicalObjects.map(p => p.actorId === 168 ? { ...p, radius: 0 } : p) },
      { renderingObjects: db.renderingObjects.filter(r => r.actorId !== 168) }
    ]
    for (const change of invalid) expect(validateDatabase({ ...db, ...change }).ok).toBe(false)
  })
})
