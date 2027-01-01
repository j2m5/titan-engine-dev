import { mountCloudPanel } from '../cloudPanel'
import { JupiterCloudLab } from './JupiterCloudLab'
import { SRGBColorSpace, TextureLoader } from 'three'
import jupiterTextureUrl from './assets/jupiter.jpg'

const root = document.querySelector<HTMLElement>('#cloud-lab')!
const abort = new AbortController()
const connectPanel = mountCloudPanel(root, 'jupiter', abort.signal)
const viewport = root.querySelector<HTMLElement>('.cloud-viewport')!
const status = root.querySelector<HTMLElement>('.cloud-status')!
const altitude = root.querySelector<HTMLElement>('#altitude')!
const frameTime = root.querySelector<HTMLElement>('#frame-time')!
const options = { signal: abort.signal }
let lab: JupiterCloudLab | undefined
let disposed = false
let failed = false

function fail(error: unknown): void {
  failed = true
  status.hidden = false
  status.textContent = error instanceof Error ? error.message : String(error)
  status.setAttribute('role', 'alert')
  root.dataset.state = 'error'
  console.error(error)
}

// Leave a paint opportunity before the synchronous GPU precomputation.
let startupFrame = requestAnimationFrame(() => {
  startupFrame = requestAnimationFrame(initialize)
})

async function initialize(): Promise<void> {
  if (disposed) return
  try {
    const texture = await new TextureLoader().loadAsync(jupiterTextureUrl)
    if (disposed) {
      texture.dispose()
      return
    }
    texture.colorSpace = SRGBColorSpace
    lab = new JupiterCloudLab(
      viewport,
      (stats) => {
        if (failed) return
        status.hidden = stats.appearanceState === 'ready'
        if (stats.appearanceMessage) status.textContent = stats.appearanceMessage
        root.dataset.state = 'ready'
        root.dataset.frames = String(stats.frames)
        root.dataset.cloudFrames = String(stats.cloudFrames)
        root.dataset.shadowFrames = String(stats.shadowFrames)
        root.dataset.appearanceState = stats.appearanceState
        root.dataset.cloudOpacity = String(stats.cloudOpacity)
        root.querySelector<HTMLElement>('#cloud-detail')!.textContent =
          stats.cloudOpacity > 0 ? `Объём: ${Math.round(stats.cloudOpacity * 100)}%` : 'Объём отключён'
        altitude.textContent = `${stats.altitudeKm.toLocaleString('ru-RU', { maximumFractionDigits: 1 })} км`
        frameTime.textContent = `${stats.frameMs.toFixed(1)} мс`
      },
      fail,
      texture
    )
    connectPanel(lab)
    const fullDistance = root.querySelector<HTMLInputElement>('#cloud-full-distance')!
    const cutoffDistance = root.querySelector<HTMLInputElement>('#cloud-cutoff-distance')!
    const updateDistance = (): void => {
      cutoffDistance.setCustomValidity('')
      if (!fullDistance.checkValidity() || !cutoffDistance.checkValidity()) return
      try {
        lab?.setCloudDistance({ full: fullDistance.valueAsNumber * 1000, cutoff: cutoffDistance.valueAsNumber * 1000 })
      } catch (error) {
        cutoffDistance.setCustomValidity(error instanceof Error ? error.message : String(error))
        cutoffDistance.reportValidity()
      }
    }
    fullDistance.addEventListener('change', updateDistance, options)
    cutoffDistance.addEventListener('change', updateDistance, options)
  } catch (error) {
    if (!disposed) fail(error)
  }
}

function dispose(): void {
  if (disposed) return
  disposed = true
  cancelAnimationFrame(startupFrame)
  abort.abort()
  lab?.dispose()
}
window.addEventListener(
  'pagehide',
  (event) => {
    if (!event.persisted) dispose()
  },
  options
)
if (import.meta.hot) import.meta.hot.dispose(dispose)
