import { afterEach, describe, expect, it, vi } from 'vitest'
import { database } from '@/config/database'
import { Scenarios } from '@/config/scenarios'
import { Actor } from '@/core/models/Actor'
import { ActorResource } from '@/core/models/ActorResource'
import { Resource } from '@/core/models/Resource'
import type { IActorResource, IResource } from '@/core/models/types'
import { scenarioContext } from '@/core/scenario/ScenarioContext'

const originalLinks = new ActorResource().source()
const originalResources = new Resource().source()
const originalScenario = scenarioContext.current

const link = (actorId: number, resourceId: number, id = resourceId): IActorResource => ({ id, actorId, resourceId })
const resource = (id: number, path = `${id}.jpg`): IResource => ({ id, path, resourceType: 'diffuse', lifecycle: 'resident' })

afterEach(() => {
  database.set('actorResource', originalLinks)
  database.set('resources', originalResources)
  scenarioContext.set(originalScenario)
})

describe('Actor.resources', () => {
  it('совпадает с прежним поиском для каждого актора поставляемой базы', () => {
    for (const actor of Actor.all()) {
      const ids = originalLinks.filter(row => row.actorId === actor.attributes.id).map(row => row.resourceId)
      const expected = originalResources.filter(row => ids.includes(row.id))
      expect(actor.resources.toJSON(), actor.attributes.name).toEqual(expected)
    }
  })

  it('сохраняет порядок ресурсов, пропускает отсутствующие строки и не размножает дубли связей', () => {
    database.set('actorResource', [link(1, 2), link(1, 1), link(1, 2, 3), link(1, 9), link(2, 2, 4), link(NaN, 1, 5)])
    database.set('resources', [resource(1), resource(3), resource(2)])
    const actor = new Actor()
    expect(actor.resources.isEmpty()).toBe(true)
    actor.setAttribute('id', 1)
    expect(actor.resources.pluck('id')).toEqual([1, 2])
    actor.setAttribute('id', 2)
    expect(actor.resources.pluck('id')).toEqual([2])
    actor.setAttribute('id', 3)
    expect(actor.resources.isEmpty()).toBe(true)
    actor.setAttribute('id', NaN)
    expect(actor.resources.isEmpty()).toBe(true)
  })

  it('создаёт независимые модели и коллекции даже при общей привязке', () => {
    database.set('actorResource', [link(1, 1), link(2, 1, 2)])
    database.set('resources', [resource(1)])
    const actor = new Actor({ id: 1 })
    const first = actor.resources
    const model = first.first()!
    model.setAttribute('path', 'local.jpg')
    first.all().pop()

    for (const next of [actor.resources, new Actor({ id: 2 }).resources]) {
      expect(next).not.toBe(first)
      expect(next.first()).not.toBe(model)
      expect(next.toJSON()).toEqual([resource(1)])
    }
  })

  it('замечает замену любой из двух таблиц той же длины и изменение числа строк', () => {
    const actor = new Actor({ id: 1 })
    database.set('actorResource', [link(1, 1)])
    database.set('resources', [resource(1), resource(2)])
    expect(actor.resources.pluck('path')).toEqual(['1.jpg'])

    const links = [link(1, 2)]
    database.set('actorResource', links)
    expect(actor.resources.pluck('path')).toEqual(['2.jpg'])
    const rows = [resource(2, 'new.jpg'), resource(1)]
    database.set('resources', rows)
    expect(actor.resources.pluck('path')).toEqual(['new.jpg'])
    links.push(link(1, 1))
    expect(actor.resources.pluck('path')).toEqual(['new.jpg', '1.jpg'])
    rows.pop()
    expect(actor.resources.pluck('path')).toEqual(['new.jpg'])
  })

  it('при смене сценария читает обновлённые строки даже в прежних массивах', () => {
    const links = [link(1, 1)]
    database.set('actorResource', links)
    database.set('resources', [resource(1), resource(2)])
    const actor = new Actor({ id: 1 })
    scenarioContext.set(Scenarios[0])
    expect(actor.resources.pluck('id')).toEqual([1])
    links[0] = link(1, 2)
    scenarioContext.set(Scenarios[1])
    expect(actor.resources.pluck('id')).toEqual([2])
  })

  it('после первого поиска не перечитывает ключи всей таблицы для других акторов', () => {
    const readLink = vi.fn()
    const readUnrelated = vi.fn()
    database.set('actorResource', [1, 2].map(id => ({
      ...link(id, id),
      get actorId() {
        readLink()
        return id
      }
    })))
    database.set('resources', [resource(1), resource(2), {
      ...resource(3),
      get id() {
        readUnrelated()
        return 3
      }
    }])

    expect(new Actor({ id: 1 }).resources.pluck('id')).toEqual([1])
    readLink.mockClear()
    readUnrelated.mockClear()
    expect(new Actor({ id: 2 }).resources.pluck('id')).toEqual([2])
    expect(new Actor({ id: 3 }).resources.isEmpty()).toBe(true)
    expect(readLink).not.toHaveBeenCalled()
    expect(readUnrelated).not.toHaveBeenCalled()
  })
})
