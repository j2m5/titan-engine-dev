import { expect, it, vi } from 'vitest'

// Иначе правка одной планеты меняет хеши всех файлов, читающих настройки рендера.
const loadDatabase = vi.hoisted(() => vi.fn(() => ({ database: new Map() })))
vi.mock('@/config/database', loadDatabase)

it('reads rendering settings without loading the scene database', async () => {
  const { config } = await import('@/core/framework/config')
  expect(config('background.source')).toBe('gaia')
  expect(loadDatabase).not.toHaveBeenCalled()
})
