import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { TablePanel } from '@/ui/editor/TablePanel'
import DataEditorModal from '@/ui/editor/DataEditorModal'
import { useEditorDraft, type UseEditorDraft } from '@/ui/editor/useEditorDraft'
import type { TableSpec } from '@/ui/editor/forms/fieldSpec'
import { actorResourceSpec } from '@/ui/editor/forms/resourceSpecs'
import { renderingObjectsSpec } from '@/ui/editor/forms/namedSpecs'
import TitanListItem from '@titanui/components/TitanListItem'

let container: HTMLDivElement
let root: Root
let editor: UseEditorDraft

const database = new Map<string, unknown[]>([
  ['actors', [{ id: 7, name: 'Only actor', categoryId: 1, parentId: null, description: '', color: '#ffffff' }]],
  ['categories', [{ id: 1, alias: 'star', name: 'First' }, { id: 2, alias: 'planet', name: 'Second' }]]
])
const spec: TableSpec = {
  table: 'categories', title: 'Categories', defaults: () => ({ name: 'New', actorId: null }),
  listLabel: (row) => String(row.name),
  fields: [
    { key: 'name', label: 'Name', kind: 'text' },
    { key: 'actorId', label: 'Actor', kind: 'select-fk', references: 'actors' },
    { key: 'optionalActorId', label: 'Optional actor', kind: 'select-fk', references: 'actors', nullable: true }
  ]
}

function Editor() {
  editor = useEditorDraft(database, [])
  return <TablePanel spec={spec} editor={editor} />
}

beforeEach(() => {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true
  container = document.createElement('div')
  document.body.appendChild(container)
  root = createRoot(container)
  act(() => root.render(<Editor />))
})

afterEach(() => {
  act(() => root.unmount())
  container.remove()
})

function selectOption(select: HTMLSelectElement, value: string): void {
  act(() => {
    select.value = value
    select.dispatchEvent(new Event('change', { bubbles: true }))
  })
}

it('не переносит выбор на запись с тем же id из другой таблицы', () => {
  act(() => root.render(<DataEditorModal visible onClose={() => {}} />))
  const first = () => container.querySelector<HTMLButtonElement>('.titan-editor-row')!
  const tab = (title: string) => Array.from(container.querySelectorAll<HTMLButtonElement>('.titan-tab'))
    .find(button => button.textContent?.startsWith(title))!

  act(() => first().click())
  expect(first().getAttribute('aria-pressed')).toBe('true')
  expect(first().matches('button.titan-list-item[type=button]')).toBe(true)
  expect(first().style.background).toBe('')
  act(() => tab('Orbits').click())
  expect(first().textContent).toContain('#1 ')
  expect(container.querySelector('.titan-editor-row[aria-pressed=true]')).toBeNull()
  expect(container.querySelector('.titan-editor-form input')).toBeNull()
  const second = () => container.querySelectorAll<HTMLButtonElement>('.titan-editor-row')[1]
  act(() => second().click())
  expect(second().getAttribute('aria-pressed')).toBe('true')
  act(() => tab('Actors').click())
  expect(first().getAttribute('aria-pressed')).toBe('true')
  act(() => tab('Orbits').click())
  expect(second().getAttribute('aria-pressed')).toBe('true')
})

it('резервирует id после замены таблицы и ручной вставки, включая правки до рендера', () => {
  const original = editor.draft.categories[0]
  act(() => {
    editor.setTable('categories', [{ ...original, id: 3 }])
    expect(editor.nextId('categories')).toBe(4)
    editor.upsert('categories', { ...original, id: 5 })
    expect(editor.nextId('categories')).toBe(6)
    editor.remove('categories', 5)
    editor.setTable('categories', [])
    expect(editor.nextId('categories')).toBe(7)
    expect(editor.nextId('actors')).toBe(8)
  })
})

it('получает подписи связей без обхода обеих таблиц для каждой строки и обновляет их после правки', () => {
  let actorReads = 0
  let resourceReads = 0
  const actors = [{ ...editor.draft.actors[0], get id() { actorReads++; return 7 } }]
  const resources = [{
    get id() { resourceReads++; return 8 },
    path: 'maps/moon/rock.jpg', resourceType: 'diffuse' as const, lifecycle: 'resident' as const
  }]
  const actorResource = Array.from({ length: 32 }, (_, id) => ({ id, actorId: 7, resourceId: 8 }))
  const draft = { ...editor.draft, actors, resources, actorResource }
  const label = () => container.querySelector('.titan-editor-row')!.textContent
  act(() => root.render(<TablePanel spec={actorResourceSpec} editor={{ ...editor, draft }} />))
  expect(label()).toBe('Only actor → …/moon/rock.jpg')
  expect({ actorReads, resourceReads }).toEqual({ actorReads: 1, resourceReads: 1 })

  const renamed = {
    ...draft, actors: [{ ...actors[0], name: 'New name' }], resources: [{ ...resources[0], path: 'new.jpg' }]
  }
  act(() => root.render(<TablePanel spec={actorResourceSpec} editor={{ ...editor, draft: renamed }} />))
  expect(label()).toBe('New name → new.jpg')
  const removed = { ...draft, actors: [], resources: [] }
  act(() => root.render(<TablePanel spec={actorResourceSpec} editor={{ ...editor, draft: removed }} />))
  expect(label()).toBe('?7 → ?8')
})

