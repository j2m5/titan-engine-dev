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

test('scenario actions remain reachable in narrow windows at full time speed', async ({ page }) => {
  const button = (name: string) => page.getByRole('button', { name, exact: true })
  const run = button('Run Luhman 16 system')
  const back = button('Back to scenarios')
  const topbar = page.locator('.simulation-ui .titan-topbar')
  const search = page.getByRole('textbox', { name: 'Search objects' })
  const objects = button('Object list')
  // Missing textures otherwise produce a stack of transient alerts above the controls.
  await page.route('**/images/browser-test/**/*.{png,jpg,webp}', route =>
    route.fulfill({ path: 'public/images/logo_white.png', contentType: 'image/png' }))
  await page.goto('/')
  await run.click()
  await expect(back).toBeVisible({ timeout: 45_000 })
  const faster = button('Faster')
  for (let i = 0; i < 15 && await faster.isEnabled(); i++) await faster.click()
  await expect(page.getByText('10000000x', { exact: true })).toBeVisible()

  for (const width of [1280, 901, 768, 640, 601, 390, 320]) {
    await page.setViewportSize({ width, height: 480 })
    await expect(topbar).toHaveCSS('background-image', 'none')
    await expect(topbar).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)')
    if (width <= 620) {
      await expect(search).toBeHidden()
      await expect(objects).toHaveAttribute('aria-expanded', 'false')
      await objects.click()
    }
    await expect(objects).toHaveAttribute('aria-expanded', 'true')
    // Sample the dates synchronously so the test is independent of the current
    // month and frame rate. Restore the text before React renders the next tick.
    const positions = await faster.evaluate(button => {
      const date = document.querySelector('.simulation-date')!.firstChild!
      const original = date.nodeValue
      try {
        return ['1 Jan, 2027', '28 May, 2027', '28 May, 100000'].map(label => {
          date.nodeValue = label
          return button.getBoundingClientRect().x
        })
      } finally {
        date.nodeValue = original
      }
    })
    expect(new Set(positions).size, `Faster moved at ${width}px: ${positions.join(', ')}`).toBe(1)
    const blocked = await topbar.locator('button').evaluateAll(buttons => buttons.filter(button => {
      const { x, y, width, height } = button.getBoundingClientRect()
      const hit = document.elementFromPoint(x + width / 2, y + height / 2)
      return x < 0 || x + width > innerWidth || !button.contains(hit)
    }).map(button => button.getAttribute('title')))
    expect(blocked, `Off-screen or covered at ${width}px`).toEqual([])
    const box = (await back.boundingBox())!
    expect(box.x + box.width).toBeLessThanOrEqual(width)
    const panel = (await topbar.boundingBox())!
    expect((await search.boundingBox())!.y).toBeGreaterThanOrEqual(panel.y + panel.height)
    await expect(search).toBeInViewport({ ratio: 1 })
    await expect(page.getByText('10000000x', { exact: true })).toBeInViewport({ ratio: 1 })
    if (width <= 620) await objects.click()
  }

  await expect(search).toBeHidden()
  await page.keyboard.press('/')
  await expect(search).toBeFocused()
  await page.keyboard.press('Escape')
  await expect(search).toBeHidden()
  await button('Pause').click()
  await button('Resume').press('Enter')
  await expect(button('Pause')).toBeVisible()
  await button('Settings').click()
  const settings = page.getByRole('dialog', { name: 'Settings' })
  await expect(settings).toBeVisible()
  await expect(settings.getByText('Clouds', { exact: true })).toBeVisible()
  await expect(settings.getByText('Cloud quality', { exact: true })).toBeVisible()
  expect(await settings.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true)
  await page.keyboard.press('Escape')
  await objects.click()
  await search.fill('Luhman')
  await button('Info').first().click()
  await expect(search).toBeHidden()
  await expect(objects).toHaveAttribute('aria-expanded', 'false')
  await button('Close object info').click()
  await expect(search).toBeVisible()
  await button('Info').first().click()
  await page.keyboard.press('/')
  await expect(search).toBeFocused()
  await expect(search).toHaveValue('Luhman')
  await expect(button('Close object info')).toBeHidden()
  await objects.click()
  await page.setViewportSize({ width: 1280, height: 720 })
  await expect(search).toBeVisible()
  await expect(search).toHaveValue('Luhman')
  await objects.click()
  await expect(search).toBeHidden()
  await page.keyboard.press('Control+k')
  await expect(search).toBeFocused()
  await expect(search).toHaveValue('Luhman')
  await back.click()
  await expect(run).toBeVisible()
})
