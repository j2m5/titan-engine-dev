import { useCallback, useEffect, useLayoutEffect, useState } from 'react'
import { observer } from 'mobx-react-lite'
import { Tokens } from '@/core/providers/tokens'
import MainAppBar from '@/ui/components/layout/MainAppBar'
import AudioPlayer from '@/ui/components/common/audio/AudioPlayer'
import TutorialContent from '@/ui/components/common/TutorialContent'
import SettingsContent from '@/ui/components/common/SettingsContent'
import ObjectList from '@/ui/components/common/ObjectList'
import BodyInfoPanel from '@/ui/components/common/bodyInfo/BodyInfoPanel'
import CameraSpeed from '@/ui/components/common/CameraSpeed'
import ModalWindow from '@/ui/components/common/ModalWindow'
import { ITrack } from '@/ui/types'
import { engineStore } from '@/ui/mobx/EngineStore'
import { notificationStore } from '@/ui/mobx/NotificationStore'
import { audioPlayerStore } from '@/ui/mobx/AudioPlayerStore'
import { bodyInfoStore } from '@/ui/mobx/BodyInfoStore'
import { modalWindowStore } from '@/ui/mobx/ModalWindowStore'

// On narrow screens the info card and the list share the same space. Keep
// the list mounted so opening a card preserves both search and scroll.
const isCompact = () => window.innerWidth <= 620

const SceneNavigation = observer(() => {
  const [compact, setCompact] = useState(isCompact)
  const [open, setOpen] = useState(!compact)
  const expanded = open && !(compact && bodyInfoStore.reference)

  useEffect(() => {
    const resize = () => {
      const next = isCompact()
      if (next === compact) return
      setCompact(next)
      setOpen(!next)
    }
    window.addEventListener('resize', resize)
    return () => window.removeEventListener('resize', resize)
  }, [compact])

  const showObjects = useCallback((show: boolean) => {
    if (show && compact && bodyInfoStore.reference) bodyInfoStore.close()
    setOpen(show)
  }, [compact])

  return (
    <>
      <MainAppBar objectsOpen={expanded} onToggleObjects={() => showObjects(!expanded)} />
      <ObjectList expanded={expanded} compact={compact} onExpandedChange={showObjects} />
    </>
  )
})

function useGalaxyPanels(active: boolean) {
  const [panels, setPanels] = useState<typeof import('@/ui/components/galaxy/galaxyPanels')>()
  useEffect(() => {
    if (!active || panels) return
    let cancelled = false
    import('@/ui/components/galaxy/galaxyPanels').then(module => {
      if (!cancelled) setPanels(module)
    }, () => {
      if (cancelled) return
      notificationStore.dispatch({ type: 'error', message: 'Failed to load Milky Way controls' })
      void engineStore.setScenario(null)
    })
    return () => { cancelled = true }
  }, [active, panels])
  return panels
}

const SimulationUI = observer(() => {
  const [currentTrackIndex, setCurrentTrackIndex] = useState(-1)
  const currentTrack: ITrack = audioPlayerStore.tracks[currentTrackIndex]
  const audioWindowVisible = Boolean(engineStore.scenario)
    && !engineStore.appLoadingStatus && modalWindowStore.audioPlayerWindowState

  useEffect(() => {
    if (audioWindowVisible) void audioPlayerStore.ensureMetadata()
  }, [audioWindowVisible])

  const ready = !!engineStore.scenario && !engineStore.appLoadingStatus
  const galaxy = ready ? engineStore.runtime?.container.get(Tokens.SceneManager).galaxy : null
  const panels = useGalaxyPanels(!!galaxy)
  const modalOpen = modalWindowStore.tutorialWindowState || modalWindowStore.settingsWindowState || audioWindowVisible
  useLayoutEffect(() => {
    galaxy?.setModalOpen(modalOpen)
  }, [galaxy, modalOpen])

  if (!ready || (galaxy && !panels)) return null
  return (
    <div className={galaxy ? 'simulation-ui galaxy-ui' : 'simulation-ui'}>
      {galaxy && panels ? <panels.Navigation flight={galaxy.flight} /> : (
        <>
          <SceneNavigation />
          <BodyInfoPanel />
          <CameraSpeed />
        </>
      )}
      <ModalWindow
        title="Tutorial"
        visible={modalWindowStore.tutorialWindowState}
        onClose={() => modalWindowStore.setTutorialWindowState(false)}
      >
        {galaxy && panels ? <panels.Tutorial /> : <TutorialContent />}
      </ModalWindow>
      <ModalWindow
        title="Audio player"
        visible={modalWindowStore.audioPlayerWindowState}
        keepMounted={true}
        onClose={() => modalWindowStore.setAudioPlayerWindowState(false)}
      >
        {/* Без key: пересоздание всего плеера на каждый трек сбрасывало повтор
            и громкость. Новый трек перезагружает только <audio> (key внутри) */}
        <AudioPlayer
          currentTrack={currentTrack}
          trackIndex={currentTrackIndex}
          trackCount={audioPlayerStore.tracks.length}
          onPlay={setCurrentTrackIndex}
          onNext={() => setCurrentTrackIndex((i: number) => Math.min(i + 1, audioPlayerStore.tracks.length - 1))}
          onPrev={() => setCurrentTrackIndex((i: number) => i - 1)}
        />
      </ModalWindow>
      <ModalWindow
        title="Settings"
        visible={modalWindowStore.settingsWindowState}
        onClose={() => modalWindowStore.setSettingsWindowState(false)}
      >
        {galaxy && panels ? <panels.Settings flight={galaxy.flight} /> : <SettingsContent />}
      </ModalWindow>
    </div>
  )

})

export default SimulationUI
