// @vitest-environment node

import { build } from 'vite'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { afterEach, expect, it, vi } from 'vitest'

afterEach(() => vi.unstubAllEnvs())

it.each([
  { envFile: 'local', shell: 's3', mounted: true, copyArchive: false },
  { envFile: 's3', shell: undefined, mounted: true, copyArchive: false },
  { envFile: 's3', shell: 'local', mounted: true, copyArchive: true },
  { envFile: 's3', shell: undefined, mounted: false, copyArchive: false }
])('public files with .env.production=$envFile, shell=$shell, archive mounted=$mounted', async ({
  envFile, shell, mounted, copyArchive
}) => {
  const root = mkdtempSync(join(tmpdir(), 'titan-public-'))
  try {
    vi.stubEnv('VITE_FS_DRIVER', shell)
    const images = join(root, 'public', 'images')
    const archive = join(root, 'archive')
    mkdirSync(images, { recursive: true })
    mkdirSync(join(root, 'public', 'licenses'))
    if (mounted) {
      mkdirSync(archive)
      writeFileSync(join(archive, 'planet.raw'), 'local map')
    }
    symlinkSync(archive, join(images, 'textures'), 'junction')
    writeFileSync(join(images, 'logo.png'), 'logo')
    writeFileSync(join(root, 'public', 'licenses', 'notice.txt'), 'notice')
    writeFileSync(join(root, '.env.production'), `VITE_FS_DRIVER=${envFile}\n`)
    const input = join(root, 'index.html')
    writeFileSync(input, '<img src="/images/logo.png">')

    await build({
      root,
      configFile: resolve('vite.config.ts'),
      base: '/titan-engine/',
      mode: 'production',
      logLevel: 'silent',
      build: { rollupOptions: { input } }
    })

    const output = join(root, 'dist')
    expect(readFileSync(join(output, 'index.html'), 'utf8')).toContain('/titan-engine/images/logo.png')
    expect(readFileSync(join(output, 'images', 'logo.png'), 'utf8')).toBe('logo')
    expect(readFileSync(join(output, 'licenses', 'notice.txt'), 'utf8')).toBe('notice')
    if (mounted) expect(readFileSync(join(archive, 'planet.raw'), 'utf8')).toBe('local map')
    const textures = join(output, 'images', 'textures')
    expect(existsSync(textures)).toBe(copyArchive)
    if (copyArchive) expect(readFileSync(join(textures, 'planet.raw'), 'utf8')).toBe('local map')
  } finally {
    rmSync(root, { force: true, recursive: true })
  }
})
