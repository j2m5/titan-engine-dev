import { database } from '@/config/database'

export type DatabaseVersions = Record<string, string>

// Те же ES-модули, что использует config/database. Vite добавляет версию
// только при разработке. Если при HMR экземпляры расходятся, пропускаем
// версию, чтобы сервер отклонил запись устаревших данных.
type SourceModule = Record<string, unknown> & { __editorVersion: string }
const sources = import.meta.glob<SourceModule>('/storage/database/*.ts', { eager: true })
const index = sources['/storage/database/index.ts']
export const databaseVersions: DatabaseVersions = { 'storage/database/index.ts': index.__editorVersion }

for (const [table, rows] of database) {
  const path = `storage/database/${table}.ts`
  const source = sources[`/${path}`]
  if (source && Object.values(source).includes(rows)) {
    databaseVersions[path] = source.__editorVersion
  }
}
