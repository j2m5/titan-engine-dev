import { createHash } from 'node:crypto'
import * as fs from 'node:fs'
import * as os from 'node:os'
import * as path from 'node:path'
import { PassThrough } from 'node:stream'
import type { IncomingHttpHeaders } from 'node:http'
import { dbEditorPlugin } from '../../vite/dbEditorPlugin'

vi.mock('node:fs', async (importOriginal) => ({ ...await importOriginal<typeof import('node:fs')>() }))

/**
 * Транспорт редактора данных пишет TS-исходники, которые импортирует
 * приложение. Чужой сайт в соседней вкладке не должен мочь записать сюда
 * ничего, а отказ посреди набора — оставить часть таблиц новой.
 */

type Handler = (req: unknown, res: unknown) => void

const HOST = '127.0.0.1:8085'
const SAME_ORIGIN = { host: HOST, origin: `http://${HOST}`, 'content-type': 'application/json' }

let root: string
let handler: Handler

beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'db-editor-'))

  const plugin = dbEditorPlugin({ writableRoot: root })
  const configure = plugin.configureServer as (server: unknown) => void

  configure({
    middlewares: { use: (_route: string, h: Handler): void => void (handler = h) },
    config: { logger: { info: (): void => {} } }
  })
})

afterEach(() => {
  vi.restoreAllMocks()
  fs.rmSync(root, { recursive: true, force: true })
})

function post(headers: IncomingHttpHeaders, body: unknown, splitAt?: number): Promise<{ status: number; body: string }> {
  return new Promise((resolve) => {
    const req = Object.assign(new PassThrough(), { method: 'POST', headers })
    const res = {
      statusCode: 200,
      setHeader: (): void => {},
      end(text: string): void {
        resolve({ status: res.statusCode, body: text })
      }
    }

    handler(req, res)
    const encoded = Buffer.from(typeof body === 'string' ? body : JSON.stringify(body))
    if (splitAt !== undefined) req.write(encoded.subarray(0, splitAt))
    req.end(splitAt === undefined ? encoded : encoded.subarray(splitAt))
  })
}

const file = (name: string): string => path.join(root, name)
const read = (name: string): string => fs.readFileSync(file(name), 'utf8')
const version = (source: string | Buffer): string => createHash('sha256').update(source).digest('hex')

function batch(files: { path: string; content: string }[]) {
  const versions = Object.fromEntries(files.map(({ path }) => [
    path, fs.existsSync(path) ? version(fs.readFileSync(path)) : null
  ]))
  return { files, versions }
}

