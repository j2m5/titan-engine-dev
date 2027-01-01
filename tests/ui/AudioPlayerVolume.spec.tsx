import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import AudioPlayer from '@/ui/components/common/audio/AudioPlayer'

// Metadata fetching is unrelated to playback volume and requires network/audio parsing.
vi.mock('@/ui/mobx/AudioPlayerStore', () => ({ audioPlayerStore: { tracks: [] } }))

let container: HTMLDivElement
let root: Root

beforeEach(() => {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true
  sessionStorage.clear()
  vi.spyOn(HTMLMediaElement.prototype, 'pause').mockImplementation(() => {})
  vi.spyOn(HTMLMediaElement.prototype, 'play').mockResolvedValue(undefined)
  container = document.createElement('div')
  document.body.appendChild(container)
  root = createRoot(container)
})

afterEach(() => {
  act(() => root.unmount())
  container.remove()
  vi.restoreAllMocks()
  sessionStorage.clear()
})

function mountPlayer(): HTMLAudioElement {
  act(() => root.render(
    <AudioPlayer currentTrack={{ title: 'Track', src: '/track.mp3' }} trackIndex={0} trackCount={1}
      onPlay={() => {}} onNext={() => {}} onPrev={() => {}} />
  ))
  const audio = container.querySelector('audio')!
  act(() => audio.dispatchEvent(new Event('canplay')))

  return audio
}

describe('AudioPlayer cached volume', () => {
  it.each(['storage', 'getItem'])('uses the default when access to %s is denied', (target) => {
    const deny = (): never => { throw new DOMException('Storage denied', 'SecurityError') }
    if (target === 'storage') vi.spyOn(globalThis, 'sessionStorage', 'get').mockImplementation(deny)
    else vi.spyOn(Storage.prototype, 'getItem').mockImplementation(deny)

    expect(mountPlayer().volume).toBe(0.1)
    expect(container.querySelector('.titan-slider[aria-label="Volume"]')?.getAttribute('aria-valuetext')).toBe('10%')
    expect(container.querySelector('.titan-slider[aria-label="Track position"]')).toBeTruthy()
  })

  it('keeps mute usable without an uncaught error when the write quota is exhausted', () => {
    sessionStorage.setItem('volume', '0.6')
    const audio = mountPlayer()
    expect(audio.volume).toBe(0.6)
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new DOMException('No space', 'QuotaExceededError')
    })
    const errors: unknown[] = []
    const capture = (event: ErrorEvent) => { errors.push(event.error); event.preventDefault() }
    window.addEventListener('error', capture)
    try {
      act(() => container.querySelector<HTMLButtonElement>('button[title="Mute"]')!.click())
      expect(errors).toEqual([])
      expect(audio.volume).toBe(0)
      expect(container.querySelector<HTMLInputElement>('input[type="range"][max="1"]')!.valueAsNumber).toBe(0)
    } finally {
      window.removeEventListener('error', capture)
    }
  })

  it('keeps mute after the player is unmounted and mounted again', () => {
    mountPlayer()
    const mute = container.querySelector<HTMLButtonElement>('button[title="Mute"]')!
    act(() => mute.click())
    expect(sessionStorage.getItem('volume')).toBe('0')
    act(() => root.render(null))
    expect(mountPlayer().volume).toBe(0)
  })

  it.each([
    [null, 0.1], ['', 0.1], ['  ', 0.1], ['bad', 0.1], ['NaN', 0.1],
    ['Infinity', 0.1], ['-Infinity', 0.1], ['-0.5', 0], ['1.5', 1], ['0.45', 0.45], ['1', 1]
  ])('restores %s as safe audio volume %s', (cached, expected) => {
    if (cached !== null) sessionStorage.setItem('volume', cached)
    const audio = mountPlayer()
    expect(audio.volume).toBe(expected)
    expect(container.querySelector<HTMLInputElement>('input[type="range"][max="1"]')!.valueAsNumber).toBe(expected)
  })
})
