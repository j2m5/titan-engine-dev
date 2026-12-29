import { useCallback, useMemo, useRef, useState } from 'react'
import {
  DatabaseSnapshot,
  ScenarioRefs,
  validateDatabase,
  ValidationResult
} from '@/core/framework/validation/validateDatabase'
import { generateDatabaseFiles } from '@/core/framework/generation/generateDatabaseFiles'
import { saveDatabaseFiles, SaveResult } from '@/ui/editor/saveDatabaseFiles'
import type { DatabaseVersions } from '@/ui/editor/databaseVersions'
import type { JsonInputState } from '@/ui/editor/forms/JsonField'

type TableName = keyof DatabaseSnapshot
type JsonInputs = Record<string, JsonInputState & { table: TableName; id: number }>
const inputKey = (table: TableName, id: number, field: string): string => JSON.stringify([table, id, field])

function hasInvalidInput(inputs: JsonInputs, draft: DatabaseSnapshot): boolean {
  return Object.values(inputs).some((input) => {
    if (input.error === null) return false
    if (!input.category) return true
    const row = draft.renderingObjects.find((entry) => entry.id === input.id)
    const actor = draft.actors.find((entry) => entry.id === row?.actorId)
    return input.table === 'renderingObjects' &&
      draft.categories.find((entry) => entry.id === actor?.categoryId)?.alias === input.category
  })
}

const highestId = (rows: readonly { id: number }[]): number =>
  rows.reduce((max, row) => Math.max(max, row.id), 0)

function snapshotFromDatabase(database: ReadonlyMap<string, unknown[]>): DatabaseSnapshot {
  // Реестр стирает тип строки. Привязываем его к имени таблицы на входе в редактор.
  const clone = <T extends TableName>(table: T): DatabaseSnapshot[T] =>
    structuredClone(database.get(table) ?? []) as DatabaseSnapshot[T]

  return {
    categories: clone('categories'),
    actors: clone('actors'),
    orbits: clone('orbits'),
    rotationObjects: clone('rotationObjects'),
    physicalObjects: clone('physicalObjects'),
    renderingObjects: clone('renderingObjects'),
    placements: clone('placements'),
    resources: clone('resources'),
    actorResource: clone('actorResource')
  }
}

export interface UseEditorDraft {
  draft: DatabaseSnapshot
  validation: ValidationResult
  saving: boolean
  saveStatus: string
  hasSaveConflict: boolean
  hasFieldErrors: boolean
  getJsonInput(table: TableName, id: number, field: string): JsonInputState | undefined
  setJsonInput(table: TableName, id: number, field: string, state: JsonInputState): void
  /** заменить все записи таблицы (обновление/добавление/удаление идут через это) */
  setTable<T extends TableName>(table: T, rows: DatabaseSnapshot[T]): void
  /** обновить одну запись по id */
  upsert<T extends TableName>(table: T, row: DatabaseSnapshot[T][number]): void
  /** удалить запись по id */
  remove(table: TableName, id: number): void
  /** монотонный автоинкремент per-table за сессию */
  nextId(table: TableName): number
  save(): Promise<void>
}

