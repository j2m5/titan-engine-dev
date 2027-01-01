import { renderToStaticMarkup } from 'react-dom/server'
import LoadingScreen from '@/ui/components/layout/LoadingScreen'
import { engineStore } from '@/ui/mobx/EngineStore'

afterEach(() => {
  engineStore.setProgress(0)
  engineStore.setTotal(0)
  engineStore.setAsset('')
})

it.each([[0, 0, 0], [3, 4, 75], [8, 4, 100]])(
  'shows the same percentage on the label and accessible loading bar at %i/%i',
  (loaded, total, percent) => {
    engineStore.setProgress(loaded)
    engineStore.setTotal(total)
    engineStore.setAsset('https://example.test/planets/pluto.webp')
    const host = document.createElement('div')
    host.innerHTML = renderToStaticMarkup(<LoadingScreen />)
    const bar = host.querySelector<HTMLProgressElement>('progress.titan-progress')
    expect(bar?.getAttribute('aria-label')).toBe('Loading scenario')
    expect(host.querySelector('.titan-container, .corner')).toBeNull()
    expect(bar?.max).toBe(100)
    expect(bar?.value).toBe(percent)
    expect(host.textContent).toContain(`${percent}%`)
    expect(host.textContent).toContain('pluto.webp')
    expect(host.textContent).not.toContain('example.test')
  }
)
