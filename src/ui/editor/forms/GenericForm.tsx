import { FC } from 'react'
import TitanHint from '@titanui/components/TitanHint'
import TitanInput from '@titanui/components/TitanInput'
import TitanTextarea from '@titanui/components/TitanTextarea'
import TitanSelect from '@titanui/components/TitanSelect'
import TitanButton from '@titanui/components/TitanButton'
import TitanFlex from '@titanui/components/TitanFlex'
import { TitanSelectOption } from '@titanui/types'
import { DatabaseSnapshot } from '@/core/framework/validation/validateDatabase'
import type { IActor } from '@/core/models/types'
import type { FieldSpec, FkFieldSpec, ListRow, TableRow, TableSpec } from '@/ui/editor/forms/fieldSpec'
import JsonField, { JsonInputState } from '@/ui/editor/forms/JsonField'
import { shortenResourcePath } from '@/ui/editor/forms/shortenResourcePath'
import NebulaDataField from '@/ui/editor/forms/nebula/NebulaDataField'

export interface GenericFormProps {
  spec: TableSpec
  /** редактируемая запись (или null — пустая форма) */
  row: TableRow | null
  /** весь черновик — для построения FK-селектов */
  draft: DatabaseSnapshot
  actorsById: ReadonlyMap<number, IActor>
  onChange(row: TableRow): void
  onDelete(): void
  getJsonInput?(field: string): JsonInputState | undefined
  onJsonInputChange?(field: string, state: JsonInputState): void
}

