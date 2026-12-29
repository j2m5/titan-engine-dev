import { RenderingObjects } from '@storage/database'
import { validateDatabase } from '@/core/framework/validation/validateDatabase'
import { shippedSnapshot } from '../helpers/shippedSnapshot'

describe('Профили разреженных атмосфер', () => {
  it('галилеевы луны используют собственные профили свечения', () => {
    const profiles = RenderingObjects.filter(r => r.data.exosphere !== undefined)
    expect(profiles.map(r => [r.actorId, r.data.exosphere])).toEqual([
      [20, 'io'], [21, 'europa'], [22, 'ganymede'], [23, 'callisto']
    ])
  })

  it('отклоняет неизвестные профили при экспорте из редактора', async () => {
    const db = structuredClone(await shippedSnapshot())
    const row = db.renderingObjects.find(r => r.actorId === 21)!
    for (const bad of [false, null, {}, 'oxygen', 'constructor', '__proto__']) {
      row.data.exosphere = bad
      expect(validateDatabase(db).errors).toContainEqual(
        expect.objectContaining({ entity: row.id, message: expect.stringContaining('exosphere') })
      )
    }
  })
})
