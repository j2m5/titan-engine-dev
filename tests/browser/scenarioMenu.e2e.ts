import { expect, test } from '@playwright/test'

test('scenario covers fill the available grid width without cropping or overflow', async ({ page }) => {
  await page.goto('/')
  const grid = page.locator('.home-page .titan-grid')
  await expect(grid.locator('img').first()).toBeVisible()
  await grid.evaluate(async el => {
    await document.fonts.ready
    await Promise.all([...el.querySelectorAll('img')].map(img => img.decode()))
  })

  for (const width of [320, 390, 580, 768, 1440, 1920]) {
    await page.setViewportSize({ width, height: 750 })
    const layout = await grid.evaluate(el => {
      const bounds = el.getBoundingClientRect()
      const cards = [...el.children].map(card => card.getBoundingClientRect())
      const images = [...el.querySelectorAll('img')].map(img => img.getBoundingClientRect())
      return {
        unused: bounds.right - Math.max(...cards.map(card => card.right)),
        overflow: el.scrollWidth - el.clientWidth,
        distorted: images.filter(img => Math.abs(img.height - img.width * 123 / 250) > 0.5).length,
        clipped: images.filter((img, i) => img.left < cards[i].left || img.right > cards[i].right).length
      }
    })
    expect(Math.abs(layout.unused), `Unused grid width at ${width}px`).toBeLessThan(1)
    expect(layout.overflow).toBe(0)
    expect(layout.distorted).toBe(0)
    expect(layout.clipped).toBe(0)
  }
})
