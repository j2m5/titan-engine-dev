import { test, expect, type Page, type Response } from '@playwright/test'
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { gzipSync } from 'node:zlib'
import { attachJson } from './probe'

// Respect the actual build base, including GitHub Pages' /repository/ prefix.
const html = readFileSync('dist/index.html', 'utf8')
const entry = html.match(/<script[^>]+src="([^"]+\.js)"/)?.[1]
if (!entry) throw new Error('Build the production app before running browser tests')
const entryURL = new URL(entry, 'http://127.0.0.1:8092/')
const appURL = new URL(entryURL.pathname.slice(0, entryURL.pathname.lastIndexOf('/assets/') + 1), entryURL.origin).href

function trackScripts(page: Page) {
  const pending: Promise<{ url: string; bytes: number; gzipBytes: number }>[] = []
  const record = (response: Response) => {
    if (response.request().resourceType() !== 'script') return
    pending.push(response.body().then(body => ({
      url: response.url(), bytes: body.length, gzipBytes: gzipSync(body).length
    })))
  }
  page.on('response', record)
  return {
    take: () => Promise.all(pending.splice(0)),
    stop: () => page.off('response', record)
  }
}

test('production build excludes the development database editor client', () => {
  const editorScripts = readdirSync('dist/assets')
    .filter(file => file.endsWith('.js') && readFileSync(`dist/assets/${file}`, 'utf8').includes('/__db/save'))
  expect(editorScripts).toEqual([])
})

test('production JavaScript fits the default Vite chunk limit', () => {
  const oversized = readdirSync('dist/assets')
    .filter(file => file.endsWith('.js'))
    .map(file => ({ file, bytes: statSync(`dist/assets/${file}`).size }))
    .filter(({ bytes }) => bytes > 500_000)
  expect(oversized).toEqual([])
})

for (const [lab, budget] of [['cloud-lab', 1_150_000], ['earth-cloud-lab', 1_500_000]] as const) {
  test(`production ${lab} loads its own scripts and uses the deployed asset base`, async ({ page }) => {
    const scripts = trackScripts(page)
    // Measure the initial module graph. Both labs defer texture loading and GPU setup to animation frames.
    await page.addInitScript(() => { window.requestAnimationFrame = () => 0 })
    try {
      await page.goto(new URL(`${lab}.html`, appURL).href, { waitUntil: 'domcontentloaded' })
      await expect(page.locator(`#${lab} [data-view="orbit"]`)).toHaveCount(1)
      const panel = page.locator('.cloud-panel.titan-container')
      await expect(panel.locator('.titan-button[data-view]')).toHaveCount(5)
      await expect(panel.locator('#sun-angle.titan-slider')).toHaveAttribute('aria-valuetext', '35°')
      await expect(panel.locator('#clouds-enabled.titan-toggle-input')).toHaveCount(1)
      await expect(panel.locator('.titan-select')).toHaveCount(lab === 'cloud-lab' ? 1 : 2)
      await page.evaluate(() => document.fonts.ready)
      for (const [width, height] of [[320, 480], [640, 320]]) {
        await page.setViewportSize({ width, height })
        const layout = await panel.evaluate(el => {
          const controls = el.querySelector('.cloud-scroll')!.getBoundingClientRect()
          const views = el.querySelector('.view-buttons')!.getBoundingClientRect()
          const rect = el.getBoundingClientRect()
          return {
            visible: views.bottom <= controls.bottom && views.right <= controls.right,
            centreFree: rect.right <= innerWidth / 2 || rect.bottom <= innerHeight / 2
          }
        })
        expect(layout).toEqual({ visible: true, centreFree: true })
      }
      const loaded = await scripts.take()
      expect(loaded.length).toBeGreaterThan(0)
      expect(loaded.reduce((sum, script) => sum + script.bytes, 0)).toBeLessThan(budget)
      const icon = await page.evaluate(() => document.querySelector<HTMLLinkElement>('link[rel="icon"]')?.href)
      expect(icon).toBe(new URL('images/logo_white.png', appURL).href)
    } finally {
      scripts.stop()
    }
  })
}

