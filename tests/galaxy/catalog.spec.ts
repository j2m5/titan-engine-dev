import { describe, expect, it, vi } from 'vitest'
import type { WebGLRenderer } from 'three'
import { Actors, Categories } from '@storage/database'
import { Scenarios } from '@/config/scenarios'
import '@/core/framework/TitanThree'
import { validateDatabase, type DatabaseSnapshot } from '@/core/framework/validation/validateDatabase'
import { Actor } from '@/core/models/Actor'
import { Galaxy } from '@/core/renderables/Galaxy'
import { RenderableFactory } from '@/core/renderables/RenderableFactory'
import { AtmosphereRegistry } from '@/core/services/AtmosphereRegistry'
import { DepthVolumeRegistry } from '@/core/services/DepthVolumeRegistry'
import type { ResourceObserver } from '@/core/services/ResourceObserver'

const galaxy = { id: 171, name: 'Milky Way', categoryId: 14, parentId: null, description: '', color: '#ffffff' }
const root = { ...galaxy, id: 1, categoryId: 1, name: 'Barycenter' }

function snapshot(actors: DatabaseSnapshot['actors']): DatabaseSnapshot {
  return {
    actors, categories: Categories, orbits: [], physicalObjects: [], placements: [], renderingObjects: [],
    rotationObjects: [], resources: [], actorResource: []
  }
}

describe('Milky Way scenario', () => {
  it('ships as a standalone root with its own sky and lighting', () => {
    const scenario = Scenarios.find(s => s.name === 'Milky Way')
    expect(scenario).toMatchObject({ id: 18, rootId: 171, lightSources: [], skybox: [], preview: 'scenarios/milky-way.webp' })
    expect(Actors.find(a => a.id === galaxy.id)).toMatchObject({ categoryId: 14, parentId: null })
    expect(Categories.find(c => c.id === galaxy.categoryId)?.alias).toBe('galaxy')
    expect(validateDatabase(snapshot([galaxy]), [scenario!]).issues).toEqual([])
  })

  it('constructs the galaxy through the same root visitor as a system', () => {
    const actor = Actor.find(171)
    expect(actor).toBeDefined()
    const factory = new RenderableFactory({} as WebGLRenderer, {} as ResourceObserver, new AtmosphereRegistry(), new DepthVolumeRegistry())
    const object = factory.make(actor!) as Galaxy
    expect(object).toBeInstanceOf(Galaxy)
    const visitRoot = vi.fn()
    object.accept({ visitRoot, visitNode: vi.fn(), visitRootNode: vi.fn(), visitComponent: vi.fn() })
    expect(visitRoot).toHaveBeenCalledWith(object)
    expect(object.name).toBe('Milky Way')
  })

  it.each([
    [root, { ...galaxy, parentId: 1 }],
    [galaxy, { ...root, parentId: 171 }]
  ])('rejects nesting either way, even before a scenario references the root', (parent, child) => {
    const { errors } = validateDatabase(snapshot([parent, child]))
    expect(errors).toContainEqual(expect.objectContaining({ collection: 'actors', entity: child.id, message: expect.stringMatching(/galaxy/i) }))
  })

  it.each([{ skybox: [1] }, { lightSources: [171] }, { initialTargetId: 171 }])('rejects system-only references %o', refs => {
    const scenario = { id: 18, rootId: 171, lightSources: [], skybox: [], ...refs }
    const { errors } = validateDatabase(snapshot([galaxy]), [scenario])
    expect(errors).toContainEqual(expect.objectContaining({ collection: 'scenarios', entity: 18, message: expect.stringMatching(/galaxy/i) }))
  })
})
