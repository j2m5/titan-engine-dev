import type { earthFormViews } from './earthCloudViews'
import { mountCloudPanel } from '../cloudPanel'
import { EarthCloudLab, type EarthCloudLabStats } from './EarthCloudLab'
import { loadEarthTextures } from './earthAssets'
import { startEarthCloudSession } from './earthCloudSession'

const root = document.querySelector<HTMLElement>('#earth-cloud-lab')!
function mount(): () => void {
  root.dataset.state = 'loading'
  for (const key of Object.keys(root.dataset)) if (key !== 'state') delete root.dataset[key]
  const abort = new AbortController()
  const events = { signal: abort.signal }
  const connectPanel = mountCloudPanel(root, 'earth', abort.signal)
  const status = root.querySelector<HTMLElement>('.cloud-status')!
  let lab: EarthCloudLab | undefined
  let disposed = false
  let failed = false
  let session: ReturnType<typeof startEarthCloudSession> | undefined

  function fail(error: Error): void {
    if (disposed) return
    failed = true
    status.hidden = false
    status.textContent = error.message
    status.setAttribute('role', 'alert')
    root.dataset.state = 'error'
    console.error(error)
  }
  function publish(stats: EarthCloudLabStats): void {
    if (disposed || failed) return
    root.dataset.state = 'ready'
    for (const key of [
      'altitudeKm',
      'volumeWeight',
      'frames',
      'cloudFrames',
      'shadowFrames',
      'farFrames',
      'nearFrames',
      'volumeState'
    ] as const)
      root.dataset[key] = String(stats[key])
    status.hidden = stats.volumeState !== 'unavailable'
    if (stats.volumeMessage) status.textContent = stats.volumeMessage
    root.querySelector<HTMLElement>('#cloud-detail')!.textContent =
      stats.volumeMessage ??
      (stats.volumeWeight > 0 ? `Объём: ${Math.round(stats.volumeWeight * 100)}%` : 'Объём отключён вдали')
    root.querySelector<HTMLElement>('#altitude')!.textContent =
      `${stats.altitudeKm.toLocaleString('ru-RU', { maximumFractionDigits: 1 })} км`
    root.querySelector<HTMLElement>('#frame-time')!.textContent = `${stats.frameMs.toFixed(1)} мс`
  }
  const forms = root.querySelector<HTMLSelectElement>('#form-view')!
  forms.addEventListener(
    'change',
    () => {
      lab?.setFormView(forms.value as keyof typeof earthFormViews)
      root.querySelectorAll('[data-view]').forEach((view) => view.setAttribute('aria-pressed', 'false'))
    },
    events
  )

  // Allow the loading state to paint before GPU LUT preparation.
  let startupFrame = requestAnimationFrame(() => {
    startupFrame = requestAnimationFrame(() => {
      if (disposed) return
      session = startEarthCloudSession({
        load: loadEarthTextures,
        create: (textures) =>
          new EarthCloudLab(root.querySelector<HTMLElement>('.cloud-viewport')!, publish, fail, textures),
        onReady: (ready) => {
          lab = ready
          connectPanel(ready)
          publish(ready.getStats())
        },
        onError: fail
      })
    })
  })
  function dispose(): void {
    if (disposed) return
    disposed = true
    cancelAnimationFrame(startupFrame)
    abort.abort()
    session?.dispose()
    session = undefined
    lab = undefined
  }
  return dispose
}

// Lifecycle listeners survive a cached departure; each mount owns its UI and load.
const lifecycle = new AbortController()
let release: (() => void) | undefined = mount()
function disposePage(): void {
  release?.()
  release = undefined
  lifecycle.abort()
}
window.addEventListener(
  'pagehide',
  (event) => {
    release?.()
    release = undefined
    if (!event.persisted) disposePage()
  },
  { signal: lifecycle.signal }
)
window.addEventListener(
  'pageshow',
  (event) => {
    if (event.persisted && !release) release = mount()
  },
  { signal: lifecycle.signal }
)
if (import.meta.hot) import.meta.hot.dispose(disposePage)
