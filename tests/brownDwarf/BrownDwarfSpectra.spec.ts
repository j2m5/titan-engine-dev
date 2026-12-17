import { Scenarios } from '@/config/scenarios'
import { describeBody } from '@/core/bodyInfo/describeBody'
import { validateDatabase } from '@/core/framework/validation/validateDatabase'
import { resolveLightSource } from '@/core/helpers/lightSource'
import { toThreeJSUnits } from '@/core/helpers/scaling'
import { KeplerianModel } from '@/core/libs/KeplerianModel'
import { Actor } from '@/core/models/Actor'
import { brownDwarfParameters } from '@/core/renderables/BrownDwarf/BrownDwarfParameters'
import { shippedSnapshot } from '../helpers/shippedSnapshot'

describe('спектральные типы коричневых карликов', () => {
  it.each([
    [103, 'L7.5', 1350, false],
    [102, 'T0.5', 1210, false],
    [163, 'T7', 597, true],
    [165, 'Y', 357, true]
  ] as const)('объект %i передаёт тип %s в материал и карточку', (id, spectralType, temperature, illuminated) => {
    const actor = Actor.find(id)!
    expect(actor).toBeDefined()
    const scenario = Scenarios.find(s => s.rootId === actor.getAttribute('parentId'))!
    expect(Boolean(resolveLightSource(actor))).toBe(illuminated)
    expect(brownDwarfParameters(actor)).toMatchObject({ spectralType, temperature })
    expect(describeBody(actor).physics).toMatchObject({ spectralType, temperatureK: temperature })
    if (illuminated) {
      const radius = toThreeJSUnits(actor.physicalObject!.getAttribute('radius', 0))
      const distance = Math.hypot(...scenario.defaultCameraPosition)
      expect(distance / radius).toBeGreaterThan(2.5)
      expect(distance / radius).toBeLessThan(4)
      expect(scenario.initialTargetId).toBe(id)
      expect(scenario.reflectedLightExposure).toBeGreaterThan(1)
    }
  })

  it.each([
    [163, 166, 'Gliese 758 A', 29.7],
    [165, 167, 'WD 0806−661', 2500]
  ] as const)('объект %i и светило %i движутся вокруг общего центра масс', (id, starId, name, separation) => {
    const actor = Actor.find(id)!
    const star = resolveLightSource(actor)!
    expect(star?.getAttribute('id')).toBe(starId)
    expect(Scenarios.find(s => s.rootId === actor.getAttribute('parentId'))?.lightSources).toEqual([starId])
    const info = describeBody(actor)
    expect(info.primaryName).toBe(name)
    expect(info.orbit?.semiMajorAxisAu).toBeCloseTo(separation, 7)
    const a = new KeplerianModel(star), b = new KeplerianModel(actor)
    expect(a.period).toBeCloseTo(b.period)
    const ratio = actor.physicalObject!.getAttribute('mass', 0) / star.physicalObject!.getAttribute('mass', 0)
    for (const fraction of [0, 0.25, 0.5]) {
      const epoch = a.epoch + fraction * a.period
      const primary = a.getStateByEpoch(epoch).position
      const secondary = b.getStateByEpoch(epoch).position
      expect(primary.distanceTo(secondary)).toBeGreaterThan(separation * 0.7)
      expect(primary.addScaledVector(secondary, ratio).length()).toBeLessThan(1e-8)
    }
  })

  it('в редакторе цель камеры должна принадлежать активной системе', async () => {
    const db = await shippedSnapshot()
    const scenario = Scenarios.find(s => s.id === 16)!
    for (const initialTargetId of [165, 99999]) {
      const result = validateDatabase(db, [{ ...scenario, initialTargetId }])
      expect(result.errors.some(issue => issue.collection === 'scenarios' && issue.message.includes('initialTargetId'))).toBe(true)
    }
  })

  it('проверяет тип в редакторе и допускает старые записи без типа', async () => {
    const db = await shippedSnapshot()
    const errors = (data: Record<string, unknown>) => {
      const renderingObjects = db.renderingObjects.map(row => row.actorId === 102 ? { ...row, data } : row)
      return validateDatabase({ ...db, renderingObjects }).errors.filter(issue => issue.message.includes('spectralType'))
    }

    expect(errors({})).toHaveLength(0)
    for (const spectralType of ['L', 'T', 'Y', 'L7.5', 'T8', 'Y0.5']) expect(errors({ spectralType })).toHaveLength(0)
    for (const spectralType of ['M4', 'L10', 'T8.3', 'Yfoo', 8, null]) expect(errors({ spectralType })).toHaveLength(1)
  })
})