describe('dbEditorPlugin: versions of loaded sources', () => {
  it('uses the original TypeScript, including comments and line endings, for table and index versions', () => {
    const sources = import.meta.glob<{ __editorVersion: string }>('/storage/database/*.ts', { eager: true })
    for (const name of ['actors.ts', 'index.ts']) {
      const source = `storage/database/${name}`
      expect(sources[`/${source}`].__editorVersion).toBe(version(fs.readFileSync(source)))
    }
  })

  it('protects the first save when another tab edits a different table from the same snapshot', async () => {
    fs.writeFileSync(file('actors.ts'), 'original')
    fs.writeFileSync(file('categories.ts'), 'other')
    const first = batch([
      { path: file('actors.ts'), content: 'first' },
      { path: file('categories.ts'), content: 'other' }
    ])
    const second = batch([
      { path: file('actors.ts'), content: 'original' },
      { path: file('categories.ts'), content: 'second' }
    ])
    expect((await post(SAME_ORIGIN, first)).status).toBe(200)
    const stale = await post(SAME_ORIGIN, second)
    expect(stale.status).toBe(409)
    expect(JSON.parse(stale.body)).toMatchObject({ ok: false, conflicts: ['actors.ts'] })
    expect(read('actors.ts')).toBe('first')
    expect(read('categories.ts')).toBe('other')
    expect(fs.readdirSync(root).sort()).toEqual(['actors.ts', 'categories.ts'])
  })

  it('reports all external changes, including a comment, a deleted file and a newly created file', async () => {
    fs.writeFileSync(file('actors.ts'), 'original')
    fs.writeFileSync(file('orbits.ts'), 'orbits')
    fs.writeFileSync(file('index.ts'), '// old\r\n')
    const request = batch(['actors.ts', 'orbits.ts', 'resources.ts', 'index.ts'].map(name => ({
      path: file(name), content: 'replacement'
    })))
    fs.unlinkSync(file('orbits.ts'))
    fs.writeFileSync(file('resources.ts'), 'added')
    fs.writeFileSync(file('index.ts'), '// new\r\n')
    const result = await post(SAME_ORIGIN, request)
    expect(result.status).toBe(409)
    expect(JSON.parse(result.body).conflicts).toEqual(['orbits.ts', 'resources.ts', 'index.ts'])
    expect(read('actors.ts')).toBe('original')
    expect(fs.existsSync(file('orbits.ts'))).toBe(false)
    expect(read('resources.ts')).toBe('added')
    expect(read('index.ts')).toBe('// new\r\n')
  })

  it('preserves an external edit made while the replacement files are being staged', async () => {
    fs.writeFileSync(file('actors.ts'), 'old A')
    fs.writeFileSync(file('orbits.ts'), 'old B')
    const request = batch([
      { path: file('actors.ts'), content: 'new A' },
      { path: file('orbits.ts'), content: 'new B' }
    ])
    const write = fs.writeFileSync
    vi.spyOn(fs, 'writeFileSync').mockImplementationOnce((target, content, options) => {
      write(target, content, options)
      write(file('actors.ts'), 'external')
    })
    const result = await post(SAME_ORIGIN, request)
    expect(result.status).toBe(409)
    expect(JSON.parse(result.body).conflicts).toEqual(['actors.ts'])
    expect(read('actors.ts')).toBe('external')
    expect(read('orbits.ts')).toBe('old B')
    expect(fs.readdirSync(root).sort()).toEqual(['actors.ts', 'orbits.ts'])
  })

  it('gives the saving tab the new versions for its next edit', async () => {
    const files = [{ path: file('actors.ts'), content: 'Земля 🪐\n' }]
    const saved = await post(SAME_ORIGIN, batch(files))
    expect(saved.status).toBe(200)
    const { versions } = JSON.parse(saved.body)
    expect(versions).toEqual({ [file('actors.ts')]: version('Земля 🪐\n') })
    const next = await post(SAME_ORIGIN, { files: [{ path: file('actors.ts'), content: 'next' }], versions })
    expect(next.status).toBe(200)
    expect(read('actors.ts')).toBe('next')
  })

  it.each(['missing', 'partial', 'malformed'])('rejects a %s version map without touching the batch', async kind => {
    fs.writeFileSync(file('actors.ts'), 'old')
    const files = [{ path: file('actors.ts'), content: 'new' }, { path: file('index.ts'), content: 'index' }]
    const versions = kind === 'missing' ? undefined : {
      [file('actors.ts')]: version('old'), [file('index.ts')]: kind === 'partial' ? undefined : 123
    }
    const missing = await post(SAME_ORIGIN, { files, versions })
    expect(missing.status).toBe(428)
    expect(read('actors.ts')).toBe('old')
    expect(fs.existsSync(file('index.ts'))).toBe(false)
  })
})

