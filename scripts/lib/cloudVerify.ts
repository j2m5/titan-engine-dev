import { publicHeadClient, type HeadClient, type HeadResponse } from './cloudHead'
import { copySourceFor, etagMatchesMd5, headersUpToDate, runConcurrent, type LocalFile } from './cloudSync'

interface Target {
  readonly endpoint: string
  readonly bucket: string
  readonly origin: string
}

const CONCURRENCY_BY_ATTEMPT = [4, 2, 1, 1]

function mismatch(file: LocalFile, { status, headers }: HeadResponse, origin: string): string | undefined {
  if (status !== 200) return `HTTP ${status}`
  const length = headers['content-length']
  if (length !== String(file.size)) return `Content-Length ${length}, ожидалось ${file.size}`
  const etag = headers.etag
  if (!etagMatchesMd5(etag, file.md5)) return `ETag ${etag}, ожидалось ${file.md5}`
  const allowed = headers['access-control-allow-origin']
  if (allowed !== '*' && allowed !== origin) return `CORS: ${origin} не разрешён`
  const cacheControl = headers['cache-control']
  const contentType = headers['content-type']
  if (!headersUpToDate(file.path, { cacheControl, contentType })) {
    return `Cache-Control: ${cacheControl}, Content-Type: ${contentType}`
  }
}

export async function verifyCloudFiles(
  files: readonly LocalFile[],
  target: Target,
  client?: HeadClient
): Promise<string[]> {
  const base = new URL(target.endpoint)
  if (!['http:', 'https:'].includes(base.protocol) || base.username || base.password || base.search || base.hash) {
    throw new Error('VITE_S3_URL должен быть публичным адресом без параметров и учётных данных')
  }
  const heads = client ?? await publicHeadClient(base)
  try {
    return await checkFiles(files, base.href.replace(/\/$/, ''), target, heads)
  } finally {
    heads.close?.()
  }
}

async function checkFiles(files: readonly LocalFile[], prefix: string, { bucket, origin }: Target, client: HeadClient) {
  const issues: string[] = []
  let pending = files
  // Сначала проходим весь список. После сетевого сбоя или ограничения частоты
  // повторяем только проблемные запросы и постепенно снижаем нагрузку.
  for (const [attempt, limit] of CONCURRENCY_BY_ATTEMPT.entries()) {
    if (pending.length === 0) break
    if (attempt > 0) await new Promise((resolve) => setTimeout(resolve, 500 * 2 ** (attempt - 1)))
    const retry: LocalFile[] = []
    const last = attempt === CONCURRENCY_BY_ATTEMPT.length - 1
    const concurrency = Math.min(limit, client.maxStreams ?? limit)
    if (concurrency < 1) throw new Error('Хранилище не разрешает открывать потоки HTTP/2')
    await runConcurrent(pending, concurrency, async (file) => {
      const url = `${prefix}/${copySourceFor(bucket, file.path)}`
      let result: HeadResponse
      try {
        result = await client.request(url, origin)
      } catch (error) {
        if (last) issues.push(`${file.path}: ${String(error)}`)
        else retry.push(file)
        return
      }
      if (!last && (result.status === 408 || result.status === 429 || result.status >= 500)) {
        retry.push(file)
        return
      }
      const problem = mismatch(file, result, origin)
      if (problem) issues.push(`${file.path}: ${problem}`)
    })
    pending = retry
  }
  return issues.sort()
}
