// @vitest-environment node
import { readFileSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { createServer } from 'node:http'
import { constants, createServer as createH2Server } from 'node:http2'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { Resources } from '@storage/database/resources'
import { cloudManifestPaths } from '../../scripts/lib/cloudManifest'
import { CLOUD_LOCK, formatCloudLock, parseCloudLock, readLocalFiles } from '../../scripts/lib/cloudFiles'
import { verifyCloudFiles } from '../../scripts/lib/cloudVerify'
import { openHeadSession } from '../../scripts/lib/cloudHead'

const file = { path: 'space/a #1.png', size: 1771, md5: 'ca0c175a33b38e0f105e5d30b06bb2e6' }
const target = { endpoint: 'https://storage.example/', bucket: 'textures', origin: 'https://demo.example' }

describe('Контрольные суммы ресурсов облака', () => {
  it('покрывают весь манифест даже без локального архива текстур', () => {
    const paths = cloudManifestPaths(Resources)
    const lock = parseCloudLock(readFileSync(CLOUD_LOCK, 'utf8'), paths)
    expect(lock.map((entry) => entry.path)).toEqual(paths)
  })

  it('сохраняют размер, MD5 и пути с пробелами в порядке манифеста на обеих платформах', () => {
    const entries = [{ ...file, path: 'a.png' }, file]
    const lock = formatCloudLock(entries)
    expect(parseCloudLock(lock.replaceAll('\n', '\r\n'), entries.map((entry) => entry.path))).toEqual(entries)
  })

  it.each([
    ['нет файла', ''],
    ['нет размера', `${file.md5}  ${file.path}\n`],
    ['битый хеш', `xxx ${file.size} ${file.path}\n`],
    ['другой путь', formatCloudLock([{ ...file, path: 'other.png' }])],
    ['дубликат', formatCloudLock([file, file])]
  ])('отклоняют ошибочную запись и подсказывают команду обновления (%s)', (_, input) => {
    expect(() => parseCloudLock(input, [file.path])).toThrow(/--write-lock/)
  })

  it('считает контрольную сумму содержимого и число байтов прямо из файла', async () => {
    const [entry] = await readLocalFiles(['package.json'], '.')
    const bytes = readFileSync('package.json')
    expect(entry).toEqual({ path: 'package.json', size: bytes.byteLength, md5: createHash('md5').update(bytes).digest('hex') })
  })

  it('не записывает пустую текстуру в качестве эталона', () => {
    expect(() => formatCloudLock([{ ...file, size: 0 }])).toThrow(file.path)
  })
})

function response(headers: Record<string, string> = {}, status = 200) {
  return {
    status,
    headers: {
      'content-length': String(file.size),
      etag: `"${file.md5}"`,
      'content-type': 'image/png',
      'cache-control': 'no-cache',
      'access-control-allow-origin': '*',
      ...headers
    }
  }
}

describe('Публичная проверка облака', () => {
  afterEach(() => {
    vi.useRealTimers()
  })

  it('завершает запрос с ошибкой, когда сервер закрыл поток HTTP/2 до ответа', async () => {
    const server = createH2Server()
    server.on('stream', (stream) => stream.close(constants.NGHTTP2_CANCEL))
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
    try {
      const address = server.address()
      if (!address || typeof address === 'string') throw new Error('Нет порта тестового сервера')
      const endpoint = `http://127.0.0.1:${address.port}`
      const session = await openHeadSession(endpoint)
      try {
        await expect(session.request(endpoint + '/test.png', target.origin)).rejects.toThrow()
      } finally {
        session.close?.()
      }
    } finally {
      server.close()
    }
  })

  it('проверяет HTTP/2 по одному соединению и учитывает лимит потоков хранилища', async () => {
    const server = createH2Server({ settings: { maxConcurrentStreams: 2 } })
    let sessions = 0
    let active = 0
    let peak = 0
    const calls: string[] = []
    server.on('session', () => sessions++)
    server.on('stream', (stream, headers) => {
      peak = Math.max(peak, ++active)
      calls.push([headers[':method'], headers[':path'], headers.origin].join(' '))
      setImmediate(() => {
        active--
        stream.respond({ ':status': headers[':path'] === '/textures/gone.png' ? 404 : 200, ...response().headers })
        stream.end()
      })
    })
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
    try {
      const address = server.address()
      if (!address || typeof address === 'string') throw new Error('Нет порта тестового сервера')
      const endpoint = `http://127.0.0.1:${address.port}`
      const session = await openHeadSession(endpoint)
      const files = Array.from({ length: 10 }, (_, i) => ({ ...file, path: `${i}/${file.path}` }))
      files.push({ ...file, path: 'gone.png' })
      const issues = await verifyCloudFiles(files, { ...target, endpoint }, session)
      expect(issues).toEqual(['gone.png: HTTP 404'])
      expect(calls).toHaveLength(files.length)
      expect(calls).toContain(`HEAD /textures/0/space/a%20%231.png ${target.origin}`)
      expect(sessions).toBe(1)
      expect(peak).toBeLessThanOrEqual(2)
    } finally {
      server.close()
    }
  })

  it('повторно использует соединения для анонимных HEAD, кодирует сегменты и не следует редиректам', async () => {
    let connections = 0
    const calls: string[] = []
    const server = createServer((request, res) => {
      calls.push([request.method, request.url, request.headers.origin, request.headers.authorization].join(' '))
      if (request.url?.endsWith('/redirect.png')) {
        res.writeHead(302, { location: '/elsewhere' }).end()
      } else {
        res.writeHead(200, {
          'Content-Length': file.size, ETag: file.md5, 'Content-Type': 'image/png',
          'Cache-Control': 'no-cache', 'Access-Control-Allow-Origin': target.origin
        }).end()
      }
    })
    server.on('connection', () => connections++)
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
    try {
      const address = server.address()
      if (!address || typeof address === 'string') throw new Error('Нет порта тестового сервера')
      const entries = Array.from({ length: 32 }, (_, i) => ({ ...file, path: `${i}/${file.path}` }))
      entries.push({ ...file, path: 'redirect.png' })
      const issues = await verifyCloudFiles(entries, { ...target, endpoint: `http://127.0.0.1:${address.port}/` })
      expect(issues).toEqual(['redirect.png: HTTP 302'])
      expect(calls).toHaveLength(entries.length)
      expect(calls).toContain(`HEAD /textures/0/space/a%20%231.png ${target.origin} `)
      expect(connections).toBeLessThan(entries.length)
    } finally {
      server.close()
    }
  })

  it.each([
    ['Content-Length', { 'content-length': '123' }],
    ['ETag', { etag: '"00000000000000000000000000000000"' }],
    ['ETag', { etag: `"${file.md5}-2"` }],
    ['Cache-Control', { 'cache-control': 'immutable' }],
    ['Content-Type', { 'content-type': 'text/html' }],
    ['CORS', { 'access-control-allow-origin': 'https://elsewhere.example' }]
  ] as const)('называет ключ и причину расхождения %s', async (reason, headers) => {
    const issues = await verifyCloudFiles([file], target, { request: async () => response(headers) })
    expect(issues).toEqual([expect.stringContaining(file.path)])
    expect(issues[0]).toContain(reason)
  })

  it('собирает все недоступные пути и не повторяет постоянные ошибки', async () => {
    const request = vi.fn().mockResolvedValueOnce(response({}, 404)).mockResolvedValueOnce(response({}, 403))
    const issues = await verifyCloudFiles([file, { ...file, path: 'z.png' }], target, { request })
    expect(request).toHaveBeenCalledTimes(2)
    expect(issues).toEqual([expect.stringContaining('404'), expect.stringContaining('403')])
  })

  it('не отправляет учётные данные из URL хранилища', async () => {
    const request = vi.fn(async () => response())
    const endpoint = 'https://owner@storage.example'
    await expect(verifyCloudFiles([file], { ...target, endpoint }, { request })).rejects.toThrow('VITE_S3_URL')
    expect(request).not.toHaveBeenCalled()
  })

  it('после ограничения частоты уменьшает число параллельных запросов', async () => {
    vi.useFakeTimers()
    const entries = Array.from({ length: 16 }, (_, i) => ({ ...file, path: `${i}.png` }))
    const first = new Set<string>()
    const running = [0, 0]
    const peak = [0, 0]
    const request = async (url: string) => {
      const round = first.has(url) ? 1 : 0
      first.add(url)
      running[round]++
      peak[round] = Math.max(peak[round], running[round])
      await new Promise((resolve) => setTimeout(resolve, 10))
      running[round]--
      return response({}, round === 0 ? 429 : 200)
    }
    const result = verifyCloudFiles(entries, target, { request })
    await vi.runAllTimersAsync()
    expect(await result).toEqual([])
    expect(peak[1]).toBeGreaterThan(0)
    expect(peak[1]).toBeLessThan(peak[0])
  })

  it('после разрыва сети, 429 и 503 повторяет запрос только к проблемному объекту', async () => {
    vi.useFakeTimers()
    const request = vi.fn()
      .mockRejectedValueOnce(new TypeError('fetch failed'))
      .mockResolvedValueOnce(response())
      .mockResolvedValueOnce(response({}, 429))
      .mockResolvedValueOnce(response({}, 503))
      .mockResolvedValueOnce(response())
    const result = verifyCloudFiles([file, { ...file, path: 'z.png' }], target, { request })
    await vi.runAllTimersAsync()
    expect(await result).toEqual([])
    expect(request).toHaveBeenCalledTimes(5)
    expect(request.mock.calls.filter(([url]) => url.endsWith('z.png'))).toHaveLength(1)
  })

  it('не маскирует устойчивый сбой после ограниченного числа попыток', async () => {
    vi.useFakeTimers()
    const request = vi.fn().mockRejectedValue(new Error('timeout'))
    const result = verifyCloudFiles([file], target, { request })
    await vi.runAllTimersAsync()
    expect(await result).toEqual([expect.stringContaining('timeout')])
    expect(request).toHaveBeenCalledTimes(4)
  })
})