const GenericForm: FC<GenericFormProps> = ({
  spec, row, draft, actorsById, onChange, onDelete, getJsonInput, onJsonInputChange
}) => {
  if (!row) {
    return <TitanHint>
      {spec.canCreate === false ? 'Select a record.' : 'Select a record or create a new one.'}
    </TitanHint>
  }

  const update = (key: string, value: unknown): void => {
    onChange({ ...row, [key]: value })
  }

  const fkOptions = (field: FkFieldSpec, current: unknown) => {
    const rows: readonly ListRow[] = draft[field.references]
    const options: TitanSelectOption[] = []
    let found = false
    for (const entry of rows) {
      const { id, actorId } = entry
      if (field.excludeSelf && id === row.id) continue
      if (id === current) found = true
      let suffix = entry.name ? ` ${entry.name}` : ''
      if (field.optionLabel === 'resourcePath') {
        suffix = ` ${shortenResourcePath(String(entry.path ?? ''))}`
      } else if (field.optionLabel !== 'name' && actorId != null) {
        const actor = actorsById.get(actorId)
        if (actor) suffix = ` → ${actor.name}`
      }
      options.push({ value: String(id), label: `#${id}${suffix}` })
    }

    // Удалённая ссылка должна отличаться от пустого поля, а строковый "4" — от числового ID 4.
    if (current == null) return { options, value: '', invalid: !field.nullable }
    const value = typeof current === 'number' ? String(current) : `?${String(current)}`
    if (!found) options.unshift({ value, label: `?${String(current)}` })
    return { options, value, invalid: !found }
  }

  const renderField = (field: FieldSpec) => {
    const value: unknown = Reflect.get(row, field.key)
    const fullStyle = field.full ? { gridColumn: '1 / -1' as const } : {}

    switch (field.kind) {
      case 'number':
        return (
          <TitanInput
            key={field.key}
            label={field.label}
            type="number"
            value={value === undefined || value === null ? '' : (value as number)}
            disabled={field.readonly}
            step={field.step}
            min={field.min}
            max={field.max}
            onChange={(v) => update(field.key, v === '' ? null : Number(v))}
            style={fullStyle}
          />
        )

      case 'text':
        return (
          <TitanInput
            key={field.key}
            label={field.label}
            value={(value as string) ?? ''}
            placeholder={field.placeholder}
            disabled={field.readonly}
            onChange={(v) => update(field.key, v)}
            style={fullStyle}
          />
        )

      case 'color':
        return (
          <TitanInput
            key={field.key}
            label={field.label}
            type="color"
            value={(value as string) || '#ffffff'}
            disabled={field.readonly}
            onChange={(v) => update(field.key, v)}
            style={fullStyle}
          />
        )

      case 'textarea':
        return (
          <TitanTextarea
            key={field.key}
            label={field.label}
            value={(value as string) ?? ''}
            placeholder={field.placeholder}
            disabled={field.readonly}
            onChange={(v) => update(field.key, v)}
            style={fullStyle}
          />
        )

      case 'select-fk': {
        return (
          <TitanSelect
            key={field.key}
            label={field.label}
            {...fkOptions(field, value)}
            placeholder={field.nullable ? '— none —' : '— select —'}
            onChange={(v) => update(field.key, v === '' ? null : Number(v))}
            style={fullStyle}
          />
        )
      }

      case 'select-enum': {
        // Empty strings can be real enum values (NoColorSpace); keep omission separate.
        let placeholderValue = ''
        while (field.options.some((option) => option.value === placeholderValue)) placeholderValue += '_'
        return (
          <TitanSelect
            key={field.key}
            label={field.label}
            value={value === null || value === undefined ? placeholderValue : String(value)}
            placeholder={field.nullable || field.optional ? '— none —' : undefined}
            placeholderValue={placeholderValue}
            options={field.options}
            onChange={(v) => {
              if (v === placeholderValue) return update(field.key, field.optional ? undefined : null)
              // enum-значение может быть числом (direction 1/-1) или строкой (resourceType)
              const num = Number(v)
              update(field.key, Number.isNaN(num) || v.trim() === '' ? v : num)
            }}
            style={fullStyle}
          />
        )
      }

      case 'json': {
        const cloneOptions = field.cloneFrom ? draft[spec.table]
          .filter((r) => r.id !== row.id)
          .map((r) => {
            const actor = 'actorId' in r ? actorsById.get(r.actorId) : null
            const suffix = actor ? ` → ${actor.name}` : ''
            return { value: String(r.id), label: `#${r.id}${suffix}`, data: Reflect.get(r, field.key) }
          }) : undefined

        const actor = 'actorId' in row ? actorsById.get(row.actorId) : undefined
        const isNebula = spec.table === 'renderingObjects' && field.key === 'data' &&
          draft.categories.find((entry) => entry.id === actor?.categoryId)?.alias === 'nebula'
        const DataField = isNebula ? NebulaDataField : JsonField
        return (
          <DataField
            key={`${row.id}:${field.key}`}
            label={field.label}
            value={value}
            rows={field.rows}
            inputState={getJsonInput?.(field.key)}
            onInputChange={onJsonInputChange ? (state) => onJsonInputChange(field.key, state) : undefined}
            cloneOptions={cloneOptions}
            templates={field.templates}
            onChange={(v) => {
              if (!isNebula && spec.table === 'renderingObjects' && field.key === 'data') {
                onJsonInputChange?.(`${field.key}:nebula`, { text: '{}', error: null, category: 'nebula' })
              }
              update(field.key, v)
            }}
            {...(isNebula ? {
              controlsInputState: getJsonInput?.(`${field.key}:nebula`),
              onControlsInputChange: onJsonInputChange ? (state: JsonInputState) => onJsonInputChange(`${field.key}:nebula`, { ...state, category: 'nebula' }) : undefined
            } : {})}
          />
        )
      }
    }
  }

  return (
    <div>
      <div className="titan-form-grid">{spec.fields.map(renderField)}</div>

      {spec.canDelete !== false && <>
        <div style={{ height: '14px' }} />
        <TitanFlex justify="end">
          <TitanButton onClick={onDelete}>Delete</TitanButton>
        </TitanFlex>
      </>}
    </div>
  )
}

export default GenericForm