export function useEditorDraft(
  database: ReadonlyMap<string, unknown[]>,
  scenarios: ScenarioRefs[],
  initialVersions: DatabaseVersions = {}
): UseEditorDraft {
  const [draft, setDraft] = useState<DatabaseSnapshot>(() => snapshotFromDatabase(database))
  // Как и сам черновик, его исходные версии не меняются при обновлении модулей Vite.
  const versions = useRef(initialVersions)
  const draftRef = useRef(draft)
  const [jsonInputs, setJsonInputs] = useState<JsonInputs>({})
  const jsonInputsRef = useRef(jsonInputs)
  const [saving, setSaving] = useState(false)
  const [saveStatus, setSaveStatus] = useState('')
  const [conflict, setConflict] = useState('')
  /**
   * Сохранение в полёте. Флаг состояния для этого не годится: второй клик до
   * перерисовки видит в замыкании ещё false — и второй набор файлов уходил
   * параллельно первому
   */
  const inFlight = useRef(false)
  const revision = useRef(0)

  // Refs update during edits, before React renders: even a previously captured
  // save callback must see the current input errors and corrected draft.
  const updateInputs = useCallback((next: JsonInputs): void => {
    revision.current += 1
    jsonInputsRef.current = next
    setJsonInputs(next)
    setSaveStatus('')
  }, [])
  const getJsonInput = useCallback((table: TableName, id: number, field: string) =>
    jsonInputsRef.current[inputKey(table, id, field)], [])
  const setJsonInput = useCallback((table: TableName, id: number, field: string, state: JsonInputState): void => {
    updateInputs({ ...jsonInputsRef.current, [inputKey(table, id, field)]: { ...state, table, id } })
  }, [updateInputs])
  const updateDraft = useCallback((next: DatabaseSnapshot): void => {
    revision.current += 1
    draftRef.current = next
    setDraft(next)
    setSaveStatus('')
  }, [])

  // Счётчик помнит уже занятые и выданные id даже после удаления строк.
  // Начальную базу обходим один раз, а не при каждом вводе в форму.
  const countersRef = useRef<Partial<Record<TableName, number>> | null>(null)
  if (!countersRef.current) {
    countersRef.current = {}
    for (const table of Object.keys(draft) as TableName[]) {
      countersRef.current[table] = highestId(draft[table])
    }
  }
  const counters = countersRef.current

  const nextId = useCallback((table: TableName): number => {
    const id = (counters[table] ?? 0) + 1
    counters[table] = id
    return id
  }, [counters])

  const setTable = useCallback(<T extends TableName>(table: T, rows: DatabaseSnapshot[T]): void => {
    counters[table] = Math.max(counters[table] ?? 0, highestId(rows))
    updateDraft({ ...draftRef.current, [table]: rows })
    updateInputs(Object.fromEntries(Object.entries(jsonInputsRef.current).filter(([, input]) => input.table !== table)))
  }, [counters, updateDraft, updateInputs])

  const upsert = useCallback(<T extends TableName>(table: T, row: DatabaseSnapshot[T][number]): void => {
    counters[table] = Math.max(counters[table] ?? 0, row.id)
    const rows = draftRef.current[table]
    const idx = rows.findIndex((r) => r.id === row.id)
    const next = idx === -1 ? [...rows, row] : rows.map((r, i) => (i === idx ? row : r))
    updateDraft({ ...draftRef.current, [table]: next })
  }, [counters, updateDraft])

  const remove = useCallback((table: TableName, id: number): void => {
    const rows = draftRef.current[table]
    updateDraft({ ...draftRef.current, [table]: rows.filter((r) => r.id !== id) })
    updateInputs(Object.fromEntries(Object.entries(jsonInputsRef.current).filter(([, input]) => input.table !== table || input.id !== id)))
  }, [updateDraft, updateInputs])

  // валидация черновика на каждый рендер — дёшево, данные невелики
  const validation = useMemo(() => validateDatabase(draft, scenarios), [draft, scenarios])
  const hasFieldErrors = hasInvalidInput(jsonInputs, draft)

  const save = useCallback(async (): Promise<void> => {
    if (hasInvalidInput(jsonInputsRef.current, draftRef.current)) {
      setSaveStatus('Cannot save: invalid input. Fix field errors first.')
      return
    }
    const currentDraft = draftRef.current
    const currentValidation = validateDatabase(currentDraft, scenarios)
    if (!currentValidation.ok) {
      setSaveStatus(`Cannot save: ${currentValidation.errors.length} error(s). Fix them first.`)
      return
    }

    if (inFlight.current) return

    inFlight.current = true
    const savedRevision = revision.current
    setSaving(true)
    setConflict('')
    setSaveStatus('Generating & writing…')

    try {
      const files = generateDatabaseFiles(currentDraft, scenarios)
      const result: SaveResult = await saveDatabaseFiles(files, versions.current)
      // Пока шёл запрос, пользователь мог продолжить ввод. Следующая запись
      // всё равно должна опираться на только что сохранённую версию.
      if (result.ok && result.versions) versions.current = result.versions
      if (!result.ok && result.conflicts?.length) {
        setConflict(`Not saved. Changed on disk: ${result.conflicts.join(', ')}. Copy your edits before reloading.`)
      } else if (revision.current === savedRevision) {
        setSaveStatus(result.ok ? `Saved ${result.written?.length ?? 0} file(s) to database/` : `Failed: ${result.error}`)
      }
    } catch (error) {
      if (revision.current === savedRevision) {
        setSaveStatus(`Failed: ${error instanceof Error ? error.message : String(error)}`)
      }
    } finally {
      inFlight.current = false
      setSaving(false)
    }
  }, [scenarios])

  return {
    draft, validation, saving, saveStatus: conflict || saveStatus, hasSaveConflict: Boolean(conflict),
    hasFieldErrors, getJsonInput, setJsonInput, setTable, upsert, remove, nextId, save
  }
}
