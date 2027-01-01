import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { join } from 'node:path'
import { expect, it, vi } from 'vitest'
import sharp from 'sharp'
import { Scenarios } from '@/config/scenarios'
import App from '@/ui/App'

const { createRenderer } = vi.hoisted(() => ({ createRenderer: vi.fn(() => { throw new Error('WebGL before selection') }) }))
vi.mock('@/core/graphic/renderingFactories', () => ({ createRenderer }))

it('renders the scenario menu before creating the simulation renderer', async () => {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true
  const container = document.createElement('div')
  const root = createRoot(container)
  document.body.append(container)
  try {
    // Import the same shell as the entry point. Importing it must stay safe
    // without WebGL, and rendering it must expose the scenario actions.
    await act(async () => root.render(<App />))
    expect(container.querySelector('[aria-label="Run Solar system"]')).not.toBeNull()
    const covers = Array.from(container.querySelectorAll<HTMLImageElement>('.titan-card img'))
    expect(covers).toHaveLength(Scenarios.length)
    expect(new Set(covers.map(image => image.src)).size).toBe(Scenarios.length)
    for (const image of covers) {
      expect(image.width / image.height).toBeCloseTo(250 / 123)
    }
    expect(createRenderer).not.toHaveBeenCalled()
    expect(document.querySelector('canvas')).toBeNull()
  } finally {
    act(() => root.unmount())
    container.remove()
  }
})

it('ships decodable covers at the card aspect ratio with enough pixels for high-density screens', async () => {
  for (const { name, preview } of Scenarios) {
    const { info } = await sharp(join('public/images', preview)).raw().toBuffer({ resolveWithObject: true })
    expect(info.width, name).toBeGreaterThanOrEqual(500)
    expect(info.width / info.height, name).toBeCloseTo(250 / 123)
  }
})
