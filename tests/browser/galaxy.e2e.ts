import { expect } from '@playwright/test'
import sharp from 'sharp'
import { test, runProbe } from './probe'

test('Milky Way volume, occultation, stable point stars and renderer reuse', async ({ probePage }, testInfo) => {
  await runProbe(probePage, testInfo, '/tests/galaxy/galaxy.gpu.ts', 'checkGalaxy')
})

test('Milky Way opens paused and supports seeking, free flight, capture and re-entry', { tag: '@slow-gpu' }, async ({ page }) => {
  test.setTimeout(600_000)
  const errors: string[] = []
  page.on('pageerror', error => errors.push(error.message))
  const button = (name: string) => page.getByRole('button', { name, exact: true })
  const position = page.getByRole('slider', { name: 'Tour position' })
  await page.setViewportSize({ width: 800, height: 450 })
  await page.goto('/')
  await button('Run Milky Way').click()
  await expect(button('Play tour')).toBeVisible({ timeout: 60_000 })
  await expect(button('Object list')).toHaveCount(0)
  await expect(position).toHaveValue('0')
  await expect(button('Spiral')).toHaveAttribute('aria-current', 'true')
  const initialTrack = await position.boundingBox()
  await button('Play tour').click()
  await expect(button('Pause tour')).toBeVisible()
  await expect(position).not.toHaveValue('0')
  const track = await position.boundingBox()
  expect(track).toEqual(initialTrack)
  expect(track!.height).toBeGreaterThanOrEqual(32)
  await page.mouse.move(track!.x + track!.width / 2, track!.y + 3)
  await page.mouse.down()
  await expect(button('Play tour')).toBeVisible()
  await page.mouse.up()
  await expect(position).not.toBeFocused()
  expect(Number(await position.inputValue())).toBeCloseTo(45, 0)
  await button('Play tour').click()
  await button('Pause tour').click()
  await button('Edge-on').click()
  await expect(position).toHaveValue('20')
  await page.keyboard.press('Space')
  await expect(button('Pause tour')).toBeVisible()
  await page.keyboard.press('Space')
  await expect(button('Play tour')).toBeVisible()
  // Space must still activate a preset reached from the keyboard.
  await button('Edge-on').focus()
  await page.keyboard.press('Tab')
  await expect(button('Descent')).toBeFocused()
  await page.keyboard.press('Space')
  await expect(position).toHaveValue('33')
  await page.keyboard.press('5')
  await expect(position).toHaveValue('50')
  await page.keyboard.down('w')
  await expect(button('Return to tour')).toBeVisible()
  await page.keyboard.up('w')
  await button('Return to tour').click()
  await expect(position).toHaveValue('50')
  await page.mouse.move(400, 180)
  await page.mouse.down()
  await page.mouse.move(480, 190)
  await page.mouse.up()
  await expect(button('Return to tour')).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(button('Return to tour')).toHaveCount(0)
  await button('Hide interface').click()
  await expect(button('Play tour')).toBeHidden()
  await page.keyboard.press('h')
  await button('Settings').click()
  await page.getByLabel('Render quality').selectOption('high')
  await page.keyboard.press('1')
  await button('Close').click()
  await expect(position).toHaveValue('50')
  await button('Help').click()
  await expect(page.getByRole('dialog')).toContainText('Free flight')
  await page.keyboard.press('Escape')

  // SwiftShader may finish the synchronous part of 4K capture after the normal action timeout.
  const [file] = await Promise.all([
    page.waitForEvent('download', { timeout: 300_000 }),
    button('Save 4K screenshot').click({ timeout: 300_000 })
  ])
  const image = sharp(await file.path())
  expect(await image.metadata()).toMatchObject({ format: 'png', width: 3840, height: 2160 })
  expect((await image.stats()).channels[0].stdev).toBeGreaterThan(5)
  await expect(position).toHaveValue('50')
  await expect(page.locator('#canvas')).toHaveAttribute('width', '800')

  await button('Descent').click()
  for (const width of [680, 620, 390, 320]) {
    await page.setViewportSize({ width, height: 480 })
    await expect(button('Back to scenarios')).toBeInViewport({ ratio: 1 })
    await expect(button('Cluster')).toBeInViewport({ ratio: 1 })
    await expect(position).toBeInViewport({ ratio: 1 })
    await expect(button('Descent')).toHaveText(width > 620 ? 'DESCENT' : '4', { useInnerText: true })
    const readout = page.locator('.galaxy-readout .titan-label')
    expect(await readout.evaluateAll(labels => labels.every(label =>
      label.clientHeight < 1.7 * parseFloat(getComputedStyle(label).fontSize)))).toBe(true)
  }
  await button('Cluster').click()
  await expect(position).toHaveValue('85')
  await button('Back to scenarios').click()
  await button('Run Milky Way').click()
  await expect(position).toHaveValue('0', { timeout: 60_000 })
  await expect(page.locator('#canvas')).toHaveCount(1)
  await button('Back to scenarios').click()
  expect(errors).toEqual([])
})

