import { expect, test } from '@playwright/test'
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import type { GeneratedFile } from '@/core/framework/generation/generateDatabaseFiles'

test('development editor preserves table drafts and blocks saves until JSON is valid', async ({ page }) => {
  const saves: { files: GeneratedFile[]; versions: Record<string, string> }[] = []
  // The development server can write to storage/database. Keep all edits in this browser context.
  await page.route('**/*', route => {
    const request = route.request()
    if (request.method() === 'GET') return route.continue()
    if (request.method() !== 'POST' || new URL(request.url()).pathname !== '/__db/save') return route.abort()

    const save = request.postDataJSON() as typeof saves[number]
    saves.push(save)
    const written = save.files.map(file => file.path)
    const versions = Object.fromEntries(save.files.map(file => [
      file.path, createHash('sha256').update(file.content).digest('hex')
    ]))
    return route.fulfill({ json: { ok: true, written, versions } })
  })

  await page.goto('/')
  await page.getByRole('button', { name: 'Data Editor', exact: true }).click()
  const first = page.locator('.titan-editor-row').first()
  const text = page.locator('.titan-editor-form textarea')
  const save = page.getByRole('button', { name: 'Save to generated' })
  const draft = 'Browser test draft'
  await first.click()
  await text.fill(draft)

  const rendering = page.getByRole('button', { name: /^Rendering/i })
  await rendering.click()
  await expect(page.locator('.titan-editor-row[aria-pressed=true]')).toHaveCount(0)
  await first.click()
  const original = await text.inputValue()
  await text.fill('{"seed":')
  await expect(save).toBeDisabled()

  await page.getByRole('button', { name: /^Actors/i }).click()
  await expect(text).toHaveValue(draft)
  await expect(save).toBeDisabled()
  await rendering.click()
  await expect(text).toHaveValue('{"seed":')
  expect(saves).toHaveLength(0)

  await text.fill(original)
  await expect(save).toBeEnabled()
  await save.click()
  await expect(page.getByText(/^Saved \d+ file/)).toBeVisible()
  expect(saves).toHaveLength(1)
  expect(saves[0].files.find(file => file.path === 'storage/database/actors.ts')?.content).toContain(draft)
  expect(saves[0].files).toHaveLength(10)
  for (const file of saves[0].files) {
    expect(saves[0].versions?.[file.path], file.path).toBe(createHash('sha256').update(readFileSync(file.path)).digest('hex'))
  }
})

test('a save conflict names changed files and leaves the draft available to copy', async ({ page }) => {
  await page.route('**/*', route => {
    const request = route.request()
    if (request.method() === 'GET') return route.continue()
    if (request.method() !== 'POST' || new URL(request.url()).pathname !== '/__db/save') return route.abort()
    return route.fulfill({
      status: 409,
      json: { ok: false, error: 'Database changed on disk', conflicts: ['actors.ts', 'index.ts'] }
    })
  })
  await page.goto('/')
  await page.getByRole('button', { name: 'Data Editor', exact: true }).click()
  await page.locator('.titan-editor-row').first().click()
  const text = page.locator('.titan-editor-form textarea')
  await text.fill('Unsaved text')
  await page.getByRole('button', { name: 'Save to generated' }).click()
  const warning = page.getByRole('alert')
  await expect(warning).toContainText('actors.ts')
  await expect(warning).toContainText('index.ts')
  await expect(warning).toContainText(/copy.*reload/i)
  await expect(text).toHaveValue('Unsaved text')
  await expect(text).toBeEditable()
})

test('an unsuccessful scenario launch preserves unfinished JSON in the editor', async ({ page }) => {
  await page.route('**/src/ui/runtime/simulationRuntime.tsx*', route =>
    route.fulfill({ status: 503, headers: { 'Cache-Control': 'no-store' }, body: 'Temporary outage' }))
  await page.route('**/__db/save', route => route.abort())
  await page.goto('/')
  const open = page.getByRole('button', { name: 'Data Editor', exact: true })
  const first = page.locator('.titan-editor-row').first()
  const text = page.locator('.titan-editor-form textarea')
  await open.click()
  await page.getByRole('button', { name: /^Rendering/i }).click()
  await first.click()
  await text.fill('{"seed":')
  await page.getByRole('button', { name: 'Close', exact: true }).click()
  await page.getByRole('button', { name: 'Run Luhman 16 system' }).click()
  await expect(page.getByText('Scenario failed to load: Luhman 16 system')).toBeVisible()
  await open.click()
  await expect(page.locator('.titan-tab.active')).toContainText('Rendering')
  await first.click()
  await expect(text).toHaveValue('{"seed":')
  await expect(page.getByRole('button', { name: 'Save to generated' })).toBeDisabled()
})

test('editor import failure leaves the menu usable and retries in the same page', async ({ page }) => {
  const errors: string[] = []
  let documents = 0
  let requests = 0
  page.on('pageerror', error => errors.push(error.message))
  page.on('request', request => { if (request.resourceType() === 'document') documents++ })
  await page.route('**/src/ui/editor/DataEditorModal.tsx*', route => {
    if (++requests > 1) return route.continue()
    return route.fulfill({ status: 503, headers: { 'Cache-Control': 'no-store' }, body: 'Temporary outage' })
  })
  await page.goto('/')
  const open = page.getByRole('button', { name: 'Data Editor', exact: true })
  const run = page.getByRole('button', { name: 'Run Luhman 16 system' })
  const warning = page.getByRole('alert')
  await expect(run).toBeVisible()
  expect(requests).toBe(0)
  await open.click()
  await expect(warning).toContainText(/editor.*try again/i)
  await expect(run).toBeEnabled()
  await expect(open).toBeEnabled()
  await open.click()
  await expect(page.getByRole('dialog', { name: 'Data Editor' })).toBeVisible()
  await expect(warning).toHaveCount(0)
  await page.getByRole('button', { name: 'Close', exact: true }).click()
  await expect(run).toBeVisible()
  expect(requests).toBe(2)
  expect(documents).toBe(1)
  expect(errors).toEqual([])
})

test('editor keeps JSON actions and select arrows visible in narrow forms', async ({ page }) => {
  await page.goto('/')
  await page.getByRole('button', { name: 'Data Editor', exact: true }).click()
  await page.getByRole('button', { name: /^Rendering/i }).click()
  await page.locator('.titan-editor-row').first().click()
  const actions = page.locator('.json-field-actions')
  const content = page.locator('.titan-modal.open .titan-modal-content')
  for (const width of [768, 701, 390, 320]) {
    await page.setViewportSize({ width, height: 660 })
    await actions.scrollIntoViewIfNeeded()
    expect(await content.evaluate(el => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1)
    for (const name of ['Template', 'Clone from']) {
      const field = actions.getByRole('combobox', { name, exact: true })
      await field.focus()
      await expect(field).toBeInViewport({ ratio: 1 })
      expect(await field.evaluate(el => getComputedStyle(el).backgroundImage)).not.toBe('none')
    }
  }
})
