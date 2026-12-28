import { describe, expect, it } from 'vitest'
import { CODE_REFERENCED_PATHS, cloudManifestPaths } from '../../scripts/lib/cloudManifest'
import type { IResource } from '@/core/models/types'
import { gaiaTilePath, gaiaTiles } from '@/core/sky/gaiaTiles'

const row = (id: number, path: string): IResource => ({ id, resourceType: 'diffuse', lifecycle: 'streamable', path })

describe('cloudManifestPaths: список файлов, нужных рантайму в облаке', () => {
  it.each(['../other.png', 'a/../b.png', 'C:/image.png', '/root.png', 'a\\b.png', 'a//b.png', './image.png', 'a\nb.png'])(
    'отвергает путь, который может изменить ключ, строку списка или корень архива (%j)',
    (path) => {
      expect(() => cloudManifestPaths([row(1, path)])).toThrow(/путь/i)
    }
  )

  it('включает пути всех ресурсов и статические файлы, грузящиеся кодом мимо БД', () => {
    const paths = cloudManifestPaths([row(1, 'planets/moon/moon.jpg')])

    expect(paths).toContain('planets/moon/moon.jpg')
    for (const p of CODE_REFERENCED_PATHS) expect(paths).toContain(p)
  })

  it('включает бинарники реальных моделей форм астероидов (имена — из профилей породы, строк в БД нет)', () => {
    const paths = cloudManifestPaths([])
    expect(paths).toContain('asteroids/shapes/itokawa_l0.bin')
    expect(paths).toContain('asteroids/shapes/itokawa_near.bin')
    expect(paths).toContain('asteroids/shapes/bennu_l0.bin')
  })

  it('каждой height-карте добавляет производный .aux (рантайм выводит путь сам, строки в БД нет)', () => {
    const paths = cloudManifestPaths([{ id: 1, resourceType: 'height', lifecycle: 'resident', path: 'planets/moon/moon_height.raw' }])

    expect(paths).toContain('planets/moon/moon_height.raw')
    expect(paths).toContain('planets/moon/moon_height.aux')
  })

  it('дедуплицирует шаренные пути и сортирует детерминированно', () => {
    const paths = cloudManifestPaths([row(1, 'terrain/ice_diff.webp'), row(2, 'terrain/ice_diff.webp'), row(3, 'a.jpg')])

    expect(paths.filter((p) => p === 'terrain/ice_diff.webp')).toHaveLength(1)
    expect([...paths].sort()).toEqual(paths)
  })
})

describe('CODE_REFERENCED_PATHS: блик объектива', () => {
  it('PNG объектива больше не грузятся кодом — их нет в белом списке', () => {
    expect(CODE_REFERENCED_PATHS).not.toContain('lenscolor.png')
    expect(CODE_REFERENCED_PATHS).not.toContain('lensstar.png')
  })
})

describe('cloudManifestPaths: тайлы неба Gaia (данные Брунетона, с разрешения автора)', () => {
  it('включает все 516 тайлов путём, по которому их запрашивает рантайм', () => {
    const paths = new Set(cloudManifestPaths([]))
    const tiles = gaiaTiles()

    expect(tiles).toHaveLength(516)
    for (const tile of tiles) {
      expect(gaiaTilePath(tile)).toBe(`sky/gaia/${tile.name}.dat`)
      expect(paths.has(gaiaTilePath(tile))).toBe(true)
    }
  })
})
