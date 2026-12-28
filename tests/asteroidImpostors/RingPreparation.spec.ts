import { Texture, Vector3 } from 'three'
import { AsteroidRingSystem } from '@/core/renderables/DetailedRingStreamingSystem'
import { resourceStorage } from '@/core/services/ResourceStorage'
import type { Actor } from '@/core/models/Actor'
import type { AsteroidImpostorLibrary } from '@/core/renderables/DetailedRingStreamingSystem/impostors/AsteroidImpostorLibrary'
import type { AsteroidSurfaceAverageValues, ImpostorLease } from '@/core/renderables/DetailedRingStreamingSystem/impostors/impostorTypes'

const model = { getAttribute: () => 42 } as unknown as Actor

function library(allowsAtlas = true) {
  const averages: AsteroidSurfaceAverageValues = { diffuse: new Vector3(0.5, 0.4, 0.3), arm: new Vector3(1, 0.8, 0) }
  const lease = {
    allowsAtlas: vi.fn(() => allowsAtlas), prepareSurfaceAverages: vi.fn(async () => averages)
  } as unknown as ImpostorLease
  const service = { acquire: vi.fn(() => lease), registerMaterialVariant: vi.fn() }
  return { averages, lease, service, port: service as unknown as AsteroidImpostorLibrary }
}

describe('Ring impostor preparation', () => {
  afterEach(() => vi.restoreAllMocks())

  it('uses a single snapshot of the rendering data for each registration', () => {
    const data = vi.fn(() => ({ profile: 'icy' }))
    const ring = { ...model, renderingObject: { getAttribute: data } } as unknown as Actor
    const s = library(false)
    AsteroidRingSystem.registerImpostors(ring, {}, s.port, true)
    expect(s.service.acquire).toHaveBeenCalledWith(expect.objectContaining({ profile: 'icy' }), expect.any(Number))
    expect(data).toHaveBeenCalledTimes(1)
  })

  it('keeps a legacy lease without requesting appearance preparation', () => {
    const s = library(false)
    const textures = vi.spyOn(resourceStorage, 'getTexture')
    const registration = AsteroidRingSystem.registerImpostors(model, {}, s.port, true)
    expect(registration).toEqual({ lease: s.lease, releaseOnDispose: true })
    expect(s.service.registerMaterialVariant).not.toHaveBeenCalled()
    expect(textures).not.toHaveBeenCalled()
  })

  it('registers material variants, then resolves shared appearance without retaining the pending promise', async () => {
    const s = library(), texture = new Texture()
    vi.spyOn(resourceStorage, 'getTexture').mockReturnValue(texture)
    const registration = AsteroidRingSystem.registerImpostors(model, { iceVariety: { fraction: 0, profile: 'icy' } }, s.port, false)
    expect(s.service.acquire).toHaveBeenCalledTimes(1)
    expect(s.service.registerMaterialVariant).toHaveBeenCalledWith(expect.any(Object), {
      ice: true, cascade: false, lightTint: false
    })
    expect(registration.pending).toBeInstanceOf(Promise)
    expect(s.lease.prepareSurfaceAverages).toHaveBeenCalledWith(texture, texture)
    await registration.pending
    expect(registration.averages).toBe(s.averages)
    expect(registration.pending).toBeUndefined()
    expect(registration.appearanceFailed).toBeUndefined()
  })

  it('records an appearance failure and resolves pending preparation', async () => {
    const s = library()
    vi.spyOn(resourceStorage, 'getTexture').mockReturnValue(new Texture())
    vi.mocked(s.lease.prepareSurfaceAverages).mockRejectedValue(new Error('readback unavailable'))
    const registration = AsteroidRingSystem.registerImpostors(model, {}, s.port, true)
    await registration.pending
    expect(registration.appearanceFailed).toBe(true)
    expect(registration.averages).toBeUndefined()
    expect(registration.pending).toBeUndefined()
  })

  it('waits for all detail maps before requesting shared appearance', () => {
    const s = library()
    vi.spyOn(resourceStorage, 'getTexture').mockReturnValue(undefined)
    const registration = AsteroidRingSystem.registerImpostors(model, {}, s.port, false)
    expect(s.service.registerMaterialVariant).toHaveBeenCalledTimes(1)
    expect(s.lease.prepareSurfaceAverages).not.toHaveBeenCalled()
    expect(registration.pending).toBeUndefined()
  })
})
