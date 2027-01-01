import { observer } from 'mobx-react-lite'
import TitanTopbar from '@titanui/components/TitanTopbar'
import TitanIconButton from '@titanui/components/TitanIconButton'
import TimeSpeed from '@/ui/components/common/TimeSpeed'
import { GearIcon, ImageIcon, ListMagnifyingGlassIcon, QuestionIcon, SignOutIcon, SpeakerSimpleHighIcon } from '@phosphor-icons/react'
import { modalWindowStore } from '@/ui/mobx/ModalWindowStore'
import { engineStore } from '@/ui/mobx/EngineStore'
import { getFullURL } from '@/core/helpers'
import { TakeScreenshot } from '@/core/commands/TakeScreenshot'

interface MainAppBarProps {
  objectsOpen?: boolean
  onToggleObjects?: () => void
}

const MainAppBar = observer(({ objectsOpen, onToggleObjects }: MainAppBarProps) => {
  return (
    <TitanTopbar className="marker-obstacle">
      <div className="scenario-title">
        <img src={getFullURL('logo_white.png')} height="60" width="60" alt="" />
        <span>{engineStore.scenario?.name}</span>
      </div>
      {onToggleObjects && <TimeSpeed />}
      <div className="scenario-actions">
        {onToggleObjects && (
          <TitanIconButton
            title={objectsOpen ? 'Hide object list' : 'Show object list (/)'}
            ariaLabel="Object list"
            ariaControls="object-list"
            ariaExpanded={objectsOpen}
            onClick={onToggleObjects}
          >
            <ListMagnifyingGlassIcon size={24} weight={objectsOpen ? 'fill' : 'regular'} />
          </TitanIconButton>
        )}
        <TitanIconButton title="Help" onClick={() => modalWindowStore.setTutorialWindowState(true)}>
          <QuestionIcon size={24} />
        </TitanIconButton>
        <TitanIconButton title="Audio player" onClick={() => modalWindowStore.setAudioPlayerWindowState(true)}>
          <SpeakerSimpleHighIcon size={24} />
        </TitanIconButton>
        <TitanIconButton title="Settings" onClick={() => modalWindowStore.setSettingsWindowState(true)}>
          <GearIcon size={24} />
        </TitanIconButton>
        <TitanIconButton title="Save 4K screenshot" onClick={() => void TakeScreenshot.execute({})}>
          <ImageIcon size={24} />
        </TitanIconButton>
        <TitanIconButton title="Back to scenarios" onClick={() => engineStore.setScenario(null)}>
          <SignOutIcon size={24} />
        </TitanIconButton>
      </div>
    </TitanTopbar>
  )
})

export default MainAppBar
