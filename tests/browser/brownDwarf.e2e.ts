import { test, expect } from '@playwright/test'

test('brown dwarf scenarios show the spectral type and temperature in the object panel', async ({ page }) => {
  const errors: string[] = []
  page.on('pageerror', error => errors.push(error.message))
  await page.goto('/')

  for (const [name, star, type, temperature] of [
    ['Gliese 758', 'Gliese 758 A', 'T7', '597 K'],
    ['WD 0806−661', 'WD 0806−661', 'Y', '357 K']
  ]) {
    await page.getByRole('button', { name: 'Run ' + name }).click()
    const dwarf = page.getByText(name + ' B', { exact: true }).locator('..')
    await expect(dwarf.getByRole('button', { name: 'Stop following' })).toBeVisible({ timeout: 45_000 })
    await expect(page.getByText(star, { exact: true }).locator('..').getByRole('button', { name: 'Fly to' })).toBeVisible()
    await dwarf.getByRole('button', { name: 'Info', exact: true }).click()
    await expect(page.getByText('Distance to star', { exact: true })).toBeVisible()
    await expect(page.getByText('Spectral type', { exact: true })).toBeVisible()
    await expect(page.getByText(type, { exact: true })).toBeVisible()
    await expect(page.getByText(temperature, { exact: true })).toBeVisible()
    await page.getByRole('button', { name: 'Back to scenarios' }).click()
  }

  expect(errors).toEqual([])
})
