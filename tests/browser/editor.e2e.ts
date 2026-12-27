import { expect, test } from '@playwright/test'
import type { GeneratedFile } from '@/core/framework/generation/generateDatabaseFiles'

test('development editor preserves table drafts and blocks saves until JSON is valid', async ({ page }) => {
  const saves: GeneratedFile[][] = []
  // The development server can write to storage/database. Keep all edits in this browser context.
  await page.route('**/*', route => {
    const request = route.request()
    if (request.method() === 'GET') return route.continue()
    if (request.method() !== 'POST' || new URL(request.url()).pathname !== '/__db/save') return route.abort()

    const { files } = request.postDataJSON() as { files: GeneratedFile[] }
    saves.push(files)
    return route.fulfill({ json: { ok: true, written: files.map(file => file.path) } })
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
  expect(saves[0].find(file => file.path === 'storage/database/actors.ts')?.content).toContain(draft)
})