it('при выборе строки Rendering не ищет заново актора для каждого варианта клонирования', () => {
  let reads = 0
  const actors = [{ ...editor.draft.actors[0], get id() { reads++; return 7 } }]
  const renderingObjects = Array.from({ length: 32 }, (_, id) => ({ id, actorId: 7, data: {} }))
  const draft = { ...editor.draft, actors, renderingObjects }
  act(() => root.render(<TablePanel spec={renderingObjectsSpec} editor={{ ...editor, draft }} />))
  reads = 0
  act(() => container.querySelector<HTMLButtonElement>('.titan-editor-row')!.click())
  expect(container.querySelector('.json-field-actions option[value="1"]')?.textContent).toBe('#1 → Only actor')
  expect(reads).toBeLessThan(actors.length + 2)
})

it.each([null, undefined])('shows an empty required FK instead of the only actor for %s, then updates the draft', (actorId) => {
  act(() => editor.upsert('categories', { ...editor.draft.categories[0], actorId } as never))
  act(() => container.querySelector<HTMLElement>('.titan-list-item')!.click())
  const select = container.querySelector('select')!
  expect(select.value).toBe('')
  expect(select.selectedOptions[0].value).toBe('')
  expect(select.selectedOptions[0].textContent?.trim()).toBeTruthy()
  expect(select.closest('label')!.classList.contains('invalid')).toBe(true)

  selectOption(select, '7')
  expect((editor.draft.categories[0] as unknown as Record<string, unknown>).actorId).toBe(7)
  expect(select.value).toBe('7')
  expect(select.closest('label')!.classList.contains('invalid')).toBe(false)
})

it('keeps nullable FK empty and allows clearing a selected actor back to null', () => {
  act(() => container.querySelector<HTMLElement>('.titan-list-item')!.click())
  const select = container.querySelectorAll('select')[1]
  expect(select.value).toBe('')
  expect(select.selectedOptions[0].textContent).toContain('none')
  expect(select.closest('label')!.classList.contains('invalid')).toBe(false)
  selectOption(select, '7')
  selectOption(select, '')
  expect((editor.draft.categories[0] as unknown as Record<string, unknown>).optionalActorId).toBeNull()
})

it('показывает ID удалённой записи, позволяет очистить ссылку и подхватывает восстановление', () => {
  const original = editor.draft.actors[0]
  act(() => container.querySelector<HTMLButtonElement>('.titan-editor-row')!.click())
  const [required, optional] = container.querySelectorAll('select')
  selectOption(required, '7')
  selectOption(optional, '7')
  act(() => editor.remove('actors', original.id))

  for (const select of [required, optional]) {
    expect(select.value).toBe('7')
    expect(select.selectedOptions[0].textContent).toContain('7')
    expect(select.closest('label')!.classList.contains('invalid')).toBe(true)
  }
  selectOption(optional, '')
  expect(editor.draft.categories[0]).toMatchObject({ actorId: 7, optionalActorId: null })
  expect(optional.closest('label')!.classList.contains('invalid')).toBe(false)

  act(() => editor.upsert('actors', original))
  expect(required.selectedOptions[0].textContent).toContain('Only actor')
  expect(required.closest('label')!.classList.contains('invalid')).toBe(false)
  expect(optional.value).toBe('')
})

it('provides tab-focusable native row buttons and selects records with Enter and Space', () => {
  const rows = Array.from(container.querySelectorAll<HTMLElement>('.titan-list-item'))
  for (const row of rows) {
    expect(row.tagName).toBe('BUTTON')
    expect((row as HTMLButtonElement).type).toBe('button')
    expect(row.tabIndex).toBe(0)
  }
  // jsdom does not perform Tab navigation or keyboard button activation defaults.
  // Focus the next tab stop, dispatch keys, and emulate only the native click default.
  for (const [index, key] of ['Enter', ' '].entries()) {
    const row = rows[index]
    act(() => {
      container.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab', bubbles: true }))
      row.focus()
    })
    expect(document.activeElement).toBe(row)
    expect(row.getAttribute('aria-pressed')).toBe('false')
    act(() => {
      const allowed = row.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }))
      if (key === 'Enter' && allowed) row.click()
      const released = row.dispatchEvent(new KeyboardEvent('keyup', { key, bubbles: true, cancelable: true }))
      if (key === ' ' && allowed && released) row.click()
    })
    expect(container.querySelector('input')!.value).toBe(index === 0 ? 'First' : 'Second')
    expect(row.getAttribute('aria-pressed')).toBe('true')
    expect(rows[1 - index].getAttribute('aria-pressed')).toBe('false')
  }
})

it('preserves shared list items containing nested controls as non-button containers', () => {
  act(() => root.render(<TitanListItem><button type="button">Nested action</button></TitanListItem>))
  const item = container.querySelector('.titan-list-item')!
  expect(item.tagName).toBe('DIV')
  expect(item.querySelector('button')!.textContent).toBe('Nested action')
  expect(container.querySelector('button button')).toBeNull()
})
