import { describe, it, expect, vi } from 'vitest'
import { Texture } from 'three'
import { resourceStorage } from '@/core/services/ResourceStorage'
import { PlaceholderTexture } from '@/core/textures/PlaceholderTexture'

describe('ResourceStorage.getTextureOrMake', () => {
  it('два промаха по РАЗНЫМ ключам отдают ОДИН И ТОТ ЖЕ объект', () => {
    // Регрессия на течь: раньше каждый промах порождал новую CanvasTexture
    // 64x64 (ResourceStorage.generateTexture), которую никто не кешировал и не
    // освобождал. Теперь оба промаха обязаны достать один и тот же разделяемый
    // PlaceholderTexture.get().
    const first = resourceStorage.getTextureOrMake('missing-key-a.png')
    const second = resourceStorage.getTextureOrMake('missing-key-b.png')

    expect(first).toBe(second)
    expect(first).toBe(PlaceholderTexture.get())
  })

  it('существующий ключ возвращает зарегистрированную текстуру, а не заглушку', () => {
    const texture = PlaceholderTexture.get()

    // Собственная лёгкая текстура вместо PlaceholderTexture.get(), чтобы не
    // спутать «нашли по ключу» с «упали на заглушку», которая тоже могла бы
    // случайно совпасть.
    const registered = texture.clone()
    registered.name = 'registered-key.png'
    resourceStorage.addTexture(registered)

    try {
      expect(resourceStorage.getTextureOrMake('registered-key.png')).toBe(registered)
    } finally {
      resourceStorage.deleteTexture('registered-key.png')
    }
  })
})

it('поиск текстуры останавливается на первом совпадении', () => {
  const first = new Texture()
  first.name = 'first.png'
  const rest = new Texture()
  const readName = vi.fn(() => 'rest.png')
  Object.defineProperty(rest, 'name', { get: readName })
  resourceStorage.addTexture(first)
  resourceStorage.addTexture(rest)
  readName.mockClear()
  try {
    expect(resourceStorage.getTextureSnapshot(first.name)?.texture).toBe(first)
    expect(readName).not.toHaveBeenCalled()
  } finally {
    resourceStorage.deleteAllTextures()
  }
})

describe('ResourceStorage.deleteTexture', () => {
  it.each(['listener', 'dispose'])('доводит очистку до конца при ошибке в %s и передаёт ошибку вызывающему коду', failure => {
    const first = new Texture()
    const second = new Texture()
    first.name = 'a.png'
    second.name = 'b.png'
    resourceStorage.addTexture(first)
    resourceStorage.addTexture(second)
    const events: string[] = []
    const error = new Error(failure)
    const stopFailing = resourceStorage.subscribeTextureChanges(key => {
      if (key === first.name && failure === 'listener') throw error
    })
    const stopRecording = resourceStorage.subscribeTextureChanges(key => events.push('release ' + key))
    first.addEventListener('dispose', () => {
      events.push('dispose a.png')
      if (failure === 'dispose') throw error
    })
    second.addEventListener('dispose', () => events.push('dispose b.png'))
    try {
      expect(() => resourceStorage.deleteAllTextures()).toThrow(error)
      expect(events).toEqual(['release a.png', 'release b.png', 'dispose a.png', 'dispose b.png'])
      expect(resourceStorage.getCountTextures()).toBe(0)
    } finally {
      stopFailing()
      stopRecording()
    }
  })

  it.each(['deleteTexture', 'deleteAllTextures'] as const)(
    '%s освобождает каждую уникальную текстуру один раз и убирает её из реестра до dispose',
    method => {
      const a = new Texture()
      const b = new Texture()
      a.name = b.name = 'shared.png'
      resourceStorage.addTexture(a)
      resourceStorage.addTexture(a)
      resourceStorage.addTexture(b)
      const disposed: Texture[] = []
      const visibleDuringDispose: boolean[] = []
      for (const texture of [a, b]) {
        texture.addEventListener('dispose', () => {
          visibleDuringDispose.push(resourceStorage.isExistsTexture(texture.name))
          disposed.push(texture)
        })
      }

      if (method === 'deleteTexture') resourceStorage.deleteTexture(a.name)
      else resourceStorage.deleteAllTextures()
      expect(disposed.map(texture => texture.id)).toEqual([a.id, b.id])
      expect(visibleDuringDispose).toEqual([false, false])
      expect(resourceStorage.getCountTextures()).toBe(0)
    }
  )

  // Раньше dispose() вызывался только у ПЕРВОЙ
  // найденной текстуры с этим именем (getTexture().first()), а reject()
  // убирал из коллекции ВСЕ совпадения разом — вторая текстура выпадала из
  // реестра недиспоузнутой и недостижимой. Такой дубль в принципе может
  // возникнуть при конкурентной загрузке одного пути двумя акторами одного
  // цикла (ResourceObserver.loadActor, pathLoads) — реестр сам по себе
  // уникальность имени не гарантирует.
  it('диспоузит КАЖДУЮ текстуру с этим именем, если их несколько', () => {
    const first = new Texture()
    const second = new Texture()

    first.name = 'duplicate-key.jpg'
    second.name = 'duplicate-key.jpg'

    resourceStorage.addTexture(first)
    resourceStorage.addTexture(second)

    const disposeFirst = vi.spyOn(first, 'dispose')
    const disposeSecond = vi.spyOn(second, 'dispose')

    resourceStorage.deleteTexture('duplicate-key.jpg')

    expect(disposeFirst).toHaveBeenCalledTimes(1)
    expect(disposeSecond).toHaveBeenCalledTimes(1)
    expect(resourceStorage.textures.contains((texture: Texture): boolean => texture.name === 'duplicate-key.jpg')).toBe(
      false
    )
  })
})
