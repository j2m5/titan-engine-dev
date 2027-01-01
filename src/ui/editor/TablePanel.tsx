import { useMemo, useState } from 'react'
import TitanListItem from '@titanui/components/TitanListItem'
import TitanLabel from '@titanui/components/TitanLabel'
import TitanSimpleList from '@titanui/components/TitanSimpleList'
import TitanButton from '@titanui/components/TitanButton'
import TitanFlex from '@titanui/components/TitanFlex'
import GenericForm from '@/ui/editor/forms/GenericForm'
import type { TableSpec, TableRow, ListLabelContext } from '@/ui/editor/forms/fieldSpec'
import { UseEditorDraft } from '@/ui/editor/useEditorDraft'
import { shortenResourcePath } from '@/ui/editor/forms/shortenResourcePath'

function indexById<T extends { id: number }>(rows: readonly T[]): ReadonlyMap<number, T> {
  const index = new Map<number, T>()
  for (const row of rows) {
    const { id } = row
    // Как и у find по строгому равенству, в невалидном черновике побеждает первая запись, NaN не совпадает.
    if (!Number.isNaN(id) && !index.has(id)) index.set(id, row)
  }
  return index
}

export function TablePanel({ spec, editor }: { spec: TableSpec; editor: UseEditorDraft }) {
  const { draft, upsert, remove, nextId } = editor
  const [selection, setSelection] = useState<Partial<Record<TableSpec['table'], number | null>>>({})
  const selectedId = selection[spec.table] ?? null
  const setSelectedId = (id: number | null): void => {
    setSelection(previous => ({ ...previous, [spec.table]: id }))
  }

  const rows = draft[spec.table]
  const actorsById = useMemo(() => indexById(draft.actors), [draft.actors])
  const resourcesById = useMemo(() => indexById(draft.resources), [draft.resources])

  const ctx: ListLabelContext = {
    actorName: (actorId) => {
      if (actorId == null) return '∅'
      const actor = actorsById.get(actorId)
      return actor ? actor.name : `?${actorId}`
    },
    resourcePath: (resourceId) => {
      if (resourceId == null) return '∅'
      const res = resourcesById.get(resourceId)
      return res ? shortenResourcePath(res.path) : `?${resourceId}`
    }
  }

  const selected = selectedId === null ? null : (rows.find((r) => r.id === selectedId) ?? null)

  const handleCreate = (): void => {
    if (spec.canCreate === false) return
    const id = nextId(spec.table)
    // У новой строки могут быть ещё не заполнены обязательные FK.
    // Перед записью черновик целиком проходит validateDatabase.
    upsert(spec.table, { ...spec.defaults(), id } as TableRow)
    setSelectedId(id)
  }

  const handleDelete = (): void => {
    if (selectedId === null || spec.canDelete === false) return
    remove(spec.table, selectedId)
    setSelectedId(null)
  }

  return (
    <div className="titan-editor-body">
      <div className="titan-editor-list">
        <TitanFlex justify="between" align="center" style={{ marginBottom: '10px' }}>
          <TitanLabel>{spec.title}</TitanLabel>
          {spec.canCreate !== false && <TitanButton onClick={handleCreate}>+ New</TitanButton>}
        </TitanFlex>
        <TitanSimpleList style={{ maxHeight: '420px' }}>
          {rows.map((r) => (
            <TitanListItem
              key={r.id}
              as="button"
              className="titan-editor-row"
              pressed={r.id === selectedId}
              onClick={() => setSelectedId(r.id)}
            >
              {spec.listLabel(r, ctx)}
            </TitanListItem>
          ))}
        </TitanSimpleList>
      </div>

      <div className="titan-editor-form">
        <GenericForm
          key={spec.table}
          spec={spec}
          row={selected}
          draft={draft}
          actorsById={actorsById}
          getJsonInput={(field) => selectedId === null ? undefined : editor.getJsonInput(spec.table, selectedId, field)}
          onJsonInputChange={(field, state) => {
            if (selectedId !== null) editor.setJsonInput(spec.table, selectedId, field, state)
          }}
          onChange={(updated) => upsert(spec.table, updated)}
          onDelete={handleDelete}
        />
      </div>
    </div>
  )
}
