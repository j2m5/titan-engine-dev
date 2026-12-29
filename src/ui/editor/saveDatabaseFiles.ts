import type { GeneratedFile } from '@/core/framework/generation/generateDatabaseFiles'
import type { DatabaseVersions } from '@/ui/editor/databaseVersions'

/**
 * Клиент транспорта записи данных (dev-only).
 *
 * Тонкая обёртка над fetch к эндпоинту dbEditorPlugin. UI вызывает её
 * с результатом generateDatabaseFiles — endpoint и разбор ответа в одном месте.
 *
 * Работает только при запущенном dev-сервере Vite. В production эндпоинта нет
 * (плагин apply:'serve'), поэтому вызов осмыслен лишь в режиме разработки —
 * UI редактора и так доступен только в dev.
 */

export interface SaveResult {
  ok: boolean
  written?: string[]
  versions?: DatabaseVersions
  conflicts?: string[]
  error?: string
}

export async function saveDatabaseFiles(
  files: GeneratedFile[],
  versions: DatabaseVersions,
  route: string = '/__db/save'
): Promise<SaveResult> {
  try {
    const response = await fetch(route, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ files, versions })
    })

    const result = (await response.json()) as SaveResult

    if (!response.ok || !result.ok) {
      return { ok: false, error: result.error ?? `HTTP ${response.status}`, conflicts: result.conflicts }
    }

    return result
  } catch (error) {
    return { ok: false, error: error instanceof Error ? error.message : String(error) }
  }
}
