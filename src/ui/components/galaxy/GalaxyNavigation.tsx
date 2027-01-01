import { useEffect, useState, useSyncExternalStore } from 'react'
import {
  ArrowCounterClockwiseIcon, CornersInIcon, CornersOutIcon, EyeSlashIcon, PauseIcon, PlayIcon
} from '@phosphor-icons/react'
import TitanButton from '@titanui/components/TitanButton'
import TitanLabel from '@titanui/components/TitanLabel'
import TitanSlider from '@titanui/components/TitanSlider'
import TitanTabs from '@titanui/components/TitanTabs'
import TitanIconButton from '@titanui/components/TitanIconButton'
import MainAppBar from '@/ui/components/layout/MainAppBar'
import type { GalaxyFlight } from '@/core/renderables/galaxy/GalaxyFlight'
import { tourStops } from '@/core/renderables/galaxy/route'
import './galaxy.scss'

const marks = tourStops.map(stop => stop.time)
const views = tourStops.map((stop, index) => ({
  key: String(stop.time),
  label: stop.name,
  compactLabel: String(index + 1),
  title: stop.caption + ' (' + (index + 1) + ')'
}))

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
  const { time, view, manual, playing, tourDuration } = flight
  if (flight.contextLost) {
    return <div className="galaxy-recovery" role="status"><TitanLabel>Restoring the Milky Way…</TitanLabel></div>
  }
  if (flight.hidden) return <div className="galaxy-hidden" />
  const current = flight.overview ? tourStops[1] : tourStops.reduce<typeof tourStops[number]>((nearest, stop) =>
    Math.abs(stop.time - time) <= Math.abs(nearest.time - time) ? stop : nearest, tourStops[0])
  const action = playing ? 'Pause tour' : time >= tourDuration ? 'Replay tour' : 'Play tour'

  return (
    <>
      <MainAppBar />
      <section className="galaxy-nav" aria-label="Milky Way flight">
        <div className="galaxy-readout">
          <TitanLabel size="clamp(12px, 4vw, 14px)">{manual ? 'Free flight' : current.caption}</TitanLabel>
          <div className="galaxy-metrics">
            <TitanLabel>
              <span>{distance(view.eye.length())}</span> <span className="galaxy-from">from </span>centre
              {' · '}
              {manual
                ? <span>{distance(flight.speed)}/s</span>
                : <><span>{distance(Math.abs(view.eye.z))}</span> <span className="galaxy-from">from </span>plane</>}
            </TitanLabel>
          </div>
        </div>
        <div className="galaxy-transport">
          <TitanButton
            width="var(--tour-button-width, 132px)"
            height={40}
            title={action + ' (Space)'}
            ariaLabel={action}
            onClick={() => flight.togglePlay()}
          >
            {playing ? <PauseIcon weight="fill" size={16} /> : <PlayIcon weight="fill" size={16} />}
            <span>{action}</span>
          </TitanButton>
          {manual && (
            <TitanIconButton title="Return to tour (Esc)" ariaLabel="Return to tour" onClick={() => flight.returnToTour()}>
              <ArrowCounterClockwiseIcon size={22} />
            </TitanIconButton>
          )}
          <TitanSlider
            max={tourDuration} step={0.01} value={time} marks={marks}
            ariaLabel="Tour position" ariaValueText={clock(time)}
            onPointerDown={() => {
              if (playing) flight.togglePlay()
              flight.scrubbing = true
            }}
            onPointerUp={event => event.currentTarget.blur()}
            onPointerCancel={event => event.currentTarget.blur()}
            onChange={event => flight.seek(event.currentTarget.valueAsNumber)}
            onKeyDown={event => {
              if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
                event.preventDefault()
                flight.seek(time + (event.key === 'ArrowRight' ? 1 : -1))
              }
            }}
          />
          <TitanLabel>{clock(time)} <span className="galaxy-duration">/ {clock(tourDuration)}</span></TitanLabel>
          <TitanIconButton title="Hide interface (H)" ariaLabel="Hide interface" onClick={() => flight.toggleUI()}>
            <EyeSlashIcon size={21} />
          </TitanIconButton>
          <FullscreenButton />
        </div>
        <nav className="galaxy-stops" aria-label="Tour views">
          <TitanTabs
            tabs={views}
            active={manual ? '' : String(current.time)}
            style={{ justifyContent: 'center' }}
            blurOnPointerSelect
            onChange={key => flight.seek(Number(key))}
          />
        </nav>
      </section>
    </>
  )
}
