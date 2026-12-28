// @vitest-environment node

import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { createServer } from 'vite'
import { expect, it, vi } from 'vitest'

it('Vite сообщает о блокировке файла и продолжает замечать новые карты в public', async () => {
  const root = mkdtempSync(join(tmpdir(), 'titan-watch-'))
  const archive = join(root, 'public/images/textures/planets/moon')
  try {
    mkdirSync(archive, { recursive: true })
    writeFileSync(join(archive, 'coverage.png'), '')
    const server = await createServer({
      root,
      configFile: resolve('vite.config.ts'),
      server: { middlewareMode: true, hmr: false },
      optimizeDeps: { noDiscovery: true },
      logLevel: 'silent'
    })
    try {
      const { watcher, config } = server
      await expect.poll(() => watcher.getWatched()[archive], { timeout: 3000 }).toContain('coverage.png')
      const log = vi.spyOn(config.logger, 'error')
      const error = Object.assign(new Error('EBUSY: resource busy or locked, watch moon_height.raw'), { code: 'EBUSY' })
      expect(() => watcher.emit('error', error)).not.toThrow()
      expect(log).toHaveBeenCalledWith(expect.stringContaining(error.message), expect.objectContaining({ error }))

      const map = join(archive, 'moon_height.raw')
      const added: string[] = []
      watcher.on('add', file => added.push(resolve(file)))
      writeFileSync(map, 'map')
      await expect.poll(() => added, { timeout: 3000 }).toContain(map)
    } finally {
      await server.close()
    }
  } finally {
    rmSync(root, { force: true, recursive: true })
  }
}, 10_000)