describe('dbEditorPlugin: batch recovery', () => {
  it.each([false, true])('rolls back a successful first replacement after the second rename fails (new=%s)', async (newTarget) => {
    const original = Buffer.from([0, 255, 13, 10, 128])
    if (!newTarget) fs.writeFileSync(file('actors.ts'), original)
    fs.writeFileSync(file('orbits.ts'), 'old B')
    const rename = fs.renameSync
    vi.spyOn(fs, 'renameSync').mockImplementation((source, destination) => {
      if (destination === file('orbits.ts')) throw new Error('injected second rename failure')
      rename(source, destination)
    })

    const result = await post(SAME_ORIGIN, batch([
      { path: file('actors.ts'), content: 'new A' },
      { path: file('orbits.ts'), content: 'new B' }
    ]))

    expect(result.status).toBe(500)
    expect(result.body).toContain('injected second rename failure')
    if (newTarget) expect(fs.existsSync(file('actors.ts'))).toBe(false)
    else expect(fs.readFileSync(file('actors.ts'))).toEqual(original)
    expect(read('orbits.ts')).toBe('old B')
    expect(fs.readdirSync(root).sort()).toEqual(newTarget ? ['orbits.ts'] : ['actors.ts', 'orbits.ts'])
  })

  it('cleans a staging file even when its write fails after writing partial bytes', async () => {
    fs.writeFileSync(file('actors.ts'), 'old')
    const write = fs.writeFileSync
    vi.spyOn(fs, 'writeFileSync').mockImplementation((target, content, options) => {
      write(target, content, options)
      throw new Error('injected partial write failure')
    })
    const result = await post(SAME_ORIGIN, batch([{ path: file('actors.ts'), content: 'new' }]))
    expect(result.status).toBe(500)
    expect(read('actors.ts')).toBe('old')
    expect(fs.readdirSync(root)).toEqual(['actors.ts'])
  })

  it.each(['normalized', 'case', 'ancestor'])('rejects %s target collisions before writing', async (kind) => {
    const first = file('actors.ts')
    const second = kind === 'normalized' ? path.join(root, 'nested', '..', 'actors.ts')
      : kind === 'case' ? file('ACTORS.TS') : path.join(first, 'child.ts')
    if (kind === 'case' && process.platform !== 'win32') return
    const result = await post(SAME_ORIGIN, { files: [
      { path: first, content: 'one' }, { path: second, content: 'two' }
    ] })
    expect(result.status).toBe(400)
    expect(fs.readdirSync(root)).toEqual([])
  })

  it('preserves target directories and their contents', async () => {
    fs.mkdirSync(file('directory'))
    fs.writeFileSync(file('directory/keep'), 'keep')
    const result = await post(SAME_ORIGIN, { files: [{ path: file('directory'), content: 'new' }] })
    expect(result.status).toBe(500)
    expect(read('directory/keep')).toBe('keep')
    expect(fs.readdirSync(root)).toEqual(['directory'])
  })

  it.each([false, true])('keeps the original recovery copy when rollback fails (cleanup failure=%s)', async (cleanupFailure) => {
    fs.writeFileSync(file('actors.ts'), 'old A')
    fs.writeFileSync(file('orbits.ts'), 'old B')
    const rename = fs.renameSync
    let replaced = false
    vi.spyOn(fs, 'renameSync').mockImplementation((source, destination) => {
      if (destination === file('orbits.ts') || (destination === file('actors.ts') && replaced)) {
        throw new Error('injected rename failure')
      }
      rename(source, destination)
      replaced = true
    })
    if (cleanupFailure) {
      const remove = fs.rmSync
      vi.spyOn(fs, 'rmSync').mockImplementation((target, options) => {
        if (String(target).endsWith('.tmp')) throw new Error('injected staging cleanup failure')
        remove(target, options)
      })
    }
    const result = await post(SAME_ORIGIN, batch([
      { path: file('actors.ts'), content: 'new A' }, { path: file('orbits.ts'), content: 'new B' }
    ]))
    expect(result.status).toBe(500)
    expect(result.body).toMatch(/recover/i)
    const recovery = fs.readdirSync(root).find((name) => fs.statSync(file(name)).isDirectory())
    expect(recovery).toBeDefined()
    const recoveryPath = file(recovery!)
    expect(JSON.parse(result.body).error).toContain(recoveryPath)
    expect(fs.readdirSync(recoveryPath).some((name) => fs.readFileSync(path.join(recoveryPath, name), 'utf8') === 'old A')).toBe(true)
  })

  it('leaves another request recovery data intact on success', async () => {
    fs.mkdirSync(file('.db-save-existing'))
    fs.writeFileSync(file('.db-save-existing/0.bak'), 'other request original')
    const result = await post(SAME_ORIGIN, batch([{ path: file('actors.ts'), content: 'new' }]))
    expect(result.status).toBe(200)
    expect(read('.db-save-existing/0.bak')).toBe('other request original')
    expect(fs.readdirSync(root).sort()).toEqual(['.db-save-existing', 'actors.ts'])
  })
})

