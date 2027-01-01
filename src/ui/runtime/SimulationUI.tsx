import { useCallback, useEffect, useLayoutEffect, useState } from 'react'
import { observer } from 'mobx-react-lite'
import { Tokens } from '@/core/providers/tokens'
import GalaxyNavigation from '@/ui/components/galaxy/GalaxyNavigation'
import GalaxySettings from '@/ui/components/galaxy/GalaxySettings'
import GalaxyTutorial from '@/ui/components/galaxy/GalaxyTutorial'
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
  const modalOpen = modalWindowStore.tutorialWindowState || modalWindowStore.settingsWindowState || audioWindowVisible
  useLayoutEffect(() => {
    galaxy?.setModalOpen(modalOpen)
  }, [galaxy, modalOpen])

  if (!ready) return null
  return (
    <div className={galaxy ? 'simulation-ui galaxy-ui' : 'simulation-ui'}>
      {galaxy ? <GalaxyNavigation flight={galaxy.flight} /> : (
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
        {galaxy ? <GalaxyTutorial /> : <TutorialContent />}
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
        {galaxy ? <GalaxySettings flight={galaxy.flight} /> : <SettingsContent />}
      </ModalWindow>
    </div>
  )

})

export default SimulationUI
