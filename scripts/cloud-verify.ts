import process from 'node:process'
import { readFile } from 'node:fs/promises'
import { Resources } from '@storage/database/resources'
import { CLOUD_LOCK, parseCloudLock } from './lib/cloudFiles'
import { cloudManifestPaths } from './lib/cloudManifest'
import { verifyCloudFiles } from './lib/cloudVerify'

const files = parseCloudLock(await readFile(CLOUD_LOCK, 'utf8'), cloudManifestPaths(Resources))
const target = {
  endpoint: import.meta.env.VITE_S3_URL || 'https://storage.yandexcloud.net',
  bucket: import.meta.env.VITE_FILE_BUCKET || 'textures',
  origin: process.env.CLOUD_ORIGIN || 'https://j2m5.github.io'
}

console.log(`Проверяю ${files.length} ресурсов для ${target.origin} через публичный HEAD`)
const issues = await verifyCloudFiles(files, target)
for (const issue of issues) console.error(issue)
console.log(`Проверено: ${files.length}, совпало: ${files.length - issues.length}, ошибок: ${issues.length}`)
if (issues.length > 0) process.exitCode = 1
