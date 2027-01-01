import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { expect, it, vi } from 'vitest'
import App from '@/ui/App'
import { Scenarios } from '@/config/scenarios'
import { scenarioContext } from '@/core/scenario/ScenarioContext'
import HomePage from '@/ui/components/layout/HomePage'
// Transform the real editor before the timed interaction test; HomePage still
// controls when its instance is first mounted.
import '@/ui/editor/DataEditorModal'

it('keeps the editor draft and active table after closing and reopening', async () => {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true
  const container = document.createElement('div')
  document.body.append(container)
  const root = createRoot(container)
  const button = (text: string) => {
    const target = Array.from(container.querySelectorAll<HTMLButtonElement>('button'))
      .find(element => element.textContent?.trim() === text)
    expect(target, text).toBeDefined()
    return target!
  }
  try {
    act(() => root.render(<HomePage />))
    expect(container.querySelector('[role="dialog"]')).toBeNull()
    await act(async () => {
      button('Data Editor').click()
      await import('@/ui/editor/DataEditorModal')
    })
    const categories = Array.from(container.querySelectorAll<HTMLButtonElement>('.titan-tab'))
      .find(element => element.textContent?.startsWith('Categories'))!
    act(() => categories.click())
    act(() => container.querySelector<HTMLButtonElement>('.titan-editor-row')!.click())
    const name = Array.from(container.querySelectorAll('label'))
      .find(element => element.querySelector('.titan-field-label')?.textContent === 'Name')!
      .querySelector('input')!
    act(() => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(name, 'Unsaved category draft')
      name.dispatchEvent(new Event('input', { bubbles: true }))
    })
    expect(container.querySelector('.titan-editor-row')?.textContent).toContain('Unsaved category draft')
    act(() => button('Close').click())
    expect(container.querySelector('[role="dialog"]')).toBeNull()
    act(() => button('Data Editor').click())
    expect(container.querySelector('.titan-tab.active')?.textContent).toContain('Categories')
    expect(container.querySelector('.titan-editor-row')?.textContent).toContain('Unsaved category draft')
  } finally {
    act(() => root.unmount())
    container.remove()
  }
})

it.each(['conflict', 'success'])('retains the draft and a late %s through scenario navigation', async (outcome) => {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true
  const container = document.createElement('div')
  document.body.append(container)
  const root = createRoot(container)
  const button = (text: string) => Array.from(container.querySelectorAll('button'))
    .find(element => element.textContent?.trim() === text)!
  const selectActor = () => act(() => container.querySelector<HTMLButtonElement>('.titan-editor-row')!.click())
  const description = () => container.querySelector<HTMLTextAreaElement>('.titan-editor-form textarea')!
  const path = 'storage/database/actors.ts'
  let reply!: (result: Response) => void
  const pending = new Promise<Response>(resolve => { reply = resolve })
  const post = vi.fn<typeof fetch>().mockReturnValueOnce(pending)
  vi.stubGlobal('fetch', post)

  try {
    act(() => root.render(<App />))
    await act(async () => { button('Data Editor').click() })
    selectActor()
    act(() => {
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(description(), 'Pending draft')
      description().dispatchEvent(new Event('input', { bubbles: true }))
    })
    act(() => button('Save to generated').click())
    expect(button('Saving…').disabled).toBe(true)
    act(() => button('Close').click())
    act(() => scenarioContext.set(Scenarios[0]))
    expect(container.querySelector('[aria-label="Run Solar system"]')).toBeNull()
    expect(container.querySelector('[role="dialog"]')).toBeNull()
    await act(async () => {
      reply(outcome === 'conflict'
        ? Response.json({ ok: false, conflicts: ['actors.ts'] }, { status: 409 })
        : Response.json({ ok: true, written: [path], versions: { [path]: 'next-version' } }))
      await pending
    })
    act(() => scenarioContext.set(null))
    await act(async () => { button('Data Editor').click() })
    selectActor()
    expect(description().value).toBe('Pending draft')
    if (outcome === 'conflict') {
      expect(container.querySelector('.titan-hint[role="alert"]')?.textContent).toContain('actors.ts')
    } else {
      expect(container.textContent).toContain('Saved 1 file')
      post.mockResolvedValueOnce(Response.json({ ok: true, written: [path] }))
      await act(async () => { button('Save to generated').click() })
      const body = JSON.parse(String(post.mock.calls[1][1]?.body))
      expect(body.versions[path]).toBe('next-version')
    }
  } finally {
    act(() => root.unmount())
    scenarioContext.set(null)
    vi.unstubAllGlobals()
    container.remove()
  }
})

it('does not open a pending editor on return from a scenario', async () => {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true
  const container = document.createElement('div')
  document.body.append(container)
  const root = createRoot(container)
  const open = () => Array.from(container.querySelectorAll('button'))
    .find(button => button.textContent?.trim() === 'Data Editor')!
  try {
    act(() => root.render(<HomePage />))
    act(() => open().click())
    act(() => scenarioContext.set(Scenarios[0]))
    await act(async () => { await import('@/ui/editor/DataEditorModal') })
    expect(container.querySelector('[role="dialog"]')).toBeNull()
    await act(async () => scenarioContext.set(null))
    expect(container.querySelector('[role="dialog"]')).toBeNull()
    await act(async () => { open().click() })
    expect(container.querySelector('[role="dialog"]')).not.toBeNull()
  } finally {
    act(() => root.unmount())
    scenarioContext.set(null)
    container.remove()
  }
})
