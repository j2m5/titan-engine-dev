import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { GalaxyFlight } from '@/core/renderables/galaxy/GalaxyFlight'
import GalaxyNavigation from '@/ui/components/galaxy/GalaxyNavigation'
import GalaxySettings from '@/ui/components/galaxy/GalaxySettings'
import GalaxyTutorial from '@/ui/components/galaxy/GalaxyTutorial'

vi.mock('@/ui/components/layout/MainAppBar', () => ({ default: () => null }))

let host: HTMLDivElement
let root: Root
let flight: GalaxyFlight

beforeEach(() => {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true
  host = document.createElement('div')
  document.body.appendChild(host)
  root = createRoot(host)
  flight = new GalaxyFlight()
})

afterEach(() => {
  act(() => root.unmount())
  host.remove()
})

it('uses TitanUI for playback and keeps named tour tabs accessible even with short labels', () => {
  act(() => root.render(<GalaxyNavigation flight={flight} />))
  const play = host.querySelector<HTMLButtonElement>('.titan-button[aria-label="Play tour"]')
  const stops = host.querySelectorAll<HTMLButtonElement>('.titan-tabs .titan-tab')
  expect(play).toBeTruthy()
  expect(Array.from(stops, stop => stop.getAttribute('aria-label'))).toEqual(flight.tourStops.map(stop => stop.name))
  expect(stops[1].getAttribute('aria-current')).toBe('true')
  act(() => play!.click())
  expect(flight.playing).toBe(true)

  stops[4].focus()
  act(() => stops[4].click())
  expect(document.activeElement).toBe(stops[4])
  expect(flight.time).toBe(50)
  expect(stops[4].getAttribute('aria-current')).toBe('true')
  act(() => { stops[4].dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 1 })) })
  expect(document.activeElement).not.toBe(stops[4])
  act(() => flight.move(0, 0, 1, 0.1))
  expect(host.querySelector('.titan-tab[aria-current=true]')).toBeNull()
})

it('starts a scrub paused, exposes the time and lets arrow keys seek one second at a time', () => {
  flight.togglePlay()
  act(() => root.render(<GalaxyNavigation flight={flight} />))
  const range = host.querySelector<HTMLInputElement>('.titan-slider[aria-label="Tour position"]')
  expect(range).toBeTruthy()
  expect(host.querySelectorAll('.titan-slider-marks > *')).toHaveLength(flight.tourStops.length)
  act(() => { range!.dispatchEvent(new Event('pointerdown', { bubbles: true })) })
  expect(flight.scrubbing).toBe(true)
  expect(flight.playing).toBe(false)
  range!.focus()
  act(() => { range!.dispatchEvent(new Event('pointerup', { bubbles: true })) })
  expect(document.activeElement).not.toBe(range)
  act(() => { range!.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true })) })
  expect(flight.time).toBe(1)
  expect(range!.getAttribute('aria-valuetext')).toBe('0:01')
})

it('shares dialog sections and keeps the exposure label separate from its changing value', () => {
  act(() => root.render(<GalaxySettings flight={flight} />))
  const exposure = host.querySelector<HTMLInputElement>('.titan-field .titan-slider')
  expect(exposure?.getAttribute('aria-label')).toBe('Exposure')
  expect(exposure?.getAttribute('aria-valuetext')).toBe('0.0 EV')
  act(() => flight.configure({ ev: -1.5, stars: false }))
  expect(exposure?.getAttribute('aria-valuetext')).toBe('-1.5 EV')
  expect(host.querySelectorAll('.titan-toggle-input:disabled')).toHaveLength(1)
  act(() => root.render(<GalaxyTutorial />))
  expect(Array.from(host.querySelectorAll('.titan-label'), label => label.textContent))
    .toEqual(['Tour', 'Free flight', 'Scale'])
})
