import { createHash } from 'node:crypto'
import { createReadStream } from 'node:fs'
import path from 'node:path'
import { runConcurrent, type LocalFile } from './cloudSync'

export const CLOUD_ROOT = 'storage/images/textures'
export const CLOUD_LOCK = 'storage/cloud-resources.lock'

/** Сохраняем порядок манифеста независимо от скорости чтения отдельных файлов. */
export async function readLocalFiles(paths: readonly string[], root = CLOUD_ROOT): Promise<LocalFile[]> {
  const files = paths.map((relative) => ({ path: relative, size: 0, md5: '' }))
  await runConcurrent(files, 4, async (file) => {
    const hash = createHash('md5')
    for await (const chunk of createReadStream(path.join(root, file.path))) {
      const bytes: Buffer = chunk
      hash.update(bytes)
      file.size += bytes.byteLength
    }
    file.md5 = hash.digest('hex')
  })
  return files
}

/** По строке на объект, чтобы замену одной карты было видно в git diff. */
export function formatCloudLock(files: readonly LocalFile[]): string {
  const empty = files.find((file) => file.size === 0)
  if (empty) throw new Error(`Пустой ресурс: ${empty.path}`)
  return files.map(({ md5, size, path }) => `${md5} ${size} ${path}\n`).join('')
}

export function parseCloudLock(text: string, paths: readonly string[]): LocalFile[] {
  const lines = text.replace(/\r?\n$/, '').split(/\r?\n/)
  const update = 'Обновите список по локальному архиву командой npm run cloud:manifest -- --write-lock'
  if (lines.length !== paths.length) {
    throw new Error(`${CLOUD_LOCK}: строк ${lines.length}, в манифесте ${paths.length}. ${update}`)
  }
  return paths.map((path, i) => {
    const match = /^([a-f0-9]{32}) ([1-9]\d*) (.+)$/.exec(lines[i])
    if (!match || match[3] !== path || !Number.isSafeInteger(Number(match[2]))) {
      throw new Error(`${CLOUD_LOCK}:${i + 1} — нужна запись для ${path}. ${update}`)
    }
    return { path, size: Number(match[2]), md5: match[1] }
  })
}
