import { once } from 'node:events'
import { get as httpGet, type IncomingHttpHeaders } from 'node:http'
import { connect } from 'node:http2'
import { get as httpsGet } from 'node:https'

export interface HeadResponse {
  status: number
  headers: IncomingHttpHeaders
}

export interface HeadClient {
  request(url: string, origin: string): Promise<HeadResponse>
  maxStreams?: number
  close?(): void
}

const REQUEST_TIMEOUT_MS = 10_000

/** В Node 24 fetch закрывает соединение после каждого HEAD. Штатный HTTP-агент их переиспользует. */
function requestHead(url: string, origin: string): Promise<HeadResponse> {
  const get = url.startsWith('https:') ? httpsGet : httpGet
  const options = { method: 'HEAD', headers: { Origin: origin }, signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS) }
  return new Promise((resolve, reject) => {
    get(url, options, (response) => {
      response.resume()
      resolve({ status: response.statusCode ?? 0, headers: response.headers })
    }).on('error', reject)
  })
}

/** Один сеанс на весь бакет. Лимит узнаём до первого запроса, иначе сервер может отклонить часть потоков. */
export async function openHeadSession(endpoint: string): Promise<HeadClient> {
  const session = connect(endpoint)
  session.on('error', () => session.destroy())
  try {
    await once(session, 'remoteSettings', { signal: AbortSignal.timeout(5_000) })
  } catch (error) {
    session.destroy()
    throw error
  }

  return {
    maxStreams: session.remoteSettings.maxConcurrentStreams,
    close: () => session.destroy(),
    request(url, origin) {
      if (session.closed || session.destroyed) return requestHead(url, origin)
      return new Promise((resolve, reject) => {
        const stream = session.request(
          { ':method': 'HEAD', ':path': new URL(url).pathname, origin },
          { endStream: true, signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS) }
        )
        // RST_STREAM с кодом CANCEL может закрыть поток без события error.
        const closed = () => reject(new Error('Поток HTTP/2 закрыт до ответа'))
        stream.once('close', closed)
        stream.once('error', reject)
        stream.once('response', (headers) => {
          stream.off('close', closed)
          resolve({ status: headers[':status'] ?? 0, headers })
        })
        stream.resume()
      })
    }
  }
}

export async function publicHeadClient(base: URL): Promise<HeadClient> {
  if (base.protocol === 'https:') {
    for (let attempt = 0; attempt < 4; attempt++) {
      try {
        return await openHeadSession(base.origin)
      } catch (error) {
        // Некоторые S3-совместимые хранилища обслуживают только HTTP/1.1.
        const code = (error as NodeJS.ErrnoException).code
        if (code === 'ERR_HTTP2_ERROR' || code === 'ERR_SSL_TLSV1_ALERT_NO_APPLICATION_PROTOCOL') break
      }
    }
  }
  return { request: requestHead }
}