describe('dbEditorPlugin: запись только от своей страницы', () => {
  it.each(['Земля', '🪐'])('сохраняет UTF-8 при разрыве сетевого чанка внутри символа %s', async (content) => {
    const body = batch([{ path: file('actors.ts'), content }])
    const splitAt = Buffer.from(JSON.stringify(body)).indexOf(Buffer.from(content)) + 1

    const result = await post(SAME_ORIGIN, body, splitAt)

    expect(result.status).toBe(200)
    expect(read('actors.ts')).toBe(content)
  })

  it('JSON со своего origin — пишет файлы', async () => {
    const result = await post(SAME_ORIGIN, batch([{ path: file('actors.ts'), content: 'A' }]))

    expect(result.status).toBe(200)
    expect(read('actors.ts')).toBe('A')
  })

  it('text/plain («простой» запрос без CORS-префлайта) — 403, ничего не записано', async () => {
    const result = await post(
      { ...SAME_ORIGIN, 'content-type': 'text/plain' },
      { files: [{ path: file('actors.ts'), content: 'X' }] }
    )

    expect(result.status).toBe(403)
    expect(fs.existsSync(file('actors.ts'))).toBe(false)
  })

  it('чужой Origin — 403, ничего не записано', async () => {
    const result = await post(
      { ...SAME_ORIGIN, origin: 'https://evil.example' },
      { files: [{ path: file('actors.ts'), content: 'X' }] }
    )

    expect(result.status).toBe(403)
    expect(fs.existsSync(file('actors.ts'))).toBe(false)
  })

  it('без Origin (скрипт, не браузер) — JSON принимается', async () => {
    const result = await post(
      { host: HOST, 'content-type': 'application/json' },
      batch([{ path: file('actors.ts'), content: 'S' }])
    )

    expect(result.status).toBe(200)
    expect(read('actors.ts')).toBe('S')
  })
})

describe('dbEditorPlugin: запись — всё или ничего', () => {
  it('выход за корень во втором файле — 403, первый файл не тронут', async () => {
    fs.writeFileSync(file('actors.ts'), 'old')

    const result = await post(SAME_ORIGIN, {
      files: [
        { path: file('actors.ts'), content: 'new' },
        { path: path.join(root, '..', 'escape.ts'), content: 'X' }
      ]
    })

    expect(result.status).toBe(403)
    expect(read('actors.ts')).toBe('old')
  })

  it('сбой записи на втором файле — исходники не тронуты, временных файлов не осталось', async () => {
    fs.writeFileSync(file('actors.ts'), 'old')
    // родитель второго пути — файл, mkdir упадёт
    fs.writeFileSync(file('blocker'), '')

    const result = await post(SAME_ORIGIN, batch([
      { path: file('actors.ts'), content: 'new' },
      { path: path.join(root, 'blocker', 'orbits.ts'), content: 'X' }
    ]))

    expect(result.status).toBe(500)
    expect(read('actors.ts')).toBe('old')
    expect(fs.readdirSync(root).filter((name) => name.endsWith('.tmp'))).toEqual([])
  })

  it('успешный набор заменяет все файлы, временных не остаётся', async () => {
    fs.writeFileSync(file('actors.ts'), 'old A')
    fs.writeFileSync(file('orbits.ts'), 'old B')

    const result = await post(SAME_ORIGIN, batch([
      { path: file('actors.ts'), content: 'new A' },
      { path: file('orbits.ts'), content: 'new B' }
    ]))

    expect(JSON.parse(result.body)).toEqual({
      ok: true, written: [file('actors.ts'), file('orbits.ts')],
      versions: { [file('actors.ts')]: version('new A'), [file('orbits.ts')]: version('new B') }
    })
    expect(read('actors.ts')).toBe('new A')
    expect(read('orbits.ts')).toBe('new B')
    expect(fs.readdirSync(root).sort()).toEqual(['actors.ts', 'orbits.ts'])
  })
})
