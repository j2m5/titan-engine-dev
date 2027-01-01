import { expect } from '@playwright/test'
import { test, runProbe } from './probe'

test('Milky Way volume, occultation, stable point stars and renderer reuse', async ({ probePage }, testInfo) => {
  await runProbe(probePage, testInfo, '/tests/galaxy/galaxy.gpu.ts', 'checkGalaxy')
})

test('Milky Way opens paused in the scenario catalog', async ({ page }) => {
  await page.goto('/')
  await page.getByRole('button', { name: 'Run Milky Way' }).click()
  await expect(page.getByRole('button', { name: 'Play tour' })).toBeVisible({ timeout: 45_000 })
})