test('Milky Way recovers its view and releases only current WebGL handles', async ({ page }) => {
  const warnings: string[] = []
  page.on('console', message => {
    if (/WebGL: (INVALID_|OUT_OF_MEMORY)/.test(message.text())) warnings.push(message.text())
  })
  await page.setViewportSize({ width: 480, height: 320 })
  await page.goto('/')
  await page.getByRole('button', { name: 'Run Milky Way' }).click()
  await page.getByRole('button', { name: 'Sun', exact: true }).click({ timeout: 60_000 })
  const canvas = page.locator('#canvas')
  const before = await canvas.screenshot()
  await canvas.evaluate(async (element: HTMLCanvasElement) => {
    const gl = element.getContext('webgl2')!
    const extension = gl.getExtension('WEBGL_lose_context')!
    await new Promise<void>(resolve => {
      element.addEventListener('webglcontextrestored', () => resolve(), { once: true })
      element.addEventListener('webglcontextlost', () => setTimeout(() => extension.restoreContext(), 0), { once: true })
      extension.loseContext()
    })
  })
  await expect(page.getByRole('slider', { name: 'Tour position' })).toHaveValue('50')
  await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))))
  expect((await canvas.screenshot()).equals(before)).toBe(true)
  await page.getByRole('button', { name: 'Back to scenarios' }).click()
  expect(await canvas.evaluate((el: HTMLCanvasElement) => el.getContext('webgl2')!.getError())).toBe(0)
  expect(warnings).toEqual([])
})

test.describe('mobile scene layout', () => {
  test.use({ isMobile: true, hasTouch: true, viewport: { width: 640, height: 320 } })

  test('Milky Way keeps the device width when rotating back to portrait', async ({ page }) => {
    const button = (name: string) => page.getByRole('button', { name, exact: true })
    await page.goto('/')
    await button('Run Milky Way').tap()
    await expect(button('Play tour')).toBeVisible({ timeout: 60_000 })
    await expect(page.locator('.simulation-ui .titan-topbar')).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)')

    // A previous frame can otherwise widen the mobile layout viewport and zoom out the whole UI.
    const portrait = { width: 390, height: 844 }
    await page.setViewportSize(portrait)
    await expect.poll(() => page.evaluate(() => [innerWidth, innerHeight])).toEqual([390, 844])
    for (const id of ['#canvas', '#overlay']) await expect(page.locator(id)).toHaveCSS('width', '390px')
    await button('Sun').tap()
    await expect(page.getByRole('slider', { name: 'Tour position' })).toHaveValue('50')
    await page.setViewportSize({ width: 640, height: 320 })
    await button('Back to scenarios').tap()
    await page.setViewportSize(portrait)
    await expect.poll(() => page.evaluate(() => innerWidth)).toBe(portrait.width)
    await expect(button('Run Solar system')).toBeInViewport()
  })
})