test('production home loads without the simulation and requests it only on Run', async ({ page }, testInfo) => {
  const errors: string[] = []
  const scripts = trackScripts(page)
  page.on('pageerror', error => errors.push(error.stack ?? error.message))
  page.on('console', message => { if (message.type() === 'error') errors.push(message.text()) })
  await page.addInitScript(() => {
    const getContext = HTMLCanvasElement.prototype.getContext
    let count = 0
    Object.defineProperty(window, '__testWebGLContexts', { get: () => count })
    HTMLCanvasElement.prototype.getContext = function (this: HTMLCanvasElement, type: string, options?: unknown) {
      const context = Reflect.apply(getContext, this, [type, options]) as RenderingContext | null
      if (context && (type === 'webgl2' || type === 'webgl')) count++
      return context
    } as typeof getContext
  })
  const contextCount = () => page.evaluate(() => Reflect.get(window, '__testWebGLContexts') as number)
  const start = performance.now()
  try {
    await page.goto(appURL)
    await expect(page.getByRole('button', { name: 'Run Solar system', exact: true })).toBeVisible()
    await expect(page.getByRole('button', { name: 'Data Editor' })).toHaveCount(0)
    const homeVisibleMs = performance.now() - start
    await page.waitForLoadState('networkidle')
    const initial = await scripts.take()
    const decodedBytes = initial.reduce((sum, script) => sum + script.bytes, 0)
    await attachJson(testInfo, 'production-first-screen', {
      homeVisibleMs, decodedBytes,
      gzipBytes: initial.reduce((sum, script) => sum + script.gzipBytes, 0),
      scripts: initial, webglContexts: await contextCount(),
      note: 'gzipBytes recompresses fetched JS for comparison; preview may serve uncompressed responses.'
    })
    expect(await contextCount(), 'The home screen must not initialize WebGL').toBe(0)
    expect(initial.some(script => /simulationRuntime-/.test(script.url)), 'The runtime must remain deferred').toBe(false)
    expect(decodedBytes, 'Home-screen JavaScript budget (uncompressed)').toBeLessThan(320_000)
    expect.soft(initial.length, 'Home-screen script requests').toBeLessThanOrEqual(3)

    // Hold texture downloads: this checks the real runtime boundary without requiring the external archive.
    await page.route('**/*', async route => {
      const url = route.request().url()
      if (/\/textures\/|\/images\/browser-test\//.test(url)) return
      await route.continue()
    })
    const runtimeRequest = page.waitForRequest(request => /simulationRuntime-.*\.js/.test(request.url()))
    await page.getByRole('button', { name: 'Run Solar system', exact: true }).click()
    await runtimeRequest
    const loading = page.locator('.loading-screen')
    await expect(loading.getByRole('progressbar', { name: 'Loading scenario' })).toBeInViewport({ ratio: 1 })
    await expect(loading.locator('.titan-container, .corner')).toHaveCount(0)
    await expect.poll(contextCount, { timeout: 30_000 }).toBeGreaterThan(0)
    // At this point the dynamic import and all its static dependencies have executed.
    const runtime = await scripts.take()
    const gzipBytes = runtime.reduce((sum, script) => sum + script.gzipBytes, 0)
    await attachJson(testInfo, 'production-simulation-start', { gzipBytes, scripts: runtime })
    expect(runtime.some(script => /simulationRuntime-/.test(script.url))).toBe(true)
    const galaxyScripts = [...initial, ...runtime].filter(script => /\/galaxy(Runtime|Panels)-/.test(script.url))
    expect(galaxyScripts, 'Milky Way should only load on its own Run button').toEqual([])
    expect(runtime.length, 'Additional script requests on Run').toBeLessThanOrEqual(11)
    expect(gzipBytes, 'Additional JavaScript on Run (gzip)').toBeLessThan(950_000)
    expect(errors, 'Production startup browser errors').toEqual([])
  } finally {
    scripts.stop()
    await attachJson(testInfo, 'production-browser-errors', errors)
    // Pending routed textures are deliberately abandoned with this fresh browser context.
    await page.unrouteAll({ behavior: 'ignoreErrors' })
  }
})
