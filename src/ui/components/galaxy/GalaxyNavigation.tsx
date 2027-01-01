import { useEffect, useState, useSyncExternalStore, type CSSProperties } from 'react'
import {
  ArrowCounterClockwiseIcon, CornersInIcon, CornersOutIcon, EyeSlashIcon, PauseIcon, PlayIcon
} from '@phosphor-icons/react'
import TitanIconButton from '@titanui/components/TitanIconButton'
import MainAppBar from '@/ui/components/layout/MainAppBar'
import type { GalaxyFlight } from '@/core/renderables/galaxy/GalaxyFlight'
import './galaxy.scss'

function clock(seconds: number): string {
  return Math.floor(seconds / 60) + ':' + String(Math.floor(seconds % 60)).padStart(2, '0')
}

function distance(kpc: number): string {
  if (kpc >= 1) return kpc.toFixed(2) + ' kpc'
  const pc = kpc * 1000
  if (pc > 0 && pc < 1) return Number(pc.toPrecision(2)) + ' pc'
  return Math.round(pc) + ' pc'
}

function FullscreenButton() {
  const [fullscreen, setFullscreen] = useState(Boolean(document.fullscreenElement))
  useEffect(() => {
    const changed = () => setFullscreen(Boolean(document.fullscreenElement))
    document.addEventListener('fullscreenchange', changed)
    return () => document.removeEventListener('fullscreenchange', changed)
  }, [])
  if (!document.fullscreenEnabled) return null
  const toggle = () => {
    const request = document.fullscreenElement ? document.exitFullscreen() : document.documentElement.requestFullscreen()
    void request.catch(() => setFullscreen(Boolean(document.fullscreenElement)))
  }
  return (
    <TitanIconButton title={fullscreen ? 'Exit fullscreen' : 'Fullscreen'} onClick={toggle}>
      {fullscreen ? <CornersInIcon size={21} /> : <CornersOutIcon size={21} />}
    </TitanIconButton>
  )
}

export default function GalaxyNavigation({ flight }: { flight: GalaxyFlight }) {
  useSyncExternalStore(flight.subscribe, flight.getSnapshot)
  const { time, view, manual, playing, tourDuration, tourStops } = flight
  if (flight.contextLost) return <div className="galaxy-recovery" role="status">Restoring the Milky Way…</div>
  if (flight.hidden) return <div className="galaxy-hidden" />
  const current = flight.overview ? tourStops[1] : tourStops.reduce<typeof tourStops[number]>((nearest, stop) =>
    Math.abs(stop.time - time) <= Math.abs(nearest.time - time) ? stop : nearest, tourStops[0])
  const action = playing ? 'Pause tour' : time >= tourDuration ? 'Replay tour' : 'Play tour'
  const progress = (seconds: number) => seconds / tourDuration * 100 + '%'

  return (
    <>
      <MainAppBar />
      <section className="galaxy-nav" aria-label="Milky Way flight">
        <div className="galaxy-readout">
          <span>{manual ? 'Free flight' : current.caption}</span>
          <div className="galaxy-metrics">
            <span>{distance(view.eye.length())} from centre</span>
            <span>{manual ? distance(flight.speed) + '/s' : distance(Math.abs(view.eye.z)) + ' from plane'}</span>
          </div>
        </div>
        <div className="galaxy-transport">
          <button type="button" className="galaxy-play" title={action + ' (Space)'} aria-label={action}
            onClick={() => flight.togglePlay()}>
            {playing ? <PauseIcon weight="fill" size={16} /> : <PlayIcon weight="fill" size={16} />}
            <span>{action}</span>
          </button>
          {manual && (
            <TitanIconButton title="Return to tour (Esc)" ariaLabel="Return to tour" onClick={() => flight.returnToTour()}>
              <ArrowCounterClockwiseIcon size={22} />
            </TitanIconButton>
          )}
          <div className="galaxy-seek">
            <input
              type="range" min={0} max={tourDuration} step={0.01} value={time}
              style={{ '--progress': progress(time) } as CSSProperties}
              aria-label="Tour position" aria-valuetext={clock(time)}
              onPointerDown={() => {
                if (playing) flight.togglePlay()
                flight.scrubbing = true
              }}
              onPointerUp={event => event.currentTarget.blur()}
              onChange={event => flight.seek(event.currentTarget.valueAsNumber)}
              onKeyDown={event => {
                if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
                  event.preventDefault()
                  flight.seek(time + (event.key === 'ArrowRight' ? 1 : -1))
                }
              }}
            />
            {tourStops.map(stop => <i key={stop.time} style={{ left: progress(stop.time) }} />)}
          </div>
          <span className="galaxy-clock">{clock(time)} <span>/ {clock(tourDuration)}</span></span>
          <TitanIconButton title="Hide interface (H)" ariaLabel="Hide interface" onClick={() => flight.toggleUI()}>
            <EyeSlashIcon size={21} />
          </TitanIconButton>
          <FullscreenButton />
        </div>
        <nav className="galaxy-stops" aria-label="Tour views">
          {tourStops.map((stop, index) => (
            <button type="button" key={stop.time} aria-label={stop.name} title={stop.caption + ' (' + (index + 1) + ')'}
              aria-current={!manual && current === stop} onClick={event => {
                // A pointer selection should return Space to the tour. Keep focus for keyboard users.
                if (event.detail > 0) event.currentTarget.blur()
                flight.seek(stop.time)
              }}>
              <span>{stop.name}</span><span>{index + 1}</span>
            </button>
          ))}
        </nav>
      </section>
    </>
  )
}
